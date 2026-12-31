"""The judge registry.

A judge is a person, not a line on a show. Shows *assign* a judge from here
(see `routers/show_judges.py`) and read their name, contact details, and
association cards off the registry rather than restating them per show.

Read and create are open to show admins — a secretary hiring a judge who isn't
in the registry yet has to be able to add them. Editing an existing judge is
admin-only, because that record is shared across every show that judge has ever
worked; a typo fix in one show's setup should not silently rewrite the others.
"""

import bcrypt
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from uuid import UUID

from database import get_db
from dependencies import require_admin, require_admin_or_show_admin, safe_uuid
from models import Association, Judge, JudgeAssociationCard, JudgeCertification, JudgeType, User
from registry_search import has_phone, has_word, registry_db, search_words, spellings_on_file
from schemas import (
    JudgeCardDetails,
    JudgeCreate,
    JudgeOut,
    JudgeSearchOptions,
    JudgeSearchOut,
    JudgeUpdate,
    JudgeUserCreate,
)
from welcome_email import send_welcome_email

router = APIRouter(prefix="/judges", tags=["Judges"])


async def _load_associations(db: AsyncSession, ids: list[UUID]) -> list[Association]:
    if not ids:
        return []
    result = await db.execute(select(Association).where(Association.id.in_(ids)))
    found = result.scalars().all()
    if len(found) != len(set(ids)):
        raise HTTPException(422, "One or more associations were not found")
    return found


async def _fetch(db: AsyncSession, judge_id: UUID) -> Judge:
    # populate_existing because the row is already in the identity map on every
    # path that calls this — the options would otherwise be dropped and the
    # first attribute read would be lazy IO in an async request.
    result = await db.execute(
        select(Judge)
        .where(Judge.id == judge_id)
        .options(
            selectinload(Judge.associations),
            selectinload(Judge.cards),
            selectinload(Judge.type_rows),
            selectinload(Judge.certification_rows),
            selectinload(Judge.user),
        )
        .execution_options(populate_existing=True)
    )
    return result.scalar_one()


def _rows(model, column: str, on_file: list, wanted: list[str]) -> list:
    """One of a judge's lists as asked for, each entry once whatever its capitals.
    One already on file keeps its row: the unit of work inserts before it
    deletes, so replacing one with its twin would trip the unique index."""
    rows = {getattr(row, column).lower(): row for row in on_file}
    kept: dict = {}
    for name in wanted:
        if name.lower() in kept:
            continue
        row = rows.get(name.lower()) or model()
        setattr(row, column, name)
        kept[name.lower()] = row
    return list(kept.values())


def _set_lists(judge: Judge, body: JudgeCreate | JudgeUpdate) -> None:
    """The judge's types and their certifications, each on its own: a list the
    request says nothing of is left alone."""
    if body.judge_types is not None:
        judge.type_rows = _rows(JudgeType, "judge_type", judge.type_rows, body.judge_types)
    if body.certifications is not None:
        judge.certification_rows = _rows(
            JudgeCertification, "certification", judge.certification_rows, body.certifications
        )


async def _set_cards(db: AsyncSession, judge: Judge, wanted: list[JudgeCardDetails] | None) -> None:
    """The details on the cards named. The cards themselves are `judge.associations`,
    flushed first so that each one has its row."""
    if not wanted:
        return
    await db.flush()
    rows = (await db.execute(select(JudgeAssociationCard).where(JudgeAssociationCard.judge_id == judge.id))).scalars().all()
    on_file = {row.association_id: row for row in rows}
    for card in wanted:
        row = on_file.get(card.association_id)
        if row is None:
            raise HTTPException(422, "Card details were sent for an association this judge is not carded with")
        for key, value in card.model_dump(exclude={"association_id"}).items():
            setattr(row, key, value.strip() or None if isinstance(value, str) else value)


#: What only a GaitDesk admin is sent of a judge.
ADMIN_ONLY = {"user_id": None, "user_email": None, "address": None, "postal_code": None}


def _identity_clause(first_name: str, last_name: str, email: str | None):
    """Same identity rule as the unique index in migration 085: name + email."""
    return (
        func.lower(Judge.first_name) == first_name.lower(),
        func.lower(Judge.last_name) == last_name.lower(),
        func.lower(func.coalesce(Judge.email, "")) == (email or "").lower(),
    )


@router.get("/", response_model=list[JudgeOut], dependencies=[Depends(require_admin_or_show_admin)])
async def list_judges(
    include_inactive: bool = Query(False),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Every judge on the registry, for the office to pick from, with the contact
    details on file for them: the registry is every office's to read, as the Trainer
    Registry is everybody's. Whether a judge has a login, the email they sign in
    with and their street address are an admin's (`ADMIN_ONLY`)."""
    query = (
        select(Judge)
        .options(selectinload(Judge.associations))
        .order_by(Judge.last_name, Judge.first_name)
    )
    if not include_inactive:
        query = query.where(Judge.is_active.is_(True))
    judges = (await db.execute(query)).scalars().all()
    if x_user_role == "ADMIN":
        return judges
    return [JudgeOut.model_validate(j).model_copy(update=ADMIN_ONLY) for j in judges]


def _word_clause(word: str):
    """The word is somewhere on the judge's record."""
    return or_(
        has_word(
            word,
            Judge.first_name,
            Judge.last_name,
            Judge.email,
            Judge.phone,
            Judge.phone2,
            Judge.address,
            Judge.city,
            Judge.state,
            Judge.postal_code,
            Judge.country,
        ),
        Judge.cards.any(has_word(word, JudgeAssociationCard.judge_number, JudgeAssociationCard.status)),
        Judge.type_rows.any(has_word(word, JudgeType.judge_type)),
        Judge.certification_rows.any(has_word(word, JudgeCertification.certification)),
        Judge.associations.any(has_word(word, Association.code, Association.name)),
        Judge.user.has(has_word(word, User.email)),
        *has_phone(word, Judge.phone),
        *has_phone(word, Judge.phone2),
    )


def _search_conditions(
    q: str = "",
    association_id: UUID | None = None,
    judge_type: str = "",
    state: str = "",
    status: str = "",
) -> list:
    """What each filter that was set asks of a judge. Every word of `q` has to
    match, in any order: "mitchels allen", "reining ohio"."""
    conditions = [_word_clause(word) for word in search_words(q)]
    if association_id:
        conditions.append(Judge.associations.any(Association.id == association_id))
    if judge_type.strip():
        conditions.append(Judge.type_rows.any(func.lower(JudgeType.judge_type) == judge_type.strip().lower()))
    if state.strip():
        conditions.append(func.lower(Judge.state) == state.strip().lower())
    if status:
        conditions.append(Judge.is_active.is_(status == "active"))
    return conditions


@router.get("/search", response_model=JudgeSearchOut, dependencies=[Depends(require_admin)])
async def search_judges(
    q: str = Query("", max_length=200),
    association_id: UUID | None = Query(None),
    judge_type: str = Query("", max_length=100),
    state: str = Query("", max_length=50),
    status: str = Query("", pattern="^(active|retired)?$"),
    limit: int = Query(50, ge=1, le=1000),
    db: AsyncSession = Depends(registry_db),
):
    """The Judge Registry page's search: retired judges too, active ones first.
    With nothing asked for it is the top of the whole list, never all of it."""
    conditions = _search_conditions(q, association_id, judge_type, state, status)
    total = (await db.execute(select(func.count()).select_from(Judge).where(*conditions))).scalar_one()
    judges = (
        await db.execute(
            select(Judge)
            .where(*conditions)
            .order_by(Judge.is_active.desc(), Judge.last_name, Judge.first_name, Judge.id)
            .limit(limit)
        )
    ).scalars().all()
    return {"total": total, "judges": judges}


@router.get("/search/options", response_model=JudgeSearchOptions, dependencies=[Depends(require_admin)])
async def judge_search_options(db: AsyncSession = Depends(get_db)):
    """The types and states on file, and how many judges."""
    total, active = (
        await db.execute(select(func.count(), func.count().filter(Judge.is_active.is_(True))).select_from(Judge))
    ).one()
    return {
        "total": total,
        "active": active,
        "judge_types": await spellings_on_file(JudgeType.judge_type, db),
        "states": await spellings_on_file(Judge.state, db),
    }


@router.post("/", response_model=JudgeOut, status_code=201, dependencies=[Depends(require_admin_or_show_admin)])
async def create_judge(
    body: JudgeCreate,
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    first = body.first_name.strip()
    last = body.last_name.strip()
    email = (body.email or "").strip() or None
    existing = await db.execute(select(Judge).where(*_identity_clause(first, last, email)))
    if existing.scalar_one_or_none():
        raise HTTPException(
            409,
            "That judge is already in the registry — pick them from the list instead.",
        )
    judge = Judge(
        first_name=first,
        last_name=last,
        email=email,
        phone=(body.phone or "").strip() or None,
        city=(body.city or "").strip() or None,
        state=(body.state or "").strip() or None,
        country=(body.country or "").strip() or None,
        phone2=(body.phone2 or "").strip() or None,
        address=(body.address or "").strip() or None,
        postal_code=(body.postal_code or "").strip() or None,
        created_by_user_id=safe_uuid(x_user_id),
    )
    judge.associations = await _load_associations(db, body.association_ids)
    _set_lists(judge, body)
    db.add(judge)
    await _set_cards(db, judge, body.cards)
    await db.commit()
    return await _fetch(db, judge.id)


@router.patch("/{judge_id}", response_model=JudgeOut, dependencies=[Depends(require_admin)])
async def update_judge(judge_id: UUID, body: JudgeUpdate, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(Judge).where(Judge.id == judge_id).options(selectinload(Judge.associations))
    )
    judge = result.scalar_one_or_none()
    if not judge:
        raise HTTPException(404, "Judge not found")

    data = body.model_dump(exclude_unset=True)
    association_ids = data.pop("association_ids", None)
    data.pop("judge_types", None)
    data.pop("certifications", None)
    data.pop("cards", None)
    for key, value in data.items():
        setattr(judge, key, value.strip() or None if isinstance(value, str) else value)
    if not judge.first_name or not judge.last_name:
        raise HTTPException(422, "First and last name are required")

    conflict = await db.execute(
        select(Judge).where(
            *_identity_clause(judge.first_name, judge.last_name, judge.email),
            Judge.id != judge_id,
        )
    )
    if conflict.scalar_one_or_none():
        raise HTTPException(409, "Another judge already has that name and email")

    if association_ids is not None:
        judge.associations = await _load_associations(db, association_ids)
    _set_lists(judge, body)
    await _set_cards(db, judge, body.cards)
    await db.commit()
    return await _fetch(db, judge_id)


@router.post(
    "/{judge_id}/user",
    response_model=JudgeOut,
    status_code=201,
    dependencies=[Depends(require_admin)],
)
async def create_judge_user(
    judge_id: UUID,
    body: JudgeUserCreate,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """Give a registry judge a login.

    Admin-only for the same reason `PATCH` is: the registry row is shared by
    every show that judge has ever worked, and an account attached to the wrong
    one is not a typo somebody notices.

    The name comes off the registry row, never off the request — the judge is
    already on file and this is an account *for that person*. Creating the user
    and linking it are one transaction, because the two halves apart are a
    login nobody can find and a registry row pointing at nothing.
    """
    result = await db.execute(
        select(Judge)
        .where(Judge.id == judge_id)
        .options(selectinload(Judge.associations), selectinload(Judge.user))
    )
    judge = result.scalar_one_or_none()
    if not judge:
        raise HTTPException(404, "Judge not found")
    if judge.user_id:
        raise HTTPException(409, "That judge already has an account.")

    email = ((body.email or judge.email) or "").strip().lower()
    if not email:
        raise HTTPException(
            422,
            "This judge has no email on file — add one to the registry, or supply one here.",
        )

    existing = await db.execute(select(User).where(func.lower(User.email) == email))
    if existing.scalar_one_or_none():
        # Deliberately not "link it anyway". An address already in use belongs
        # to somebody with a role of their own — a judge who also shows horses
        # holds an EXHIBITOR account — and quietly re-roling it would take away
        # what they signed up for. The admin decides.
        raise HTTPException(409, f"{email} already has an account.")

    user = User(
        email=email,
        first_name=judge.first_name,
        last_name=judge.last_name,
        full_name=f"{judge.first_name} {judge.last_name}".strip(),
        role="JUDGE",
        hashed_password=bcrypt.hashpw(body.password.encode(), bcrypt.gensalt()).decode(),
        is_approved=True,
    )
    db.add(user)
    await db.flush()
    judge.user_id = user.id
    await db.commit()
    background.add_task(
        send_welcome_email, user.email, user.first_name, user.role, set_up_by_staff=True
    )
    return await _fetch(db, judge_id)
