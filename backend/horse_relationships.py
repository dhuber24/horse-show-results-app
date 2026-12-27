"""How exhibitors, their memberships and their horses are tied together
(migrations 246 and 247; the owner, 2026-12-27).

Two facts, kept apart because neither says the other:

* **A joint membership** (`is_joint` on a membership). The exhibitor holds none
  of their own with that association and is on somebody else's, so they give the
  **primary member's** number. That number is the tie: whoever has it with the
  same association as their own is the primary member. Never the rider card's
  number, which is each rider's own. The holder has agreed to it: nobody's
  membership becomes joint until they accept the request (`joint_requests`).
  Theirs is then the primary one (`is_joint_primary`), and while they have that
  switched off nobody is shown as being on it.
* **A co-owner** (`exhibitor_horses.is_co_owner`). A rider of the horse who owns
  it together with its owner of record, as the owner says on its People tab.
  Two people who each hold a membership of their own share no number, so this
  cannot be worked out from one.

**Recorded and shown, nothing more** (the owner: "I don't want you to build
rules"). Neither refuses an entry, and neither gives anybody access: a co-owner
or a joint member still cannot edit the horse or read its papers, which stay
with `horses.owner_exhibitor_id`.

**A number names nobody by itself.** Anyone can type one, so a screen names the
other person only where the reader already knows them: they share a horse, one
of them accepted the other, or the reader is an office with both at its show.
"""
from __future__ import annotations

import re
from typing import Iterable, NamedTuple, Optional
from uuid import UUID

from sqlalchemy import func, or_, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from models import (
    Association,
    Exhibitor,
    ExhibitorHorse,
    ExhibitorRegistration,
    Horse,
    JointMembershipRequest,
)

OWNER = "owner"
CO_OWNER = "co_owner"
RIDER = "rider"


def member_key(number: Optional[str]) -> str:
    """A membership number as two people may type it differently: its letters
    and digits alone, in capitals. Mirrors the index in migration 246."""
    return re.sub(r"[^0-9A-Z]", "", (number or "").upper())


def registration_key():
    """`member_key` of a profile's membership, in SQL."""
    return func.regexp_replace(func.upper(ExhibitorRegistration.member_number), "[^0-9A-Z]", "", "g")


class Member(NamedTuple):
    """One exhibitor's membership with one association."""

    exhibitor_id: UUID
    name: str
    association_id: UUID
    code: str
    key: str
    is_joint: bool
    # False for somebody's own membership that they have not said is a joint
    # one (migration 247). A show's copy may have been taken before they
    # accepted anybody, so there the number alone ties them.
    shares: bool = True


class JointMemberships:
    """The memberships some people hold, and who is on whose."""

    def __init__(self, members: Iterable[Member]):
        self._by_number: dict = {}
        for member in members:
            if member.key:
                self._by_number.setdefault((member.association_id, member.key), []).append(member)

    def others(self, exhibitor_id, association_id, number, is_joint: bool) -> list[Member]:
        """Everybody else on the same membership. Nobody where no one on it is
        joint: two records with one number are then one person twice, or a
        number mistyped, and say nothing about who belongs together."""
        on_it = self._by_number.get((association_id, member_key(number)), [])
        if any(m.exhibitor_id == exhibitor_id and not m.shares for m in on_it):
            return []
        found = [m for m in on_it if m.exhibitor_id != exhibitor_id and m.shares]
        # On a joint membership that is all of them. Its primary member is only
        # tied to the people who say they are on it.
        return found if is_joint else [m for m in found if m.is_joint]

    def shared_codes(self, one, other) -> list[str]:
        """The associations two people are on one membership with."""
        codes = set()
        for members in self._by_number.values():
            ours = [m for m in members if m.exhibitor_id == one and m.shares]
            theirs = [m for m in members if m.exhibitor_id == other and m.shares]
            if ours and theirs and any(m.is_joint for m in ours + theirs):
                codes.add(members[0].code)
        return sorted(codes)


def members_of(exhibitor_id, name: str, registrations: Iterable) -> list[Member]:
    """An exhibitor's memberships, from their profile or a show's copy."""
    return [
        Member(
            exhibitor_id, name, reg.association_id,
            reg.association.code if getattr(reg, "association", None) else "",
            member_key(reg.member_number), bool(getattr(reg, "is_joint", False)),
        )
        for reg in registrations or []
    ]


async def _load_members(db: AsyncSession, condition) -> list[Member]:
    rows = await db.execute(
        select(
            Exhibitor.id, Exhibitor.full_name, ExhibitorRegistration.association_id, Association.code,
            ExhibitorRegistration.member_number, ExhibitorRegistration.is_joint,
            ExhibitorRegistration.is_joint_primary,
        )
        .join(ExhibitorRegistration, ExhibitorRegistration.exhibitor_id == Exhibitor.id)
        .join(Association, Association.id == ExhibitorRegistration.association_id)
        .where(ExhibitorRegistration.member_number.isnot(None), condition)
        .order_by(Exhibitor.full_name)
    )
    return [
        Member(
            row.id, row.full_name, row.association_id, row.code, member_key(row.member_number), row.is_joint,
            shares=row.is_joint or row.is_joint_primary,
        )
        for row in rows.all()
    ]


# ── A person's own memberships ────────────────────────────────────────────────


async def _shares_a_horse(db: AsyncSession, exhibitor_id: UUID) -> set[UUID]:
    """The exhibitors who own or ride a horse this one owns or rides: people
    whose names the horse's own page already shows them."""
    mine = select(Horse.id).where(
        or_(
            Horse.owner_exhibitor_id == exhibitor_id,
            Horse.id.in_(select(ExhibitorHorse.horse_id).where(ExhibitorHorse.exhibitor_id == exhibitor_id)),
        )
    )
    riders = await db.execute(select(ExhibitorHorse.exhibitor_id).where(ExhibitorHorse.horse_id.in_(mine)))
    owners = await db.execute(
        select(Horse.owner_exhibitor_id).where(Horse.id.in_(mine), Horse.owner_exhibitor_id.isnot(None))
    )
    return {row[0] for row in riders.all()} | {row[0] for row in owners.all()}


async def _agreed_with(db: AsyncSession, exhibitor_id: UUID) -> set[UUID]:
    """The people this exhibitor accepted onto their membership, or was accepted
    by: the request, or accepting it, told each who the other is."""
    rows = await db.execute(
        select(JointMembershipRequest.requester_exhibitor_id, JointMembershipRequest.answered_by_exhibitor_id)
        .where(
            JointMembershipRequest.accepted_at.isnot(None),
            or_(
                JointMembershipRequest.requester_exhibitor_id == exhibitor_id,
                JointMembershipRequest.answered_by_exhibitor_id == exhibitor_id,
            ),
        )
    )
    return {person for row in rows.all() for person in row if person is not None}


async def joint_people(db: AsyncSession, exhibitor_id: UUID, registrations: Iterable) -> dict:
    """`{association_id: [{"name", "is_holder"}]}` for the people on each of an
    exhibitor's memberships with them. A name is None for somebody they neither
    share a horse with nor agreed with (see the module docstring)."""
    numbered = [reg for reg in registrations or [] if member_key(reg.member_number)]
    if not numbered:
        return {}
    found = JointMemberships(
        await _load_members(
            db,
            tuple_(ExhibitorRegistration.association_id, registration_key()).in_(
                [(reg.association_id, member_key(reg.member_number)) for reg in numbered]
            ),
        )
    )
    others = {
        reg.association_id: found.others(
            exhibitor_id, reg.association_id, reg.member_number, bool(getattr(reg, "is_joint", False))
        )
        for reg in numbered
    }
    if not any(others.values()):
        return {}
    known = await _shares_a_horse(db, exhibitor_id) | await _agreed_with(db, exhibitor_id)
    return {
        association_id: [
            {"name": m.name if m.exhibitor_id in known else None, "is_holder": not m.is_joint} for m in people
        ]
        for association_id, people in others.items()
        if people
    }


# ── A horse's owners and riders ───────────────────────────────────────────────


class HorseTies:
    """Who owns some horses, who rides them, and which of those people are on
    one membership."""

    def __init__(self, links: Iterable, names: dict, joint: JointMemberships):
        self.joint = joint
        self._names = names
        self._links = {(link.horse_id, link.exhibitor_id): link for link in links}

    def co_owner_ids(self, horse) -> list:
        """In the order the links were made; never the owner of record."""
        return [
            exhibitor_id
            for (horse_id, exhibitor_id), link in self._links.items()
            if horse_id == horse.id and link.is_co_owner and exhibitor_id != horse.owner_exhibitor_id
        ]

    def co_owner_names(self, horse) -> list[str]:
        return [self._names[i] for i in self.co_owner_ids(horse) if i in self._names]

    def role(self, horse, exhibitor_id) -> str:
        if exhibitor_id is not None and horse.owner_exhibitor_id == exhibitor_id:
            return OWNER
        return CO_OWNER if exhibitor_id in self.co_owner_ids(horse) else RIDER

    def relationship(self, horse, exhibitor_id) -> Optional[str]:
        """How a rider is related to the owner, as the horse's People tab says."""
        link = self._links.get((horse.id, exhibitor_id))
        return link.relationship_to_owner if link and self.role(horse, exhibitor_id) != OWNER else None

    def tie(self, horse, exhibitor_id) -> dict:
        """How one exhibitor stands to one horse, for a screen."""
        owner_id = horse.owner_exhibitor_id
        owner = self._names.get(owner_id) or (getattr(horse, "owner_name", None) or "").strip() or None
        owners = ([(owner_id, owner)] if owner else []) + [
            (i, self._names[i]) for i in self.co_owner_ids(horse) if i in self._names
        ]
        role = self.role(horse, exhibitor_id)
        return {
            "role": role,
            # Everybody else who owns it: the ones this rider owns it with, or
            # the ones whose horse they ride.
            "other_owners": [name for i, name in owners if i is None or i != exhibitor_id],
            # The associations they are on the owner's membership with.
            "joint_codes": (
                self.joint.shared_codes(exhibitor_id, owner_id) if owner_id and role != OWNER else []
            ),
            "relationship_to_owner": self.relationship(horse, exhibitor_id),
        }


async def load_horse_ties(
    db: AsyncSession, horses: Iterable, members: Iterable[Member] = (), known_ids: Iterable = (),
) -> HorseTies:
    """The ties of `horses` (each with `id` and `owner_exhibitor_id`).

    `members` are memberships already in hand -- a show's own copies -- for the
    exhibitors in `known_ids`, whose profiles are then not read: a show goes by
    what the exhibitor gave it. Everybody else's come from the profile."""
    horses = list(horses)
    horse_ids = [h.id for h in horses]
    links = []
    if horse_ids:
        links = list(
            (await db.execute(
                select(ExhibitorHorse)
                .where(ExhibitorHorse.horse_id.in_(horse_ids))
                .order_by(ExhibitorHorse.created_at)
            )).scalars().all()
        )
    people = {link.exhibitor_id for link in links} | {h.owner_exhibitor_id for h in horses if h.owner_exhibitor_id}
    names = {}
    if people:
        rows = await db.execute(select(Exhibitor.id, Exhibitor.full_name).where(Exhibitor.id.in_(people)))
        names = {row.id: row.full_name for row in rows.all()}
    unread = people - set(known_ids)
    loaded = await _load_members(db, Exhibitor.id.in_(unread)) if unread else []
    return HorseTies(links, names, JointMemberships([*members, *loaded]))


async def forget_owner_ties(db: AsyncSession, horse_id: UUID) -> None:
    """A horse changed hands: who owned it with the old owner, and how each
    rider was related to them, say nothing about the new one."""
    await db.execute(
        update(ExhibitorHorse)
        .where(ExhibitorHorse.horse_id == horse_id)
        .values(is_co_owner=False, relationship_to_owner=None)
        .execution_options(synchronize_session=False)
    )
