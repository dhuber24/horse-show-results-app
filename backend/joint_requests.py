"""Asking to be put on somebody's joint membership (migration 247; the owner,
2026-12-27). The rules; `routers/joint_requests.py` is who may do what.

* **The number has to be on GaitDesk first**: somebody with an account has it
  as their own with that association. Whoever asks learns that much and no
  name.
* **The request is addressed to the number, not to a person.** Everybody who
  has it as their own is emailed, and whichever of them answers first settles
  it. The link carries no secret: it opens the Memberships tab, and only
  somebody signed in with that number on their profile finds the request there.
* **Nothing changes until it is accepted.** Then the asker's membership is
  joint on that number, with the holder's date, and the holder's is marked the
  primary one. So a joint membership on file has always been agreed to, and
  both save endpoints refuse one that was not (`require_accepted`).
* **The holder's changes reach the people they accepted** (`carry_to_members`):
  a corrected number or a renewal is theirs too, or the tie would be lost.

This says who is on whose membership. It is not a rule about showing.
"""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from horse_relationships import member_key, registration_key
from membership_cards import copy_card, set_type
from models import Exhibitor, ExhibitorRegistration, JointMembershipRequest, User

#: The most one exhibitor may send in a day: each one emails somebody.
MAX_REQUESTS_PER_DAY = 10


def is_open():
    return (
        JointMembershipRequest.accepted_at.is_(None)
        & JointMembershipRequest.declined_at.is_(None)
        & JointMembershipRequest.withdrawn_at.is_(None)
    )


async def holders_of(
    db: AsyncSession, association_id: UUID, number: Optional[str], asking: UUID,
) -> list[tuple[ExhibitorRegistration, str]]:
    """The memberships with this number as their holder's own, each with the
    holder's email: people with an account, who can answer. One already marked
    the primary comes first."""
    key = member_key(number)
    if not key:
        return []
    rows = await db.execute(
        select(ExhibitorRegistration, User.email)
        .join(Exhibitor, Exhibitor.id == ExhibitorRegistration.exhibitor_id)
        .join(User, User.id == Exhibitor.user_id)
        .where(
            ExhibitorRegistration.association_id == association_id,
            registration_key() == key,
            ExhibitorRegistration.is_joint.is_(False),
            ExhibitorRegistration.exhibitor_id != asking,
        )
        .order_by(ExhibitorRegistration.is_joint_primary.desc(), ExhibitorRegistration.created_at)
    )
    return [(row[0], row[1]) for row in rows.all()]


async def their_membership(
    db: AsyncSession, exhibitor_id: UUID, association_id: UUID,
) -> Optional[ExhibitorRegistration]:
    rows = await db.execute(
        select(ExhibitorRegistration)
        .where(
            ExhibitorRegistration.exhibitor_id == exhibitor_id,
            ExhibitorRegistration.association_id == association_id,
        )
        .options(selectinload(ExhibitorRegistration.association))
    )
    return rows.scalar_one_or_none()


async def is_accepted(
    db: AsyncSession, exhibitor_id: UUID, association_id: UUID, number: Optional[str],
) -> bool:
    """Whether a holder has agreed to this exhibitor being on this number: it is
    on their profile as a joint one, or a holder who accepted still has it as
    their primary (they took it off, and are putting it back)."""
    key = member_key(number)
    if not key:
        return False
    held = await their_membership(db, exhibitor_id, association_id)
    if held is not None and held.is_joint and member_key(held.member_number) == key:
        return True
    found = await db.execute(
        select(JointMembershipRequest.id)
        .join(
            ExhibitorRegistration,
            (ExhibitorRegistration.exhibitor_id == JointMembershipRequest.answered_by_exhibitor_id)
            & (ExhibitorRegistration.association_id == JointMembershipRequest.association_id),
        )
        .where(
            JointMembershipRequest.requester_exhibitor_id == exhibitor_id,
            JointMembershipRequest.association_id == association_id,
            JointMembershipRequest.accepted_at.isnot(None),
            JointMembershipRequest.member_key == key,
            ExhibitorRegistration.is_joint_primary.is_(True),
            registration_key() == key,
        )
        .limit(1)
    )
    return found.first() is not None


async def require_accepted(
    db: AsyncSession, exhibitor_id: UUID, association_id: UUID, number: Optional[str],
) -> tuple[bool, object]:
    """`(is_life, expires_at)` for a joint membership about to be saved: the
    primary member's. Refused where they have not accepted."""
    if not await is_accepted(db, exhibitor_id, association_id, number):
        raise HTTPException(
            409,
            "The primary member has to accept first. Send them a request, and this membership "
            "is added when they accept it.",
        )
    holders = await holders_of(db, association_id, number, exhibitor_id)
    return (holders[0][0].is_life, holders[0][0].expires_at) if holders else (False, None)


def accept(request: JointMembershipRequest, holder: ExhibitorRegistration, theirs: ExhibitorRegistration) -> None:
    """Put the asker on the holder's membership: `theirs` becomes joint on the
    holder's number and date, and the holder's becomes the primary one. A rider
    card on file stands unless the request brought another."""
    holder.is_joint_primary = True
    theirs.is_joint, theirs.is_joint_primary = True, False
    theirs.member_number = holder.member_number
    theirs.is_life, theirs.expires_at = holder.is_life, holder.expires_at
    # The type is the holder's membership's, not theirs.
    set_type(theirs, None)
    if request.card_id is not None or request.card_name is not None:
        copy_card(theirs, request)


async def carry_to_members(db: AsyncSession, holder: ExhibitorRegistration, old_number: Optional[str]) -> None:
    """The primary member changed their number or date: the same for the people
    they accepted onto it. Only those, so typing somebody's number in as one's
    own reaches nobody else's membership."""
    await db.execute(
        update(ExhibitorRegistration)
        .where(
            ExhibitorRegistration.association_id == holder.association_id,
            ExhibitorRegistration.is_joint.is_(True),
            registration_key() == member_key(old_number),
            ExhibitorRegistration.exhibitor_id.in_(
                select(JointMembershipRequest.requester_exhibitor_id).where(
                    JointMembershipRequest.answered_by_exhibitor_id == holder.exhibitor_id,
                    JointMembershipRequest.association_id == holder.association_id,
                    JointMembershipRequest.accepted_at.isnot(None),
                )
            ),
        )
        .values(member_number=holder.member_number, expires_at=holder.expires_at, is_life=holder.is_life)
        .execution_options(synchronize_session=False)
    )


def request_email(*, requester: str, code: str, url: str) -> tuple[str, str]:
    """The request's subject and plain-text body."""
    subject = f"{requester} asks to join your {code} membership on GaitDesk"
    body = (
        "Hi,\n\n"
        f"{requester} has asked to be added as a joint member to your {code} membership on GaitDesk.\n\n"
        f"Sign in to accept or deny it:\n{url}\n\n"
        f"Accepting marks your {code} membership as a joint one, with you as the primary member, "
        "and adds it to their profile. Nothing changes unless you accept. If you don't know them, "
        "deny it.\n"
    )
    return subject, body
