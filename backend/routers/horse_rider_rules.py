"""The show's Horses & Riders rules, as the setup step of that name reads and
writes them (migration 210). What each answer allows is
`backend/horse_rider_rules.py`'s; both entry doors hold exhibitors to it."""
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from class_numbers import class_label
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
    # Under each answer: one number for every division or event (`_count`),
    # or a different number for each (`_each`, `limits`) (migration 214). A
    # rule needs its numbers (`_missing_number`): no limit is answering "none".
    horses_per_rider_each: bool = False
    horses_per_rider_count: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    riders_per_horse_each: bool = False
    riders_per_horse_count: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    # Every number the office has typed, for every answer -- the step keeps the
    # ones it is not using, so switching back brings them back.
    limits: list[LimitIn] = Field(default_factory=list, max_length=5000)
    # A horse more than once in a class (migration 213): the box, and the
    # classes it applies to. The ticks are kept while the box is off. None
    # leaves the ticks as they are.
    horse_more_than_once: bool = False
    horse_more_than_once_classes: Optional[list[UUID]] = Field(default=None, max_length=5000)


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


async def _load(db: AsyncSession, show_id: UUID):
    show = await db.get(Show, show_id)
    if show is None:
        raise HTTPException(404, "Show not found")
    classes = (
        await db.execute(
            select(Class)
            .where(Class.show_id == show_id)
            .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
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
        "horses_per_rider_each": bool(rules.horses_per_rider_each) if rules else False,
        "horses_per_rider_count": rules.horses_per_rider_count if rules else None,
        "riders_per_horse_each": bool(rules.riders_per_horse_each) if rules else False,
        "riders_per_horse_count": rules.riders_per_horse_count if rules else None,
        "horse_more_than_once": bool(rules.horse_more_than_once) if rules else False,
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
        # Every class, in the schedule's order, for the box that lets a horse
        # into some of them more than once. Whether it counts toward high point
        # is there because that is what tells a fun class apart.
        "classes": [
            {
                "id": str(c.id),
                "label": class_label(c),
                "high_point_eligible": c.high_point_eligible,
                "horse_more_than_once": c.horse_more_than_once,
            }
            for c in classes
        ],
    }


# Per answer: `_rules_out`'s list of places, the one number's words, a number each's.
_PLACES = {
    "division": ("divisions", "all divisions", "each division"),
    "discipline": ("disciplines", "all event types/disciplines", "each event type/discipline"),
    "division_discipline": (
        "pairs",
        "all divisions and event types/disciplines",
        "each division and event type/discipline",
    ),
}
_NOUNS = {"horses_per_rider": "Horses per rider", "riders_per_horse": "Riders per horse"}


def _missing_number(body: HorseRiderRulesIn, out: dict) -> Optional[str]:
    """Why these rules cannot be saved for want of a number, or None. A rule
    other than "none" needs its one number, or -- a number for each -- one for
    every division, event or pair a class runs in (`_rules_out`'s lists); a
    show that wants no limit answers "none" (2026-12-06, on the user's
    instruction)."""
    for rule, noun in _NOUNS.items():
        mode = getattr(body, rule)
        if mode == NONE:
            continue
        key, all_of, each = _PLACES[mode]
        if not getattr(body, f"{rule}_each"):
            if getattr(body, f"{rule}_count") is None:
                return f"{noun}: enter a number for {all_of}, or choose No Rules."
            continue
        have = {
            (str(l.division_id) if l.division_id else None, str(l.discipline_id) if l.discipline_id else None)
            for l in body.limits
            if l.rule == rule
        }
        for place in out[key]:
            scope = (
                (place["id"], None)
                if key == "divisions"
                else (None, place["id"])
                if key == "disciplines"
                else (place["division_id"], place["discipline_id"])
            )
            if scope not in have:
                return f"{noun}: enter a number for {each}, or choose No Rules."
    return None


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
    """Answer the show's Horses & Riders rules, and replace its numbers and
    the classes a horse may be in more than once.

    Applies to entries made from now on. Entries the new rules would refuse
    stay, as an entry the office took stays: a rule is what an exhibitor is held
    to when entering, not a reason to scratch anybody.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show, classes, divisions, disciplines, rules, limits = await _load(db, show_id)

    class_ids = {c.id for c in classes}
    if body.horse_more_than_once_classes is not None and not set(body.horse_more_than_once_classes) <= class_ids:
        raise _refuse(422, "UNKNOWN_CLASS", "One of those classes is not on this show.")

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
    missing = _missing_number(body, _rules_out(show, classes, divisions, disciplines, rules, limits))
    if missing:
        raise _refuse(422, "MISSING_NUMBER", missing)

    if rules is None:
        rules = HorseRiderRules(show_id=show_id)
        db.add(rules)
    rules.horses_per_rider = body.horses_per_rider
    rules.riders_per_horse = body.riders_per_horse
    rules.horses_per_rider_each = body.horses_per_rider_each
    rules.horses_per_rider_count = body.horses_per_rider_count
    rules.riders_per_horse_each = body.riders_per_horse_each
    rules.riders_per_horse_count = body.riders_per_horse_count
    rules.horse_more_than_once = body.horse_more_than_once
    if body.horse_more_than_once_classes is not None:
        ticked = set(body.horse_more_than_once_classes)
        for cls in classes:
            cls.horse_more_than_once = cls.id in ticked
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
