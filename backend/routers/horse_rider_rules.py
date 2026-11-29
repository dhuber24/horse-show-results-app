"""The show's Horses & Riders rules, as the setup step of that name reads and
writes them (migration 210). What each answer allows is
`backend/horse_rider_rules.py`'s; both entry doors hold exhibitors to it."""
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import require_admin_or_show_admin
from division_names import division_label
from horse_rider_rules import MAX_COUNT, MIN_COUNT, NONE, UNASSIGNED
from models import Class, Discipline, Division, HorseRiderLimit, HorseRiderRules, Show
from routers.shows import _assert_show_access
from teams import is_team_class

router = APIRouter(tags=["Horses & Riders"])

Mode = Literal["none", "division", "discipline", "division_discipline"]


class LimitIn(BaseModel):
    rule: Literal["horses_per_rider", "riders_per_horse"]
    division_id: Optional[UUID] = None
    discipline_id: Optional[UUID] = None
    max_count: int = Field(ge=MIN_COUNT, le=MAX_COUNT)


class HorseRiderRulesIn(BaseModel):
    horses_per_rider: Mode = NONE
    riders_per_horse: Mode = NONE
    # Every number the office has typed, for every answer -- the step keeps the
    # ones it is not using, so switching back brings them back. A division or
    # event left out has no limit.
    limits: list[LimitIn] = Field(default_factory=list, max_length=5000)


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


async def _load(db: AsyncSession, show_id: UUID):
    show = await db.get(Show, show_id)
    if show is None:
        raise HTTPException(404, "Show not found")
    classes = (await db.execute(select(Class).where(Class.show_id == show_id))).scalars().all()
    divisions = (
        await db.execute(
            select(Division)
            .where(Division.show_id == show_id)
            .order_by(Division.sort_order.nullslast(), Division.name)
        )
    ).scalars().all()
    disciplines = (
        await db.execute(
            select(Discipline)
            .where(Discipline.show_id == show_id)
            .order_by(Discipline.sort_order.nullslast(), Discipline.name)
        )
    ).scalars().all()
    rules = await db.get(HorseRiderRules, show_id, populate_existing=True)
    limits = (
        await db.execute(
            select(HorseRiderLimit)
            .where(HorseRiderLimit.show_id == show_id)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    return show, list(classes), list(divisions), list(disciplines), rules, list(limits)


def _rules_out(show, classes, divisions, disciplines, rules, limits) -> dict:
    """The step's view: the two answers, the numbers, and the divisions,
    events and event-within-division pairs a class runs in -- the only places a
    number can be set. Team classes are counted under their own rules, and
    "Unassigned" is no division or event."""
    division_by_id = {d.id: d for d in divisions if d.name != UNASSIGNED}
    discipline_by_id = {d.id: d for d in disciplines if d.name != UNASSIGNED}
    per_division: dict = {}
    per_discipline: dict = {}
    per_pair: dict = {}
    for cls in classes:
        if is_team_class(cls):
            continue
        division = cls.division_id if cls.division_id in division_by_id else None
        discipline = cls.discipline_id if cls.discipline_id in discipline_by_id else None
        if division:
            per_division[division] = per_division.get(division, 0) + 1
        if discipline:
            per_discipline[discipline] = per_discipline.get(discipline, 0) + 1
        if division and discipline:
            per_pair[(division, discipline)] = per_pair.get((division, discipline), 0) + 1

    def label(d):
        return division_label(d.name, d.age_min, d.age_max)

    return {
        "answered": rules is not None,
        "horses_per_rider": rules.horses_per_rider if rules else NONE,
        "riders_per_horse": rules.riders_per_horse if rules else NONE,
        "limits": [
            {
                "rule": l.rule,
                "division_id": str(l.division_id) if l.division_id else None,
                "discipline_id": str(l.discipline_id) if l.discipline_id else None,
                "max_count": l.max_count,
            }
            for l in limits
        ],
        "divisions": [
            {"id": str(d.id), "name": d.name, "label": label(d), "class_count": per_division[d.id]}
            for d in divisions
            if d.id in per_division
        ],
        "disciplines": [
            {"id": str(d.id), "name": d.name, "class_count": per_discipline[d.id]}
            for d in disciplines
            if d.id in per_discipline
        ],
        # In the disciplines' order, then the divisions': how the step lists them.
        "pairs": [
            {"division_id": str(division.id), "discipline_id": str(discipline.id), "class_count": per_pair[(division.id, discipline.id)]}
            for discipline in disciplines
            for division in divisions
            if (division.id, discipline.id) in per_pair
        ],
    }


@router.get("/shows/{show_id}/horse-rider-rules", dependencies=[Depends(require_admin_or_show_admin)])
async def get_horse_rider_rules(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The show's Horses & Riders rules and where a number can be set."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    return _rules_out(*await _load(db, show_id))


@router.put("/shows/{show_id}/horse-rider-rules", dependencies=[Depends(require_admin_or_show_admin)])
async def put_horse_rider_rules(
    show_id: UUID,
    body: HorseRiderRulesIn,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Answer the show's Horses & Riders rules, and replace its numbers.

    Applies to entries made from now on. Entries the new rules would refuse
    stay, as an entry the office took stays: a rule is what an exhibitor is held
    to when entering, not a reason to scratch anybody.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show, classes, divisions, disciplines, rules, limits = await _load(db, show_id)

    division_ids = {d.id for d in divisions}
    discipline_ids = {d.id for d in disciplines}
    seen: set = set()
    for limit in body.limits:
        if limit.division_id is None and limit.discipline_id is None:
            raise _refuse(422, "LIMIT_WITHOUT_SCOPE", "Each number needs a division, an event, or both.")
        if (limit.division_id and limit.division_id not in division_ids) or (
            limit.discipline_id and limit.discipline_id not in discipline_ids
        ):
            raise _refuse(422, "UNKNOWN_SCOPE", "One of those divisions or events is not on this show.")
        key = (limit.rule, limit.division_id, limit.discipline_id)
        if key in seen:
            raise _refuse(422, "DUPLICATE_LIMIT", "The same division or event has two numbers.")
        seen.add(key)

    if rules is None:
        rules = HorseRiderRules(show_id=show_id)
        db.add(rules)
    rules.horses_per_rider = body.horses_per_rider
    rules.riders_per_horse = body.riders_per_horse
    await db.execute(delete(HorseRiderLimit).where(HorseRiderLimit.show_id == show_id))
    for limit in body.limits:
        db.add(
            HorseRiderLimit(
                show_id=show_id,
                rule=limit.rule,
                division_id=limit.division_id,
                discipline_id=limit.discipline_id,
                max_count=limit.max_count,
            )
        )
    await db.commit()
    return _rules_out(*await _load(db, show_id))
