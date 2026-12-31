"""A show's events and divisions after they have classes (2026-12-02).

The Divisions, Events & Classes setup step renames and removes the rows a show's classes
are in. Both reach the classes already built in them:

* **A rename carries to the classes called just their event and division.** *Add your
  own class*, like the grid there was until 2026-12-30, calls a class
  "{event} {division}" until somebody types a name, so renaming the division
  "Open" to "Open All Ages" would leave "Halter Open" on the schedule, under a
  division nobody can find any more. A class with exactly that name takes the new
  one; one of any other name, typed by hand or a show bill's, keeps its own,
  as does one whose new name another class already has that day (the same-day
  rule in `routers/classes.py`). Where the event or the division is told apart by
  whose it is ("Trail (AQHA)"), its class says so once, at the end: "Trail Amateur
  (AQHA)".

* **A removal can take its classes with it, but never an entry.** A class
  cascades to its entries and placings, so a row whose classes anybody has
  entered is refused whole, by name, the same as the class list's bulk delete.
"""
from typing import Any, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from class_numbers import hash_label
from models import Association, Class, Discipline, Division
from whose import OPEN, plain_name, told_apart


def grid_class_name(event: str, division: str, code: Optional[str] = None) -> str:
    """What a class in this event and division is called until somebody types a name.
    `code` is what tells apart whose it is on a show ("AQHA", or "Open" for an open
    one); an organization's lists tell nothing apart, and leave it out."""
    event, division = event.strip(), division.strip()
    if code is None:
        return f"{event} {division}"
    plain = f"{plain_name(event, code)} {plain_name(division, code)}"
    return plain if plain == f"{event} {division}" else told_apart(plain, code)


def _key(name: str) -> str:
    # The same-day rule's key (`normalized_class_name`): lower(btrim(...)).
    return name.strip().lower()


def grid_rename(class_name: str, old_grid_name: str, new_grid_name: str) -> Optional[str]:
    """The class's new name, or None when it keeps the one it has."""
    if _key(class_name) != _key(old_grid_name) or class_name == new_grid_name:
        return None
    return new_grid_name


async def rename_grid_classes(
    db: AsyncSession,
    show_id: UUID,
    *,
    old_name: str,
    new_name: str,
    discipline_id: Optional[UUID] = None,
    division_id: Optional[UUID] = None,
) -> int:
    """Renames the classes named after an event or a division that is
    being renamed — call it before the row's own name changes. Returns how many."""
    rows = (
        await db.execute(
            select(Class, Discipline.name, Division.name, Association.code)
            .join(Discipline, Class.discipline_id == Discipline.id)
            .join(Division, Class.division_id == Division.id)
            .outerjoin(Association, Association.id == Division.association_id)
            .where(Class.show_id == show_id)
        )
    ).all()
    taken = {(cls.class_date, _key(cls.class_name)) for cls, *_ in rows}
    renamed = 0
    for cls, event, division, code in rows:
        code = code or OPEN
        if discipline_id is not None and cls.discipline_id == discipline_id:
            old, new = grid_class_name(old_name, division, code), grid_class_name(new_name, division, code)
        elif division_id is not None and cls.division_id == division_id:
            old, new = grid_class_name(event, old_name, code), grid_class_name(event, new_name, code)
        else:
            continue
        name = grid_rename(cls.class_name, old, new)
        if name is None:
            continue
        if _key(name) != _key(cls.class_name) and (cls.class_date, _key(name)) in taken:
            continue
        taken.discard((cls.class_date, _key(cls.class_name)))
        taken.add((cls.class_date, _key(name)))
        cls.class_name = name
        renamed += 1
    return renamed


def axis_delete_blocker(noun: str, name: str, classes: list[Any]) -> Optional[str]:
    """Why a division or an event cannot be removed with its classes, or None."""
    blocked = sorted(
        (cls for cls in classes if cls.entries or cls.results),
        key=lambda cls: (cls.class_date, cls.sort_order or 0),
    )
    if not blocked:
        return None
    named = ", ".join(hash_label(cls) for cls in blocked[:3])
    more = len(blocked) - 3
    return (
        f"Nothing was removed. Classes in the {noun} “{name}” have entries or placings: "
        f"{named}{f', and {more} more' if more > 0 else ''}. Remove those "
        f"classes on the Classes tab first, or rename the {noun} instead."
    )
