"""An organization's standard classes, on its shows (2026-12-27).

**A standard class has no day.** The owner: "it should be agnostic to any
days/dates, and it should just be a list of classes that the show organizer will
always start with." So:

* **A show of one day starts with them on it** (`has_one_day`, asked where
  Step 1 makes the show): there is no day to choose.
* **A longer show is offered the list on the Classes tab of its setup**, and the
  office gives each class its day as it adds it. Nothing is put on a day nobody
  chose.

What either gets (`standard_classes_for`):

* **Only the classes that are for this show**: its associations', and the
  organization's own as open classes (`company_list_sources.py`). Where that leaves
  an Open show none, the screen says whose the list has. An APHA and AQHA show has
  both associations' *Broodmares*, each named with its own.
* **Each in the show's own division and event**, of the same association's. One whose
  division or event the show has not got is offered too, and brings it with it, as a
  class added on the organization's own Classes tab does (the owner, 2026-12-30). The
  screen lists those apart.
* **The organization's list as it stands now**, so a class added to it later is
  offered on the next show and on this one. A class already on the show is the
  show's own, and no change to the list touches it.
* **An association's code with its class**, while that association's list still has it.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from class_numbers import number_in_order
from company_classes import codes_still_listed, company_classes, name_key
from company_list_sources import on_the_show, taken, whose_on_show
from company_show_rules import company_lists
from models import Class, Discipline, Division
from whose import codes_of


@dataclass(frozen=True)
class StandardClass:
    """A standard class this show can run: its row on the organization's list,
    and the class as `_create_classes_auto_routed` takes it, under the show's
    own division and event. Either is None where the show has not got it yet."""
    id: UUID
    item: dict
    division: Optional[Any]
    event: Optional[Any]


async def scheduled(db: AsyncSession, show_id: UUID) -> list[Any]:
    """The names of the show's classes, each with whose it is, for naming the ones off
    a list (`whose.NamesOnShow`)."""
    rows = await db.execute(
        select(Class.class_name.label("name"), Class.division_association_id.label("association_id"))
        .where(Class.show_id == show_id)
        .distinct()
    )
    return list(rows.all())


def has_one_day(show: Any) -> bool:
    return show.start_date == show.end_date


async def standard_classes_for(db: AsyncSession, show: Any) -> tuple[list[StandardClass], list[str]]:
    """The organization's standard classes this show can run, in the list's
    order, and whose classes, by code, the list has that are not for it."""
    if show.company_id is None:
        return [], []
    classes = await company_classes(db, show.company_id)
    if not classes:
        return [], []
    divisions, disciplines = await company_lists(db, show.company_id)
    whose = whose_on_show(show, divisions, disciplines)
    show_divisions, show_events = [
        (await db.execute(select(model).where(model.show_id == show.id))).scalars().all()
        for model in (Division, Discipline)
    ]
    division_of = on_the_show(show, divisions, show_divisions, whose)
    event_of = on_the_show(show, disciplines, show_events, whose)
    # What the show would call the ones it has not got.
    called = {
        t.record.id: t.name
        for records, rows in ((divisions, show_divisions), (disciplines, show_events))
        for t in taken(show, records, whose, rows)
    }
    records = {r.id: r for r in (*divisions, *disciplines)}
    for_it = taken(show, classes, whose, await scheduled(db, show.id), name_key)
    listed = await codes_still_listed(db, [c for c, _, _ in for_it])
    fits = []
    for c, association_id, name in for_it:
        division, event = division_of.get(c.company_division_id), event_of.get(c.company_discipline_id)
        its_division, its_event = records[c.company_division_id], records[c.company_discipline_id]
        item = {
            "name": name,
            "association_id": association_id,
            "bracket": division.name if division else called.get(its_division.id, its_division.name),
            "explicit_discipline": event.name if event else called.get(its_event.id, its_event.name),
            "explicit_score_type": (event or its_event).default_score_type or "placement",
        }
        # One with no code of its own is looked up as it is made.
        if c.association_class_code:
            code = c.association_class_code
            item["class_code"] = code if (c.association_id, code) in listed else None
        fits.append(StandardClass(c.id, item, division, event))
    codes = await codes_of(db, {c.association_id for c in classes if c.association_id not in whose})
    return fits, sorted(codes.values())


async def copy_classes_to_new_show(db: AsyncSession, show: Any) -> None:
    """Put the organization's classes on a show of one day just made on Step 1.
    Call it after `copy_lists_to_new_show`, which makes the divisions and events
    they go under. A no-op with no company or no classes. The caller commits."""
    classes, *_ = await standard_classes_for(db, show)
    if not classes:
        return
    # Here, not at the top: the classes router imports the shows router, which
    # imports this module.
    from routers.classes import _create_classes_auto_routed

    created = await _create_classes_auto_routed(
        show_id=show.id,
        items=[c.item for c in classes],
        class_date=show.start_date,
        db=db,
    )
    number_in_order(created, as_printed=bool(show.class_numbers_as_printed))
