"""An organization's Show Rules page (migration 225): the defaults every new
show of its starts from, in four tabs.

* **Divisions & Events** -- its own division list (with riders' ages) and
  event list (with a default score type).
* **Horses & Riders** -- the rules `routers/horse_rider_rules.py` keeps per
  show, with numbers keyed to the organization's own lists, and back numbers.
* **Entry Requirements** -- what an entry in each division needs (how a
  rider's age is counted against its ages among them), and the membership and
  registration-papers checks.
* **Judging & Results** -- places required before a class is posted, and
  whether ties must be broken.

How they reach a show is `company_show_rules.py`'s: copied, never read live.
Every rule left unset is off -- managed outside GaitDesk.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from company_show_rules import RULE_COLUMNS, blank_to_none, company_lists
from division_requirements import MAX_KIND_LENGTH
from database import get_db
from dependencies import require_admin_or_show_admin
from division_ages import valid_day
from division_names import division_key, division_label
from horse_rider_rules import BY_SHOW, MAX_COUNT, MIN_COUNT, NONE
from models import (
    CompanyClassConflictMember,
    CompanyClassConflictRule,
    CompanyDiscipline,
    CompanyDivision,
    CompanyHorseRiderLimit,
    CompanyHorseRiderRules,
    ShowCompanyShowDefaults,
    StandardDiscipline,
)
from routers.disciplines import _infer_score_type
from routers.horse_rider_rules import (
    _NOUNS,
    MAX_CONFLICTS,
    ConflictIn,
    LimitIn,
    Mode,
    conflict_members,
    conflict_out,
    conflict_problem,
)
from routers.my_company import _caller, _commit, _my_company, _name_of
from rider_status import allowed_statuses, normalize_statuses
from schemas import RiderStatus, ScoreType

router = APIRouter(
    prefix="/my-company",
    tags=["Show Rules"],
    dependencies=[Depends(require_admin_or_show_admin)],
)

MAX_LIST = 500
MAX_STATEMENT = 4000
RACE = "Somebody else saved these rules at the same moment. Try again."


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def age_rule_out(division) -> dict:
    """How a division counts a rider's age, and which rider statuses it lets in
    (`rider_status`: None for every one), as both Entry Requirements tabs send
    them."""
    return {
        "age_as_of": division.age_as_of,
        "age_date_month": division.age_date_month,
        "age_date_day": division.age_date_day,
        "age_date_year_before": bool(division.age_date_year_before),
        "rider_statuses": list(allowed_statuses(division) or ()) or None,
    }


def set_age_rule(division, item) -> None:
    """Write what a save says of how a division counts a rider's age, and of
    the rider statuses it lets in; a part left out keeps the division's own."""
    if "rider_statuses" in item.model_fields_set:
        division.rider_statuses = item.rider_statuses
    if item.age_as_of is not None:
        division.age_as_of = item.age_as_of
    if item.age_date_month is not None:
        division.age_date_month = item.age_date_month
        division.age_date_day = item.age_date_day
    if item.age_date_year_before is not None:
        division.age_date_year_before = item.age_date_year_before


# ── Bodies ──────────────────────────────────────────────────────────────────


class ListDivisionIn(BaseModel):
    # None: a division new to the list.
    id: Optional[UUID] = None
    name: str = Field(min_length=1, max_length=200)
    age_min: Optional[int] = Field(default=None, ge=1, le=120)
    age_max: Optional[int] = Field(default=None, ge=1, le=120)

    @field_validator("name")
    @classmethod
    def tidy(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            raise ValueError("A division needs a name.")
        return value

    @model_validator(mode="after")
    def ages_in_order(self):
        if self.age_min is not None and self.age_max is not None and self.age_min > self.age_max:
            raise ValueError(f"{self.name}: the youngest age is older than the oldest.")
        return self


class ListDisciplineIn(BaseModel):
    id: Optional[UUID] = None
    name: str = Field(min_length=1, max_length=200)
    # None: an event already on the list keeps its own; a new one takes the
    # standard list's, or a guess from its name -- as a show's own events do
    # (`routers.disciplines.bulk_create_disciplines`).
    default_score_type: Optional[ScoreType] = None

    @field_validator("name")
    @classmethod
    def tidy(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            raise ValueError("An event needs a name.")
        return value


class ListsIn(BaseModel):
    """The whole of both lists, in order. A row left out is removed, and with it
    every Horses & Riders number set for it."""
    divisions: list[ListDivisionIn] = Field(default_factory=list, max_length=MAX_LIST)
    disciplines: list[ListDisciplineIn] = Field(default_factory=list, max_length=MAX_LIST)


class CompanyLimitIn(LimitIn):
    """A number keyed to the organization's own division and event ids."""


class HorsesRidersIn(BaseModel):
    back_number_per: Literal["exhibitor", "horse", "pair"] = "exhibitor"
    horses_per_rider: Mode = NONE
    riders_per_horse: Mode = NONE
    horses_per_rider_each: bool = False
    horses_per_rider_count: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    riders_per_horse_each: bool = False
    riders_per_horse_count: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    limits: list[CompanyLimitIn] = Field(default_factory=list, max_length=5000)
    # Only the box: which classes it applies to is each show's own.
    horse_more_than_once: bool = False
    # The most classes one horse goes in, and the classes that conflict, keyed
    # to the organization's own lists (migration 228). None keeps the
    # organization's conflicts as they are.
    classes_per_horse_day: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    classes_per_horse_show: Optional[int] = Field(default=None, ge=MIN_COUNT, le=MAX_COUNT)
    conflicts: Optional[list[ConflictIn]] = Field(default=None, max_length=MAX_CONFLICTS)


#: How a division counts a rider's age against its ages -- `division_ages.py`.
AgeBasis = Literal["date", "calendar_year", "show_day"]


class DivisionRequirementsIn(BaseModel):
    id: UUID
    # How a rider's age is counted, and the date for `date`: a month and day,
    # in the show's year or the year before it. Each None keeps the division's
    # own -- the page asks only where ages are set.
    age_as_of: Optional[AgeBasis] = None
    age_date_month: Optional[int] = Field(default=None, ge=1, le=12)
    age_date_day: Optional[int] = Field(default=None, ge=1, le=31)
    age_date_year_before: Optional[bool] = None
    requires_relationship_to_owner: bool = False
    attestation_text: Optional[str] = Field(default=None, max_length=MAX_STATEMENT)
    required_card: Optional[str] = Field(default=None, max_length=MAX_KIND_LENGTH)
    # The rider statuses that may enter (`rider_status`): all three, or null,
    # for every one. Left out, the division keeps its own -- a page from before
    # migration 229 sends none. An empty list is refused.
    rider_statuses: Optional[list[RiderStatus]] = Field(default=None, max_length=3)

    @field_validator("attestation_text", "required_card")
    @classmethod
    def blank(cls, value):
        return blank_to_none(value)

    @field_validator("rider_statuses")
    @classmethod
    def _statuses(cls, value):
        return normalize_statuses(value)

    @model_validator(mode="after")
    def _a_real_day(self):
        if (self.age_date_month is None) != (self.age_date_day is None):
            raise ValueError("An age date needs both its month and its day.")
        if self.age_date_month is not None and not valid_day(self.age_date_month, self.age_date_day):
            raise ValueError("That age date is not a day of the year.")
        return self


class EntryRequirementsIn(BaseModel):
    requires_membership_card_check: bool = True
    requires_registration_papers_check: bool = True
    # Every division whose requirements change; one not named keeps its own.
    divisions: list[DivisionRequirementsIn] = Field(default_factory=list, max_length=MAX_LIST)


class JudgingIn(BaseModel):
    # None: off -- a class may be posted with however many places the judge gave.
    places_required: Optional[int] = Field(default=None, ge=1, le=20)
    ties_must_be_broken: bool = False


# ── The page ────────────────────────────────────────────────────────────────


async def _defaults_row(db: AsyncSession, company_id: UUID, *, create: bool) -> Optional[ShowCompanyShowDefaults]:
    row = await db.get(ShowCompanyShowDefaults, company_id)
    if row is None and create:
        row = ShowCompanyShowDefaults(company_id=company_id)
        db.add(row)
    return row


async def _page(db: AsyncSession, company_id: UUID) -> dict:
    """All four tabs at once: what every PUT answers with too."""
    divisions, disciplines = await company_lists(db, company_id)
    rules = await db.get(CompanyHorseRiderRules, company_id, populate_existing=True)
    limits = (
        await db.execute(
            select(CompanyHorseRiderLimit)
            .where(CompanyHorseRiderLimit.company_id == company_id)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    defaults = await db.get(ShowCompanyShowDefaults, company_id, populate_existing=True)
    conflicts = (
        await db.execute(
            select(CompanyClassConflictRule)
            .where(CompanyClassConflictRule.company_id == company_id)
            .order_by(CompanyClassConflictRule.sort_order, CompanyClassConflictRule.created_at)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()

    def label(d):
        return division_label(d.name, d.age_min, d.age_max)

    return {
        "divisions": [
            {
                "id": str(d.id),
                "name": d.name,
                "label": label(d),
                "age_min": d.age_min,
                "age_max": d.age_max,
                **age_rule_out(d),
                "requires_relationship_to_owner": bool(d.requires_relationship_to_owner),
                "attestation_text": d.attestation_text,
                "required_card": d.required_card,
            }
            for d in divisions
        ],
        "disciplines": [
            {"id": str(d.id), "name": d.name, "default_score_type": d.default_score_type}
            for d in disciplines
        ],
        "horses_riders": {
            "answered": rules is not None,
            "back_number_per": defaults.back_number_per if defaults else "exhibitor",
            "horses_per_rider": rules.horses_per_rider if rules else NONE,
            "riders_per_horse": rules.riders_per_horse if rules else NONE,
            "horses_per_rider_each": bool(rules.horses_per_rider_each) if rules else False,
            "horses_per_rider_count": rules.horses_per_rider_count if rules else None,
            "riders_per_horse_each": bool(rules.riders_per_horse_each) if rules else False,
            "riders_per_horse_count": rules.riders_per_horse_count if rules else None,
            "horse_more_than_once": bool(rules.horse_more_than_once) if rules else False,
            "classes_per_horse_day": rules.classes_per_horse_day if rules else None,
            "classes_per_horse_show": rules.classes_per_horse_show if rules else None,
            "conflicts": [conflict_out(c, "company_division_id", "company_discipline_id") for c in conflicts],
            "limits": [
                {
                    "rule": l.rule,
                    "division_id": str(l.company_division_id) if l.company_division_id else None,
                    "discipline_id": str(l.company_discipline_id) if l.company_discipline_id else None,
                    "max_count": l.max_count,
                }
                for l in limits
            ],
        },
        "entry_requirements": {
            # Both on until the organization says (the check-in default of
            # migration 217, and what a show gets with no defaults saved).
            "requires_membership_card_check": bool(defaults.requires_membership_card_check) if defaults else True,
            "requires_registration_papers_check": bool(defaults.requires_registration_papers_check) if defaults else True,
        },
        "judging": {
            "places_required": defaults.places_required if defaults else None,
            "ties_must_be_broken": bool(defaults.ties_must_be_broken) if defaults else False,
        },
        "updated_at": defaults.updated_at.isoformat() if defaults and defaults.updated_at else None,
        "updated_by_name": await _name_of(db, defaults.updated_by_user_id) if defaults else None,
    }


async def _mine(company_id: UUID, x_user_id: str, x_user_role: str, db: AsyncSession) -> UUID:
    caller = _caller(x_user_id, x_user_role)
    await _my_company(company_id, caller, db)
    return caller


def _stamp(row: ShowCompanyShowDefaults, caller: UUID) -> None:
    row.updated_by_user_id = caller
    row.updated_at = datetime.now(timezone.utc)


@router.get("/{company_id}/show-rules")
async def get_show_rules(
    company_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The organization's Show Rules: what every new show of its starts from."""
    await _mine(company_id, x_user_id, x_user_role, db)
    return await _page(db, company_id)


@router.put("/{company_id}/show-rules/lists")
async def put_lists(
    company_id: UUID,
    body: ListsIn,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Replace the organization's division and event lists. Rows keep their ids
    by `id`, so a renamed division keeps its rules; a row left out is removed
    with its numbers. Changes no show that exists."""
    await _mine(company_id, x_user_id, x_user_role, db)
    divisions, disciplines = await company_lists(db, company_id)

    for kind, rows, sent in (("division", divisions, body.divisions), ("event", disciplines, body.disciplines)):
        known = {r.id for r in rows}
        names: set[str] = set()
        for item in sent:
            if item.id is not None and item.id not in known:
                raise _refuse(422, "UNKNOWN_ROW", f"That {kind} is not on this organization's list. Reload the page.")
            key = division_key(item.name)
            if key in names:
                raise _refuse(422, "DUPLICATE_NAME", f"Two {kind}s are named {item.name}.")
            names.add(key)

    async def replace(model, rows, sent, fields):
        by_id = {r.id: r for r in rows}
        keep = {item.id for item in sent if item.id is not None}
        gone = [r.id for r in rows if r.id not in keep]
        if gone:
            await db.execute(delete(model).where(model.id.in_(gone)))
        # Clear the names first: a swap of two names would otherwise trip the
        # unique index halfway.
        for item in sent:
            if item.id is not None:
                by_id[item.id].name = f"~{item.id}"
        await db.flush()
        for order, item in enumerate(sent, start=1):
            row = by_id.get(item.id) if item.id is not None else None
            if row is None:
                row = model(company_id=company_id)
                db.add(row)
            row.sort_order = order * 10
            for field in fields:
                setattr(row, field, getattr(item, field))

    await _fill_score_types(db, disciplines, body.disciplines)
    await replace(CompanyDivision, divisions, body.divisions, ("name", "age_min", "age_max"))
    await replace(CompanyDiscipline, disciplines, body.disciplines, ("name", "default_score_type"))
    await _commit(db, RACE)
    return await _page(db, company_id)


async def _fill_score_types(db: AsyncSession, rows, sent: list[ListDisciplineIn]) -> None:
    """Give every event sent without a score type one: its own, if it is on the
    list already, else the standard list's for that name, else a guess."""
    held = {r.id: r.default_score_type for r in rows}
    unknown = [item.name for item in sent if item.default_score_type is None and item.id is None]
    standard: dict[str, str] = {}
    if unknown:
        standard = {
            name.lower(): score
            for name, score in (
                await db.execute(
                    select(StandardDiscipline.name, StandardDiscipline.default_score_type).where(
                        func.lower(StandardDiscipline.name).in_([n.lower() for n in unknown])
                    )
                )
            ).all()
        }
    for item in sent:
        if item.default_score_type is not None:
            continue
        if item.id is not None and held.get(item.id):
            item.default_score_type = held[item.id]
        else:
            item.default_score_type = standard.get(item.name.lower()) or _infer_score_type(item.name)


def _missing_number(body: HorsesRidersIn, division_ids: list[UUID], discipline_ids: list[UUID]) -> Optional[str]:
    """As the show's step asks (`routers.horse_rider_rules._missing_number`): a
    rule needs its one number, or a number for every division or every event on
    the organization's lists. Per event within a division, a pair left blank has
    no limit -- the organization's lists don't say which events run in which
    divisions, so each show's step asks for those it has."""
    for rule, noun in _NOUNS.items():
        mode = getattr(body, rule)
        if mode == NONE:
            continue
        if mode == BY_SHOW or not getattr(body, f"{rule}_each"):
            if getattr(body, f"{rule}_count") is None:
                return f"{noun}: enter a number, or choose No Rules."
            continue
        have = {(l.division_id, l.discipline_id) for l in body.limits if l.rule == rule}
        if mode == "division" and any((d, None) not in have for d in division_ids):
            return f"{noun}: enter a number for each division, or choose No Rules."
        if mode == "discipline" and any((None, d) not in have for d in discipline_ids):
            return f"{noun}: enter a number for each event type/discipline, or choose No Rules."
        if mode == "division_discipline" and not have:
            return f"{noun}: enter a number for at least one division and event type/discipline, or choose No Rules."
    return None


@router.put("/{company_id}/show-rules/horses-riders")
async def put_horses_riders(
    company_id: UUID,
    body: HorsesRidersIn,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Set the Horses & Riders rules and back numbers every new show starts with."""
    caller = await _mine(company_id, x_user_id, x_user_role, db)
    divisions, disciplines = await company_lists(db, company_id)
    division_ids = [d.id for d in divisions]
    discipline_ids = [d.id for d in disciplines]

    seen: set = set()
    for limit in body.limits:
        if limit.division_id is None and limit.discipline_id is None:
            raise _refuse(422, "LIMIT_WITHOUT_SCOPE", "Each number needs a division, an event, or both.")
        if (limit.division_id and limit.division_id not in division_ids) or (
            limit.discipline_id and limit.discipline_id not in discipline_ids
        ):
            raise _refuse(422, "UNKNOWN_SCOPE", "One of those divisions or events is not on this organization's lists.")
        key = (limit.rule, limit.division_id, limit.discipline_id)
        if key in seen:
            raise _refuse(422, "DUPLICATE_LIMIT", "The same division or event has two numbers.")
        seen.add(key)
    missing = _missing_number(body, division_ids, discipline_ids)
    if missing:
        raise _refuse(422, "MISSING_NUMBER", missing)
    if body.conflicts is not None:
        problem = conflict_problem(body.conflicts, set(division_ids), set(discipline_ids), "this organization's lists")
        if problem:
            raise _refuse(422, *problem)

    rules = await db.get(CompanyHorseRiderRules, company_id)
    if rules is None:
        rules = CompanyHorseRiderRules(company_id=company_id)
        db.add(rules)
    for column in RULE_COLUMNS:
        setattr(rules, column, getattr(body, column))
    if body.conflicts is not None:
        await db.execute(delete(CompanyClassConflictRule).where(CompanyClassConflictRule.company_id == company_id))
        for order, c in enumerate(body.conflicts):
            db.add(CompanyClassConflictRule(
                company_id=company_id,
                applies_to=c.applies_to,
                b_every_other=c.b_every_other,
                sort_order=order,
                members=[
                    CompanyClassConflictMember(
                        side=side, company_division_id=division, company_discipline_id=discipline
                    )
                    for side, division, discipline in conflict_members(c)
                ],
            ))
    await db.execute(delete(CompanyHorseRiderLimit).where(CompanyHorseRiderLimit.company_id == company_id))
    for limit in body.limits:
        db.add(CompanyHorseRiderLimit(
            company_id=company_id,
            rule=limit.rule,
            company_division_id=limit.division_id,
            company_discipline_id=limit.discipline_id,
            max_count=limit.max_count,
        ))
    defaults = await _defaults_row(db, company_id, create=True)
    defaults.back_number_per = body.back_number_per
    _stamp(defaults, caller)
    await _commit(db, RACE)
    return await _page(db, company_id)


@router.put("/{company_id}/show-rules/entry-requirements")
async def put_entry_requirements(
    company_id: UUID,
    body: EntryRequirementsIn,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Set what an entry in each of the organization's divisions needs, and the
    membership and registration-papers checks."""
    caller = await _mine(company_id, x_user_id, x_user_role, db)
    divisions, _ = await company_lists(db, company_id)
    by_id = {d.id: d for d in divisions}
    for item in body.divisions:
        division = by_id.get(item.id)
        if division is None:
            raise _refuse(422, "UNKNOWN_ROW", "That division is not on this organization's list. Reload the page.")
        set_age_rule(division, item)
        division.requires_relationship_to_owner = item.requires_relationship_to_owner
        division.attestation_text = item.attestation_text
        division.required_card = item.required_card
    defaults = await _defaults_row(db, company_id, create=True)
    defaults.requires_membership_card_check = body.requires_membership_card_check
    defaults.requires_registration_papers_check = body.requires_registration_papers_check
    _stamp(defaults, caller)
    await _commit(db, RACE)
    return await _page(db, company_id)


@router.put("/{company_id}/show-rules/judging")
async def put_judging(
    company_id: UUID,
    body: JudgingIn,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Set how every new show's classes are judged and posted."""
    caller = await _mine(company_id, x_user_id, x_user_role, db)
    defaults = await _defaults_row(db, company_id, create=True)
    defaults.places_required = body.places_required
    defaults.ties_must_be_broken = body.ties_must_be_broken
    _stamp(defaults, caller)
    await _commit(db, RACE)
    return await _page(db, company_id)
