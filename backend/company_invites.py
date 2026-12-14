"""Invites from My Organizations (migration 169; one box since 218).

The company types an email address and a role and presses Invite; GaitDesk
emails a link (the user's design, 2026-12-04, after the stalling-group invite
of migration 216). The address decides nothing on its own -- nobody is told
whether it has an account -- and nobody joins until they open the link:

* **with an account under that address**, they sign in and opening the link
  accepts it: a show manager or secretary joins the staff, a scribe or gate
  steward the crew;
* **with none**, they make one there, typing their own name, and are in.

Three rules follow, and this module holds the ones that need no database.

**Only the invited address accepts** (the user's call). Staff see every
exhibitor's phone and address on the company's shows, so a forwarded link must
not let somebody else in -- unlike a stalling group, where the link is the
credential.

**An exhibitor account takes the role it was invited to, and stays an
exhibitor.** An account holds one `users.role`; the exhibitor permission is the
`exhibitors` row, not the role (docs/design/accounts.md), so a show secretary
with that row runs their company's shows and enters everybody else's -- the
"I also compete" of `/welcome`. That is the two roles at once the user asked
for, so accepting changes the role and keeps the row (`acceptance`).

**Nothing else changes an account's role.** A show manager is not turned into
a scribe by a crew invite, and a trainer, judge or scribe invited to the staff
is told to ask GaitDesk: each of those roles is something the account does
that the invite would take away.
"""
from __future__ import annotations

from dataclasses import dataclass

from show_companies import SHOW_OFFICE_ROLES

CREW_ROLES = frozenset({"SCRIBE", "GATE_STEWARD"})
INVITE_ROLES = SHOW_OFFICE_ROLES | CREW_ROLES
INVITE_TTL_DAYS = 14

ROLE_NAMES = {
    "SHOW_MANAGER": "show manager",
    "SHOW_SECRETARY": "show secretary",
    "SCRIBE": "scribe",
    "GATE_STEWARD": "gate steward",
    "EXHIBITOR": "exhibitor",
    "TRAINER": "trainer",
    "JUDGE": "judge",
    "ADMIN": "GaitDesk admin",
}


def role_name(role: str) -> str:
    return ROLE_NAMES.get(role, role.replace("_", " ").lower())


def with_article(noun: str) -> str:
    return f"{'an' if noun[:1] in 'aeiou' else 'a'} {noun}"


def is_staff_invite(role: str) -> bool:
    """A show manager or secretary joins the staff; anybody else the crew."""
    return role in SHOW_OFFICE_ROLES


@dataclass(frozen=True)
class Acceptance:
    """What accepting does to the account: the role it takes, when that
    changes, or why it can't accept at all."""
    becomes: str | None = None
    refusal: str | None = None


def acceptance(invite_role: str, account_role: str, company_name: str) -> Acceptance:
    """Whether an account of `account_role` can take an invite to
    `invite_role`, and the role it ends with."""
    staff = is_staff_invite(invite_role)
    # Already the right kind: their own role stands, so a secretary invited
    # as a manager joins as the secretary they are.
    if (staff and account_role in SHOW_OFFICE_ROLES) or (not staff and account_role in CREW_ROLES):
        return Acceptance()
    if account_role == "EXHIBITOR":
        return Acceptance(becomes=invite_role)
    if not staff and account_role in SHOW_OFFICE_ROLES:
        return Acceptance(
            refusal=(
                f"Your account is {with_article(role_name(account_role))} account, and this invite is to "
                f"{company_name}'s crew of scribes and gate stewards. Ask them to invite you to their staff instead."
            )
        )
    return Acceptance(
        refusal=(
            f"Your account is {with_article(role_name(account_role))} account, which an invite can't change. "
            f"Contact GaitDesk to have it changed, then open this link again."
        )
    )


def invite_email(*, company_name: str, inviter: str, role: str, url: str) -> tuple[str, str]:
    """The invite's subject and plain-text body."""
    job = role_name(role)
    where = (
        f"Staff work every show {company_name} runs."
        if is_staff_invite(role)
        else f"{company_name} assigns its crew to the shows it needs them at."
    )
    subject = f"{inviter} invited you to work for {company_name} on GaitDesk"
    body = (
        "Hi,\n\n"
        f"{inviter} has invited you to join {company_name} on GaitDesk as {with_article(job)}. "
        f"{where}\n\n"
        f"Accept the invite here:\n{url}\n\n"
        "If you already have a GaitDesk account under this email address, sign in when the link asks. "
        "If you don't, the link takes you through making one. Nothing changes unless you open it.\n\n"
        f"The link works for {INVITE_TTL_DAYS} days.\n"
    )
    return subject, body
