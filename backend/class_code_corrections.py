"""Correcting an association's class list by hand (migration 249, the owner's
request, 2026-12-27), and leaving a correction standing when the file is loaded
again.

* **A correction is a new version**, as an upload's change is: the old one
  closes and `replaces_id` points at it. Nothing is updated in place.
* **An upload leaves a correction alone while the file still says what was
  corrected** (`sort_file`): the reader that misread a line will misread it
  again. Once the file says something else, that is the association's news and
  shows as an ordinary change. A class an admin took off the list stays off on
  the same terms.
* **A corrected code follows the class** to the organizations' standard classes
  that carry it, and, where the admin says so, to the shows' classes: both hold
  a copy of the code, and no screen edits either.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Optional
from uuid import UUID

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

import standard_classes
from imports.class_codes import ParsedClass, row_key
from models import (
    AssociationStandardClassVersion as Version,
    Class,
    ClassAssociation,
    CompanyClass,
    Show,
)


def key_of(row: Any) -> str:
    return row_key(row.code, row.division, row.name)


def same_text(a: Any, b: Any) -> bool:
    """Whether two rows say the same class: code, name and division."""
    return all(
        (getattr(a, f) or "").strip() == (getattr(b, f) or "").strip()
        for f in ("code", "name", "division")
    )


def as_loaded(version: Any, by_id: dict[UUID, Any]) -> Optional[Any]:
    """The loaded version a corrected one began as; None for a class added by
    hand. A loaded version is its own."""
    seen = set()
    while version is not None and version.edited_by_hand and version.id not in seen:
        seen.add(version.id)
        version = by_id.get(version.replaces_id)
    return version if version is not None and not version.edited_by_hand else None


@dataclass
class HandWork:
    """An association's corrections, each keyed by what its file said."""
    #: file key -> (the open corrected version, the loaded version it began as)
    corrected: dict[str, tuple[Any, Any]] = field(default_factory=dict)
    #: file key -> the loaded version an admin took off the list
    removed: dict[str, Any] = field(default_factory=dict)


def hand_work(versions: Iterable[Any]) -> HandWork:
    versions = list(versions)
    by_id = {v.id: v for v in versions}
    work = HandWork()
    for v in versions:
        loaded = as_loaded(v, by_id)
        if loaded is None:
            continue
        if v.inactive_date is None and v.edited_by_hand and not same_text(v, loaded):
            work.corrected[key_of(loaded)] = (v, loaded)
        elif v.removed_by_hand:
            work.removed[key_of(loaded)] = loaded
    return work


async def load_hand_work(db: AsyncSession, association_id: UUID) -> HandWork:
    return hand_work(await versions_by_hand(db, association_id))


async def versions_by_hand(db: AsyncSession, association_id: UUID) -> list[Version]:
    """Every version an admin typed or removed, and every one those replaced."""
    replaced = (
        select(Version.replaces_id)
        .where(Version.breed_association_id == association_id)
        .where(Version.replaces_id.is_not(None))
    )
    rows = await db.execute(
        select(Version)
        .where(Version.breed_association_id == association_id)
        .where(or_(Version.edited_by_hand, Version.removed_by_hand, Version.id.in_(replaced)))
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars().all())


def sort_file(
    parsed: list[ParsedClass], current: dict[str, Any], work: HandWork
) -> tuple[list[ParsedClass], list[tuple[ParsedClass, Optional[Any]]], set[str]]:
    """The file's rows with the ones a correction answers taken out: the rows
    left to compare, each one taken out with the version kept in its place
    (None where the class was removed), and the kept versions' keys, which are
    not missing from the file.
    """
    in_file = {key_of(item): item for item in parsed}

    def still_misread(key: str) -> bool:
        item = in_file.get(key)
        return item is not None and key in work.corrected and same_text(item, work.corrected[key][1])

    rest, kept, kept_keys = [], [], set()
    for item in parsed:
        key = key_of(item)
        if still_misread(key):
            version = work.corrected[key][0]
            now = key_of(version)
            # The file may have a class of its own under the corrected code:
            # then the correction is overtaken, and both rows are compared.
            if now == key or now not in in_file or still_misread(now):
                kept.append((item, version))
                kept_keys.add(now)
                continue
        if key not in current and key in work.removed and same_text(item, work.removed[key]):
            kept.append((item, None))
            continue
        rest.append(item)
    return rest, kept, kept_keys


# ── Where a code is in use ───────────────────────────────────────────────────


async def shows_using(db: AsyncSession, association_id: UUID, code: Optional[str]) -> list[Any]:
    """The shows with a class carrying a code, newest first, and how many."""
    if not code:
        return []
    rows = await db.execute(
        select(Show.id, Show.name, Show.start_date, func.count().label("class_count"))
        .join(Class, Class.show_id == Show.id)
        .join(ClassAssociation, ClassAssociation.class_id == Class.id)
        .where(ClassAssociation.breed_association_id == association_id)
        .where(ClassAssociation.association_class_code == code)
        .group_by(Show.id, Show.name, Show.start_date)
        .order_by(Show.start_date.desc(), Show.name)
    )
    return list(rows.all())


async def organizations_using(db: AsyncSession, association_id: UUID, code: Optional[str]) -> int:
    if not code:
        return 0
    return (
        await db.execute(
            select(func.count(func.distinct(CompanyClass.company_id)))
            .where(CompanyClass.association_id == association_id)
            .where(CompanyClass.association_class_code == code)
        )
    ).scalar_one()


async def carry_to_shows(db: AsyncSession, association_id: UUID, old: str, new: str) -> int:
    result = await db.execute(
        update(ClassAssociation)
        .where(ClassAssociation.breed_association_id == association_id)
        .where(ClassAssociation.association_class_code == old)
        .values(association_class_code=new)
        .execution_options(synchronize_session=False)
    )
    return result.rowcount or 0


async def carry_to_organizations(
    db: AsyncSession, association_id: UUID, old: Any, new: Any, old_name: str, new_name: str
) -> int:
    """Give the organizations' standard classes the corrected code and name.

    A class an organization renamed keeps its name, and one whose new name or
    code another of this association's already has there keeps what it has.
    """
    if not old.code:
        return 0
    rows = (
        await db.execute(
            select(CompanyClass)
            .where(CompanyClass.association_id == association_id)
            .where(CompanyClass.association_class_code == old.code)
        )
    ).scalars().all()
    changed = 0
    for row in rows:
        others = (
            await db.execute(
                select(CompanyClass)
                .where(CompanyClass.company_id == row.company_id)
                .where(CompanyClass.association_id == association_id)
                .where(CompanyClass.id != row.id)
            )
        ).scalars().all()
        touched = False
        if new.code != old.code and not any(o.association_class_code == new.code for o in others):
            row.association_class_code = new.code
            touched = True
        if (
            new_name != row.name
            and _fold(row.name) == _fold(old_name)
            and _fold(new_name) not in {_fold(o.name) for o in others}
        ):
            row.name = new_name
            touched = True
        changed += touched
    return changed


async def class_name(db: AsyncSession, association_id: UUID, row_id: UUID) -> str:
    """What a class added from this row is called (`show_class_names`)."""
    rows = await standard_classes.list_classes(db, association_id)
    return standard_classes.show_class_names(rows)[row_id]


def _fold(name: str) -> str:
    return " ".join((name or "").lower().split())
