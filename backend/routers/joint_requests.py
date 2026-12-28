"""Joint membership requests, who may do what (migration 247). The rules are
`joint_requests.py`'s.

* **The person asking** looks a number up (`POST .../check`), sends the request,
  sees what is still waiting or was denied, and withdraws or clears it. A
  GaitDesk admin may do these for them, as with everything on a profile.
* **The primary member** finds it on their Memberships tab and accepts or denies
  it. Theirs alone: an admin sees it and cannot answer.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy import func, select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from database import get_db
from dependencies import require_authenticated
from horse_relationships import joint_people, member_key
from joint_requests import (
    MAX_REQUESTS_PER_DAY,
    accept,
    holders_of,
    is_accepted,
    is_open,
    joined_members,
    request_email,
    their_membership,
)
from mailer import public_app_url, send_email
from membership_cards import resolve_card, set_card
from models import Exhibitor, ExhibitorRegistration, JointMembershipRequest
from routers.people import _check_exhibitor_access, _exhibitor_reg_out, joint_or_refuse
from schemas import (
    JointRequestAnswerOut,
    JointRequestCheck,
    JointRequestCheckOut,
    JointRequestCreate,
    JointRequestsOut,
    SentJointRequestOut,
)

router = APIRouter(prefix="/exhibitors/{exhibitor_id}/joint-requests", tags=["Joint Memberships"])


def _now() -> datetime:
    return datetime.now(timezone.utc)


def request_url(request_id: UUID) -> str:
    """The Memberships tab. The id only lets the page say when the request is
    not this account's to answer; it grants nothing."""
    return f"{public_app_url()}/profile?tab=memberships&request={request_id}"


async def _open_request(db: AsyncSession, exhibitor_id: UUID, association_id: UUID):
    rows = await db.execute(
        select(JointMembershipRequest).where(
            JointMembershipRequest.requester_exhibitor_id == exhibitor_id,
            JointMembershipRequest.association_id == association_id,
            is_open(),
        )
    )
    return rows.scalar_one_or_none()


def _sent_out(request: JointMembershipRequest, code: str) -> dict:
    return {
        "id": request.id,
        "association_id": request.association_id,
        "association_code": code,
        "member_number": request.member_number,
        "state": "declined" if request.declined_at is not None else "open",
        "sent_at": request.created_at,
        "email_sent": request.email_sent,
    }


async def _state(db: AsyncSession, exhibitor_id: UUID, body: JointRequestCheck) -> str:
    if await is_accepted(db, exhibitor_id, body.association_id, body.member_number):
        return "accepted"
    waiting = await _open_request(db, exhibitor_id, body.association_id)
    if waiting is not None and waiting.member_key == member_key(body.member_number):
        return "pending"
    if await holders_of(db, body.association_id, body.member_number, exhibitor_id):
        return "found"
    own = await their_membership(db, exhibitor_id, body.association_id)
    if own is not None and member_key(own.member_number) == member_key(body.member_number) != "":
        return "own"
    return "missing"


@router.get("", response_model=JointRequestsOut)
async def list_joint_requests(
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """What they sent that is still waiting or was denied, and what is waiting
    on them: requests for a number they have as their own."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    sent = await db.execute(
        select(JointMembershipRequest)
        .where(
            JointMembershipRequest.requester_exhibitor_id == exhibitor_id,
            JointMembershipRequest.accepted_at.is_(None),
            JointMembershipRequest.withdrawn_at.is_(None),
        )
        .options(selectinload(JointMembershipRequest.association))
        .order_by(JointMembershipRequest.created_at.desc())
    )
    mine = await db.execute(
        select(ExhibitorRegistration.association_id, ExhibitorRegistration.member_number).where(
            ExhibitorRegistration.exhibitor_id == exhibitor_id,
            ExhibitorRegistration.is_joint.is_(False),
            ExhibitorRegistration.member_number.isnot(None),
        )
    )
    numbers = [(row[0], member_key(row[1])) for row in mine.all() if member_key(row[1])]
    received = []
    if numbers:
        rows = await db.execute(
            select(JointMembershipRequest)
            .where(
                tuple_(JointMembershipRequest.association_id, JointMembershipRequest.member_key).in_(numbers),
                JointMembershipRequest.requester_exhibitor_id != exhibitor_id,
                is_open(),
            )
            .options(
                selectinload(JointMembershipRequest.association),
                selectinload(JointMembershipRequest.requester),
            )
            .order_by(JointMembershipRequest.created_at)
        )
        received = [
            {
                "id": r.id,
                "association_id": r.association_id,
                "association_code": r.association.code,
                "member_number": r.member_number,
                "requested_by": r.requester.full_name,
                "sent_at": r.created_at,
            }
            for r in rows.scalars().all()
        ]
    return {"sent": [_sent_out(r, r.association.code) for r in sent.scalars().all()], "received": received}


@router.post("/check", response_model=JointRequestCheckOut)
async def check_number(
    exhibitor_id: UUID,
    body: JointRequestCheck,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Whether somebody on GaitDesk has this number as their own, and so can be
    asked. Never who. A POST, so the number stays out of the logs' URLs."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    return {"state": await _state(db, exhibitor_id, body)}


@router.post("", response_model=SentJointRequestOut, status_code=201)
async def send_joint_request(
    exhibitor_id: UUID,
    body: JointRequestCreate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Ask the primary member of a number, by email, to be put on it. Asking
    about another number withdraws the request still waiting."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    asking = await db.get(Exhibitor, exhibitor_id)
    if asking is None:
        raise HTTPException(404, "Exhibitor not found")
    await joint_or_refuse(body.association_id, True, db)
    state = await _state(db, exhibitor_id, body)
    if state == "accepted":
        raise HTTPException(409, "They have already accepted. Save the membership.")
    if state == "pending":
        raise HTTPException(409, "Your request is already waiting for an answer.")
    if state != "found":
        raise HTTPException(422, "Nobody else on GaitDesk has this membership number as their own.")
    own = await their_membership(db, exhibitor_id, body.association_id)
    if own is not None and own.is_joint_primary and await joined_members(db, own):
        # Accepted, theirs would become the other person's, and leave these behind.
        raise HTTPException(
            409,
            "Other people are on your own membership. Turn off Primary Member on your profile first, "
            "which removes it from their accounts.",
        )
    now = _now()
    today = await db.scalar(
        select(func.count()).select_from(JointMembershipRequest).where(
            JointMembershipRequest.requester_exhibitor_id == exhibitor_id,
            JointMembershipRequest.created_at > now - timedelta(days=1),
        )
    )
    if today >= MAX_REQUESTS_PER_DAY:
        raise HTTPException(429, "That's a lot of requests for one day. Try again tomorrow.")
    card = await resolve_card(db, body.association_id, body.rider_card)

    # One at a time for each association, and a denied one leaves the list.
    earlier = await db.execute(
        select(JointMembershipRequest).where(
            JointMembershipRequest.requester_exhibitor_id == exhibitor_id,
            JointMembershipRequest.association_id == body.association_id,
            JointMembershipRequest.accepted_at.is_(None),
            JointMembershipRequest.withdrawn_at.is_(None),
        )
    )
    for row in earlier.scalars().all():
        row.withdrawn_at = now
    await db.flush()
    request = JointMembershipRequest(
        requester_exhibitor_id=exhibitor_id,
        association_id=body.association_id,
        member_number=body.member_number.strip(),
        member_key=member_key(body.member_number),
        created_at=now,
    )
    set_card(request, card)
    db.add(request)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "A request was sent a moment ago. Reload to see it.")
    await db.refresh(request, ["association"])

    code = request.association.code
    subject, text = request_email(requester=asking.full_name, code=code, url=request_url(request.id))
    results = [
        await send_email(email, subject, text)
        for _, email in await holders_of(db, body.association_id, body.member_number, exhibitor_id)
    ]
    request.email_sent = True if True in results else False if False in results else None
    await db.commit()
    return _sent_out(request, code)


@router.delete("/{request_id}", status_code=204)
async def withdraw_joint_request(
    exhibitor_id: UUID,
    request_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Withdraw one still waiting, or clear a denied one from the list."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    request = await db.get(JointMembershipRequest, request_id, with_for_update=True)
    if request is None or request.requester_exhibitor_id != exhibitor_id:
        raise HTTPException(404, "Request not found")
    if request.accepted_at is not None:
        raise HTTPException(409, "It has already been accepted. Reload to see the membership.")
    if request.withdrawn_at is None:
        request.withdrawn_at = _now()
        await db.commit()
    return Response(status_code=204)


@router.post("/{request_id}/{action}", response_model=JointRequestAnswerOut)
async def answer_joint_request(
    exhibitor_id: UUID,
    request_id: UUID,
    action: Literal["accept", "decline"],
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The primary member accepts or denies, signed in as themselves."""
    holder = await db.get(Exhibitor, exhibitor_id)
    if holder is None or holder.user_id is None or str(holder.user_id) != user_id:
        raise HTTPException(403, "Only the primary member can answer this, signed in to their own account.")
    request = await db.get(JointMembershipRequest, request_id, with_for_update=True)
    reg = await their_membership(db, exhibitor_id, request.association_id) if request is not None else None
    # Somebody without the number is told no more than that it is not there.
    if (
        reg is None or reg.is_joint or member_key(reg.member_number) != request.member_key
        or request.requester_exhibitor_id == exhibitor_id
    ):
        raise HTTPException(404, "Request not found")
    if request.accepted_at is not None or request.declined_at is not None:
        raise HTTPException(409, "This request has already been answered.")
    if request.withdrawn_at is not None:
        raise HTTPException(409, "They have withdrawn this request.")

    now = _now()
    request.answered_by_exhibitor_id = exhibitor_id
    if action == "decline":
        request.declined_at = now
        await db.commit()
        return {"state": "declined"}

    theirs = await their_membership(db, request.requester_exhibitor_id, request.association_id)
    if theirs is not None and theirs.is_joint_primary and await joined_members(db, theirs):
        # As when they asked, for anybody they have accepted since.
        raise HTTPException(
            409,
            "They have joint members on a membership of their own, so they can't join yours until they "
            "take those people off it.",
        )
    if theirs is None:
        theirs = ExhibitorRegistration(
            exhibitor_id=request.requester_exhibitor_id, association_id=request.association_id,
        )
        db.add(theirs)
    accept(request, reg, theirs)
    request.accepted_at = now
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Something changed a moment ago. Reload and try again.")
    reg = await their_membership(db, exhibitor_id, request.association_id)
    return {
        "state": "accepted",
        "registration": _exhibitor_reg_out(reg, await joint_people(db, exhibitor_id, [reg])),
    }
