"""Horse and Exhibitor Class Eligibility, a check the registration desk may do
(migration 252; the owner's request, 2026-12-28).

Where a show asks for it (`shows.requires_class_eligibility_check`, off until
its office turns it on), the office confirms that an exhibitor and their horse
are both eligible for the classes they entered. **The office decides, and
GaitDesk works nothing out**: who is an amateur, and which horse is a junior
one, is each association's rule, read off cards and papers by the person at the
counter. A sign-off only records, and nothing here stops an entry.

One sign-off covers one exhibitor on one horse. Every desk sign-off is kept
with the value it was held against, and here that is the classes it covered. A
class entered since is not among them, so the check comes back for it. A class
scratched since brings nothing back.
"""
from __future__ import annotations

from typing import Iterable, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import Class, Entry, ShowVerification

KIND = "class_eligibility"


async def classes_entered(
    db: AsyncSession,
    show_id: UUID,
    exhibitor_id: Optional[UUID] = None,
    horse_id: Optional[UUID] = None,
) -> dict[tuple[UUID, UUID], list[dict]]:
    """The classes each exhibitor has entered on each horse here, in the show's
    order and less the scratched ones: everybody's, or one pair's."""
    query = (
        select(Entry.exhibitor_id, Entry.horse_id, Class.id, Class.class_number, Class.class_name)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id, Entry.horse_id.isnot(None), Entry.status != "WITHDRAWN")
        .order_by(Class.class_date, Class.sort_order.nulls_last(), Class.class_number)
    )
    if exhibitor_id is not None:
        query = query.where(Entry.exhibitor_id == exhibitor_id)
    if horse_id is not None:
        query = query.where(Entry.horse_id == horse_id)

    # By class, because some classes take the same pair more than once.
    by_pair: dict[tuple[UUID, UUID], dict[UUID, dict]] = {}
    for exhibitor, horse, class_id, number, name in (await db.execute(query)).all():
        by_pair.setdefault((exhibitor, horse), {})[class_id] = {
            "class_id": class_id,
            "class_number": number,
            "class_name": name,
        }
    return {pair: list(classes.values()) for pair, classes in by_pair.items()}


def value_to_sign(entered: list[dict], shown: Iterable[UUID]) -> str:
    """What a sign-off made now covers, as `show_verifications.verified_value`:
    the classes the office was looking at that are still entered. One entered
    while the page was open was never checked, so it is left out and the check
    comes back for it. Empty where nothing it was looking at is left."""
    shown = set(shown)
    return ",".join(sorted(str(c["class_id"]) for c in entered if c["class_id"] in shown))


def build_check(entered: list[dict], verification: Optional[ShowVerification]) -> Optional[dict]:
    """One exhibitor and horse on the desk, or None with no class to check.

    `added` marks the classes entered since the last sign-off, which are what
    make it stale."""
    if not entered:
        return None
    covered = set(verification.verified_value.split(",")) if verification else set()
    classes = [{**c, "added": bool(verification) and str(c["class_id"]) not in covered} for c in entered]
    if verification is None:
        status = "unverified"
    else:
        status = "stale" if any(c["added"] for c in classes) else "verified"
    return {
        "status": status,
        "classes": classes,
        "verification_id": verification.id if verification else None,
        "verified_by_name": verification.verified_by_name if verification else None,
        "verified_at": verification.created_at if verification else None,
        "note": verification.note if verification else None,
    }
