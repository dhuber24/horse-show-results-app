"""An organization's standard classes, on its shows (2026-12-27).

**A standard class has no day.** The owner: "it should be agnostic to any
days/dates, and it should just be a list of classes that the show organizer will
always start with." So:

* **A show of one day starts with them on it** (`has_one_day`, asked where
  Step 1 makes the show): there is no day to choose.
* **A longer show is offered the list in its Class Builder**, and the office
  gives each class its day as it adds it. Nothing is put on a day nobody chose.

What the Class Builder is offered (`standard_classes_for`):

* **Only the classes in a division and an event the show has.** One whose
  division was taken off this show is not suggested for it, and adding a class
  from the list never puts a division or an event back. The screen says how many
  that leaves out.
* **The organization's list as it stands now**, so a class added to it later is
  offered on the next show and on this one. A class already on the show is the
  show's own, and no change to the list touches it.
* **The association's code only where the show runs under that association**, as
  for a class put on a new show (`company_classes.show_class_items`).
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from company_classes import codes_still_listed, company_classes, show_class_items
from division_names import division_key
from models import CompanyDiscipline, CompanyDivision, Discipline, Division


@dataclass(frozen=True)
class StandardClass:
    """A standard class this show can run: its row on the organization's list,
    and the class as `_create_classes_auto_routed` takes it, under the show's
    own division and event."""
    id: UUID
    item: dict


def has_one_day(show: Any) -> bool:
    return show.start_date == show.end_date


def fit_to_show(
    ids: Iterable[UUID],
    items: Iterable[dict],
    divisions: Iterable[Any],
    disciplines: Iterable[Any],
) -> tuple[list[StandardClass], int]:
    """The standard classes in a division and an event the show has, spelled and
    scored as the show has them, and how many are in one it has not."""
    division_by_key = {division_key(d.name): d for d in divisions}
    event_by_key = {division_key(d.name): d for d in disciplines}
    fits, left_out = [], 0
    for class_id, item in zip(ids, items):
        division = division_by_key.get(division_key(item["bracket"]))
        event = event_by_key.get(division_key(item["explicit_discipline"]))
        if division is None or event is None:
            left_out += 1
            continue
        fits.append(StandardClass(class_id, {
            **item,
            "bracket": division.name,
            "explicit_discipline": event.name,
            "explicit_score_type": event.default_score_type or "placement",
        }))
    return fits, left_out


async def standard_classes_for(db: AsyncSession, show: Any) -> tuple[list[StandardClass], int]:
    """The organization's standard classes this show can run, in the list's
    order, and how many are in a division or an event it does not have."""
    if show.company_id is None:
        return [], 0
    classes = await company_classes(db, show.company_id)
    if not classes:
        return [], 0

    async def rows(model, owner):
        return (await db.execute(select(model).where(owner))).scalars().all()

    items = show_class_items(
        classes,
        {d.id: d for d in await rows(CompanyDivision, CompanyDivision.company_id == show.company_id)},
        {d.id: d for d in await rows(CompanyDiscipline, CompanyDiscipline.company_id == show.company_id)},
        show.breed_association_id,
        await codes_still_listed(db, classes),
    )
    return fit_to_show(
        [c.id for c in classes],
        items,
        await rows(Division, Division.show_id == show.id),
        await rows(Discipline, Discipline.show_id == show.id),
    )
