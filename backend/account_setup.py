"""An account the show office makes for somebody, and the email that confirms it (the
owner, 2026-12-30: "I want an email to get sent to the user to confirm their account, but
still allow the record to be created by the user").

*Create new*, on New Show's first step and on Basics & Staff, makes a show secretary,
scribe or gate steward their account there and then:

* **They are on the show, and on the organization's own staff if that is ticked, at
  once.** The office goes on setting the show up without waiting for anybody.
* **The account has no password**, so nobody signs in to it, whoever knows the address.
  The email has a link to choose one (`user_invites.confirms_user_id`, migration 258),
  good for 14 days and sent again on request.
* **Taken off again before it is confirmed, it is deleted** (`discard_unconfirmed`). A
  mistyped address would otherwise be an account that nobody can open, and that the
  person whose address it is could never sign up over.

**The office sees the link too, for when the email does not go** -- while everything
the account works is theirs to see (`reach`). One organization's office may have made an
account that another has since put on its own show: whoever opened it would see that
show's exhibitors, so from then on the link is only emailed, and putting the account
somewhere new gives it a new one (`ask_to_confirm`), which stops any seen before.
"""
from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from company_invites import INVITE_TTL_DAYS, role_name, with_article
from mailer import public_app_url, send_email
from models import (
    Show,
    ShowCompany,
    ShowCompanyCrew,
    ShowCompanyMember,
    ShowGateSteward,
    ShowManager,
    ShowScribe,
    ShowSecretary,
    User,
    UserInvite,
)

from show_access import works_show

logger = logging.getLogger(__name__)

#: The roles the show office makes accounts in, and the table that puts each on a show.
SHOW_TABLES = {"SHOW_SECRETARY": ShowSecretary, "SCRIBE": ShowScribe, "GATE_STEWARD": ShowGateSteward}

EMAIL_TAKEN = "Email already registered"


def awaiting_confirmation(account: User) -> bool:
    """Whether nobody can sign in to it yet."""
    return account.hashed_password is None


def accept_url(token: str) -> str:
    return f"{public_app_url()}/invite/{token}"


async def make_account(db: AsyncSession, *, email: str, first_name: str, last_name: str, role: str) -> User:
    """Flushed, not committed."""
    account = User(
        email=email,
        first_name=first_name,
        last_name=last_name,
        role=role,
        # Nobody signs in without a password, so there is nothing to wait for.
        is_approved=True,
    )
    db.add(account)
    try:
        await db.flush()
    except IntegrityError:
        # Pressed twice, or they signed up in the same second.
        raise HTTPException(409, f"An account for {email} was made just now. Reload the page.")
    return account


async def confirming_invite(db: AsyncSession, account_id: UUID) -> Optional[UserInvite]:
    return (
        await db.execute(select(UserInvite).where(UserInvite.confirms_user_id == account_id))
    ).scalar_one_or_none()


async def ask_to_confirm(
    db: AsyncSession, account: User, *, show_id: Optional[UUID], asked_by: Optional[UUID]
) -> UserInvite:
    """The invite whose link confirms the account: a new one, or the one it has with a new
    link, which stops the old one, and another 14 days."""
    invite = await confirming_invite(db, account.id)
    if invite is None:
        invite = UserInvite(confirms_user_id=account.id)
        db.add(invite)
    invite.token = secrets.token_urlsafe(32)
    invite.email = account.email
    invite.first_name = account.first_name
    invite.last_name = account.last_name
    invite.role = account.role
    invite.show_id = show_id or invite.show_id
    invite.status = "pending"
    invite.expires_at = datetime.now(timezone.utc) + timedelta(days=INVITE_TTL_DAYS)
    invite.invited_by_user_id = asked_by
    return invite


def confirm_email(
    *, first_name: str, inviter: str, role: str, show_name: Optional[str], company_name: Optional[str], url: str
) -> tuple[str, str]:
    """The email's subject and plain-text body. `company_name` is the organization whose
    staff they are on, and so on every show it runs; without one it is `show_name` alone."""
    where = company_name or show_name or "their shows"
    runs = f" You work every show {company_name} runs." if company_name else ""
    subject = f"Confirm your GaitDesk account for {where}"
    body = (
        f"Hi {first_name},\n\n"
        f"{inviter} made you a GaitDesk account as {with_article(role_name(role))} for {where}.{runs}\n\n"
        f"Confirm it here, and choose a password:\n{url}\n\n"
        "Nobody can sign in to the account until you do. If you weren't expecting this, you can ignore it.\n\n"
        f"The link works for {INVITE_TTL_DAYS} days.\n"
    )
    return subject, body


async def workplaces(db: AsyncSession, account_id: UUID) -> tuple[set[UUID], set[UUID]]:
    """The shows it is on by name, and the organizations whose staff or crew it is on."""
    shows: set[UUID] = set()
    for table in (*SHOW_TABLES.values(), ShowManager):
        shows |= set((await db.execute(select(table.show_id).where(table.user_id == account_id))).scalars().all())
    companies: set[UUID] = set()
    for table in (ShowCompanyMember, ShowCompanyCrew):
        rows = await db.execute(
            select(table.company_id)
            .join(ShowCompany, ShowCompany.id == table.company_id)
            .where(table.user_id == account_id, ShowCompany.owner_user_id.is_distinct_from(account_id))
        )
        companies |= set(rows.scalars().all())
    return shows, companies


async def reach(db: AsyncSession, account_id: UUID, caller: UUID, role: str) -> tuple[bool, bool]:
    """Whether the caller works anywhere the account does, and everywhere it does."""
    if role == "ADMIN":
        return True, True
    shows, companies = await workplaces(db, account_id)
    mine = set(
        (await db.execute(select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == caller)))
        .scalars()
        .all()
    )
    answers = [company in mine for company in companies]
    for show_id in shows:
        answers.append(await works_show(db, show_id, caller, role))
    return any(answers), bool(answers) and all(answers)


async def where_they_work(
    db: AsyncSession, account_id: UUID, show_id: Optional[UUID]
) -> tuple[Optional[str], Optional[str]]:
    """What a confirming email or page names: the organization whose staff they are on --
    the one that runs this show, if it is several -- or the one show they were made for."""
    show = await db.get(Show, show_id) if show_id else None
    rows = (
        await db.execute(
            select(ShowCompany.id, ShowCompany.name)
            .join(ShowCompanyMember, ShowCompanyMember.company_id == ShowCompany.id)
            .where(ShowCompanyMember.user_id == account_id, ShowCompany.owner_user_id.is_distinct_from(account_id))
            .order_by(ShowCompany.name)
        )
    ).all()
    runs = next((name for company_id, name in rows if show is not None and company_id == show.company_id), None)
    if runs or show is None:
        return runs or (rows[0][1] if rows else None), show.name if show else None
    return None, show.name


async def send_confirmation(db: AsyncSession, invite: UserInvite) -> Optional[bool]:
    """Email the link. After the commit, as every email is; what `send_email` answers."""
    company_name, show_name = await where_they_work(db, invite.confirms_user_id, invite.show_id)
    inviter = await db.get(User, invite.invited_by_user_id) if invite.invited_by_user_id else None
    subject, body = confirm_email(
        first_name=invite.first_name,
        inviter=inviter.full_name if inviter else "The show office",
        role=invite.role,
        show_name=show_name,
        company_name=company_name,
        url=accept_url(invite.token),
    )
    return await send_email(invite.email, subject, body, reply_to=inviter.email if inviter else None)


async def email_taken(db: AsyncSession, account: User) -> HTTPException:
    """The refusal for somebody signing up with an address that has an account. One the
    office made, waiting to be confirmed, is theirs: its link is sent to them again."""
    invite = await confirming_invite(db, account.id) if awaiting_confirmation(account) else None
    if invite is None:
        return HTTPException(409, EMAIL_TAKEN)
    await ask_to_confirm(db, account, show_id=invite.show_id, asked_by=invite.invited_by_user_id)
    await db.commit()
    sent = await send_confirmation(db, invite)
    how = (
        f"We have sent its link to {account.email} again"
        if sent
        else f"Open the link that was sent to {account.email}, or ask the show office for it"
    )
    return HTTPException(
        409, f"A show office has already made you an account under this email. {how}: choose a password there."
    )


async def discard_unconfirmed(db: AsyncSession, account_id: UUID) -> bool:
    """Delete an account the office made and nobody confirmed, once it is on no show, no
    organization's staff and no crew. Anybody else's is left alone. In the caller's
    transaction; whether it went."""
    account = await db.get(User, account_id)
    if account is None or not awaiting_confirmation(account):
        return False
    if await confirming_invite(db, account_id) is None:
        return False
    await db.flush()
    shows, companies = await workplaces(db, account_id)
    if shows or companies:
        return False
    try:
        async with db.begin_nested():
            await db.execute(delete(ShowCompany).where(ShowCompany.owner_user_id == account_id))
            await db.execute(delete(User).where(User.id == account_id))
    except IntegrityError:
        # Something else names it. It stays, and its link with it.
        logger.warning("Unconfirmed account %s is still referenced; left in place", account_id)
        return False
    return True
