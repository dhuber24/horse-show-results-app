"""Stalling groups: exhibitors who stall together (migration 216).

A barn, a saddle club, a handful of friends: they share tack stalls, want their
stalls side by side, and often one person pays for everybody's. WSCA runs it on
a paper group form -- group name, barn preference, every horse with its stall
option, "name on the account that paid for the stall online" -- emailed to the
stalling coordinator. Here the group builds itself, and three rules follow.

**A group is one booking for every stall check.** The tack stall one member
books is met by the horse stalls the others book; a horse whose stall the
leader booked is covered; an Early Move-In Pass may move in a group-mate's
stall. `stabling.stall_checks` is unchanged -- it is handed the group's pooled
booking and horses instead of one exhibitor's (`pool_for`), counted period by
period as before, so WSCA's "horses sharing must all be the same stalling
option" still holds. Only members at the show count (`teams.at_show`): an
invite accepted before signing up, or a cancelled registration, brings nothing.

**Who pays is whose account holds the stall.** No money moves between bills.
The leader chooses how the group pays (`show_stall_groups.pays`):

* `each` -- every member books their own stalls, so every bill itemizes its own
  stall, and somebody books the tack stall.
* `leader` -- the leader books everybody's stalls on their own bill, and the
  others are **refused** booking any line priced per stall at sign-up
  (`leader_pays_refusal`). This is an exception to "stall checks are flags,
  never refusals" (`stabling.py`), at the user's request: it is the double
  payment WSCA's instructions warn about ("there will not be refunds for
  miscommunication"), and it is the group's own rule, not one GaitDesk imposes.
  Only what a save *adds* is refused, so a member who booked before joining can
  still save the rest of their sign-up, or take their stall off. The office's
  bookings are never refused.

**Exhibitors change groups until the close date; the office always can.** The
office offers groups at a show (`shows.stall_groups_enabled`) and may set the
last day exhibitors change them (`shows.stall_groups_close_on`, inclusive);
with none, until the show starts (`groups_open`). Turned off, groups are kept
and ignored, and the checks go back to one exhibitor at a time.

One group per exhibitor per show, exactly one leader, members in the order the
group wants its stalls. Members join by accepting an email invite.
"""
from __future__ import annotations

import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import date
from typing import Iterable, Mapping, Optional
from uuid import UUID

from sqlalchemy import and_, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

EACH = "each"
LEADER = "leader"
PAYS = (EACH, LEADER)

GROUP_LEADER_PAYS = "GROUP_LEADER_PAYS"

# Mirrors `stabling.STALL_UNIT`, which imports this module.
_STALL_UNIT = "per_stall"

# The longest name `ck_show_stall_groups_name` takes.
NAME_MAX = 80
# Addresses one invite call may send to: a barn's worth, not a mailing list.
INVITES_PER_CALL = 30

# An invite's state, as the join page reads it.
INVITE_OPEN = "open"
INVITE_ACCEPTED = "accepted"
INVITE_REVOKED = "revoked"
INVITE_CLOSED = "closed"

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@dataclass(frozen=True)
class GroupView:
    """A group as the stall checks read it."""

    id: UUID
    name: str
    pays: str
    # The leader's exhibitor id and name, or None while the group has none.
    leader_id: Optional[UUID]
    leader_name: Optional[str]
    # Everybody in the group, in stall order.
    member_ids: tuple[UUID, ...]
    # Those of them at the show -- the members whose stalls and horses count.
    at_show_ids: tuple[UUID, ...]


# ── The rules ────────────────────────────────────────────────────────────────


def groups_on(show) -> bool:
    """Whether the office offers stalling groups at this show."""
    return bool(getattr(show, "stall_groups_enabled", False))


def groups_open(show, today: date) -> bool:
    """Whether exhibitors may still change groups at this show: through the
    close date, or with none, until the show's first day. The office always
    may."""
    close_on = getattr(show, "stall_groups_close_on", None)
    if close_on is not None:
        return today <= close_on
    start = getattr(show, "start_date", None)
    return start is None or today < start


def pooled_booking(bookings: Iterable[Mapping[UUID, int]]) -> dict[UUID, int]:
    """Several bookings as one: each fee line's quantities added up."""
    out: dict[UUID, int] = {}
    for booked in bookings:
        for fee_id, quantity in booked.items():
            if quantity:
                out[fee_id] = out.get(fee_id, 0) + quantity
    return out


def pooled_horse_days(
    horse_days: Iterable[Mapping[UUID, tuple[str, set[date]]]],
) -> dict[UUID, tuple[str, set[date]]]:
    """Several exhibitors' horses as one stable. A horse two members both show
    -- siblings on the family horse -- is one horse needing one stall, on every
    day either of them shows it."""
    out: dict[UUID, tuple[str, set[date]]] = {}
    for horses in horse_days:
        for horse_id, (name, days) in horses.items():
            held = out.get(horse_id)
            out[horse_id] = (name, set(days)) if held is None else (held[0], held[1] | set(days))
    return out


def pool_for(
    group: Optional[GroupView],
    exhibitor_id: UUID,
    booked_by: Mapping[UUID, Mapping[UUID, int]],
    horse_days_by: Mapping[UUID, Mapping[UUID, tuple[str, set[date]]]],
    own: Optional[Mapping[UUID, int]] = None,
) -> tuple[dict[UUID, int], dict[UUID, tuple[str, set[date]]]]:
    """The booking and the horses the stall checks read for this exhibitor:
    their own, or with a group their group's.

    `own` stands in for what this exhibitor holds -- the sign-up form asking
    about a booking it has not saved. It counts even before they are at the
    show, because it is the booking that would put them there.
    """
    mine = dict(own) if own is not None else dict(booked_by.get(exhibitor_id, {}))
    if group is None:
        return mine, dict(horse_days_by.get(exhibitor_id, {}))
    others = [m for m in group.at_show_ids if m != exhibitor_id]
    booked = pooled_booking([*(booked_by.get(m, {}) for m in others), mine])
    horses = pooled_horse_days(horse_days_by.get(m, {}) for m in [*others, exhibitor_id])
    return booked, horses


def labelled(checks: list[dict], group: Optional[GroupView]) -> list[dict]:
    """The checks, each saying it is the group's count where it is."""
    if group is None:
        return checks
    return [{**check, "group": group.name} for check in checks]


def leader_pays_refusal(
    group: Optional[GroupView],
    exhibitor_id: UUID,
    fees: Iterable,
    requested: Mapping[UUID, int],
    saved: Mapping[UUID, int],
) -> Optional[dict]:
    """The refusal for a member of a leader-pays group booking a stall of their
    own, or None.

    Any line priced per stall -- a box, tie or tack stall, or an add-on such as
    the Early Move-In Pass -- and only more of it than they hold (`saved`), so
    a stall booked before joining can be kept or taken off. The leader is never
    refused, and neither is anybody outside a leader-pays group.
    """
    if group is None or group.pays != LEADER or group.leader_id == exhibitor_id:
        return None
    for fee in fees:
        if getattr(fee, "unit", None) != _STALL_UNIT:
            continue
        if requested.get(fee.id, 0) > saved.get(fee.id, 0):
            leader = group.leader_name or "Your group's leader"
            return {
                "code": GROUP_LEADER_PAYS,
                "message": (
                    f"{leader} books the stalls for {group.name}, so your stalls go on "
                    "their bill. Ask them to add yours, or leave the group to book your own."
                ),
                "show_fee_id": str(fee.id),
            }
    return None


def clean_name(name: Optional[str]) -> Optional[str]:
    """A group's name as stored: spaces collapsed, or None where nothing is
    left or it is too long for `ck_show_stall_groups_name`."""
    cleaned = " ".join((name or "").split())
    return cleaned if 0 < len(cleaned) <= NAME_MAX else None


def clean_email(email: Optional[str]) -> Optional[str]:
    """An invite's address as stored (`ck_show_stall_group_invites_email`):
    trimmed and lowercased, or None where it is not an address."""
    cleaned = (email or "").strip().lower()
    return cleaned if _EMAIL.match(cleaned) else None


def new_invite_token() -> tuple[str, str]:
    """A fresh invite link token and the hash kept of it. The token goes in
    the email and nowhere else."""
    token = secrets.token_urlsafe(32)
    return token, token_hash(token)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def invite_state(invite, show, today: date) -> str:
    """Whether an invite still lets somebody in: taken, withdrawn, or the
    group can no longer be changed by exhibitors (groups turned off, past the
    close date, the show started)."""
    if getattr(invite, "accepted_at", None) is not None:
        return INVITE_ACCEPTED
    if getattr(invite, "revoked_at", None) is not None:
        return INVITE_REVOKED
    if not groups_on(show) or not groups_open(show, today):
        return INVITE_CLOSED
    return INVITE_OPEN


def closes_text(show) -> str:
    """When exhibitors stop changing groups, for an email or a notice."""
    close_on = getattr(show, "stall_groups_close_on", None)
    if close_on is not None:
        return f"through {close_on:%B} {close_on.day}, {close_on.year}"
    start = getattr(show, "start_date", None)
    return f"until the show starts on {start:%B} {start.day}" if start else "until the show starts"


def invite_email(*, show_name: str, group_name: str, inviter: str, pays: str, url: str, closes: str) -> tuple[str, str]:
    """The invite's subject and plain-text body."""
    paying = (
        f"{inviter} is booking and paying for the group's stalls, so you won't book "
        "stalls of your own."
        if pays == LEADER
        else "Each member of the group books and pays for their own stalls."
    )
    subject = f"{inviter} invited you to stall with {group_name} at {show_name}"
    body = (
        "Hi,\n\n"
        f"{inviter} has invited you to join their stalling group, {group_name}, at "
        f"{show_name}. Horses in a group are stalled together, and the group's "
        f"stalls count toward its tack stalls.\n\n"
        f"{paying}\n\n"
        f"Join the group here:\n{url}\n\n"
        "If you don't have a GaitDesk account yet, the link takes you through making "
        "one first. Nothing changes unless you open it.\n\n"
        f"The link works {closes}.\n"
    )
    return subject, body


def stall_order(member) -> tuple:
    """A member's place in the group's stall order: the order the leader set,
    then who joined first."""
    joined = getattr(member, "joined_at", None)
    return (
        getattr(member, "sort_order", 0) or 0,
        joined is None,
        joined.timestamp() if joined is not None else 0.0,
    )


def next_leader(members: Iterable) -> Optional[object]:
    """Who leads a group whose leader has gone: the first in stall order."""
    ordered = sorted(members, key=stall_order)
    return ordered[0] if ordered else None


def build_views(rows: Iterable) -> dict[UUID, GroupView]:
    """Groups from member rows, in stall order: each row a group's id, name and
    `pays`, then the member's exhibitor id, whether they lead, their name, and
    whether they are at the show."""
    groups: dict[UUID, dict] = {}
    for group_id, name, pays, exhibitor_id, is_leader, full_name, at_show in rows:
        group = groups.setdefault(
            group_id,
            {"name": name, "pays": pays, "leader": (None, None), "members": [], "at_show": []},
        )
        group["members"].append(exhibitor_id)
        if at_show:
            group["at_show"].append(exhibitor_id)
        if is_leader:
            group["leader"] = (exhibitor_id, full_name)
    return {
        group_id: GroupView(
            id=group_id,
            name=g["name"],
            pays=g["pays"],
            leader_id=g["leader"][0],
            leader_name=g["leader"][1],
            member_ids=tuple(g["members"]),
            at_show_ids=tuple(g["at_show"]),
        )
        for group_id, g in groups.items()
    }


# ── Loading ──────────────────────────────────────────────────────────────────


async def _views(db: AsyncSession, show_id: UUID, group_id: Optional[UUID] = None) -> dict[UUID, GroupView]:
    from models import Exhibitor, ShowEntry, ShowStallGroup, ShowStallGroupMember

    query = (
        select(
            ShowStallGroup.id,
            ShowStallGroup.name,
            ShowStallGroup.pays,
            ShowStallGroupMember.exhibitor_id,
            ShowStallGroupMember.is_leader,
            Exhibitor.full_name,
            # At the show: a roster row that is not cancelled, whether they
            # signed up or the office added them (`teams.at_show`).
            and_(ShowEntry.id.is_not(None), ShowEntry.cancelled_at.is_(None)),
        )
        .join(ShowStallGroupMember, ShowStallGroupMember.group_id == ShowStallGroup.id)
        .join(Exhibitor, Exhibitor.id == ShowStallGroupMember.exhibitor_id)
        .outerjoin(
            ShowEntry,
            and_(
                ShowEntry.show_id == ShowStallGroup.show_id,
                ShowEntry.exhibitor_id == ShowStallGroupMember.exhibitor_id,
            ),
        )
        .where(ShowStallGroup.show_id == show_id)
        .order_by(
            ShowStallGroup.id, ShowStallGroupMember.sort_order, ShowStallGroupMember.joined_at
        )
    )
    if group_id is not None:
        query = query.where(ShowStallGroup.id == group_id)
    return build_views((await db.execute(query)).all())


async def group_for(db: AsyncSession, show, exhibitor_id: UUID) -> Optional[GroupView]:
    """This exhibitor's group at the show, or None -- also None while the show
    does not offer groups, which is what makes turning them off ignore them."""
    from models import ShowStallGroupMember

    if not groups_on(show):
        return None
    group_id = (
        await db.execute(
            select(ShowStallGroupMember.group_id).where(
                ShowStallGroupMember.show_id == show.id,
                ShowStallGroupMember.exhibitor_id == exhibitor_id,
            )
        )
    ).scalar_one_or_none()
    if group_id is None:
        return None
    return (await _views(db, show.id, group_id)).get(group_id)


async def groups_by_exhibitor(db: AsyncSession, show) -> dict[UUID, GroupView]:
    """Every member's group at the show, for the desk's checks at once."""
    if not groups_on(show):
        return {}
    return {
        member: view
        for view in (await _views(db, show.id)).values()
        for member in view.member_ids
    }


async def group_mates_booking(
    db: AsyncSession, show_id: UUID, group: Optional[GroupView], exhibitor_id: UUID
) -> dict[UUID, int]:
    """What the rest of this exhibitor's group holds at the show, as one
    booking -- added to theirs wherever a save is checked against the group's.
    Nothing outside a group."""
    from stabling import booked_by_exhibitor

    others = [m for m in (group.at_show_ids if group else ()) if m != exhibitor_id]
    if not others:
        return {}
    return pooled_booking(
        (await booked_by_exhibitor(db, show_id, exhibitor_ids=others)).values()
    )


async def tidy_groups(db: AsyncSession, group_ids: Iterable[UUID]) -> None:
    """After members go: a group with nobody left goes too, and one that lost
    its leader is led by the first member in stall order."""
    from models import ShowStallGroup, ShowStallGroupMember

    for group_id in set(group_ids):
        members = (
            await db.execute(
                select(ShowStallGroupMember).where(ShowStallGroupMember.group_id == group_id)
            )
        ).scalars().all()
        if not members:
            await db.execute(delete(ShowStallGroup).where(ShowStallGroup.id == group_id))
        elif not any(m.is_leader for m in members):
            next_leader(members).is_leader = True
    await db.flush()


async def leave_show(db: AsyncSession, show_id: UUID, exhibitor_id: UUID) -> None:
    """Take somebody out of their group at a show they are being removed from."""
    from models import ShowStallGroupMember

    rows = (
        await db.execute(
            select(ShowStallGroupMember).where(
                ShowStallGroupMember.show_id == show_id,
                ShowStallGroupMember.exhibitor_id == exhibitor_id,
            )
        )
    ).scalars().all()
    if not rows:
        return
    group_ids = [row.group_id for row in rows]
    for row in rows:
        await db.delete(row)
    await db.flush()
    await tidy_groups(db, group_ids)


async def desk_groups(db: AsyncSession, show) -> list[dict]:
    """Every group at the show as the desk lists it: members in stall order,
    each said to be at the show or not, and how many invites are unanswered.

    Not `GroupView`: the desk names every member, including somebody who has
    accepted an invite but not signed up and so is on no roster row it holds.
    Empty while the show does not offer groups.
    """
    from models import Exhibitor, ShowEntry, ShowStallGroup, ShowStallGroupInvite, ShowStallGroupMember

    if not groups_on(show):
        return []
    groups = (
        await db.execute(
            select(ShowStallGroup).where(ShowStallGroup.show_id == show.id).order_by(ShowStallGroup.name)
        )
    ).scalars().all()
    if not groups:
        return []
    members = (
        await db.execute(
            select(ShowStallGroupMember, Exhibitor.full_name)
            .join(Exhibitor, Exhibitor.id == ShowStallGroupMember.exhibitor_id)
            .where(ShowStallGroupMember.show_id == show.id)
        )
    ).all()
    at_show = set(
        (
            await db.execute(
                select(ShowEntry.exhibitor_id).where(
                    ShowEntry.show_id == show.id, ShowEntry.cancelled_at.is_(None)
                )
            )
        ).scalars().all()
    )
    open_invites = dict(
        (
            await db.execute(
                select(ShowStallGroupInvite.group_id, func.count())
                .join(ShowStallGroup, ShowStallGroup.id == ShowStallGroupInvite.group_id)
                .where(
                    ShowStallGroup.show_id == show.id,
                    ShowStallGroupInvite.accepted_at.is_(None),
                    ShowStallGroupInvite.revoked_at.is_(None),
                )
                .group_by(ShowStallGroupInvite.group_id)
            )
        ).all()
    )
    by_group: dict[UUID, list] = {}
    for member, name in members:
        by_group.setdefault(member.group_id, []).append((member, name))
    out = []
    for group in groups:
        rows = sorted(by_group.get(group.id, []), key=lambda row: stall_order(row[0]))
        out.append(
            {
                "id": group.id,
                "name": group.name,
                "notes": group.notes,
                "pays": group.pays,
                "members": [
                    {
                        "exhibitor_id": member.exhibitor_id,
                        "name": name,
                        "is_leader": member.is_leader,
                        "at_show": member.exhibitor_id in at_show,
                    }
                    for member, name in rows
                ],
                "open_invites": open_invites.get(group.id, 0),
            }
        )
    return out
