"""An organization's Show Rules page (migration 225): the defaults every new
show of its starts from, in four tabs.

* **Divisions & Events** -- its own division list (with riders' ages), event
  list (with a default score type) and class list (migration 248). A class added
  brings its division and event; adding one of those creates no class
  (`company_classes.py`). Names and classes are offered off the lists of the
  associations whose shows it puts on (`company_associations.py`), and no other's.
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

from association_names import NameWithAges
from company_associations import associations_of
from company_classes import (
    MAX_CLASSES,
    OrganizationLists,
    beside_their_event,
    catalogs_of,
    codes_still_listed,
    company_classes,
    name_key,
    number_list,
    offered_classes,
    places_for,
    rename_built_classes,
)
from company_show_rules import RULE_COLUMNS, blank_to_none, company_lists
from database import get_db
from dependencies import require_admin_or_show_admin
from division_ages import valid_day
from division_names import division_key, division_label
from horse_rider_rules import BY_SHOW, MAX_COUNT, MIN_COUNT, NONE
from models import (
    CompanyClass,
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
from schemas import ScoreType
from whose import codes_of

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
    """How a division counts a rider's age, as both Entry Requirements tabs send it."""
    return {
        "age_as_of": division.age_as_of,
        "age_date_month": division.age_date_month,
        "age_date_day": division.age_date_day,
        "age_date_year_before": bool(division.age_date_year_before),
    }


def set_age_rule(division, item) -> None:
    """Write what a save says of how a division counts a rider's age; a part
    left out keeps the division's own."""
    if item.age_as_of is not None:
        division.age_as_of = item.age_as_of
    if item.age_date_month is not None:
        division.age_date_month = item.age_date_month
        division.age_date_day = item.age_date_day
    if item.age_date_year_before is not None:
        division.age_date_year_before = item.age_date_year_before


# ── Bodies ──────────────────────────────────────────────────────────────────


#: Whose a row new to the organization's lists is, by code: one whose shows it puts on.
#: Left out, it is the organization's own, for open classes. Not read for a row it has.
WHOSE = Field(default=None, max_length=50)

#: How a division counts a rider's age against its ages -- `division_ages.py`.
AgeBasis = Literal["date", "calendar_year", "show_day"]


class ListDivisionIn(BaseModel):
    # None: a division new to the list.
    id: Optional[UUID] = None
    association: Optional[str] = WHOSE
    name: str = Field(min_length=1, max_length=200)
    age_min: Optional[int] = Field(default=None, ge=1, le=120)
    age_max: Optional[int] = Field(default=None, ge=1, le=120)
    # How a new one counts those ages, as the association it came from does. Not
    # read for one on the list already: Entry Requirements changes that.
    age_as_of: Optional[AgeBasis] = None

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
    association: Optional[str] = WHOSE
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


class ClassItemIn(BaseModel):
    """One class on the organization's list: one it has (`id`, with a new name
    or none to keep its own), one off an association's list (`catalog_id`, whose
    name, code, division and event are read off that list), or one typed, in a
    division and an event on its lists or new ones by name. A typed one is whose they
    are, or `association`'s where both are new."""
    id: Optional[UUID] = None
    catalog_id: Optional[UUID] = None
    association: Optional[str] = WHOSE
    name: Optional[str] = Field(default=None, max_length=200)
    division_id: Optional[UUID] = None
    discipline_id: Optional[UUID] = None
    division_name: Optional[str] = Field(default=None, max_length=200)
    discipline_name: Optional[str] = Field(default=None, max_length=200)

    @field_validator("name", "division_name", "discipline_name")
    @classmethod
    def tidy(cls, value: Optional[str], info) -> Optional[str]:
        if value is None:
            return None
        value = " ".join(value.split())
        if not value:
            what = {"name": "A class", "division_name": "A division"}.get(info.field_name, "An event")
            raise ValueError(f"{what} needs a name.")
        return value

    @model_validator(mode="after")
    def one_kind(self):
        if self.id is not None and self.catalog_id is not None:
            raise ValueError("A class is one already on the list, or one off an association's.")
        if self.id is None and self.catalog_id is None and not (
            self.name and (self.division_id or self.division_name) and (self.discipline_id or self.discipline_name)
        ):
            raise ValueError("A class needs a name, a division and an event.")
        return self


class ClassesIn(BaseModel):
    """The whole class list. Those it has stay in the order sent, and one left out
    is removed; a new one goes after the last of its event."""
    classes: list[ClassItemIn] = Field(default_factory=list, max_length=MAX_CLASSES)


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
    # No `required_card`: a division's required card is retired for now
    # (2026-12-17, `division_requirements`), so a page that still sends one has
    # it ignored, and what was stored stays as it was.

    @field_validator("attestation_text")
    @classmethod
    def blank(cls, value):
        return blank_to_none(value)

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

    classes = await company_classes(db, company_id)
    associations = await associations_of(db, company_id)
    catalogs = {catalog.code: catalog for catalog in await catalogs_of(db, associations)}
    listed = await codes_still_listed(db, classes)
    codes = await codes_of(db, {r.association_id for r in [*divisions, *disciplines, *classes]})

    def label(d):
        return division_label(d.name, d.age_min, d.age_max)

    return {
        # Whose shows the organization puts on (My Organizations), breed
        # associations first. `offered` is whether GaitDesk has its divisions,
        # events and classes to pick from yet; the names of the others are typed
        # or uploaded.
        "associations": [
            {
                "code": a.code,
                "name": a.name,
                "association_type": a.association_type,
                "offered": a.code in catalogs,
                # A breed association's codes go on a show; a club's never do.
                "gives_codes": (
                    a.association_type == "breed" and a.code in catalogs and any(r.code for r in catalogs[a.code].rows)
                ),
            }
            for a in associations
        ],
        "divisions": [
            {
                "id": str(d.id),
                "name": d.name,
                # Whose it is; None for one of the organization's own.
                "association_code": codes.get(d.association_id),
                "label": label(d),
                "age_min": d.age_min,
                "age_max": d.age_max,
                **age_rule_out(d),
                "requires_relationship_to_owner": bool(d.requires_relationship_to_owner),
                "attestation_text": d.attestation_text,
            }
            for d in divisions
        ],
        "disciplines": [
            {
                "id": str(d.id),
                "name": d.name,
                "association_code": codes.get(d.association_id),
                "default_score_type": d.default_score_type,
            }
            for d in disciplines
        ],
        "classes": [
            {
                "id": str(c.id),
                "name": c.name,
                "division_id": str(c.company_division_id),
                "discipline_id": str(c.company_discipline_id),
                "association_code": codes.get(c.association_id),
                "class_code": c.association_class_code,
                # False: the association's list has dropped it, so a new show
                # gets the class without it.
                "code_listed": (c.association_id, c.association_class_code) in listed,
            }
            for c in classes
        ],
        # Nothing reads this now. The page as released before 2026-12-28 does, and
        # breaks without it in a tab left open; to go once that is out of use.
        "no_class": [],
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
    with its numbers and its classes. A new one creates no class (the owner,
    2026-12-28). A name may be there once for each association, and once as the
    organization's own (`company_list_sources`). Changes no show that exists."""
    await _mine(company_id, x_user_id, x_user_role, db)
    divisions, disciplines = await company_lists(db, company_id)

    sources = await _whose(db, company_id, [i for i in [*body.divisions, *body.disciplines] if i.id is None])

    for kind, rows, sent in (("division", divisions, body.divisions), ("event", disciplines, body.disciplines)):
        whose = {r.id: r.association_id for r in rows}
        named: set[tuple] = set()
        for item in sent:
            if item.id is not None and item.id not in whose:
                raise _refuse(422, "UNKNOWN_ROW", f"That {kind} is not on this organization's list. Reload the page.")
            name = (sources.get(item.association) if item.id is None else whose[item.id], division_key(item.name))
            if name in named:
                raise _refuse(422, "DUPLICATE_NAME", f"Two {kind}s are named {item.name}.")
            named.add(name)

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
                row = model(company_id=company_id, association_id=sources.get(item.association))
                if getattr(item, "age_as_of", None):
                    row.age_as_of = item.age_as_of
                db.add(row)
            row.sort_order = order * 10
            for field in fields:
                setattr(row, field, getattr(item, field))

    # Before the rows change: the classes named after a division and event being
    # renamed take the new name. One whose division or event goes, goes with it.
    kept = lambda sent: {item.id: item.name for item in sent if item.id is not None}  # noqa: E731
    classes = await company_classes(db, company_id)
    renamed = rename_built_classes(
        classes,
        {d.id: d.name for d in divisions},
        {d.id: d.name for d in disciplines},
        kept(body.divisions),
        kept(body.disciplines),
    )
    await _name_classes(db, [c for c in classes if c.id in renamed], renamed)

    await _fill_score_types(db, disciplines, body.disciplines)
    await replace(CompanyDivision, divisions, body.divisions, ("name", "age_min", "age_max"))
    await replace(CompanyDiscipline, disciplines, body.disciplines, ("name", "default_score_type"))
    await _commit(db, RACE)
    return await _page(db, company_id)


async def _whose(db: AsyncSession, company_id: UUID, new: list) -> dict[str, UUID]:
    """The associations the rows new to an organization's lists are for, by code. Each is
    one whose shows it puts on."""
    asked = {item.association for item in new if item.association}
    sources = {a.code: a.id for a in await associations_of(db, company_id) if a.code in asked}
    if missing := sorted(asked - sources.keys()):
        raise _refuse(
            422, "NOT_OFFERED",
            f"{missing[0]} is not one of the shows this organization puts on any more. Reload the page.",
        )
    return sources


async def _name_classes(db: AsyncSession, classes: list[CompanyClass], names: dict[UUID, str]) -> None:
    """Rename classes, clearing the names first: a swap of two would otherwise
    trip the unique index halfway."""
    if not classes:
        return
    for c in classes:
        c.name = f"~{c.id}"
    await db.flush()
    for c in classes:
        c.name = names[c.id]
    await db.flush()


@router.get("/{company_id}/show-rules/association-classes/{code}")
async def get_association_classes(
    company_id: UUID,
    code: str,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The classes on the list of an association whose shows the organization puts
    on, each with the division and event it would run it in: what its Classes tab
    offers to add. A division or event without an id is one it would be given with
    the class."""
    await _mine(company_id, x_user_id, x_user_role, db)
    catalogs = await catalogs_of(db, [a for a in await associations_of(db, company_id) if a.code == code])
    if not catalogs:
        raise HTTPException(404, f"GaitDesk has no {code} classes to offer this organization.")
    catalog = catalogs[0]
    return {
        "association_code": code,
        "source_year": max((row.source_year for row in catalog.rows if row.source_year), default=None),
        "classes": [
            {
                "id": str(c.id),
                "code": c.code,
                "name": c.name,
                "notes": c.notes,
                "division": c.division.name,
                "event": c.event,
                "division_id": str(c.division_id) if c.division_id else None,
                "discipline_id": str(c.discipline_id) if c.discipline_id else None,
            }
            for c in offered_classes(catalog, *await company_lists(db, company_id))
        ],
    }


@router.put("/{company_id}/show-rules/classes")
async def put_classes(
    company_id: UUID,
    body: ClassesIn,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Replace the organization's class list: what its new shows start from.
    A class off an association's list is named by its row there, and its name
    and code are read off it. One in a division or an event the organization has
    not got adds that to its lists, and creates no other class
    (`company_classes.OrganizationLists`). One typed is whose its division and its event
    are, and those are never two different ones'; where that association's list has it,
    it takes the code. A name may be there once for each association, and once as the
    organization's own. Changes no show that exists."""
    await _mine(company_id, x_user_id, x_user_role, db)
    lists = OrganizationLists(db, company_id, *await company_lists(db, company_id))
    whose_division, whose_event = [
        {row.id: row.association_id for row in rows} for rows in (lists.divisions, lists.disciplines)
    ]
    held = {c.id: c for c in await company_classes(db, company_id)}
    sources = await _whose(db, company_id, body.classes)

    # Each class off an association's list, by its row there: whose, its name and
    # code, and where it goes.
    listed: dict = {}
    wanted = {item.catalog_id for item in body.classes if item.catalog_id is not None}
    new = any(item.id is None for item in body.classes)
    catalogs = {c.association_id: c for c in await catalogs_of(db, await associations_of(db, company_id)) if new}
    for catalog in catalogs.values() if wanted else ():
        places = places_for(catalog, wanted, lists)
        for row in catalog.rows:
            if row.id in places:
                listed[row.id] = (catalog.association_id, catalog.names[row.id], row.code, places[row.id])

    typed = {
        division_key(item.discipline_name): ListDisciplineIn(name=item.discipline_name)
        for item in body.classes
        if item.id is None and item.catalog_id is None and item.discipline_id is None
    }
    await _fill_score_types(db, [], list(typed.values()))

    # What each class will be: its row (None for a new one), name, and the rest.
    planned: list[tuple[Optional[CompanyClass], str, dict]] = []
    names: set[tuple] = set()
    codes: set[tuple] = set()
    for item in body.classes:
        if item.id is not None:
            row = held.get(item.id)
            if row is None:
                raise _refuse(422, "UNKNOWN_ROW", "That class is not on this organization's list. Reload the page.")
            name, rest = item.name or row.name, {}
            code_key = (row.association_id, row.association_class_code)
        elif item.catalog_id is not None:
            if item.catalog_id not in listed:
                raise _refuse(
                    422, "NOT_OFFERED",
                    "One of those classes is not on the association's list any more. Reload the page and pick again.",
                )
            association_id, name, class_code, (division, discipline) = listed[item.catalog_id]
            row, code_key = None, (association_id, class_code)
            rest = {
                "company_division_id": division.id,
                "company_discipline_id": discipline.id,
                "association_id": association_id,
                "association_class_code": class_code,
            }
        else:
            if (item.division_id and item.division_id not in whose_division) or (
                item.discipline_id and item.discipline_id not in whose_event
            ):
                raise _refuse(
                    422, "UNKNOWN_SCOPE",
                    "That division or event is not on this organization's lists. Reload the page.",
                )
            named = {sources[item.association]} if item.association else set()
            if item.division_id:
                named.add(whose_division[item.division_id])
            if item.discipline_id:
                named.add(whose_event[item.discipline_id])
            if len(named) > 1:
                raise _refuse(
                    422, "TWO_ASSOCIATIONS",
                    f"{item.name} goes in a division and an event of the same association, or in two of your own.",
                )
            association_id = named.pop() if named else None
            event = typed.get(division_key(item.discipline_name or ""))
            division = item.division_id or lists.division(NameWithAges(item.division_name), association_id).id
            event_id = item.discipline_id or lists.event(
                item.discipline_name, event.default_score_type, association_id
            ).id
            catalog = catalogs.get(association_id)
            called = next(d.name for d in lists.divisions if d.id == division)
            row, name = None, item.name
            code_key = (association_id, catalog.code_of(name, called) if catalog else None)
            if code_key in codes and code_key[1] is not None:
                raise _refuse(
                    422, "DUPLICATE_CODE",
                    f"{name} is {catalog.code}'s class {code_key[1]}, which is on your list already.",
                )
            rest = {
                "company_division_id": division,
                "company_discipline_id": event_id,
                "association_id": association_id,
                "association_class_code": code_key[1],
            }
        if (code_key[0], name_key(name)) in names:
            raise _refuse(422, "DUPLICATE_NAME", f"Two classes are named {name}.")
        names.add((code_key[0], name_key(name)))
        if code_key[1] is not None:
            if code_key in codes:
                raise _refuse(422, "DUPLICATE_CODE", f"{code_key[1]} is on your list twice.")
            codes.add(code_key)
        planned.append((row, name, rest))
    if max(len(lists.divisions), len(lists.disciplines)) > MAX_LIST:
        raise _refuse(422, "LIST_FULL", f"A list holds {MAX_LIST} names.")
    # The divisions and events first: the classes point at them.
    await db.flush()

    keep = {row.id for row, _, _ in planned if row is not None}
    gone = [i for i in held if i not in keep]
    if gone:
        await db.execute(delete(CompanyClass).where(CompanyClass.id.in_(gone)))
    renamed = {row.id: name for row, name, _ in planned if row is not None and name != row.name}
    await _name_classes(db, [held[i] for i in renamed], renamed)
    made = [CompanyClass(company_id=company_id, name=name, **rest) for row, name, rest in planned if row is None]
    db.add_all(made)
    number_list(beside_their_event([row for row, _, _ in planned if row is not None], made))
    await db.flush()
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
