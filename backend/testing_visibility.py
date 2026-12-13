"""Testing-only shows (migration 221): who sees them in a list of shows.

GaitDesk demos on production. A demo show is flagged `shows.is_testing`, and
it is left out of every list of shows -- the public show lists, the staff
lists of `GET /shows/`, and a circuit's shows and standings -- except for:

  * a GaitDesk admin, who sees everything, and
  * an account flagged `users.is_tester`, which sees testing shows alongside
    every other show.

That holds for the show's own office, scribes and gate stewards too: working
a show does not list it. To have a company's staff build or run a demo, an
admin makes them testers (the owner's call, 2026-12-13, after a show manager
who was not a tester still saw their company's demo show).

Hidden from lists, not locked: like a DRAFT, a testing show opens for anybody
handed its link. Every per-show route answering by id is the same as for any
other show.

Both flags are set only by a GaitDesk admin and read back only by one: no
payload an exhibitor, the office or the public sees names either of them.

The tester flag is read from the database on each request rather than carried
in the session, so switching it takes effect on the next page load instead of
the next sign-in.
"""
from typing import Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies import INTERNAL_API_KEY
from models import Show, User


async def sees_testing_shows(
    db: AsyncSession,
    x_api_key: Optional[str],
    x_user_id: Optional[str],
    x_user_role: Optional[str],
) -> bool:
    """Whether this caller's lists include testing-only shows: a GaitDesk
    admin, or a signed-in tester. Anonymous callers never do."""
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        return False
    if x_user_role == "ADMIN":
        return True
    if not x_user_id:
        return False
    try:
        user_id = UUID(x_user_id)
    except (ValueError, AttributeError):
        return False
    return bool(await db.scalar(select(User.is_tester).where(User.id == user_id)))


def without_testing_shows(query):
    """`query`, which selects from `shows`, less every testing-only show."""
    return query.where(Show.is_testing.is_(False))
