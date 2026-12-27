"""A profile's Levels (migration 240): an exhibitor's own, and a horse's.

Self-reported and never checked. The exhibitor looks their standing up on
their association's own page (AQHA's Find Your Level) and says Yes or No, class
by class; GaitDesk keeps the answer for the show year and copies it onto a
show's registration when a class there asks it (`class_levels.py`). The profile
holds only the classes reported so far: registration asks for the rest when a
leveled class is entered.

**A horse's Levels are its owner's to report** (the owner, 2026-12-23). Anybody
who can see the horse reads them; only the owner, or an admin, changes them. A
rider who does not own the horse answers for it at registration, and that
answer stays on the show's copy.
"""
from datetime import date
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from class_levels import (
    READERS,
    Question,
    association_questions,
    exhibitor_answers,
    horse_answers,
    set_exhibitor_answer,
    set_horse_answer,
)
from database import get_db
from dependencies import require_authenticated, safe_uuid
from membership_cards import eligibility_name
from models import Association, Exhibitor, ExhibitorLevel, Horse, HorseLevel
from routers.people import _check_exhibitor_access, _check_horse_access
from schemas import (
    AssociationLevelsOut,
    LevelAnswerOut,
    LevelQuestionOut,
    LevelsOut,
    LevelsUpdate,
)

router = APIRouter(tags=["Levels"])


def _year(year: Optional[int], answered: list[int], today: Optional[date] = None) -> int:
    """The show year asked for. Else the latest one answered, but never one
    already over: levels run 1 January to 31 December (SHW251), and next year's
    are out before this year's last show, so in December the answers kept are
    often next year's."""
    if year is None:
        this = (today or date.today()).year
        return max([this, *answered])
    if not 2000 <= year <= 2100:
        raise HTTPException(422, "A show year between 2000 and 2100.")
    return year


def _years(year: int, answered: list[int], today: Optional[date] = None) -> list[int]:
    """The years to offer: this one and next, any later one answered, and the
    one asked for."""
    this = (today or date.today()).year
    return sorted({this, this + 1, year, *(y for y in answered if y >= this)})


async def _answered_years(model, subject_id: UUID, db: AsyncSession) -> list[int]:
    """The show years a profile has any answer for."""
    column = model.exhibitor_id if model is ExhibitorLevel else model.horse_id
    result = await db.execute(select(model.show_year).where(column == subject_id).distinct())
    return sorted(result.scalars().all())


async def _leveling_associations(db: AsyncSession) -> list[Association]:
    """Every association that levels its classes, as far as GaitDesk reads it."""
    result = await db.execute(
        select(Association).where(Association.code.in_(list(READERS)), Association.is_active.is_(True))
    )
    return sorted(result.scalars().all(), key=lambda a: a.code)


async def _levels_out(
    subject: str, rows: list, year: int, answered: list[int], db: AsyncSession, can_edit: bool
) -> LevelsOut:
    out = []
    for association in await _leveling_associations(db):
        questions = (await association_questions(association.id, association.code, db))[subject]
        out.append(
            AssociationLevelsOut(
                association_id=association.id,
                association_code=association.code,
                association_name=association.name,
                eligibility_name=eligibility_name(association),
                questions=[LevelQuestionOut(**q) for q in questions],
                answers=[
                    LevelAnswerOut(
                        division=getattr(r, "division", None),
                        class_key=r.class_key,
                        class_name=r.class_name,
                        level=r.level,
                        eligible=r.eligible,
                        reported_at=r.reported_at,
                    )
                    for r in rows
                    if r.association_id == association.id
                ],
            )
        )
    return LevelsOut(show_year=year, years=_years(year, answered), can_edit=can_edit, associations=out)


async def _questions_for_update(subject: str, body: LevelsUpdate, db: AsyncSession) -> list[tuple[Question, Optional[bool]]]:
    """Each answer in the body matched to a question the association's list
    asks, or a 400 naming the first that is not."""
    association = await db.get(Association, body.association_id)
    if association is None or association.code not in READERS:
        raise HTTPException(400, "That association does not level its classes in GaitDesk.")
    asked = {
        (q["division"] or None, q["class_key"], q["level"]): q
        for q in (await association_questions(association.id, association.code, db))[subject]
    }
    out = []
    for answer in body.answers:
        division = None if subject == "horse" else (answer.division or None)
        q = asked.get((division, answer.class_key, answer.level))
        if q is None:
            raise HTTPException(
                400, f"{association.code}'s list does not ask about {answer.class_key} at that level."
            )
        out.append(
            (
                Question(
                    association_id=association.id,
                    subject=subject,
                    division=division,
                    class_key=q["class_key"],
                    class_name=q["class_name"],
                    level=q["level"],
                ),
                answer.eligible,
            )
        )
    return out


# ── An exhibitor's own ────────────────────────────────────────────────────────

@router.get("/exhibitors/{exhibitor_id}/levels", response_model=LevelsOut)
async def get_exhibitor_levels(
    exhibitor_id: UUID,
    year: Optional[int] = Query(None),
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Theirs and an admin's to read, as their memberships are. A show's office
    reads what was copied onto its own registration, through the desk."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    answered = await _answered_years(ExhibitorLevel, exhibitor_id, db)
    show_year = _year(year, answered)
    rows = await exhibitor_answers(exhibitor_id, show_year, db)
    return await _levels_out("exhibitor", rows, show_year, answered, db, can_edit=True)


@router.put("/exhibitors/{exhibitor_id}/levels", response_model=LevelsOut)
async def put_exhibitor_levels(
    exhibitor_id: UUID,
    body: LevelsUpdate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Sets the answers given; an answer of None takes one away. Answers not
    named are left as they are."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    if await db.get(Exhibitor, exhibitor_id) is None:
        raise HTTPException(404, "Exhibitor not found")
    reporter = safe_uuid(user_id)
    for question, eligible in await _questions_for_update("exhibitor", body, db):
        await set_exhibitor_answer(
            db, exhibitor_id=exhibitor_id, question=question, show_year=body.show_year,
            eligible=eligible, user_id=reporter,
        )
    await db.commit()
    answered = await _answered_years(ExhibitorLevel, exhibitor_id, db)
    rows = await exhibitor_answers(exhibitor_id, body.show_year, db)
    return await _levels_out("exhibitor", rows, body.show_year, answered, db, can_edit=True)


# ── A horse's, by its owner ───────────────────────────────────────────────────

async def _caller_owns(horse: Horse, user_id: str, role: str, db: AsyncSession) -> bool:
    if role == "ADMIN":
        return True
    result = await db.execute(select(Exhibitor.id).where(Exhibitor.user_id == safe_uuid(user_id)))
    exhibitor_id = result.scalar_one_or_none()
    return exhibitor_id is not None and horse.owner_exhibitor_id == exhibitor_id


@router.get("/horses/{horse_id}/levels", response_model=LevelsOut)
async def get_horse_levels(
    horse_id: UUID,
    year: Optional[int] = Query(None),
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Anybody signed in who can open the horse reads them, as they read its
    registrations; `can_edit` says whether this caller may change them."""
    horse = await db.get(Horse, horse_id)
    if horse is None:
        raise HTTPException(404, "Horse not found")
    answered = await _answered_years(HorseLevel, horse_id, db)
    show_year = _year(year, answered)
    rows = await horse_answers([horse_id], show_year, db)
    return await _levels_out(
        "horse", rows, show_year, answered, db, can_edit=await _caller_owns(horse, user_id, x_user_role, db)
    )


@router.put("/horses/{horse_id}/levels", response_model=LevelsOut)
async def put_horse_levels(
    horse_id: UUID,
    body: LevelsUpdate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    horse = await db.get(Horse, horse_id)
    if horse is None:
        raise HTTPException(404, "Horse not found")
    # Only the registered owner reports a horse's levels.
    await _check_horse_access(horse, user_id, x_user_role, db)
    reporter = safe_uuid(user_id)
    for question, eligible in await _questions_for_update("horse", body, db):
        await set_horse_answer(
            db, horse_id=horse_id, question=question, show_year=body.show_year,
            eligible=eligible, user_id=reporter,
        )
    await db.commit()
    answered = await _answered_years(HorseLevel, horse_id, db)
    rows = await horse_answers([horse_id], body.show_year, db)
    return await _levels_out("horse", rows, body.show_year, answered, db, can_edit=True)
