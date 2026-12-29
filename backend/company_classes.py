"""An organization's own class list (migration 248, the owner's request,
2026-12-27): the *Classes* tab of its Divisions & Events page, and the classes
every new show of its starts from.

A class is in one of the organization's divisions and one of its events:

* **A class added brings its division and its event** where the organization has
  not got them (`OrganizationLists`), and nothing else.
* **A division or an event added creates no class** (the owner, 2026-12-28; for a
  day it created its classes). The organizer picks the classes, and nothing on
  the tab creates or lists the ones they have not picked.
* **An association's classes are offered only to an organization that puts on its
  shows**: one that picked it on My Organizations (`company_associations.py`).
* **The code comes from the association's list, never from the page**: the page
  names the row it wants, and the name and code are read off it here.
* **A standard class has no day** (the owner, 2026-12-27). A show of one day
  starts with a copy of them on it (`copy_classes_to_new_show`), in the list's
  order; a longer one is offered them in its Class Builder, where the office
  gives each its day (`company_classes_on_show.py`). A show read off its bill
  keeps the bill's classes.
* **A show gets a class's code only where it runs under that association**, as
  with a class picked in the Class Builder (`standard_classes.gives_codes`), and
  only while the association's list still has it.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Iterable, Optional
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import standard_classes
from association_names import (
    OFFERED,
    DivisionChoice,
    NameWithAges,
    division_choices,
    division_for,
    prints_a_split,
)
from class_names.disciplines import classify_class_name
from class_numbers import number_in_order
from division_names import division_key
from grid_names import grid_class_name, grid_rename
from models import Association, CompanyClass, CompanyDiscipline, CompanyDivision

#: Every class APHA lists, and room for the organization's own.
MAX_CLASSES = 1000


def name_key(name: str) -> str:
    """Two classes of one name are one: case and spacing folded, as a show's
    "one class of a name a day" compares them."""
    return " ".join((name or "").lower().split())


async def company_classes(db: AsyncSession, company_id: UUID) -> list[CompanyClass]:
    return list(
        (
            await db.execute(
                select(CompanyClass)
                .where(CompanyClass.company_id == company_id)
                .order_by(CompanyClass.sort_order, CompanyClass.name)
                .execution_options(populate_existing=True)
            )
        ).scalars().all()
    )


# ── What an association's list offers ────────────────────────────────────────


class Catalog:
    """An association's class list, read once for a request, with what is asked
    of it over and over."""

    def __init__(self, code: str, association_id: Optional[UUID], rows: Iterable[Any]):
        self.code = code
        self.association_id = association_id
        self.rows: list[Any] = list(rows)
        self.choices: list[DivisionChoice] = division_choices(code, self.rows)
        #: What a class is called on an organization's list, by its row.
        self.names: dict[UUID, str] = standard_classes.show_class_names(self.rows)
        #: A class's event and how that is scored, by its row. One whose name
        #: reads as no event has none, and is not offered.
        self.events: dict[UUID, tuple[str, str]] = {
            row.id: event for row in self.rows if (event := classify_class_name(row.name))
        }


@dataclass(frozen=True)
class OfferedClass:
    """A class on an association's list, and where an organization would run it."""
    id: UUID
    code: Optional[str]
    name: str
    notes: Optional[str]
    division: NameWithAges
    event: str
    #: The organization's own, by id: None for one it would be given with the class.
    division_id: Optional[UUID]
    discipline_id: Optional[UUID]


def offered_classes(catalog: Catalog, divisions: Iterable[Any], disciplines: Iterable[Any]) -> list[OfferedClass]:
    """Every class on an association's list that has a division and an event, in
    the list's order, each with the ones of the organization's it goes in
    (`association_names.division_for`)."""
    divisions = list(divisions)
    held = [d.name for d in divisions]
    division_ids = {division_key(d.name): d.id for d in divisions}
    event_ids = {division_key(d.name): d.id for d in disciplines}
    offered = []
    for row in catalog.rows:
        division = division_for(row, catalog.choices, held)
        if division is None or row.id not in catalog.events:
            continue
        event, _ = catalog.events[row.id]
        offered.append(OfferedClass(
            id=row.id,
            code=row.code,
            name=catalog.names[row.id],
            notes=row.notes,
            division=division,
            event=event,
            division_id=division_ids.get(division_key(division.name)),
            discipline_id=event_ids.get(division_key(event)),
        ))
    return offered


async def catalogs_of(db: AsyncSession, associations: Iterable[Association]) -> list[Catalog]:
    """The lists of these associations that GaitDesk offers and has loaded, in
    this order. Each is read once a request: a save takes classes off it, and the
    page then says whether it is offered."""
    read = db.info.setdefault("class_catalogs", {})
    catalogs = []
    for association in associations:
        if association.code not in OFFERED:
            continue
        if association.code not in read:
            rows = await standard_classes.list_classes(db, association.id)
            read[association.code] = Catalog(association.code, association.id, rows)
        if read[association.code].rows:
            catalogs.append(read[association.code])
    return catalogs


async def codes_still_listed(db: AsyncSession, classes: Iterable[Any]) -> set[tuple[UUID, str]]:
    """Which of these classes' codes their associations' lists still have."""
    wanted: dict[UUID, set[str]] = defaultdict(set)
    for c in classes:
        if c.association_id is not None and c.association_class_code:
            wanted[c.association_id].add(c.association_class_code)
    found: set[tuple[UUID, str]] = set()
    for association_id, codes in wanted.items():
        for code in await standard_classes.lookup_many(db, association_id, sorted(codes)):
            found.add((association_id, code))
    return found


# ── A new class's place on the list ─────────────────────────────────────────


def beside_their_event(held: Iterable[Any], new: Iterable[Any]) -> list[Any]:
    """The class list with new ones in it, each after the last of its event, so
    a new show runs an event's classes together. An event with none goes last."""
    order = list(held)
    for c in new:
        same = [i for i, h in enumerate(order) if h.company_discipline_id == c.company_discipline_id]
        order.insert(same[-1] + 1 if same else len(order), c)
    return order


def number_list(classes: Iterable[Any]) -> None:
    for place, c in enumerate(classes, start=1):
        c.sort_order = place * 10


# ── A class added brings its division and event ──────────────────────────────


class OrganizationLists:
    """An organization's divisions and events while classes are added to it: each
    is found by its name, or put at the end of its list."""

    def __init__(self, db: AsyncSession, company_id: UUID, divisions: Iterable[Any], disciplines: Iterable[Any]):
        self._db = db
        self._company_id = company_id
        self.divisions = list(divisions)
        self.disciplines = list(disciplines)

    def _named(self, rows: list[Any], name: str) -> Optional[Any]:
        return next((r for r in rows if division_key(r.name) == division_key(name)), None)

    def _add(self, rows: list[Any], row: Any) -> Any:
        row.id = uuid4()
        row.company_id = self._company_id
        row.sort_order = max((r.sort_order or 0 for r in rows), default=0) + 10
        rows.append(row)
        self._db.add(row)
        return row

    def division(self, wanted: NameWithAges, association_id: Optional[UUID] = None) -> Any:
        return self._named(self.divisions, wanted.name) or self._add(self.divisions, CompanyDivision(
            name=wanted.name, age_min=wanted.age_min, age_max=wanted.age_max, association_id=association_id,
        ))

    def event(self, name: str, score_type: str, association_id: Optional[UUID] = None) -> Any:
        return self._named(self.disciplines, name) or self._add(self.disciplines, CompanyDiscipline(
            name=name, default_score_type=score_type, association_id=association_id,
        ))


def places_for(catalog: Catalog, wanted: set[UUID], lists: OrganizationLists) -> dict[UUID, tuple[Any, Any]]:
    """The division and event each of these classes goes in, by its row, adding
    the ones the organization has not got."""
    rows = [row for row in catalog.rows if row.id in wanted and row.id in catalog.events]
    # One that says its riders' ages goes first, so that a division nobody has
    # added yet comes in split, and the classes for all of it follow.
    rows.sort(key=lambda row: not prints_a_split(row, catalog.choices))
    places = {}
    for row in rows:
        division = division_for(row, catalog.choices, [d.name for d in lists.divisions])
        if division is None:
            continue
        places[row.id] = (
            lists.division(division, catalog.association_id),
            lists.event(*catalog.events[row.id], catalog.association_id),
        )
    return places


# ── A division or event renamed on the organization's lists ──────────────────


def rename_built_classes(
    classes: Iterable[Any],
    old_divisions: dict[UUID, str],
    old_disciplines: dict[UUID, str],
    new_divisions: dict[UUID, str],
    new_disciplines: dict[UUID, str],
) -> dict[UUID, str]:
    """New names for the classes named after a division and event being renamed
    ("Trail Open"), as a show's are (`grid_names`). One named by hand, or by an
    association, keeps its own; so does one whose new name is taken."""
    classes = list(classes)
    taken = {name_key(c.name) for c in classes}
    renamed: dict[UUID, str] = {}
    for c in classes:
        d, e = c.company_division_id, c.company_discipline_id
        if d not in new_divisions or e not in new_disciplines:
            continue
        name = grid_rename(
            c.name,
            grid_class_name(old_disciplines[e], old_divisions[d]),
            grid_class_name(new_disciplines[e], new_divisions[d]),
        )
        if name is None or (name_key(name) != name_key(c.name) and name_key(name) in taken):
            continue
        taken.discard(name_key(c.name))
        taken.add(name_key(name))
        renamed[c.id] = name
    return renamed


# ── Onto a new show ──────────────────────────────────────────────────────────


def show_class_items(
    classes: Iterable[Any],
    divisions: dict[UUID, Any],
    disciplines: dict[UUID, Any],
    breed_association_id: Optional[UUID],
    listed: set[tuple[UUID, str]],
) -> list[dict]:
    """The organization's classes as `_create_classes_auto_routed` takes them."""
    items = []
    for c in classes:
        division = divisions[c.company_division_id]
        discipline = disciplines[c.company_discipline_id]
        carries_code = (
            breed_association_id is not None
            and c.association_id == breed_association_id
            and (c.association_id, c.association_class_code) in listed
        )
        items.append({
            "name": c.name,
            "bracket": division.name,
            "explicit_discipline": discipline.name,
            "explicit_score_type": discipline.default_score_type or "placement",
            "association_code": c.association_class_code if carries_code else None,
        })
    return items


async def copy_classes_to_new_show(db: AsyncSession, show) -> None:
    """Put the organization's classes on a show of one day just made on Step 1
    (a longer one is offered them instead, `company_classes_on_show`). Call it
    after `copy_lists_to_new_show`, which makes the divisions and events they go
    under. A no-op with no company or no classes. The caller commits."""
    if show.company_id is None:
        return
    classes = await company_classes(db, show.company_id)
    if not classes:
        return
    # Here, not at the top: the classes router imports the shows router, which
    # imports this module.
    from routers.classes import _create_classes_auto_routed

    async def by_id(model):
        rows = (await db.execute(select(model).where(model.company_id == show.company_id))).scalars().all()
        return {row.id: row for row in rows}

    created = await _create_classes_auto_routed(
        show_id=show.id,
        items=show_class_items(
            classes,
            await by_id(CompanyDivision),
            await by_id(CompanyDiscipline),
            show.breed_association_id,
            await codes_still_listed(db, classes),
        ),
        breed_association_id=show.breed_association_id,
        class_date=show.start_date,
        db=db,
    )
    number_in_order(created, as_printed=bool(show.class_numbers_as_printed))


__all__ = [
    "MAX_CLASSES",
    "OFFERED",
    "Catalog",
    "OfferedClass",
    "OrganizationLists",
    "beside_their_event",
    "catalogs_of",
    "codes_still_listed",
    "company_classes",
    "copy_classes_to_new_show",
    "name_key",
    "number_list",
    "offered_classes",
    "places_for",
    "rename_built_classes",
    "show_class_items",
]
