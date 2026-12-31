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
from horse_rider_rules import BY_SHOW, MAX_COUNT, MIN_COUNT, NONE
from models import (
    Class,
    ClassConflictMember,
    ClassConflictRule,
    Discipline,
    Division,
    HorseRiderLimit,
    HorseRiderRules,
    Show,
)
from routers.shows import _assert_show_access
from teams import is_team_class
from whose import is_unassigned

router = APIRouter(tags=["Horses & Riders"])

Mode = Literal["none", "division", "discipline", "division_discipline", "show"]
AppliesTo = Literal["rider", "horse", "pair"]

#: The most class conflicts one show or organization keeps.
MAX_CONFLICTS = 50


class ConflictIn(BaseModel):
    """Classes that conflict (migration 228): not both group A and group B,
    for the same rider, horse, or rider on the same horse. Each group is
    divisions and events; `b_every_other` makes group B every class not in A."""

    applies_to: AppliesTo = "rider"
    a_division_ids: list[UUID] = Field(default_factory=list, max_length=500)
    a_discipline_ids: list[UUID] = Field(default_factory=list, max_length=500)
    b_every_other: bool = False
    b_division_ids: list[UUID] = Field(default_factory=list, max_length=500)
    b_discipline_ids: list[UUID] = Field(default_factory=list, max_length=500)


def conflict_problem(conflicts: list[ConflictIn], division_ids: set, discipline_ids: set, where: str) -> Optional[tuple[str, str]]:
    """Why these conflicts cannot be saved -- (code, message) -- or None."""
    for number, c in enumerate(conflicts, start=1):
        a = set(c.a_division_ids) | set(c.a_discipline_ids)
        b = set() if c.b_every_other else set(c.b_division_ids) | set(c.b_discipline_ids)
        if not a:
            return "CONFLICT_GROUP_EMPTY", f"Classes that conflict, rule {number}: choose a division or event for the first group."
        if not c.b_every_other and not b:
            return (
                "CONFLICT_GROUP_EMPTY",
                f"Classes that conflict, rule {number}: choose a division or event for the second group, or every other class.",
            )
        if a & b:
            return (
                "CONFLICT_GROUP_OVERLAP",
                f"Classes that conflict, rule {number}: a division or event can't be in both groups.",
            )
        divisions = set(c.a_division_ids) | (set() if c.b_every_other else set(c.b_division_ids))
        disciplines = set(c.a_discipline_ids) | (set() if c.b_every_other else set(c.b_discipline_ids))
        if not divisions <= division_ids or not disciplines <= discipline_ids:
            return "UNKNOWN_SCOPE", f"One of those divisions or events is not on {where}."
    return None


def conflict_out(rule, division_key: str = "division_id", discipline_key: str = "discipline_id") -> dict:
    """A conflict as both Horses & Riders tabs send it."""
    def ids(side: str, key: str) -> list[str]:
        return sorted(str(getattr(m, key)) for m in rule.members if m.side == side and getattr(m, key) is not None)

    return {
        "applies_to": rule.applies_to,
        "a_division_ids": ids("a", division_key),
        "a_discipline_ids": ids("a", discipline_key),
        "b_every_other": bool(rule.b_every_other),
        "b_division_ids": [] if rule.b_every_other else ids("b", division_key),
        "b_discipline_ids": [] if rule.b_every_other else ids("b", discipline_key),
    }


def conflict_members(c: ConflictIn) -> list[tuple[str, Optional[UUID], Optional[UUID]]]:
    """(side, division_id, discipline_id) for each member of a conflict, each once."""
    out: list = []
    seen: set = set()
    sides = [("a", c.a_division_ids, c.a_discipline_ids)]
    if not c.b_every_other:
        sides.append(("b", c.b_division_ids, c.b_discipline_ids))
    for side, divisions, disciplines in sides:
        for d in divisions:
            if (side, d, None) not in seen:
                seen.add((side, d, None))
                out.append((side, d, None))
        for d in disciplines:
            if (side, None, d) not in seen:
                seen.add((side, None, d))
                out.append((side, None, d))
    return out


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
    # The most classes one horse goes in (migration 228): None, no limit.
    classes_per_horse_day: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    classes_per_horse_show: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    # Classes that conflict (migration 228), the whole list. None leaves the
    # show's as they are.
    conflicts: Optional[list[ConflictIn]] = Field(default=None, max_length=MAX_CONFLICTS)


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
    conflicts = (
        await db.execute(
            select(ClassConflictRule)
            .where(ClassConflictRule.show_id == show_id)
            .order_by(ClassConflictRule.sort_order, ClassConflictRule.created_at)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    return show, list(classes), list(divisions), list(disciplines), rules, list(limits), list(conflicts)


def answers_out(rules, limits, conflicts=()) -> dict:
    """The answers alone, a show's or its organization's in the show's own divisions and
    events; No Rules where there are none."""
    return {
        "horses_per_rider": rules.horses_per_rider if rules else NONE,
        "riders_per_horse": rules.riders_per_horse if rules else NONE,
        "horses_per_rider_each": bool(rules.horses_per_rider_each) if rules else False,
        "horses_per_rider_count": rules.horses_per_rider_count if rules else None,
        "riders_per_horse_each": bool(rules.riders_per_horse_each) if rules else False,
        "riders_per_horse_count": rules.riders_per_horse_count if rules else None,
        "horse_more_than_once": bool(rules.horse_more_than_once) if rules else False,
        "classes_per_horse_day": rules.classes_per_horse_day if rules else None,
        "classes_per_horse_show": rules.classes_per_horse_show if rules else None,
        "conflicts": [conflict_out(c) for c in conflicts],
        "limits": [
            {
                "rule": l.rule,
                "division_id": str(l.division_id) if l.division_id else None,
                "discipline_id": str(l.discipline_id) if l.discipline_id else None,
                "max_count": l.max_count,
            }
            for l in limits
        ],
    }


def _rules_out(show, classes, divisions, disciplines, rules, limits, conflicts=()) -> dict:
    """The step's view: the two answers, the numbers, and the divisions,
    events and event-within-division pairs a class runs in -- the only places a
    number can be set. Team classes are counted under their own rules, and
    "Unassigned" is no division or event."""
    division_by_id = {d.id: d for d in divisions if not is_unassigned(d.name)}
    discipline_by_id = {d.id: d for d in disciplines if not is_unassigned(d.name)}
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
        **answers_out(rules, limits, conflicts),
        # Every division and event the conflicts may name, classes or not.
        "all_divisions": [
            {"id": str(d.id), "name": d.name, "label": label(d)} for d in divisions if not is_unassigned(d.name)
        ],
        "all_disciplines": [{"id": str(d.id), "name": d.name} for d in disciplines if not is_unassigned(d.name)],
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
        if mode == BY_SHOW:
            if getattr(body, f"{rule}_count") is None:
                return f"{noun}: enter a number for the whole show, or choose No Rules."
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
    show, classes, divisions, disciplines, rules, limits, conflicts = await _load(db, show_id)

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
    if body.conflicts is not None:
        problem = conflict_problem(
            body.conflicts,
            {d.id for d in divisions if not is_unassigned(d.name)},
            {d.id for d in disciplines if not is_unassigned(d.name)},
            "this show",
        )
        if problem:
            raise _refuse(422, *problem)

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
    rules.classes_per_horse_day = body.classes_per_horse_day
    rules.classes_per_horse_show = body.classes_per_horse_show
    if body.conflicts is not None:
        await db.execute(delete(ClassConflictRule).where(ClassConflictRule.show_id == show_id))
        for order, c in enumerate(body.conflicts):
            db.add(
                ClassConflictRule(
                    show_id=show_id,
                    applies_to=c.applies_to,
                    b_every_other=c.b_every_other,
                    sort_order=order,
                    members=[
                        ClassConflictMember(side=side, division_id=division, discipline_id=discipline)
                        for side, division, discipline in conflict_members(c)
                    ],
                )
            )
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
