"""Log In As: a GaitDesk admin opens a test account without its password.

For trying GaitDesk as each role sees it. The web server's session does the
switching (`frontend/auth.ts`); this decides who may switch, and to what:

* the caller is an ADMIN **in the database**, not by the `X-User-Role` header.
  The switch is asked for from a session, and any signed-in browser can ask;
* the account is flagged `users.is_tester` (migration 221), which only an
  admin sets. Nobody's own account can be opened this way: an account that is
  not a tester answers exactly as one that does not exist;
* never another ADMIN, and never a locked account.

While logged in as one, the admin *is* that account to every other route: its
id and role are the ones sent, so each screen and refusal is the real one.
"""
import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import require_authenticated, safe_uuid
from models import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/login-as", tags=["Log In As"])


class LoginAsAccount(BaseModel):
    id: UUID
    full_name: str
    email: str
    role: str

    model_config = {"from_attributes": True}


class LoginAsRequest(BaseModel):
    user_id: UUID


async def require_admin_account(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
) -> User:
    """The caller's own account, which must be an unlocked ADMIN right now."""
    admin = await db.get(User, safe_uuid(user_id))
    if not admin or admin.role != "ADMIN" or not admin.is_approved:
        raise HTTPException(403, "Admin access required")
    return admin


def may_log_in_as(user: User | None) -> bool:
    return bool(user and user.is_tester and user.is_approved and user.role != "ADMIN")


@router.get("", response_model=list[LoginAsAccount], dependencies=[Depends(require_admin_account)])
async def list_login_as_accounts(db: AsyncSession = Depends(get_db)):
    """Every account an admin may log in as, by name."""
    found = await db.execute(
        select(User)
        .where(User.is_tester.is_(True), User.is_approved.is_(True), User.role != "ADMIN")
        .order_by(func.lower(User.full_name), User.id)
    )
    return found.scalars().all()


@router.post("", response_model=LoginAsAccount)
async def log_in_as(
    body: LoginAsRequest,
    admin: User = Depends(require_admin_account),
    db: AsyncSession = Depends(get_db),
):
    """The account to switch the session to. `last_login_at` is left alone: it
    says when the account's own password was last used."""
    user = await db.get(User, body.user_id)
    if not may_log_in_as(user):
        raise HTTPException(404, "No test account with that id")
    logger.info("Admin %s logged in as test account %s (%s)", admin.id, user.id, user.role)
    return user
