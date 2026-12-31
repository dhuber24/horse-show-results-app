"""An organization's own class list (migration 248, the owner's request,
2026-12-27): the *Classes* tab of its Divisions & Events page, and the classes
its new shows start from, each from the ones that are for it.

A class is in one of the organization's divisions and one of its events:

* **A class added brings its division and its event** where the organization has
  not got them (`OrganizationLists`), and nothing else. They are its own
  association's, always: AQHA's *Amateur Trail* goes in AQHA's *Amateur* and
  *Trail*, beside APHA's of the same names and the organization's own.
* **Each association's classes, and the organization's own, have a name once**
  (`company_list_sources.py`): *Broodmares* is on APHA's list and on AQHA's.
* **A division or an event added creates no class** (the owner, 2026-12-28; for a
  day it created its classes). The organizer picks the classes, and nothing on
  the tab creates or lists the ones they have not picked.
* **An association's classes are offered only to an organization that puts on its
  shows**: one that picked it on My Organizations (`company_associations.py`).
* **The code comes from the association's list, never from the page**: the page
  names the row it wants, and the name and code are read off it here. One typed in an
  association's division and event is that association's too, and takes the code of the
  one class on its list that says the same, or has none.
* **A standard class has no day** (the owner, 2026-12-27). A show of one day
  starts with a copy of them on it, in the list's order; a longer one is offered
  them on its own Classes tab, where the office gives each its day
  (`company_classes_on_show.py`). A show read off its bill keeps the bill's
  classes.
* **A show gets a class's code only while the association's list still has it.**
  Another association's classes are not on it at all, and one of the
  organization's own is an open class there, with no code.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from functools import cached_property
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
    files_under,
    prints_a_split,
)
from class_catalog_match import ListIndex
from class_names.disciplines import classify_class_name
from division_ages import DEFAULT_AGE_BASIS
from division_names import division_key
from grid_names import grid_class_name, grid_rename
from models import Association, CompanyClass, CompanyDiscipline, CompanyDivision

#: Every class AQHA and APHA list, and room for the organization's own.
MAX_CLASSES = 3000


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

    @cached_property
    def choices(self) -> list[DivisionChoice]:
        """Its divisions; none for an association whose names are not offered."""
        return division_choices(self.code, self.rows) if self.code in OFFERED else []

    @cached_property
    def names(self) -> dict[UUID, str]:
        """What a class picked off it is called, by its row."""
        return standard_classes.show_class_names(self.rows)

    @cached_property
    def events(self) -> dict[UUID, tuple[str, str]]:
        """A class's event and how that is scored, by its row. One whose name reads as
        no event has none, and is not offered."""
        return {row.id: event for row in self.rows if (event := classify_class_name(row.name))}

    @cached_property
    def coded(self) -> ListIndex:
        """Its classes that have a code."""
        return ListIndex(row for row in self.rows if row.code)

    @cached_property
    def _picked(self) -> dict[str, Any]:
        """The row of each class picked off it, by what that is called."""
        return {name_key(self.names[row.id]): row for row in self.rows}

    def code_of(self, name: str, division: Optional[str]) -> Optional[str]:
        """The code of the one class on the list that a class in this division is, or
        None: by the words the two of them say, or else because it is called what that one
        is when it is picked, in a division that one goes in. A division can say more than
        the list does: *Y Tobiano Color Class* is in *Youth 18 & Under* where Youth is
        split."""
        row = self.coded.match(name, division)
        if row is None and division:
            picked = self._picked.get(name_key(name))
            if picked is not None and files_under(self.code, picked, self.choices, division):
                row = picked
        return row.code if row else None


@dataclass(frozen=True)
class OfferedClass:
    """A class on an association's list, and where an organization would run it."""
    id: UUID
    code: Optional[str]
    name: str
    notes: Optional[str]
    division: NameWithAges
    event: str
    #: The organization's record of each, by id: None for one it would be given with
    #: the class.
    division_id: Optional[UUID]
    discipline_id: Optional[UUID]


def _of(association_id: Optional[UUID], rows: Iterable[Any]) -> list[Any]:
    """The divisions or events of the organization's that this association's classes go
    in: its own, and nobody else's. None is the organization's own."""
    return [row for row in rows if row.association_id == association_id]


def offered_classes(catalog: Catalog, divisions: Iterable[Any], disciplines: Iterable[Any]) -> list[OfferedClass]:
    """Every class on an association's list that has a division and an event, in
    the list's order, each with the ones of the organization's it goes in
    (`association_names.division_for`)."""
    divisions = _of(catalog.association_id, divisions)
    held = [d.name for d in divisions]
    division_ids = {division_key(d.name): d.id for d in divisions}
    event_ids = {division_key(d.name): d.id for d in _of(catalog.association_id, disciplines)}
    offered = []
    for row in catalog.rows:
        division = division_for(catalog.code, row, catalog.choices, held)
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
    is found by its name and whose it is, or put at the end of its list."""

    def __init__(self, db: AsyncSession, company_id: UUID, divisions: Iterable[Any], disciplines: Iterable[Any]):
        self._db = db
        self._company_id = company_id
        self.divisions = list(divisions)
        self.disciplines = list(disciplines)

    def _named(self, rows: list[Any], name: str, association_id: Optional[UUID]) -> Optional[Any]:
        """The row of this name that a class of this association's goes in."""
        return next((r for r in _of(association_id, rows) if division_key(r.name) == division_key(name)), None)

    def _add(self, rows: list[Any], row: Any) -> Any:
        row.id = uuid4()
        row.company_id = self._company_id
        row.sort_order = max((r.sort_order or 0 for r in rows), default=0) + 10
        rows.append(row)
        self._db.add(row)
        return row

    def division(self, wanted: NameWithAges, association_id: Optional[UUID] = None) -> Any:
        return self._named(self.divisions, wanted.name, association_id) or self._add(self.divisions, CompanyDivision(
            name=wanted.name, age_min=wanted.age_min, age_max=wanted.age_max,
            age_as_of=wanted.age_as_of or DEFAULT_AGE_BASIS, association_id=association_id,
        ))

    def event(self, name: str, score_type: str, association_id: Optional[UUID] = None) -> Any:
        return self._named(self.disciplines, name, association_id) or self._add(self.disciplines, CompanyDiscipline(
            name=name, default_score_type=score_type, association_id=association_id,
        ))


def places_for(catalog: Catalog, wanted: set[UUID], lists: OrganizationLists) -> dict[UUID, tuple[Any, Any]]:
    """The division and event each of these classes goes in, by its row, adding
    the ones the organization has not got."""
    rows = [row for row in catalog.rows if row.id in wanted and row.id in catalog.events]
    # One that says its riders' ages goes first, so that a division nobody has
    # added yet comes in split, and the classes for all of it follow.
    rows.sort(key=lambda row: not prints_a_split(catalog.code, row, catalog.choices))
    places = {}
    for row in rows:
        held = [d.name for d in _of(catalog.association_id, lists.divisions)]
        division = division_for(catalog.code, row, catalog.choices, held)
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
    association, keeps its own; so does one whose new name is in use."""
    classes = list(classes)
    in_use = {(c.association_id, name_key(c.name)) for c in classes}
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
        if name is None or (name_key(name) != name_key(c.name) and (c.association_id, name_key(name)) in in_use):
            continue
        in_use.discard((c.association_id, name_key(c.name)))
        in_use.add((c.association_id, name_key(name)))
        renamed[c.id] = name
    return renamed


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
    "name_key",
    "number_list",
    "offered_classes",
    "places_for",
    "rename_built_classes",
]
