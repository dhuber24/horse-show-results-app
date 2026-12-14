"""User invitation tokens.

Replaces the inline-password "create scribe" flow on the Show Staff page.
A manager/secretary submits first/last/email and a role -- scribe, gate
steward, or show secretary -- and gets back an invite URL they can share. The
invitee opens the URL, chooses a password, and lands with that role, assigned
to the show that issued the invite. A secretary invited this way works that
show from outside its company: their own company, as every show secretary has
one (migration 143), and the show's `show_secretaries` row. A show manager or
secretary who already has an account gets no link: the invite puts them on the
show (`_put_account_on_show`).

SMTP email delivery is intentionally out of scope for this pass — the
`accept_url` is returned in the create response so the issuer can paste it
into their preferred channel (text, DM, etc.). Wiring `aiosmtplib` here
when SMTP credentials become available is a one-function change.

**Invites from My Organizations** (migration 169, by email alone since 218) are made
and emailed in `routers/my_company.py` and accepted here, by the rules in
`company_invites.py`: the page the link opens reads the invite with whoever is
signed in (`GET /by-token/{token}`); somebody with no account makes one and is
in (`POST /by-token/{token}/accept`, typing their name); somebody with one
signs in and joins (`POST /by-token/{token}/join`) -- only the account under
the invited address.
"""
from __future__ import annotations

import os
import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID

import bcrypt
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from database import get_db
from dependencies import (
    INTERNAL_API_KEY,
    require_admin_or_show_admin,
    require_api_key,
    safe_uuid,
)
from models import Show, ShowCompanyCrew, ShowGateSteward, ShowScribe, ShowSecretary, User, UserInvite
from show_access import SHOW_OFFICE_TABLES, works_show
from schemas import (
    UserInviteAcceptBody,
    UserInviteAddedOut,
    UserInviteByTokenOut,
    UserInviteCreate,
    UserInviteCreateResult,
    UserInviteJoinOut,
    UserInviteOut,
)
from company_invites import acceptance, is_staff_invite
from routers.people import _ensure_role_profile
from routers.show_companies import _load as _load_company
from show_companies import ALL_FEATURE_ROLES, SHOW_OFFICE_ROLES, add_company_member, place_in_company, show_freeze
from terms_acceptance import terms_acceptance
from welcome_email import send_welcome_email

router = APIRouter(prefix="/user-invites", tags=["User Invites"])

INVITE_TTL_DAYS = 14
ROLE_ALLOWED = {"SCRIBE", "GATE_STEWARD", "SHOW_SECRETARY"}


def _public_app_url() -> str:
    return os.getenv("PUBLIC_APP_URL", "http://localhost:3000").rstrip("/")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _generate_token() -> str:
    # 32 url-safe chars (~ 192 bits of entropy). Stored in plain text — the
    # token IS the secret, so leaking the DB row leaks the invite. Acceptable
    # because: short TTL, single-use, and accept flow has no privilege beyond
    # creating a SCRIBE account assigned to one show.
    return secrets.token_urlsafe(32)


async def _assert_show_access(
    show_id: UUID, x_user_id: str, x_user_role: str, db: AsyncSession
) -> None:
    # A per-show row or the show's company (migration 156), and not while the
    # show is frozen (migration 175).
    if not await works_show(db, show_id, safe_uuid(x_user_id), x_user_role):
        raise HTTPException(403, "Not authorized for this show")
    if x_user_role not in ALL_FEATURE_ROLES:
        message = await show_freeze(db, show_id)
        if message:
            raise HTTPException(403, message)


async def _put_account_on_show(db: AsyncSession, show_id: UUID, role: str, account: User) -> dict:
    """A show manager or secretary who already has an account, invited to one show:
    on it at once, as a guest, under the role their account has.

    The staff pickers list an office's own people and nobody else
    (`people.list_users_by_role`), so the address is how it brings in anybody from
    outside. It learns the name on the account and which of the two it is. Every
    other account is sent to My Organizations, where the person accepts for
    themselves what joining does to it (`company_invites.py`).
    """
    if role not in SHOW_OFFICE_TABLES:
        raise HTTPException(
            409,
            "That email already has a GaitDesk account. Look for them under Pick existing. If they "
            "aren't listed, invite them from My Organizations, and pick them here once they accept.",
        )
    table = SHOW_OFFICE_TABLES.get(account.role)
    if table is None:
        raise HTTPException(
            409,
            "That email has a GaitDesk account, but not a show manager's or secretary's. Invite them "
            "from My Organizations instead, where they can accept the role. They join your staff for "
            "every show.",
        )
    if await works_show(db, show_id, account.id, account.role):
        raise HTTPException(409, f"{account.full_name} already works this show.")
    db.add(table(show_id=show_id, user_id=account.id))
    await db.commit()
    return {"added_name": account.full_name}


@router.post(
    "/",
    response_model=UserInviteCreateResult | UserInviteAddedOut,
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def create_invite(
    body: UserInviteCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if body.role not in ROLE_ALLOWED:
        raise HTTPException(400, f"Invite role must be one of: {', '.join(sorted(ROLE_ALLOWED))}")
    if body.show_id is None:
        raise HTTPException(400, "show_id is required for staff invites")

    if body.show_id is not None:
        if not await db.get(Show, body.show_id):
            raise HTTPException(404, "Show not found")
        await _assert_show_access(body.show_id, x_user_id, x_user_role, db)

    email_norm = body.email.strip().lower()
    # Outstanding pending invite for the same (email, role, show)?
    existing = await db.execute(
        select(UserInvite).where(
            UserInvite.email == email_norm,
            UserInvite.role == body.role,
            UserInvite.show_id == body.show_id,
            UserInvite.status == "pending",
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(409, "A pending invite for this email and show already exists")

    # Somebody with an account needs no link.
    account = await _account_for(db, email_norm)
    if account is not None:
        return await _put_account_on_show(db, body.show_id, body.role, account)

    invite = UserInvite(
        token=_generate_token(),
        email=email_norm,
        first_name=body.first_name.strip(),
        last_name=body.last_name.strip(),
        role=body.role,
        show_id=body.show_id,
        expires_at=_now() + timedelta(days=INVITE_TTL_DAYS),
        invited_by_user_id=safe_uuid(x_user_id),
    )
    db.add(invite)
    await db.commit()
    await db.refresh(invite)

    accept_url = f"{_public_app_url()}/invite/{invite.token}"
    return {
        **UserInviteOut.model_validate(invite, from_attributes=True).model_dump(),
        "token": invite.token,
        "accept_url": accept_url,
    }


@router.get(
    "/by-show/{show_id}",
    response_model=list[UserInviteOut],
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def list_invites_for_show(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if not await db.get(Show, show_id):
        raise HTTPException(404, "Show not found")
    await _assert_show_access(show_id, x_user_id, x_user_role, db)
    result = await db.execute(
        select(UserInvite)
        .where(UserInvite.show_id == show_id, UserInvite.status == "pending")
        .order_by(UserInvite.created_at.desc())
    )
    return result.scalars().all()


@router.delete(
    "/{invite_id}",
    status_code=204,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def cancel_invite(
    invite_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    invite = await db.get(UserInvite, invite_id)
    if not invite:
        raise HTTPException(404, "Invite not found")
    if invite.status != "pending":
        raise HTTPException(409, f"Invite is already {invite.status}")
    if invite.show_id is not None:
        await _assert_show_access(invite.show_id, x_user_id, x_user_role, db)
    invite.status = "cancelled"
    await db.commit()
    return None


@router.get(
    "/by-token/{token}",
    response_model=UserInviteByTokenOut,
    dependencies=[Depends(require_api_key)],
)
async def get_invite_by_token(
    token: str,
    x_user_id: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Public-ish: requires only the internal API key, not a user session.
    The accept page calls this to render the invitee's details before they
    set their password -- and, for an invite from My Organizations (migration 218),
    to send them the right way: to sign in, to make an account, or to join
    with the account they are signed in to (`X-User-Id`, when they are)."""
    invite_q = await db.execute(
        select(UserInvite)
        .where(UserInvite.token == token)
        .options(selectinload(UserInvite.show), selectinload(UserInvite.company))
    )
    invite = invite_q.scalar_one_or_none()
    if not invite:
        raise HTTPException(404, "Invite not found")
    if invite.status == "pending" and invite.expires_at < _now():
        invite.status = "expired"
        await db.commit()
    out = {
        "first_name": invite.first_name,
        "last_name": invite.last_name,
        "email": invite.email,
        "role": invite.role,
        "show_id": invite.show_id,
        "show_name": invite.show.name if invite.show else None,
        "company_name": invite.company.name if invite.company else None,
        "expires_at": invite.expires_at,
        "status": invite.status,
    }
    if _from_my_company(invite):
        out.update(await _company_invite_state(db, invite, safe_uuid(x_user_id) if x_user_id else None))
    return out


def _from_my_company(invite: UserInvite) -> bool:
    return invite.company_id is not None and invite.show_id is None


def _same_address(a: str, b: str) -> bool:
    return a.strip().lower() == b.strip().lower()


async def _account_for(db: AsyncSession, email: str) -> Optional[User]:
    return (
        await db.execute(select(User).where(func.lower(func.btrim(User.email)) == email.strip().lower()))
    ).scalar_one_or_none()


async def _company_invite_state(db: AsyncSession, invite: UserInvite, caller: Optional[UUID]) -> dict:
    """What the invite page needs about an invite from My Organizations and whoever
    has opened it."""
    company = await _load_company(db, invite.company_id)
    staff = is_staff_invite(invite.role)
    state = {
        "company_id": company.id,
        "kind": "staff" if staff else "crew",
        "has_account": await _account_for(db, invite.email) is not None,
    }
    user = await db.get(User, caller) if caller else None
    if user is None:
        return state
    joined = (
        any(m.user_id == user.id for m in company.members)
        if staff
        else any(c.user_id == user.id for c in company.crew)
    )
    verdict = acceptance(invite.role, user.role, company.name)
    state.update(
        signed_in=True,
        email_matches=_same_address(user.email, invite.email),
        already_joined=joined,
        account_role=user.role,
        becomes=verdict.becomes,
        refusal=verdict.refusal,
    )
    return state


@router.post(
    "/by-token/{token}/accept",
    response_model=UserInviteOut,
    dependencies=[Depends(require_api_key)],
)
async def accept_invite(
    token: str,
    body: UserInviteAcceptBody,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """Public-ish: anyone with a valid token can complete this. Creates a
    new User row, optionally assigns them to the issuing show, and marks
    the invite accepted. Idempotent on repeat calls — the second call hits
    the status guard and returns 409."""
    terms = terms_acceptance(body)
    invite_q = await db.execute(
        select(UserInvite)
        .where(UserInvite.token == token)
        .options(selectinload(UserInvite.show), selectinload(UserInvite.company))
    )
    invite = invite_q.scalar_one_or_none()
    if not invite:
        raise HTTPException(404, "Invite not found")
    if invite.status != "pending":
        raise HTTPException(409, f"Invite is already {invite.status}")
    if invite.expires_at < _now():
        invite.status = "expired"
        await db.commit()
        raise HTTPException(410, "Invite has expired")

    # If a user with this email exists, block — they already have an account.
    # (One from My Organizations then joins with it: `POST /by-token/{token}/join`.)
    if await _account_for(db, invite.email) is not None:
        raise HTTPException(
            409,
            "An account already exists for this email. Log in with your existing password.",
        )

    # An invite from My Organizations carries no name (migration 218): the person
    # types their own, which wins over one an older invite carried. One from a
    # show's staff page has the office's, and its form asks for none.
    first_name = (body.first_name or "").strip() or invite.first_name
    last_name = (body.last_name or "").strip() or invite.last_name
    if not first_name or not last_name:
        raise HTTPException(422, "Type your first and last name.")
    invite.first_name, invite.last_name = first_name, last_name

    hashed = bcrypt.hashpw(body.password.encode(), bcrypt.gensalt()).decode()
    user = User(
        email=invite.email,
        first_name=first_name,
        last_name=last_name,
        role=invite.role,
        hashed_password=hashed,
        is_approved=True,
        **terms,
    )
    db.add(user)
    await db.flush()

    if invite.show_id is not None:
        # Auto-assign to the issuing show.
        if invite.role == "SCRIBE":
            db.add(ShowScribe(show_id=invite.show_id, user_id=user.id))
        elif invite.role == "GATE_STEWARD":
            db.add(ShowGateSteward(show_id=invite.show_id, user_id=user.id))
        elif invite.role == "SHOW_SECRETARY":
            # A guest on this show, not a member of the company that runs it:
            # adding somebody to a company is a request an admin approves
            # (migration 149). Their own company, like any secretary account.
            db.add(ShowSecretary(show_id=invite.show_id, user_id=user.id))
            await place_in_company(user, db)
        # A scribe or gate steward also joins the crew of the company that runs
        # it (migration 169), so the office can pick them for its next show
        # without inviting them again.
        if (
            invite.role in ("SCRIBE", "GATE_STEWARD")
            and invite.show is not None
            and invite.show.company_id is not None
        ):
            db.add(
                ShowCompanyCrew(
                    company_id=invite.show.company_id, user_id=user.id, added_by_user_id=invite.invited_by_user_id
                )
            )

    if invite.company_id is not None and invite.show_id is None:
        # An invite from My Organizations (migration 169): a manager or secretary
        # joins the company -- which is the company every show manager and
        # secretary must be in -- and a scribe or gate steward its crew.
        if invite.role in SHOW_OFFICE_ROLES:
            company = await _load_company(db, invite.company_id)
            await add_company_member(company, user, invite.invited_by_user_id, db)
        else:
            db.add(
                ShowCompanyCrew(company_id=invite.company_id, user_id=user.id, added_by_user_id=invite.invited_by_user_id)
            )

    invite.status = "accepted"
    invite.accepted_at = _now()
    invite.accepted_user_id = user.id
    # The welcome names the show the invite assigned them to. Read it before
    # the refresh below, which expires `invite.show` into a lazy load -- a
    # MissingGreenlet in an async route. The invitee chose their own password,
    # so this is not the set-up-by-staff variant.
    show_name = invite.show.name if invite.show else None
    company_name = invite.company.name if invite.company else None

    await db.commit()
    await db.refresh(invite)
    background.add_task(
        send_welcome_email, user.email, user.first_name, user.role, show_name=show_name, company_name=company_name
    )
    return invite


@router.post(
    "/by-token/{token}/join",
    response_model=UserInviteJoinOut,
    dependencies=[Depends(require_api_key)],
)
async def join_with_my_account(
    token: str,
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Accept an invite from My Organizations with the account already signed in
    (migration 218) -- only the account under the invited address, since staff
    see every exhibitor's phone and address. A show manager or secretary joins
    the staff, a scribe or gate steward the crew; an exhibitor takes the role
    invited and keeps their exhibitor record, so they still enter shows
    (`company_invites.acceptance`). Opening the link twice joins once."""
    invite = (
        await db.execute(
            select(UserInvite).where(UserInvite.token == token).options(selectinload(UserInvite.company))
        )
    ).scalar_one_or_none()
    if invite is None or not _from_my_company(invite):
        raise HTTPException(404, "Invite not found")
    if invite.status != "pending":
        raise HTTPException(409, f"This invite has already been {invite.status}.")
    if invite.expires_at < _now():
        invite.status = "expired"
        await db.commit()
        raise HTTPException(410, "This invite has expired. Ask for a new one.")
    user = await db.get(User, safe_uuid(x_user_id))
    if user is None:
        raise HTTPException(401, "Sign in to accept this invite.")
    if not _same_address(user.email, invite.email):
        raise HTTPException(403, f"This invite was sent to {invite.email}. Sign in with that account to accept it.")

    company = await _load_company(db, invite.company_id)
    verdict = acceptance(invite.role, user.role, company.name)
    if verdict.refusal:
        raise HTTPException(409, verdict.refusal)
    if verdict.becomes:
        # The exhibitor record is the exhibitor permission, not the role
        # (docs/design/accounts.md): made sure of while the account is still
        # an exhibitor's, it is what keeps them entering shows afterwards.
        await _ensure_role_profile(user, db)
        user.role = verdict.becomes
    staff = is_staff_invite(invite.role)
    if staff:
        if not any(m.user_id == user.id for m in company.members):
            await add_company_member(company, user, invite.invited_by_user_id, db)
    elif not any(c.user_id == user.id for c in company.crew):
        db.add(ShowCompanyCrew(company_id=company.id, user_id=user.id, added_by_user_id=invite.invited_by_user_id))

    invite.status = "accepted"
    invite.accepted_at = _now()
    invite.accepted_user_id = user.id
    invite.first_name = invite.first_name or user.first_name
    invite.last_name = invite.last_name or user.last_name
    out = UserInviteJoinOut(
        company_id=company.id,
        company_name=company.name,
        kind="staff" if staff else "crew",
        role=user.role,
        role_changed=verdict.becomes is not None,
    )
    await db.commit()
    return out
