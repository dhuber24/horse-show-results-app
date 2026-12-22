"""An owner invites a rider, or a new owner, to a horse by email (migration 235).

The rules; `routers/horse_invites.py` is who may do what.

* **The owner types an address.** GaitDesk never shows them who has an account,
  under that address or any other: there is no list of people to pick from (it
  was `GET /exhibitors/names`, readable by every signed-in account), and the
  answer to "send" is the same whether the address has an account or not.
* **Only the account under that address may accept** (the owner's call,
  2026-12-22), so a forwarded link is no use to anybody else. Somebody without
  an account makes one from the link, under that address, and comes back to it.
* **A rider invite** accepted puts the horse on the invitee's profile as a
  horse they ride (`exhibitor_horses`). **A transfer** accepted makes them its
  owner too; the former owner keeps the horse on their profile, as a sale
  always has.
* **An invite is the owner's while they own the horse.** Once it has another
  owner, invites the former owner sent stop working, and the new owner decides
  who rides it.
* Inviting the same address again sends a fresh link and the old one stops.
  An invite lasts 30 days, and can be withdrawn by the owner or declined by the
  person it was sent to.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Optional

from stall_groups import clean_email, new_invite_token, token_hash

__all__ = [
    "ACCEPTED",
    "DECLINED",
    "EXPIRED",
    "INVITE_TTL_DAYS",
    "KINDS",
    "OPEN",
    "RIDER",
    "SUPERSEDED",
    "TRANSFER",
    "WITHDRAWN",
    "addressed_to",
    "clean_email",
    "expiry_from",
    "invite_email",
    "invite_state",
    "new_invite_token",
    "token_hash",
]

RIDER = "rider"
TRANSFER = "transfer"
KINDS = (RIDER, TRANSFER)

INVITE_TTL_DAYS = 30

OPEN = "open"
ACCEPTED = "accepted"
DECLINED = "declined"
WITHDRAWN = "withdrawn"
EXPIRED = "expired"
# The horse has another owner than the one who sent it.
SUPERSEDED = "superseded"


def expiry_from(now: datetime) -> datetime:
    return now + timedelta(days=INVITE_TTL_DAYS)


def invite_state(invite, owner_exhibitor_id, now: datetime) -> str:
    """Where an invite stands. Answered first: an invite somebody accepted
    stays accepted whoever owns the horse now. Then whether the person who sent
    it still owns the horse, then whether it has run out."""
    if getattr(invite, "accepted_at", None) is not None:
        return ACCEPTED
    if getattr(invite, "declined_at", None) is not None:
        return DECLINED
    if getattr(invite, "withdrawn_at", None) is not None:
        return WITHDRAWN
    sender = getattr(invite, "invited_by_exhibitor_id", None)
    if sender is None or sender != owner_exhibitor_id:
        return SUPERSEDED
    if invite.expires_at < now:
        return EXPIRED
    return OPEN


def addressed_to(invite, account_email: Optional[str]) -> bool:
    """Whether a signed-in account is the one the invite was sent to: its
    sign-in address, compared as the invite stores it."""
    return clean_email(account_email) == invite.email


def invite_email(
    *,
    kind: str,
    inviter: str,
    horse_name: str,
    url: str,
    note: Optional[str] = None,
) -> tuple[str, str]:
    """The invite's subject and plain-text body."""
    note_text = f"\n\nThey added a note:\n{note}\n" if note else "\n"
    if kind == TRANSFER:
        subject = f"{inviter} is transferring {horse_name} to you on GaitDesk"
        what = (
            f"{inviter} would like to transfer ownership of {horse_name} to you on "
            "GaitDesk. Accepting makes you the owner of record and puts the horse on "
            "your profile."
        )
        answer = "Accept or decline here:"
    else:
        subject = f"{inviter} invited you to ride {horse_name} on GaitDesk"
        what = (
            f"{inviter} has invited you to ride their horse {horse_name}. Accepting "
            "puts the horse on your GaitDesk profile, so you can enter it in shows."
        )
        answer = "Accept or decline the invite here:"
    body = (
        "Hi,\n\n"
        f"{what}{note_text}\n"
        f"{answer}\n{url}\n\n"
        "If you don't have a GaitDesk account yet, the link takes you through making "
        "one first. Make it with this email address: the invite is for this address "
        "only.\n\n"
        f"Nothing changes unless you accept. The link works for {INVITE_TTL_DAYS} days.\n"
    )
    return subject, body
