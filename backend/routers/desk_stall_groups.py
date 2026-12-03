"""Stalling groups, the office's side (migration 216).

The desk changes any group at the show at any time: it starts one round an
exhibitor, puts somebody in a group (out of the one they were in), takes them
out, makes them its leader, sets the stall order, renames it, rewrites its
notes, changes who pays, or breaks it up. None of it waits for an invite or
stops at the close date (`shows.stall_groups_close_on`): those are the
exhibitors' limits, and the office is who they ask once groups are closed --
the stall chart is the office's to draw.

The rules are `stall_groups.py`'s, and the exhibitor's door is
`stalling_groups.py`. Each call answers 204; the desk reloads.

Only somebody on the show's roster, and not cancelled, is put in a group:
the members table is keyed on the show and the exhibitor, and a stall check
counts nobody else anyway. Somebody already in a group who accepted an invite
before signing up stays as they are.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import require_admin_or_show_admin, safe_uuid
from models import Show, ShowEntry, ShowStallGroup, ShowStallGroupMember
from routers.shows import _assert_show_access
from routers.stalling_groups import (
    _load_group,
    _membership,
    _name_or_refuse,
    _name_taken,
    _refuse,
    _taken,
)
from stall_groups import EACH, groups_on, tidy_groups

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/shows/{show_id}/desk/stall-groups",
    tags=["Show Desk"],
    dependencies=[Depends(require_admin_or_show_admin)],
)


class DeskGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=2000)
    pays: Literal["each", "leader"] = EACH
    # Who it is started round, and who leads it.
    exhibitor_id: UUID


class DeskGroupUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=2000)
    pays: Optional[Literal["each", "leader"]] = None


class DeskLeaderChange(BaseModel):
    exhibitor_id: UUID


class DeskOrderChange(BaseModel):
    exhibitor_ids: list[UUID]


async def _show(show_id: UUID, x_api_key: str, x_user_id: str, x_user_role: str, db: AsyncSession) -> Show:
    """The show, once the caller is allowed it and it takes groups."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if show is None:
        raise _refuse(404, "SHOW_NOT_FOUND", "Show not found.")
    if not groups_on(show):
        raise _refuse(
            409,
            "GROUPS_NOT_OFFERED",
            "This show does not take stalling groups. Turn them on under Lodging, Stalls & move-in.",
        )
    return show


async def _group(db: AsyncSession, show_id: UUID, group_id: UUID) -> ShowStallGroup:
    group = await db.get(ShowStallGroup, group_id)
    if group is None or group.show_id != show_id:
        raise _refuse(404, "GROUP_NOT_FOUND", "That stalling group is not at this show.")
    return await _load_group(db, group_id)


async def _assert_on_roster(db: AsyncSession, show_id: UUID, exhibitor_id: UUID) -> None:
    held = (
        await db.execute(
            select(ShowEntry.cancelled_at).where(
                ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id
            )
        )
    ).first()
    if held is None:
        raise _refuse(404, "NOT_ON_ROSTER", "That exhibitor is not on this show's roster.")
    if held.cancelled_at is not None:
        raise _refuse(
            409, "REGISTRATION_CANCELLED", "That exhibitor's registration is cancelled, so they stall with nobody."
        )


async def _take_out(db: AsyncSession, show_id: UUID, exhibitor_id: UUID) -> Optional[UUID]:
    """Out of whatever group they are in at the show; the group they left is
    tidied (`tidy_groups`). Returns that group's id, or None."""
    member = await _membership(db, show_id, exhibitor_id)
    if member is None:
        return None
    group_id = member.group_id
    await db.delete(member)
    await db.flush()
    await tidy_groups(db, [group_id])
    return group_id


def _member(group: ShowStallGroup, exhibitor_id: UUID) -> ShowStallGroupMember:
    member = next((m for m in group.members if m.exhibitor_id == exhibitor_id), None)
    if member is None:
        raise _refuse(404, "NOT_A_MEMBER", "They are not in that group.")
    return member


async def _commit_or_taken(db: AsyncSession, name: str) -> None:
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _taken(name)


@router.post("", status_code=201)
async def desk_create_group(
    show_id: UUID,
    body: DeskGroupCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Start a group round one exhibitor, who leads it -- out of any group
    they were in."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    await _assert_on_roster(db, show_id, body.exhibitor_id)
    name = _name_or_refuse(body.name)
    if await _name_taken(db, show_id, name):
        raise _taken(name)
    await _take_out(db, show_id, body.exhibitor_id)
    group = ShowStallGroup(
        show_id=show_id,
        name=name,
        notes=(body.notes or "").strip() or None,
        pays=body.pays,
        created_by_user_id=safe_uuid(x_user_id),
    )
    db.add(group)
    await db.flush()
    db.add(
        ShowStallGroupMember(
            group_id=group.id,
            show_id=show_id,
            exhibitor_id=body.exhibitor_id,
            is_leader=True,
            sort_order=0,
            added_by_user_id=safe_uuid(x_user_id),
        )
    )
    await _commit_or_taken(db, name)
    logger.info("Stall group started at the desk: show=%s group=%s", show_id, group.id)
    return {"id": str(group.id)}


@router.patch("/{group_id}", status_code=204)
async def desk_update_group(
    show_id: UUID,
    group_id: UUID,
    body: DeskGroupUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Rename it, rewrite its notes, or change who pays. Switching to the
    leader paying keeps every stall the members already hold."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    group = await _group(db, show_id, group_id)
    fields = body.model_dump(exclude_unset=True)
    if fields.get("name") is not None:
        name = _name_or_refuse(fields["name"])
        if await _name_taken(db, show_id, name, but=group.id):
            raise _taken(name)
        group.name = name
    if "notes" in fields:
        group.notes = (fields["notes"] or "").strip() or None
    if fields.get("pays") is not None:
        group.pays = fields["pays"]
    group.updated_at = datetime.now(timezone.utc)
    await _commit_or_taken(db, group.name)


@router.delete("/{group_id}", status_code=204)
async def desk_disband_group(
    show_id: UUID,
    group_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Break the group up. Every stall stays booked on its own bill; its open
    invites go with it."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    group = await _group(db, show_id, group_id)
    await db.delete(group)
    await db.commit()
    logger.info("Stall group broken up at the desk: show=%s group=%s", show_id, group_id)


@router.put("/{group_id}/members/{exhibitor_id}", status_code=204)
async def desk_add_member(
    show_id: UUID,
    group_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Put somebody in the group, last in stall order -- out of the group they
    were in, whose next member leads it if they led it. Already in it, nothing
    changes."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    group = await _group(db, show_id, group_id)
    if any(m.exhibitor_id == exhibitor_id for m in group.members):
        return
    await _assert_on_roster(db, show_id, exhibitor_id)
    await _take_out(db, show_id, exhibitor_id)
    group = await _load_group(db, group_id)
    db.add(
        ShowStallGroupMember(
            group_id=group.id,
            show_id=show_id,
            exhibitor_id=exhibitor_id,
            is_leader=False,
            sort_order=max((m.sort_order for m in group.members), default=-1) + 1,
            added_by_user_id=safe_uuid(x_user_id),
        )
    )
    await db.commit()


@router.delete("/{group_id}/members/{exhibitor_id}", status_code=204)
async def desk_remove_member(
    show_id: UUID,
    group_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take somebody out. Their stalls stay booked. The leader too: the next
    member in stall order leads, and the last one out ends the group."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    group = await _group(db, show_id, group_id)
    _member(group, exhibitor_id)
    await _take_out(db, show_id, exhibitor_id)
    await db.commit()


@router.put("/{group_id}/leader", status_code=204)
async def desk_change_leader(
    show_id: UUID,
    group_id: UUID,
    body: DeskLeaderChange,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Make a member the group's leader."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    group = await _group(db, show_id, group_id)
    new_leader = _member(group, body.exhibitor_id)
    if new_leader.is_leader:
        return
    # Two statements: the partial unique index allows one leader at a time.
    for member in group.members:
        if member.is_leader:
            member.is_leader = False
    await db.flush()
    new_leader.is_leader = True
    await db.commit()


@router.put("/{group_id}/order", status_code=204)
async def desk_set_order(
    show_id: UUID,
    group_id: UUID,
    body: DeskOrderChange,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The stall order: every member, once each, top first."""
    await _show(show_id, x_api_key, x_user_id, x_user_role, db)
    group = await _group(db, show_id, group_id)
    by_id = {m.exhibitor_id: m for m in group.members}
    if len(body.exhibitor_ids) != len(by_id) or set(body.exhibitor_ids) != set(by_id):
        raise _refuse(422, "ORDER_MEMBERS", "The order must list every member of the group once.")
    for place, exhibitor_id in enumerate(body.exhibitor_ids):
        by_id[exhibitor_id].sort_order = place
    await db.commit()
