"""Stalling groups, the exhibitor's side (migration 216).

The rules are `stall_groups.py`'s. This module is who may do what:

* **Anybody with an exhibitor profile** may start a group at a show that offers
  them (`shows.stall_groups_enabled`) while exhibitors may still change groups
  (`stall_groups.groups_open`), and becomes its leader. One group each per show.
* **The leader** names it, writes its notes for the stalling coordinator, picks
  how it pays (`each` or `leader`), invites people by email, withdraws an
  invite, takes a member out, sets the stall order, hands the lead to another
  member, or breaks the group up.
* **A member** reads everything about the group -- who is in it, their horses,
  every stall each has booked and what it costs (the user's call, 2026-12-03)
  -- and may leave. A leader leaves by handing over first, unless they are the
  last one in it, when the group goes with them.
* **The invite link** (`/stall-group-invites/{token}`) is for whoever opens it
  signed in. Somebody without a GaitDesk account is sent through making one
  first, then lands back on the link (the join page passes `?next=`). Opening
  it signed in accepts it. Being in another group at the show is asked about
  first (`move`).

The office changes any group at any time from the desk; nothing here is
closed to it, because nothing here is the office's door.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from billing import fee_rate_cents
from database import get_db
from dependencies import require_api_key, require_authenticated, safe_uuid
from mailer import public_app_url, send_email
from models import (
    Exhibitor,
    Show,
    ShowEntry,
    ShowEntryReservation,
    ShowFee,
    ShowStallGroup,
    ShowStallGroupInvite,
    ShowStallGroupMember,
    User,
)
from routers.show_registration import _load_exhibitor_for_user, _load_published_show_or_403
from self_entry import SELF_ENTRY_STATUSES
from stabling import (
    STALL_UNIT,
    booked_by_exhibitor,
    horse_days_by_exhibitor,
    load_stall_periods,
    stall_checks_for_exhibitor,
    stall_kind_of,
)
from stall_groups import (
    EACH,
    INVITE_ACCEPTED,
    INVITE_OPEN,
    INVITE_REVOKED,
    INVITES_PER_CALL,
    LEADER,
    clean_email,
    clean_name,
    closes_text,
    groups_on,
    groups_open,
    invite_email,
    invite_state,
    new_invite_token,
    pooled_booking,
    tidy_groups,
    token_hash,
)

router = APIRouter(tags=["Stalling Groups"])


def _today() -> date:
    return date.today()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def join_url(show_id: UUID, token: str) -> str:
    return f"{public_app_url()}/shows/{show_id}/stall-group/join/{token}"


# ── Loading ───────────────────────────────────────────────────────────────────


def _assert_changeable(show) -> None:
    """Refuse an exhibitor's change to a group where the show does not offer
    groups, or no longer lets exhibitors change them."""
    if not groups_on(show):
        raise _refuse(
            403, "GROUPS_NOT_OFFERED", "This show does not take stalling groups online. Ask the show office."
        )
    if not groups_open(show, _today()):
        raise _refuse(
            403,
            "GROUPS_CLOSED",
            "Stalling groups at this show can no longer be changed online. Ask the show office to change yours.",
        )


async def _membership(db: AsyncSession, show_id: UUID, exhibitor_id: UUID) -> Optional[ShowStallGroupMember]:
    return (
        await db.execute(
            select(ShowStallGroupMember).where(
                ShowStallGroupMember.show_id == show_id,
                ShowStallGroupMember.exhibitor_id == exhibitor_id,
            )
        )
    ).scalar_one_or_none()


async def _load_group(db: AsyncSession, group_id: UUID) -> ShowStallGroup:
    group = (
        await db.execute(
            select(ShowStallGroup)
            .options(
                selectinload(ShowStallGroup.members).selectinload(ShowStallGroupMember.exhibitor),
                selectinload(ShowStallGroup.invites),
            )
            .where(ShowStallGroup.id == group_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return group


async def _my_group(db: AsyncSession, show_id: UUID, exhibitor_id: UUID) -> tuple[ShowStallGroup, ShowStallGroupMember]:
    """The caller's group and their place in it, or 404."""
    member = await _membership(db, show_id, exhibitor_id)
    if member is None:
        raise _refuse(404, "NOT_IN_GROUP", "You are not in a stalling group at this show.")
    return await _load_group(db, member.group_id), member


def _assert_leader(member: ShowStallGroupMember) -> None:
    if not member.is_leader:
        raise _refuse(403, "NOT_LEADER", "Only the group's leader can do that.")


def _leader(group: ShowStallGroup) -> Optional[ShowStallGroupMember]:
    return next((m for m in group.members if m.is_leader), None)


def _open_invites(group: ShowStallGroup) -> list[ShowStallGroupInvite]:
    return [i for i in group.invites if i.accepted_at is None and i.revoked_at is None]


async def _group_out(db: AsyncSession, show, group: ShowStallGroup, caller_id: UUID) -> dict:
    """Everything about a group its members may read, money included."""
    members = list(group.members)
    ids = [m.exhibitor_id for m in members]
    at_show = set(
        (
            await db.execute(
                select(ShowEntry.exhibitor_id).where(
                    ShowEntry.show_id == show.id,
                    ShowEntry.exhibitor_id.in_(ids),
                    ShowEntry.cancelled_at.is_(None),
                )
            )
        ).scalars().all()
    )
    periods = {p.id: p.name for p in await load_stall_periods(db, show.id)}
    stall_rows = (
        await db.execute(
            select(
                ShowEntry.exhibitor_id,
                ShowEntryReservation.quantity,
                ShowEntryReservation.reserved_at,
                ShowFee,
            )
            .join(ShowEntry, ShowEntryReservation.show_entry_id == ShowEntry.id)
            .join(ShowFee, ShowFee.id == ShowEntryReservation.show_fee_id)
            .where(
                ShowEntry.show_id == show.id,
                ShowEntry.exhibitor_id.in_(ids),
                ShowEntry.cancelled_at.is_(None),
                ShowEntryReservation.quantity > 0,
                ShowFee.unit == STALL_UNIT,
            )
            .order_by(ShowFee.sort_order, ShowFee.label)
        )
    ).all()
    stalls: dict[UUID, list[dict]] = {}
    for exhibitor_id, quantity, reserved_at, fee in stall_rows:
        rate = fee_rate_cents(fee, reserved_at)
        stalls.setdefault(exhibitor_id, []).append(
            {
                "show_fee_id": str(fee.id),
                "label": fee.label,
                "period": periods.get(fee.stall_period_id),
                "kind": stall_kind_of(fee),
                "quantity": quantity,
                "rate_cents": rate,
                "amount_cents": rate * quantity,
            }
        )
    horses = await horse_days_by_exhibitor(db, show.id, exhibitor_ids=ids)
    others = [m for m in ids if m != caller_id and m in at_show]
    others_booked = pooled_booking(
        (await booked_by_exhibitor(db, show.id, exhibitor_ids=others)).values()
    ) if others else {}
    leader = _leader(group)
    you_lead = bool(leader and leader.exhibitor_id == caller_id)
    return {
        "id": str(group.id),
        "name": group.name,
        "notes": group.notes,
        "pays": group.pays,
        "you_lead": you_lead,
        "leader": (
            {"exhibitor_id": str(leader.exhibitor_id), "name": leader.exhibitor.full_name}
            if leader
            else None
        ),
        "members": [
            {
                "exhibitor_id": str(m.exhibitor_id),
                "name": m.exhibitor.full_name,
                "is_leader": m.is_leader,
                "you": m.exhibitor_id == caller_id,
                # Signed up (or added by the office) and not cancelled: only
                # then do their stalls and horses count toward the group's.
                "at_show": m.exhibitor_id in at_show,
                "horses": sorted(name for name, _days in horses.get(m.exhibitor_id, {}).values()),
                "stalls": stalls.get(m.exhibitor_id, []),
                "stalls_cents": sum(s["amount_cents"] for s in stalls.get(m.exhibitor_id, [])),
            }
            for m in members
        ],
        # The addresses the leader typed: theirs to see, and nobody else's.
        "invites": (
            [
                {
                    "id": str(i.id),
                    "email": i.email,
                    "sent_at": i.sent_at,
                    "created_at": i.created_at,
                }
                for i in _open_invites(group)
            ]
            if you_lead
            else []
        ),
        # What the rest of the group holds, line by line: the sign-up form
        # counts it when it caps an Early Move-In Pass.
        "others_booked": {str(k): v for k, v in others_booked.items()},
        # The group's stall checks, as the caller's sign-up form shows them.
        "checks": await stall_checks_for_exhibitor(db, show, caller_id),
    }


async def _state_out(db: AsyncSession, show, exhibitor_id: UUID) -> dict:
    member = await _membership(db, show.id, exhibitor_id) if groups_on(show) else None
    group = await _load_group(db, member.group_id) if member else None
    return {
        "offered": groups_on(show),
        "open": groups_on(show) and groups_open(show, _today()),
        "close_on": show.stall_groups_close_on,
        "closes": closes_text(show),
        "group": await _group_out(db, show, group, exhibitor_id) if group else None,
    }


# ── The exhibitor's group ─────────────────────────────────────────────────────

PREFIX = "/shows/{show_id}/register/stall-group"


class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=2000)
    pays: Literal["each", "leader"] = EACH


class GroupUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=2000)
    pays: Optional[Literal["each", "leader"]] = None


class InvitesCreate(BaseModel):
    emails: list[str] = Field(min_length=1, max_length=INVITES_PER_CALL)


class LeaderChange(BaseModel):
    exhibitor_id: UUID


class OrderChange(BaseModel):
    exhibitor_ids: list[UUID]


def _name_or_refuse(name: str) -> str:
    cleaned = clean_name(name)
    if cleaned is None:
        raise _refuse(422, "GROUP_NAME", "A group's name is 1 to 80 characters.")
    return cleaned


async def _name_taken(db: AsyncSession, show_id: UUID, name: str, but: Optional[UUID] = None) -> bool:
    query = select(ShowStallGroup.id).where(
        ShowStallGroup.show_id == show_id,
        func.lower(func.btrim(ShowStallGroup.name)) == name.lower(),
    )
    if but is not None:
        query = query.where(ShowStallGroup.id != but)
    return (await db.execute(query)).first() is not None


def _taken(name: str) -> HTTPException:
    return _refuse(409, "GROUP_NAME_TAKEN", f"There is already a group called {name} at this show.")


@router.get(PREFIX)
async def get_my_group(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Whether the show takes groups, until when, and the caller's group."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    return await _state_out(db, show, exhibitor.id)


@router.post(PREFIX, status_code=201)
async def create_group(
    show_id: UUID,
    body: GroupCreate,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Start a group, led by the caller."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    current = await _membership(db, show_id, exhibitor.id)
    if current is not None:
        held = await db.get(ShowStallGroup, current.group_id)
        raise _refuse(
            409, "ALREADY_IN_GROUP", f"You are already in {held.name}. Leave it before starting another group."
        )
    name = _name_or_refuse(body.name)
    if await _name_taken(db, show_id, name):
        raise _taken(name)
    group = ShowStallGroup(
        show_id=show_id,
        name=name,
        notes=(body.notes or "").strip() or None,
        pays=body.pays,
        created_by_user_id=safe_uuid(user_id),
    )
    db.add(group)
    await db.flush()
    db.add(
        ShowStallGroupMember(
            group_id=group.id,
            show_id=show_id,
            exhibitor_id=exhibitor.id,
            is_leader=True,
            sort_order=0,
            added_by_user_id=safe_uuid(user_id),
        )
    )
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _taken(name)
    return await _state_out(db, show, exhibitor.id)


@router.patch(PREFIX)
async def update_group(
    show_id: UUID,
    body: GroupUpdate,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The leader renames the group, rewrites its notes, or changes who pays.
    Switching to the leader paying keeps every stall members already booked;
    from then on they are refused adding more (`leader_pays_refusal`)."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    _assert_leader(member)
    fields = body.model_dump(exclude_unset=True)
    if "name" in fields and fields["name"] is not None:
        name = _name_or_refuse(fields["name"])
        if await _name_taken(db, show_id, name, but=group.id):
            raise _taken(name)
        group.name = name
    if "notes" in fields:
        group.notes = (fields["notes"] or "").strip() or None
    if fields.get("pays") is not None:
        group.pays = fields["pays"]
    group.updated_at = _now()
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _taken(group.name)
    return await _state_out(db, show, exhibitor.id)


@router.delete(PREFIX)
async def disband_group(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The leader breaks the group up. Everybody's stalls stay booked on their
    own bills; only the counting together ends."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    _assert_leader(member)
    await db.delete(group)
    await db.commit()
    return await _state_out(db, show, exhibitor.id)


@router.post(PREFIX + "/invites")
async def invite_members(
    show_id: UUID,
    body: InvitesCreate,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The leader invites people by email, GaitDesk account or not.

    Each address gets a link of its own. Inviting an address with an invite
    still open sends a fresh link and the old one stops working; an address
    whose account is in the group already is skipped. Returns, per address,
    what happened and whether the email went (`None` where no mail is set up,
    as on a laptop), so the screen can say so.
    """
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    _assert_leader(member)

    cleaned: list[str] = []
    for raw in body.emails:
        email = clean_email(raw)
        if email is None:
            raise _refuse(422, "INVITE_EMAIL", f"{raw.strip() or 'A blank line'} is not an email address.")
        if email not in cleaned:
            cleaned.append(email)

    member_emails = {
        (e or "").lower()
        for (e,) in (
            await db.execute(
                select(User.email)
                .join(Exhibitor, Exhibitor.user_id == User.id)
                .where(Exhibitor.id.in_([m.exhibitor_id for m in group.members]))
            )
        ).all()
    }
    open_by_email = {i.email: i for i in _open_invites(group)}
    results: list[tuple[str, str, Optional[str]]] = []  # email, status, token
    for email in cleaned:
        if email in member_emails:
            results.append((email, "already_member", None))
            continue
        token, hashed = new_invite_token()
        held = open_by_email.get(email)
        if held is not None:
            held.token_hash = hashed
            held.sent_at = _now()
            results.append((email, "resent", token))
        else:
            db.add(
                ShowStallGroupInvite(
                    group_id=group.id,
                    email=email,
                    token_hash=hashed,
                    invited_by_user_id=safe_uuid(user_id),
                    invited_by_name=exhibitor.full_name,
                    sent_at=_now(),
                )
            )
            results.append((email, "sent", token))
    await db.commit()

    out = []
    for email, status, token in results:
        sent = None
        if token is not None:
            subject, mail_body = invite_email(
                show_name=show.name,
                group_name=group.name,
                inviter=exhibitor.full_name,
                pays=group.pays,
                url=join_url(show_id, token),
                closes=closes_text(show),
            )
            sent = await send_email(email, subject, mail_body)
        out.append({"email": email, "status": status, "email_sent": sent})
    return {"results": out, **(await _state_out(db, show, exhibitor.id))}


@router.delete(PREFIX + "/invites/{invite_id}")
async def withdraw_invite(
    show_id: UUID,
    invite_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The leader withdraws an invite nobody has accepted; its link stops."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    _assert_leader(member)
    invite = next((i for i in _open_invites(group) if i.id == invite_id), None)
    if invite is None:
        raise _refuse(404, "NO_INVITE", "That invite has already been accepted or withdrawn.")
    invite.revoked_at = _now()
    await db.commit()
    return await _state_out(db, show, exhibitor.id)


@router.delete(PREFIX + "/members/{exhibitor_id}")
async def remove_member(
    show_id: UUID,
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Leave the group (your own id), or as its leader take somebody out.

    A leader with others still in the group hands the lead over first, so a
    group is never left with nobody in charge of it. The last one out takes
    the group with them. Stalls booked stay booked, on whoever's bill they are.
    """
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    target = next((m for m in group.members if m.exhibitor_id == exhibitor_id), None)
    if target is None:
        raise _refuse(404, "NOT_A_MEMBER", "They are not in your group.")
    leaving = target.exhibitor_id == exhibitor.id
    if not leaving:
        _assert_leader(member)
    if leaving and target.is_leader and len(group.members) > 1:
        raise _refuse(
            409,
            "LEADER_MUST_HAND_OVER",
            "You lead this group. Make somebody else the leader before you leave, or break the group up.",
        )
    if len(group.members) == 1:
        await db.delete(group)
    else:
        await db.delete(target)
    await db.commit()
    return await _state_out(db, show, exhibitor.id)


@router.put(PREFIX + "/leader")
async def hand_over(
    show_id: UUID,
    body: LeaderChange,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The leader makes another member the leader."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    _assert_leader(member)
    target = next((m for m in group.members if m.exhibitor_id == body.exhibitor_id), None)
    if target is None:
        raise _refuse(404, "NOT_A_MEMBER", "Only somebody in the group can lead it.")
    if target.id != member.id:
        member.is_leader = False
        await db.flush()
        target.is_leader = True
        await db.commit()
    return await _state_out(db, show, exhibitor.id)


@router.put(PREFIX + "/order")
async def set_order(
    show_id: UUID,
    body: OrderChange,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The leader puts the members in the order the group wants its stalls --
    WSCA's form asks for names "in order of assignment"."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    _assert_changeable(show)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    group, member = await _my_group(db, show_id, exhibitor.id)
    _assert_leader(member)
    by_id = {m.exhibitor_id: m for m in group.members}
    if len(body.exhibitor_ids) != len(by_id) or set(body.exhibitor_ids) != set(by_id):
        raise _refuse(422, "ORDER_MEMBERS", "Send every member of the group once.")
    for position, exhibitor_id in enumerate(body.exhibitor_ids):
        by_id[exhibitor_id].sort_order = position
    await db.commit()
    return await _state_out(db, show, exhibitor.id)


# ── The invite link ───────────────────────────────────────────────────────────


async def _invite_by_token(db: AsyncSession, token: str) -> tuple[ShowStallGroupInvite, ShowStallGroup, Show]:
    invite = (
        await db.execute(
            select(ShowStallGroupInvite).where(ShowStallGroupInvite.token_hash == token_hash(token))
        )
    ).scalar_one_or_none()
    if invite is None:
        raise _refuse(
            404,
            "NO_INVITE",
            "This invite link isn't valid. It may have been replaced by a newer one -- check for a later email.",
        )
    group = await _load_group(db, invite.group_id)
    show = await db.get(Show, group.show_id)
    return invite, group, show


@router.get("/stall-group-invites/{token}", dependencies=[Depends(require_api_key)])
async def read_invite(
    token: str,
    x_user_id: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """What an invite link is for, to whoever holds it: the show, the group,
    who leads it and how it pays, whether it still works, and whether the
    address it went to has a GaitDesk account -- so the page sends somebody
    new to make one and somebody known to sign in."""
    invite, group, show = await _invite_by_token(db, token)
    leader = _leader(group)
    has_account = (
        await db.execute(select(User.id).where(func.lower(User.email) == invite.email))
    ).first() is not None
    yours = None
    already_member = False
    if x_user_id:
        exhibitor = (
            await db.execute(select(Exhibitor).where(Exhibitor.user_id == safe_uuid(x_user_id)))
        ).scalar_one_or_none()
        if exhibitor is not None:
            mine = await _membership(db, show.id, exhibitor.id)
            if mine is not None and mine.group_id == group.id:
                already_member = True
            elif mine is not None:
                held = await _load_group(db, mine.group_id)
                yours = {
                    "name": held.name,
                    "you_lead": mine.is_leader,
                    "members": len(held.members),
                }
    return {
        "show_id": str(show.id),
        "show_name": show.name,
        "start_date": show.start_date,
        "end_date": show.end_date,
        "group_name": group.name,
        "leader_name": leader.exhibitor.full_name if leader else None,
        "pays": group.pays,
        "invited_by": invite.invited_by_name,
        "email": invite.email,
        "state": invite_state(invite, show, _today()),
        "closes": closes_text(show),
        "has_account": has_account,
        "signed_in": bool(x_user_id),
        "already_member": already_member,
        "your_group": yours,
    }


class AcceptBody(BaseModel):
    # Leave the group they are in at this show for this one.
    move: bool = False


@router.post("/stall-group-invites/{token}/accept")
async def accept_invite(
    token: str,
    body: AcceptBody,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Join the group the link is for, as whoever is signed in.

    In another group at the show already: refused with `IN_ANOTHER_GROUP`
    unless `move`, and a leader with others in their group hands over first.
    Joining the group they are already in uses the invite up and changes
    nothing else.
    """
    invite, group, show = await _invite_by_token(db, token)
    state = invite_state(invite, show, _today())
    if state == INVITE_ACCEPTED:
        raise _refuse(410, "INVITE_USED", "This invite has already been used.")
    if state == INVITE_REVOKED:
        raise _refuse(410, "INVITE_WITHDRAWN", "This invite was withdrawn by the group's leader.")
    if state != INVITE_OPEN or show.status not in SELF_ENTRY_STATUSES:
        raise _refuse(
            403,
            "GROUPS_CLOSED",
            "Stalling groups at this show can no longer be joined online. Ask the show office.",
        )
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    mine = await _membership(db, show.id, exhibitor.id)
    if mine is not None and mine.group_id != group.id:
        held = await _load_group(db, mine.group_id)
        if not body.move:
            raise _refuse(
                409,
                "IN_ANOTHER_GROUP",
                f"You are in {held.name} at this show. Joining {group.name} takes you out of it.",
            )
        if mine.is_leader and len(held.members) > 1:
            raise _refuse(
                409,
                "LEADER_MUST_HAND_OVER",
                f"You lead {held.name}. Make somebody else its leader before you join {group.name}.",
            )
        await db.delete(mine)
        await db.flush()
        await tidy_groups(db, [held.id])
        mine = None
    if mine is None:
        last = max((m.sort_order for m in group.members), default=-1)
        db.add(
            ShowStallGroupMember(
                group_id=group.id,
                show_id=show.id,
                exhibitor_id=exhibitor.id,
                is_leader=False,
                sort_order=last + 1,
                added_by_user_id=safe_uuid(user_id),
            )
        )
    invite.accepted_at = _now()
    invite.accepted_exhibitor_id = exhibitor.id
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _refuse(409, "IN_ANOTHER_GROUP", "You joined another group at this show a moment ago.")
    leader = _leader(await _load_group(db, group.id))
    return {
        "show_id": str(show.id),
        "group_name": group.name,
        "leader_name": leader.exhibitor.full_name if leader else None,
        "pays": group.pays,
    }
