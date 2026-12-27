"""Horse invites, who may do what (migration 235). The rules are `horse_invites.py`'s.

* **The owner** invites a rider, or offers the horse to a new owner, by typing
  an address (`POST /horse-invites`); sees what they sent that is still
  waiting, or was declined (`GET /horse-invites`); and withdraws one
  (`DELETE /horse-invites/{id}`). Inviting the same address again resends.
* **The person it was sent to** answers it from the emailed link
  (`/horse-invites/{token}` on the site) or from "Waiting on you" on My Horses,
  signed in to the account under that address. Nobody else can, the owner
  included.
* **Somebody holding the link** may read what it is for, whether the address
  has a GaitDesk account (so the page sends them to sign in or to sign up),
  and, signed in, whether they are the account it was sent to.

Admins still add a rider directly from the admin horse page
(`POST /horses/{id}/riders`); that endpoint is theirs alone now.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from database import get_db
from dependencies import require_api_key, require_authenticated, safe_uuid
from horse_invites import (
    ACCEPTED,
    DECLINED,
    EXPIRED,
    OPEN,
    SUPERSEDED,
    TRANSFER,
    WITHDRAWN,
    addressed_to,
    clean_email,
    expiry_from,
    invite_email,
    invite_state,
    new_invite_token,
    token_hash,
)
from mailer import public_app_url, send_email
from horse_relationships import forget_owner_ties
from models import Exhibitor, ExhibitorHorse, Horse, HorseAccessRequest, HorseInvite, User
from routers.horse_access import _ensure_profile_link

router = APIRouter(prefix="/horse-invites", tags=["Horse Invites"])


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def invite_url(token: str) -> str:
    return f"{public_app_url()}/horse-invites/{token}"


def _open_clause():
    return and_(
        HorseInvite.accepted_at.is_(None),
        HorseInvite.declined_at.is_(None),
        HorseInvite.withdrawn_at.is_(None),
    )


async def _caller(user_id: str, db: AsyncSession) -> tuple[User, Optional[Exhibitor]]:
    user = await db.get(User, safe_uuid(user_id))
    if user is None:
        raise _refuse(401, "SIGN_IN_REQUIRED", "Sign in again to continue.")
    exhibitor = (
        await db.execute(select(Exhibitor).where(Exhibitor.user_id == user.id))
    ).scalar_one_or_none()
    return user, exhibitor


def _not_an_exhibitor() -> HTTPException:
    return _refuse(
        403,
        "NOT_AN_EXHIBITOR",
        "Riding and owning horses on GaitDesk takes an exhibitor account, and this "
        "account isn't one.",
    )


# ── Shapes ────────────────────────────────────────────────────────────────────


class InviteCreate(BaseModel):
    horse_id: UUID
    kind: Literal["rider", "transfer"]
    email: str = Field(max_length=254)
    message: Optional[str] = Field(default=None, max_length=500)


class SentInviteOut(BaseModel):
    id: UUID
    kind: str
    horse_id: UUID
    horse_name: str
    email: str
    state: str
    sent_at: datetime
    expires_at: datetime
    declined_at: Optional[datetime] = None
    email_sent: Optional[bool] = None


class ReceivedInviteOut(BaseModel):
    id: UUID
    kind: str
    horse_id: UUID
    horse_name: str
    invited_by: str
    message: Optional[str] = None
    expires_at: datetime


class InviteSentResult(BaseModel):
    invite: SentInviteOut
    email_sent: Optional[bool] = None
    # The link, once, for the owner to pass on where the email did not go. Only
    # the account under the address can accept it, so holding it grants nothing.
    invite_url: str


class MyInvitesOut(BaseModel):
    sent: list[SentInviteOut]
    received: list[ReceivedInviteOut]


class InviteByTokenOut(BaseModel):
    kind: str
    horse_name: str
    invited_by: str
    email: str
    message: Optional[str] = None
    state: str
    expires_at: datetime
    has_account: bool
    signed_in: bool
    # Signed in: whether this is the account the invite was sent to, the
    # address it signed in with, whether it has an exhibitor profile, and
    # whether the horse is already theirs to ride (or own, for a transfer).
    for_you: bool = False
    signed_in_email: Optional[str] = None
    is_exhibitor: bool = False
    already_done: bool = False


class InviteAnswerOut(BaseModel):
    kind: str
    horse_id: UUID
    horse_name: str
    state: str


def _sent_out(invite: HorseInvite, horse: Horse, now: datetime) -> dict:
    return {
        "id": invite.id,
        "kind": invite.kind,
        "horse_id": horse.id,
        "horse_name": horse.name,
        "email": invite.email,
        "state": invite_state(invite, horse.owner_exhibitor_id, now),
        "sent_at": invite.sent_at,
        "expires_at": invite.expires_at,
        "declined_at": invite.declined_at,
        "email_sent": invite.email_sent,
    }


def _received_out(invite: HorseInvite, horse: Horse) -> dict:
    return {
        "id": invite.id,
        "kind": invite.kind,
        "horse_id": horse.id,
        "horse_name": horse.name,
        "invited_by": invite.invited_by_name,
        "message": invite.message,
        "expires_at": invite.expires_at,
    }


# ── The owner ─────────────────────────────────────────────────────────────────


async def _transfer_pending_elsewhere(db: AsyncSession, horse: Horse, now: datetime) -> bool:
    """A transfer opened before invites, still waiting (migration 087)."""
    held = (
        await db.execute(
            select(HorseAccessRequest.id).where(
                HorseAccessRequest.horse_id == horse.id,
                HorseAccessRequest.kind == "transfer",
                HorseAccessRequest.status == "pending",
                HorseAccessRequest.expires_at > now,
            )
        )
    ).first()
    return held is not None


@router.post("", response_model=InviteSentResult, status_code=201)
async def send_invite(
    body: InviteCreate,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The owner invites somebody, by address, to ride the horse or to own it.

    The answer is the same whether the address has a GaitDesk account or not:
    the owner learns who it is when they accept. Inviting an address with an
    invite still waiting sends a fresh link and the old one stops working. A
    transfer is refused while another one for the horse is still waiting.
    """
    user, exhibitor = await _caller(user_id, db)
    if exhibitor is None:
        raise _not_an_exhibitor()
    horse = await db.get(Horse, body.horse_id)
    if horse is None:
        raise _refuse(404, "NO_HORSE", "Horse not found.")
    if horse.owner_exhibitor_id != exhibitor.id:
        raise _refuse(403, "NOT_YOUR_HORSE", "Only the owner of this horse can invite people to it.")
    email = clean_email(body.email)
    if email is None:
        raise _refuse(422, "INVITE_EMAIL", f"{body.email.strip() or 'That'} is not an email address.")
    if email == clean_email(user.email):
        raise _refuse(
            422,
            "OWN_EMAIL",
            "That's your own address. Owning the horse already lets you enter it."
            if body.kind != TRANSFER
            else "That's your own address. You already own this horse.",
        )

    now = _now()
    rows = list(
        (
            await db.execute(
                select(HorseInvite).where(
                    HorseInvite.horse_id == horse.id,
                    HorseInvite.withdrawn_at.is_(None),
                    HorseInvite.accepted_at.is_(None),
                )
            )
        ).scalars().all()
    )
    open_rows = [r for r in rows if r.declined_at is None]
    held = next((r for r in open_rows if r.kind == body.kind and r.email == email), None)

    if body.kind == TRANSFER:
        for other in open_rows:
            if other.kind != TRANSFER or other is held:
                continue
            if invite_state(other, horse.owner_exhibitor_id, now) == OPEN:
                raise _refuse(
                    409,
                    "TRANSFER_PENDING",
                    f"{horse.name} is already offered to {other.email}. Withdraw that "
                    "transfer before offering the horse to somebody else.",
                )
            # Run out, or sent by a former owner: it makes way.
            other.withdrawn_at = now
        if await _transfer_pending_elsewhere(db, horse, now):
            raise _refuse(
                409,
                "TRANSFER_PENDING",
                f"A transfer of {horse.name} is already waiting to be answered. Cancel it "
                "under My Horses before offering the horse to somebody else.",
            )

    # Asking again after a no: the no leaves the owner's list.
    for row in rows:
        if row.declined_at is not None and row.kind == body.kind and row.email == email:
            row.withdrawn_at = now

    token, hashed = new_invite_token()
    note = (body.message or "").strip() or None
    if held is not None:
        invite = held
        invite.token_hash = hashed
        invite.invited_by_exhibitor_id = exhibitor.id
        invite.invited_by_name = exhibitor.full_name
        invite.message = note
        invite.sent_at = now
        invite.expires_at = expiry_from(now)
        invite.email_sent = None
    else:
        invite = HorseInvite(
            kind=body.kind,
            horse_id=horse.id,
            email=email,
            token_hash=hashed,
            invited_by_exhibitor_id=exhibitor.id,
            invited_by_name=exhibitor.full_name,
            message=note,
            sent_at=now,
            expires_at=expiry_from(now),
        )
        db.add(invite)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _refuse(
            409,
            "TRANSFER_PENDING" if body.kind == TRANSFER else "INVITE_PENDING",
            "Another invite for this horse was sent a moment ago. Reload and try again.",
        )
    await db.refresh(invite)

    subject, mail_body = invite_email(
        kind=invite.kind,
        inviter=exhibitor.full_name,
        horse_name=horse.name,
        url=invite_url(token),
        note=note,
    )
    invite.email_sent = await send_email(email, subject, mail_body)
    await db.commit()
    await db.refresh(invite)
    return {
        "invite": _sent_out(invite, horse, _now()),
        "email_sent": invite.email_sent,
        "invite_url": invite_url(token),
    }


@router.get("", response_model=MyInvitesOut)
async def list_my_invites(
    horse_id: Optional[UUID] = None,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """What the caller sent that is still waiting, or was declined (for horses
    they still own), and what is waiting on them: invites to the address they
    sign in with. `horse_id` narrows both to one horse."""
    user, exhibitor = await _caller(user_id, db)
    now = _now()
    sent: list[dict] = []
    if exhibitor is not None:
        query = (
            select(HorseInvite)
            .options(selectinload(HorseInvite.horse))
            .where(
                HorseInvite.invited_by_exhibitor_id == exhibitor.id,
                HorseInvite.accepted_at.is_(None),
                HorseInvite.withdrawn_at.is_(None),
            )
            .order_by(HorseInvite.sent_at.desc())
        )
        if horse_id is not None:
            query = query.where(HorseInvite.horse_id == horse_id)
        for invite in (await db.execute(query)).scalars().all():
            out = _sent_out(invite, invite.horse, now)
            if out["state"] != SUPERSEDED:
                sent.append(out)

    received: list[dict] = []
    email = clean_email(user.email)
    if email is not None:
        query = (
            select(HorseInvite)
            .options(selectinload(HorseInvite.horse))
            .where(HorseInvite.email == email, _open_clause())
            .order_by(HorseInvite.sent_at.desc())
        )
        if horse_id is not None:
            query = query.where(HorseInvite.horse_id == horse_id)
        for invite in (await db.execute(query)).scalars().all():
            if invite_state(invite, invite.horse.owner_exhibitor_id, now) == OPEN:
                received.append(_received_out(invite, invite.horse))
    return {"sent": sent, "received": received}


@router.delete("/{invite_id}", status_code=204)
async def withdraw_invite(
    invite_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The owner withdraws an invite nobody has answered (its link stops), or
    clears a declined one from their list."""
    _user, exhibitor = await _caller(user_id, db)
    invite = (
        await db.execute(
            select(HorseInvite).options(selectinload(HorseInvite.horse)).where(HorseInvite.id == invite_id)
        )
    ).scalar_one_or_none()
    if invite is None:
        raise _refuse(404, "NO_INVITE", "That invite was not found.")
    mine = exhibitor is not None and exhibitor.id in (
        invite.invited_by_exhibitor_id,
        invite.horse.owner_exhibitor_id,
    )
    if not mine:
        raise _refuse(403, "NOT_YOUR_INVITE", "Only the owner of the horse can withdraw this invite.")
    if invite.accepted_at is not None:
        raise _refuse(409, "INVITE_USED", "This invite has already been accepted.")
    if invite.withdrawn_at is None:
        invite.withdrawn_at = _now()
        await db.commit()
    return Response(status_code=204)


# ── The person it was sent to ─────────────────────────────────────────────────


_CLOSED = {
    ACCEPTED: (410, "INVITE_USED", "This invite has already been accepted."),
    DECLINED: (410, "INVITE_DECLINED", "This invite was declined."),
    WITHDRAWN: (410, "INVITE_WITHDRAWN", "The owner withdrew this invite."),
    EXPIRED: (410, "INVITE_EXPIRED", "This invite has run out. Ask the owner to send it again."),
    SUPERSEDED: (
        409,
        "HORSE_CHANGED_HANDS",
        "The horse has a new owner since this invite was sent, so it no longer works. "
        "Ask the new owner if you should ride it.",
    ),
}


async def _invite_by_token(db: AsyncSession, token: str) -> HorseInvite:
    invite = (
        await db.execute(
            select(HorseInvite)
            .options(selectinload(HorseInvite.horse))
            .where(HorseInvite.token_hash == token_hash(token))
        )
    ).scalar_one_or_none()
    if invite is None:
        raise _refuse(
            404,
            "NO_INVITE",
            "This invite link isn't valid. It may have been replaced by a newer one -- "
            "check for a later email.",
        )
    return invite


async def _invite_by_id(db: AsyncSession, invite_id: UUID) -> HorseInvite:
    invite = (
        await db.execute(
            select(HorseInvite).options(selectinload(HorseInvite.horse)).where(HorseInvite.id == invite_id)
        )
    ).scalar_one_or_none()
    if invite is None:
        raise _refuse(404, "NO_INVITE", "That invite was not found.")
    return invite


async def _already_done(db: AsyncSession, invite: HorseInvite, exhibitor: Optional[Exhibitor]) -> bool:
    if exhibitor is None:
        return False
    if invite.kind == TRANSFER:
        return invite.horse.owner_exhibitor_id == exhibitor.id
    link = (
        await db.execute(
            select(ExhibitorHorse.id).where(
                ExhibitorHorse.exhibitor_id == exhibitor.id,
                ExhibitorHorse.horse_id == invite.horse_id,
            )
        )
    ).first()
    return link is not None or invite.horse.owner_exhibitor_id == exhibitor.id


async def _answer(
    db: AsyncSession, invite: HorseInvite, user_id: str, action: Literal["accept", "decline"]
) -> dict:
    """The one place an invite is answered, from the link or from the app."""
    user, exhibitor = await _caller(user_id, db)
    if not addressed_to(invite, user.email):
        raise _refuse(
            403,
            "NOT_YOUR_INVITE",
            f"This invite was sent to {invite.email}, and only the GaitDesk account under "
            "that address can answer it. Sign in with that address, or ask the owner to "
            "send the invite to yours.",
        )
    horse = invite.horse
    now = _now()
    state = invite_state(invite, horse.owner_exhibitor_id, now)
    if state != OPEN:
        status, code, message = _CLOSED[state]
        raise _refuse(status, code, message)

    if action == "decline":
        invite.declined_at = now
        await db.commit()
        return {"kind": invite.kind, "horse_id": horse.id, "horse_name": horse.name, "state": DECLINED}

    if exhibitor is None:
        raise _not_an_exhibitor()
    if invite.kind == TRANSFER:
        # The former owner keeps the horse on their profile, as a sale always
        # has (`horse_access._apply_decision`); they stop being its owner.
        await forget_owner_ties(db, horse.id)
        horse.owner_exhibitor_id = exhibitor.id
    await _ensure_profile_link(exhibitor.id, horse.id, db)
    invite.accepted_at = now
    invite.accepted_exhibitor_id = exhibitor.id
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _refuse(409, "INVITE_RACE", "This invite was answered a moment ago. Reload to see it.")
    return {"kind": invite.kind, "horse_id": horse.id, "horse_name": horse.name, "state": ACCEPTED}


@router.get(
    "/by-token/{token}",
    response_model=InviteByTokenOut,
    dependencies=[Depends(require_api_key)],
)
async def read_invite(
    token: str,
    x_user_id: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """What an invite link is for, to whoever holds it, and whether the address
    it went to has a GaitDesk account -- so the page sends somebody new to sign
    up and somebody known to sign in. Signed in, whether they are the account it
    was sent to."""
    invite = await _invite_by_token(db, token)
    horse = invite.horse
    has_account = (
        await db.execute(select(User.id).where(func.lower(User.email) == invite.email))
    ).first() is not None
    out = {
        "kind": invite.kind,
        "horse_name": horse.name,
        "invited_by": invite.invited_by_name,
        "email": invite.email,
        "message": invite.message,
        "state": invite_state(invite, horse.owner_exhibitor_id, _now()),
        "expires_at": invite.expires_at,
        "has_account": has_account,
        "signed_in": bool(x_user_id),
    }
    if x_user_id:
        user, exhibitor = await _caller(x_user_id, db)
        out.update(
            for_you=addressed_to(invite, user.email),
            signed_in_email=user.email,
            is_exhibitor=exhibitor is not None,
            already_done=await _already_done(db, invite, exhibitor),
        )
    return out


@router.post("/by-token/{token}/{action}", response_model=InviteAnswerOut)
async def answer_by_token(
    token: str,
    action: Literal["accept", "decline"],
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Accept or decline from the emailed link, signed in under its address."""
    return await _answer(db, await _invite_by_token(db, token), user_id, action)


@router.post("/{invite_id}/{action}", response_model=InviteAnswerOut)
async def answer_in_app(
    invite_id: UUID,
    action: Literal["accept", "decline"],
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Accept or decline from "Waiting on you". Being signed in under the
    address is the same proof the link asks for."""
    return await _answer(db, await _invite_by_id(db, invite_id), user_id, action)
