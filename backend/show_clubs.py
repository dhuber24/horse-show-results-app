"""The clubs that sanction a show, picked on Step 1 beside its breed associations
(the owner's request, 2026-12-29; on the Sanctioning step before that).

Which clubs is all Step 1 asks. What each charges and which classes it approves are
the Club Fees & Classes step's, which needs the show's classes, so a club picked here
starts with no fee and no class.

**Taking a club off takes its approval off the show's classes too.** Left behind, a
class approved by no club of the show still read as a club's in `billing`, and the
show's own per-class charges passed over it. Step 1 says how many classes before it
does so. Its own classes stay on the schedule as its own (`whose.py`), so one put back
approves them again: a club's class has its approval from the start.
"""
from __future__ import annotations

from typing import Iterable
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from breed_associations import breed_ids
from models import Association, Class, ClassSanctioning, Division, ShowSanctioning


def club_ids(show) -> list[UUID]:
    return [row.association_id for row in show.sanctioning or []]


async def require_clubs(
    db: AsyncSession, association_ids: Iterable[UUID], *, current: Iterable[UUID] = ()
) -> list[Association]:
    """These clubs, each once, for a show to be sanctioned by. Refuses one that is
    not a club, and a retired one unless the show already has it."""
    wanted = list(dict.fromkeys(association_ids))
    if not wanted:
        return []
    found = {
        club.id: club for club in (await db.execute(select(Association).where(Association.id.in_(wanted)))).scalars()
    }
    kept = set(current)
    for club_id in wanted:
        club = found.get(club_id)
        if club is None or club.association_type != "club" or not (club.is_active or club.id in kept):
            raise HTTPException(
                422, "One of those clubs is no longer listed. Reload the page and pick again."
            )
    return [found[i] for i in wanted]


async def drop_approvals(db: AsyncSession, show_id: UUID, association_ids: Iterable[UUID]) -> None:
    """Take these clubs' approval off every class of the show."""
    association_ids = list(association_ids)
    if not association_ids:
        return
    await db.execute(
        delete(ClassSanctioning)
        .where(ClassSanctioning.association_id.in_(association_ids))
        .where(ClassSanctioning.class_id.in_(select(Class.id).where(Class.show_id == show_id)))
        .execution_options(synchronize_session=False)
    )


async def _approve_their_own(db: AsyncSession, show, association_ids: Iterable[UUID]) -> None:
    """Give clubs just put on the show their approval of any classes on it that are their
    own. Only beside a breed association, as `class_association.py` does."""
    association_ids = list(association_ids)
    if not association_ids or not breed_ids(show):
        return
    own = await db.execute(
        select(Class.id, Division.association_id)
        .join(Division, Division.id == Class.division_id)
        .where(Class.show_id == show.id, Division.association_id.in_(association_ids))
    )
    db.add_all([ClassSanctioning(class_id=class_id, association_id=club_id) for class_id, club_id in own.all()])


async def set_clubs(db: AsyncSession, show, clubs: Iterable[Association]) -> None:
    """Make these the clubs that sanction the show, and no others. One it has keeps
    its fee. `show` must be flushed; the caller commits."""
    clubs = list(clubs)
    rows = {row.association_id: row for row in show.sanctioning or []}
    gone = set(rows) - {club.id for club in clubs}
    new = {club.id for club in clubs} - set(rows)
    show.sanctioning = [
        rows.get(club.id) or ShowSanctioning(association_id=club.id, association=club, fee_amount_cents=0, fee_unit="per_entry")
        for club in clubs
    ]
    await db.flush()
    await drop_approvals(db, show.id, gone)
    await _approve_their_own(db, show, new)


__all__ = ["club_ids", "drop_approvals", "require_clubs", "set_clubs"]
