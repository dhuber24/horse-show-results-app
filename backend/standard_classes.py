"""Reading an association's class list: its approved classes, and their codes
where it gives them.

One place, because the catalog is a view over a Type 2 dimension and every
caller that wrote its own query would eventually forget that the versions
table holds retired codes too. Everything here reads
`association_standard_classes` (the open versions); the importer in
`routers/standard_class_imports.py`, which loads a file and takes corrections by
hand (`class_code_corrections.py`), is the only thing that writes the versions
table.

**A show is offered the lists of the bodies it runs under** (`lists_for_show`,
2026-12-23, the owner's request): its breed associations', and the list of any
club that sanctions it and keeps one (NRHA). The show's Classes tab puts a picked
class under the show's own division and event, and **only a breed
association's code goes onto the class** (`class_associations`, the owner's
call): a club's code, where one ever exists, is not written. A body with no
list leaves the show as it was -- classes typed in, or read off the bill.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from breed_associations import breed_ids
from division_names import division_key
from models import Association, AssociationStandardClass
from whose import NamesOnShow


async def breed_association_id_for(db: AsyncSession, code: str) -> UUID | None:
    """A breed association's id by its code: whose catalog a path like
    `/aqha-standard-classes` reads (migration 236, in place of the show type)."""
    result = await db.execute(
        select(Association.id).where(
            Association.code == code, Association.association_type == "breed"
        )
    )
    return result.scalar_one_or_none()


async def list_classes(
    db: AsyncSession,
    breed_association_id: UUID,
    *,
    division: str | None = None,
    q: str | None = None,
) -> list[AssociationStandardClass]:
    """Approved classes for one association, in catalog order."""
    stmt = (
        select(AssociationStandardClass)
        .where(AssociationStandardClass.breed_association_id == breed_association_id)
        .order_by(AssociationStandardClass.division, AssociationStandardClass.sort_order)
    )
    if division:
        stmt = stmt.where(AssociationStandardClass.division == division)
    rows = (await db.execute(stmt)).scalars().all()
    if q:
        needle = q.lower()
        rows = [r for r in rows if needle in r.code.lower() or needle in r.name.lower()]
    return list(rows)


async def list_divisions(db: AsyncSession, breed_association_id: UUID) -> list[str]:
    result = await db.execute(
        select(AssociationStandardClass.division)
        .where(AssociationStandardClass.breed_association_id == breed_association_id)
        .distinct()
        .order_by(AssociationStandardClass.division)
    )
    return [row[0] for row in result.all()]


async def lookup(
    db: AsyncSession, breed_association_id: UUID, code: str
) -> AssociationStandardClass | None:
    """One approved class by association code — the validation path's lookup.

    Returns None for a code the association has retired, which is the same
    answer the old per-association tables gave for a code they never had.
    """
    if not code:
        return None
    stmt = (
        select(AssociationStandardClass)
        .where(AssociationStandardClass.breed_association_id == breed_association_id)
        .where(AssociationStandardClass.code == code)
    )
    return (await db.execute(stmt)).scalars().first()


async def lookup_many(
    db: AsyncSession, breed_association_id: UUID, codes: list[str]
) -> dict[str, AssociationStandardClass]:
    """Same as `lookup` for a batch — keyed by code."""
    if not codes:
        return {}
    stmt = (
        select(AssociationStandardClass)
        .where(AssociationStandardClass.breed_association_id == breed_association_id)
        .where(AssociationStandardClass.code.in_(codes))
    )
    rows = (await db.execute(stmt)).scalars().all()
    return {r.code: r for r in rows}


async def lists_for_show(db: AsyncSession, show) -> list[tuple[Association, list[AssociationStandardClass]]]:
    """Every list the show is offered, its breed associations' first: one per
    body it runs under that keeps one. `show` needs its breed associations and
    `sanctioning` loaded, as `show_associations` does."""
    from show_associations import show_bodies

    out = []
    for body in await show_bodies(show, db):
        rows = await list_classes(db, body.id)
        if rows:
            out.append((body, rows))
    return out


def gives_codes(show, association_id: UUID) -> bool:
    """Whether a class picked from this body's list carries its code: only a breed
    association the show runs under (the owner's call, 2026-12-23)."""
    return association_id in breed_ids(show)


def show_class_names(rows: list[AssociationStandardClass]) -> dict[UUID, str]:
    """What a picked class is called on the show's schedule, by catalog row.

    The list's own name, as printed -- except where one list prints the same
    name in two of its divisions (AQHA's "WESTERN PLEASURE" under Amateur and
    under Youth). The schedule is read by day, not by division, so those are
    named with their division in front ("Amateur WESTERN PLEASURE"), or the
    show would run two classes nobody could tell apart. A list whose names say
    their division (APHA's "Am", PtHA's "OP - ") is never touched.
    """
    divisions_by_name: dict[str, set[str]] = defaultdict(set)
    for row in rows:
        divisions_by_name[_name_key(row.name)].add(division_key(row.division))
    names: dict[UUID, str] = {}
    for row in rows:
        name = " ".join(row.name.split())
        if len(divisions_by_name[_name_key(row.name)]) > 1:
            name = f"{row.division.strip()} {name}"
        names[row.id] = name
    return names


def names_on_schedule(show, lists: list[tuple], scheduled: Iterable = ()) -> dict[UUID, str]:
    """`show_class_names` for every list a show is offered, by catalog row. A name
    that two of its associations have is told apart by the association, as its
    divisions are: "Broodmares (AQHA)". `scheduled` is the show's own classes
    (`company_classes_on_show.scheduled`), which keep their names."""
    names = {body.id: show_class_names(rows) for body, rows in lists}
    coming = [(i, name) for i, by_row in names.items() for name in by_row.values()]
    called = NamesOnShow(show, scheduled, coming, _name_key)
    return {row_id: called(i, name) for i, by_row in names.items() for row_id, name in by_row.items()}


def _name_key(name: str) -> str:
    return " ".join((name or "").lower().split())
