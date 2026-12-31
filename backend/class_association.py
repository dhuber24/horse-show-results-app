"""A class's code, and changing whose a class is (the owner, 2026-12-30: "all classes
either have the association code or none (for open classes)").

* **A breed association's class takes its code from that association's list** as it is
  made, where exactly one class there is the same (`company_classes.Catalog.code_of`).
  One that matches none of them, or could be two, is made without a code, and the Class
  Builder says so for the office to give it one.
* **Whose a class is can be changed** (`give_to`), one class or many: a show read off
  its bill has an All Breed class down as AQHA's, or a show made Open turns out to be
  APHA's. Each class moves to the division and the event of the same names that
  association has on the show (`whose.py`). One it has not got is made: the old one
  itself where every class in it is moving, so that its rules and its numbers stay as
  the office set them, and otherwise a copy.
* **A club's class is approved by its club** (`ClassSanctioning`) at a show that runs
  under a breed association too, so its fee on *Club Fees & Classes* counts it from the
  start. At a show under a club alone that stays the office's to say there: an approved
  class is left out of the show's own charges (`billing.is_club_sanctioned_class`), and
  every class would be.
"""
from __future__ import annotations

from typing import Any, Iterable, Optional
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

import standard_classes
from breed_associations import breed_ids
from company_classes import Catalog
from company_show_rules import REQUIREMENT_COLUMNS, adopt_company_rules
from models import Class, ClassAssociation, ClassSanctioning, Discipline, Division, discipline_divisions
from whose import NamesOnShow, associations_on, codes_of, is_unassigned, plain_name, told_apart

#: A code nobody has said anything about, to look up; None is no code.
LOOK_UP: Any = object()


class ClassLists:
    """What a class carries as its association's at one show: its code, from the list of
    a breed association the show runs under, or its club's approval. Each list is read
    when it is first asked, and once."""

    def __init__(self, db: AsyncSession, show: Any):
        self._db = db
        breeds = set(breed_ids(show))
        self._codes = {i: code for i, code in associations_on(show).items() if i in breeds}
        self._clubs = set(associations_on(show)) - breeds if breeds else set()
        self._read: dict[UUID, Catalog] = {}

    async def _list(self, association_id: Optional[UUID]) -> Optional[Catalog]:
        if association_id not in self._codes:
            return None
        if association_id not in self._read:
            rows = await standard_classes.list_classes(self._db, association_id)
            self._read[association_id] = Catalog(self._codes[association_id], association_id, rows)
        return self._read[association_id]

    async def code_of(self, association_id: Optional[UUID], name: str, division: Optional[str]) -> Optional[str]:
        """The code of the one class on this association's list that is the same. None
        for an open class, a club's, and one the list has none or several of."""
        listed = await self._list(association_id)
        if listed is None:
            return None
        bracket = None if is_unassigned(division) else plain_name(division or "", listed.code)
        return listed.code_of(plain_name(name, listed.code), bracket)

    async def as_listed(self, association_id: Optional[UUID], code: str) -> Optional[str]:
        """A code somebody typed as this association's list has it, or None where it has
        none such."""
        listed = await self._list(association_id)
        row = listed.coded.by_code.get(code.strip().upper()) if listed else None
        return row.code if row else None

    def new_rows(
        self, class_id: UUID, association_id: Optional[UUID], code: Optional[str], approved_by: Iterable[UUID] = ()
    ) -> list[Any]:
        """What a class just made carries: its code, and the approval of its own club and
        of any other that approves it."""
        rows: list[Any] = []
        if code:
            rows.append(ClassAssociation(
                class_id=class_id, breed_association_id=association_id, association_class_code=code
            ))
        clubs = [*approved_by, *([association_id] if association_id in self._clubs else [])]
        rows += [ClassSanctioning(class_id=class_id, association_id=club_id) for club_id in dict.fromkeys(clubs)]
        return rows

    def set_code(self, cls: Class, association_id: Optional[UUID], code: Optional[str]) -> None:
        """Make this the class's only code, or leave it none. `cls` needs its
        `associations`, as an ordinary read of it has."""
        kept = next((row for row in cls.associations if code and row.breed_association_id == association_id), None)
        if kept is not None:
            kept.association_class_code = code
        elif code:
            kept = ClassAssociation(breed_association_id=association_id, association_class_code=code)
        cls.associations = [kept] if kept is not None else []

    def set_club(self, cls: Class, was: Optional[UUID], association_id: Optional[UUID]) -> None:
        """Its club's approval, now that it is another's than `was`. An approval by any
        other club stays: that is the office's own, on Club Fees & Classes."""
        if was == association_id:
            return
        kept = [row for row in cls.sanctioning if row.association_id != was]
        if association_id in self._clubs and all(row.association_id != association_id for row in kept):
            kept.append(ClassSanctioning(association_id=association_id))
        cls.sanctioning = kept


async def give_to(
    db: AsyncSession, show: Any, classes: Iterable[Class], association_id: Optional[UUID], code: Any = LOOK_UP
) -> None:
    """Make these classes an association's, or open ones (None), with `code` or the one
    its list has for each. The caller has checked that the show runs under it and that
    the code is on its list. Flushes; the caller commits."""
    classes = list(classes)
    lists = ClassLists(db, show)
    divisions, events = [
        list((await db.execute(select(model).where(model.show_id == show.id))).scalars().all())
        for model in (Division, Discipline)
    ]
    on_show = associations_on(show)
    left = await codes_of(db, {row.association_id for row in [*divisions, *events]} - on_show.keys())
    codes = {**left, **on_show}
    whose = {row.id: row.association_id for row in divisions}
    called = {row.id: row.name for row in divisions}
    moving = [c for c in classes if whose[c.division_id] != association_id]
    moving_ids = {c.id for c in moving}
    schedule = (
        await db.execute(
            select(Class.id, Class.class_date, Class.class_name, Class.division_id, Class.discipline_id).where(
                Class.show_id == show.id
            )
        )
    ).all()
    made: list[Any] = []

    def move_to(rows: list[Any], old_id: UUID, column: str) -> Any:
        """The association's own row for the classes moving out of this one."""
        old = next(row for row in rows if row.id == old_id)
        if old.association_id == association_id:
            return old
        names = NamesOnShow(show, rows, left=left)
        name = names.plain(old.association_id, old.name)
        held = names.row(association_id, name)
        if held is not None:
            return held
        if not any(getattr(c, column) == old_id and c.id not in moving_ids for c in schedule):
            others = NamesOnShow(show, [row for row in rows if row is not old], left=left)
            old.association_id, old.name = association_id, others(association_id, name)
            return old
        kept = (*REQUIREMENT_COLUMNS, "age_min", "age_max") if column == "division_id" else ("default_score_type",)
        row = type(old)(
            id=uuid4(), show_id=show.id, name=names(association_id, name), association_id=association_id,
            sort_order=old.sort_order, **{field: getattr(old, field) for field in kept},
        )
        rows.append(row)
        made.append(row)
        return row

    homes = {
        c.id: (move_to(events, c.discipline_id, "discipline_id"), move_to(divisions, c.division_id, "division_id"))
        for c in moving
    }
    db.add_all(made)
    await db.flush()
    if homes:
        # A class's row points at its (event, division) pair, so that goes first.
        await db.execute(
            insert(discipline_divisions)
            .values([
                {"discipline_id": e, "division_id": d} for e, d in {(event.id, d.id) for event, d in homes.values()}
            ])
            .on_conflict_do_nothing()
        )
    taken = {(day, _key(name)) for class_id, day, name, *_ in schedule if class_id not in moving_ids}
    for c in moving:
        event, division = homes[c.id]
        was = whose[c.division_id]
        c.class_name = _name_as(c, codes.get(was) if was else None, association_id, codes, taken)
        taken.add((c.class_date, _key(c.class_name)))
        c.discipline_id, c.division_id = event.id, division.id
        lists.set_club(c, was, association_id)
    called.update((row.id, row.name) for row in divisions)
    for c in classes:
        found = await lists.code_of(association_id, c.class_name, called[c.division_id]) if code is LOOK_UP else code
        lists.set_code(c, association_id, found)
    await db.flush()
    await adopt_company_rules(
        db,
        show,
        division_ids=[row.id for row in made if isinstance(row, Division)],
        discipline_ids=[row.id for row in made if isinstance(row, Discipline)],
    )


def _key(name: str) -> str:
    return name.strip().lower()


def _name_as(cls: Class, was: Optional[str], association_id: Optional[UUID], codes: dict, taken: set) -> str:
    """The class's name with whose it is now, where the name says: *Broodmares (APHA)*
    becomes *Broodmares (AQHA)*, or *Broodmares* as an open class. It keeps the one it has
    where another class that day has the new one."""
    plain = plain_name(cls.class_name, was)
    if plain == cls.class_name:
        return plain
    name = told_apart(plain, codes[association_id]) if association_id else plain
    return cls.class_name if (cls.class_date, _key(name)) in taken else name


__all__ = ["LOOK_UP", "ClassLists", "give_to"]
