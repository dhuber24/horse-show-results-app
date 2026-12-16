"""Building the declarations recorded against an entry (migration 118).

Shared by both entry doors — the show desk (`routers/entries.py`) and the
exhibitor's own class registration (`routers/show_registration.py`) — for the
same reason the rules themselves are: a check written into one router protects
one door out of two.

The caller says the entrant signed. The *words* are the class's division's own
statement (`divisions.attestation_text`, Show Rules, migration 225), copied into
the row here, so a client cannot compose the sentence it is attesting to. That
mirrors the rule that a paperwork verification never accepts its own value.
A division with no statement takes none.
"""
from __future__ import annotations

from typing import Iterable, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies import safe_uuid
from models import EntryAttestation, User
from division_requirements import STATEMENT_KIND, wants_statement


async def _attester_name(user_id: Optional[str], db: AsyncSession) -> Optional[str]:
    """The declaring user's display name, snapshotted onto the row.

    Denormalized like `coggins_override_audit.overridden_by_name`: a declaration
    that becomes anonymous when the account is deleted is not much of a record.
    """
    uid = safe_uuid(user_id) if user_id else None
    if uid is None:
        return None
    result = await db.execute(select(User).where(User.id == uid))
    user = result.scalar_one_or_none()
    if user is None:
        return None
    return user.full_name or " ".join(
        part for part in [user.first_name, user.last_name] if part
    ).strip() or None


async def build_attestations(
    kinds: Iterable[str],
    statement: Optional[str],
    user_id: Optional[str],
    db: AsyncSession,
) -> list[EntryAttestation]:
    """The signed statement's row, where the division has one and it was signed.

    `statement` is the division's `attestation_text`. Returned unattached: the
    caller assigns it to `entry.attestations`, and the relationship cascade
    writes it on commit.
    """
    text = (statement or "").strip()
    if not text or not wants_statement(kinds):
        return []
    uid: Optional[UUID] = safe_uuid(user_id) if user_id else None
    return [
        EntryAttestation(
            kind=STATEMENT_KIND,
            statement=text,
            attested_by_user_id=uid,
            attested_by_name=await _attester_name(user_id, db),
        )
    ]
