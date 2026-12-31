import re
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Header, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, union, func, or_, and_, false
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload, load_only
from uuid import UUID
from typing import NamedTuple, Optional
from pydantic import BaseModel, EmailStr
from datetime import date, datetime, timezone
import bcrypt

from certificate_reads import attach_to_horse, number_read, waiting_reads
from company_associations import association_ids_of
from company_show_defaults import defaults_of
from company_venues import venue_ids_of
from database import get_db
from dependencies import require_admin, require_authenticated, require_api_key, safe_uuid
from horse_numbers import KEY_ON_FILE, horse_with_number, number_key, owner_of
from routers.horse_access import approval_url, build_access_request, notify_request
from routers.auth import clear_security_answer_throttle, hash_security_answer
from staff_certifications import plan_certification_changes
from membership_cards import card_fields, eligibility_name, resolve_card, resolve_type, set_card, set_type
from membership_terms import changed_dates, new_dates, numbers_members
from division_requirements import RELATIONSHIP_OPTIONS
from horse_relationships import CO_OWNER, forget_owner_ties, joint_people, load_horse_ties, member_key
from joint_requests import carry_to_members, email_removed, end_joint_membership, joined_members, require_accepted
from welcome_email import send_welcome_email
from models import User, Horse, HorseColor, HorsePattern, Breed, Exhibitor, Entry, ExhibitorHorse, HorseRegistration, HorseDocument, ExhibitorRegistration, ShowSecretaryCertification, Trainer, Judge, Association, Class, Show, ShowCompany, ShowEntry, ShowCompanyUpgradeRequest
from registry_search import has_word, registry_db, search_words
from schemas import (
    StaffPickOut,
    AdminUserOut, UserCreate, UserOut, UserTesterFlag,
    CreatedHorseResult,
    HorseCreate, HorseCreateWithRegistrations, HorseWithRegistrationsBase,
    HorseUpdate, HorseOut, MyHorseOut, HorseSearchMatch,
    HorseRegistrationCreate, HorseRegistrationOut,
    HorseRiderOut, HorseRiderCreate, HorseRiderUpdate,
    ExhibitorCreate, ExhibitorUpdate, ExhibitorOut, ExhibitorCreateWithUser,
    ExhibitorRegistrationCreate, ExhibitorRegistrationUpdate, ExhibitorRegistrationOut,
    MembershipRemovedOut, MembershipSavedOut,
    ExhibitorMergeCandidate, ExhibitorMergeRequest, ExhibitorMergeResult,
    ExhibitorRegistryOptions, ExhibitorRegistryOut, ExhibitorRegistryRow,
    HorseRegistryOptions, HorseRegistryOut,
    UserSearchOptions, UserSearchOut,
    StaffCertificationOut, StaffCertificationsReplace,
    MyFeaturesOut, ShowCompanyRef, FeatureInfoOut, UpgradeRequestCreate, UpgradeRequestOut,
    OrganizationSecretaryOut, ShowOrganizationOut, ShowOrganizationsOut,
)
from exhibitor_merge import (
    merge_candidates,
    merge_exhibitors,
    merge_summary,
    remove_exhibitor,
    removal_refusal,
)
from stripe_gateway import configured as stripe_configured, end_with_its_owner
from subscription_prices import load_prices
from exhibitor_reach import caller_may_reach_exhibitor, colleagues_of
from show_companies import (
    FEATURES,
    REQUESTABLE,
    SHOW_OFFICE_ROLES,
    can_set_up_shows,
    show_organizations,
    admin_emails,
    companies_for_user,
    email_admins,
    enabled_features,
    load_upgrade_request,
    plan_catalog,
    place_in_company,
    request_upgrade,
    secretaries_of,
    show_cannot_take_payments,
    sync_personal_company_name,
    upgrade_request_email,
)

VALID_ROLES = {"ADMIN", "SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD", "EXHIBITOR", "TRAINER", "JUDGE"}


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _display_name(first_name: str, last_name: str) -> str:
    return f"{first_name.strip()} {last_name.strip()}".strip()


def _validate_name_parts(first_name: Optional[str], last_name: Optional[str]) -> None:
    if first_name is not None and not first_name.strip():
        raise HTTPException(400, "First name is required")
    if last_name is not None and not last_name.strip():
        raise HTTPException(400, "Last name is required")


async def _sync_linked_exhibitor_name(user: User, db: AsyncSession):
    """Carry a rename on the login account through to the show-facing record.

    `exhibitors.full_name` is the name entries, back-number lists and published
    results are printed under. It was written once, when the account was
    created, and never again -- so renaming yourself on `/profile` changed the
    account and left every entry under the old name, with no screen anywhere
    offering to fix it: registration's step one blocks on this row and gives it
    no box, because the name belongs to the account.

    Only the row **linked to this user**. An exhibitor a show secretary typed in
    by hand is that office's record of somebody who may not have an account at
    all, and renaming it from here would rewrite a stranger who shares a name.
    """
    result = await db.execute(select(Exhibitor).where(Exhibitor.user_id == user.id))
    exhibitor = result.scalar_one_or_none()
    if exhibitor:
        exhibitor.full_name = _display_name(user.first_name, user.last_name)


async def _ensure_role_profile(user: User, db: AsyncSession):
    if user.role == "EXHIBITOR":
        existing = await db.execute(select(Exhibitor).where(Exhibitor.user_id == user.id))
        if not existing.scalar_one_or_none():
            db.add(Exhibitor(full_name=_display_name(user.first_name, user.last_name), user_id=user.id))
    if user.role == "TRAINER":
        existing = await db.execute(select(Trainer).where(Trainer.user_id == user.id))
        if not existing.scalar_one_or_none():
            db.add(Trainer(first_name=user.first_name, last_name=user.last_name, user_id=user.id))
    if user.role == "JUDGE":
        # Same invariant as TRAINER (migration 135): a JUDGE account with no
        # registry row is a person show setup cannot pick. Adopt an existing
        # unlinked row that matches on email first — the office has almost
        # always typed the judge in long before anybody gives them a login, and
        # a second row would be a duplicate somebody has to merge by hand.
        existing = await db.execute(select(Judge).where(Judge.user_id == user.id))
        if not existing.scalar_one_or_none():
            match = await db.execute(
                select(Judge).where(
                    func.lower(Judge.email) == user.email.lower(), Judge.user_id.is_(None)
                )
            )
            judge = match.scalars().first()
            if judge:
                judge.user_id = user.id
            else:
                db.add(Judge(
                    first_name=user.first_name,
                    last_name=user.last_name,
                    email=user.email,
                    user_id=user.id,
                ))
    if user.role in SHOW_OFFICE_ROLES:
        # Every show manager and secretary belongs to a show company (migration
        # 143) -- their own, named after them, when an admin makes the account
        # or promotes somebody into the role. The sign-up screens pass the
        # Company / Organization box through `place_in_company` themselves.
        await place_in_company(user, db)

# ── Users ──────────────────────────────────────────────────────────────────────

users_router = APIRouter(prefix="/users", tags=["Users"])

@users_router.get("/", response_model=list[AdminUserOut], dependencies=[Depends(require_admin)])
async def list_users(
    limit: Optional[int] = Query(None, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    q = select(User).order_by(User.full_name).offset(offset)
    if limit is not None:
        q = q.limit(limit)
    result = await db.execute(q)
    return result.scalars().all()


def _is_pending():
    """An office account nobody has approved: what the page tags *Pending*."""
    return and_(User.role.in_(SHOW_OFFICE_ROLES), User.is_approved.is_(False))


def _user_search_conditions(q: str = "", role: str = "", status: str = "") -> list:
    """What each filter that was set asks of an account."""
    conditions = [has_word(word, User.full_name, User.email, User.role) for word in search_words(q)]
    if role:
        conditions.append(User.role == role)
    if status == "pending":
        conditions.append(_is_pending())
    elif status == "tester":
        conditions.append(User.is_tester.is_(True))
    return conditions


@users_router.get("/search", response_model=UserSearchOut, dependencies=[Depends(require_admin)])
async def search_users(
    q: str = Query("", max_length=200),
    role: str = Query("", max_length=50),
    status: str = Query("", pattern="^(pending|tester)?$"),
    limit: int = Query(50, ge=1, le=1000),
    db: AsyncSession = Depends(registry_db),
):
    """The admin's Users page. With nothing asked for it is the top of the whole
    list, never all of it."""
    conditions = _user_search_conditions(q, role, status)
    total = (await db.execute(select(func.count()).select_from(User).where(*conditions))).scalar_one()
    found = await db.execute(
        select(User).where(*conditions).order_by(func.lower(User.full_name), User.id).limit(limit)
    )
    return {"total": total, "users": found.scalars().all()}


@users_router.get("/search/options", response_model=UserSearchOptions, dependencies=[Depends(require_admin)])
async def user_search_options(db: AsyncSession = Depends(get_db)):
    """How many accounts of each role, and how many are waiting for approval."""
    by_role = (await db.execute(select(User.role, func.count()).group_by(User.role))).all()
    pending = await db.execute(select(func.count()).select_from(User).where(_is_pending()))
    return {
        "total": sum(count for _, count in by_role),
        "pending": pending.scalar_one(),
        "roles": [{"role": role, "users": count} for role, count in by_role],
    }


@users_router.get("/export", response_model=list[AdminUserOut], dependencies=[Depends(require_admin)])
async def export_users(
    q: str = Query("", max_length=200),
    role: str = Query("", max_length=50),
    status: str = Query("", pattern="^(pending|tester)?$"),
    db: AsyncSession = Depends(registry_db),
):
    """Every account the search matches, past the page's first 50, for its CSV:
    everybody, when nothing is asked for."""
    query = select(User).where(*_user_search_conditions(q, role, status))
    return (await db.execute(query.order_by(func.lower(User.full_name), User.id))).scalars().all()


@users_router.get("/by-role", response_model=list[StaffPickOut])
async def list_users_by_role(
    role: str = Query(..., min_length=1),
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Approved users with a given role, for the pickers that make somebody a
    show's manager or secretary. An office account may only ask for those two
    roles: anybody can sign up as one, and asking for `EXHIBITOR` used to hand
    them the name and login of everybody who competes. An admin may ask for any.
    An office picks from its own organizations' people: every other office account's
    login is no business of a stranger's. Anybody else is invited by email."""
    from dependencies import INTERNAL_API_KEY
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    if x_user_role not in ("ADMIN", "SHOW_MANAGER", "SHOW_SECRETARY"):
        raise HTTPException(403, "Insufficient permissions")
    if role not in VALID_ROLES:
        raise HTTPException(400, f"Invalid role. Must be one of: {', '.join(VALID_ROLES)}")
    if x_user_role != "ADMIN" and role not in SHOW_OFFICE_ROLES:
        raise HTTPException(403, "Insufficient permissions")
    query = select(User).where(User.role == role, User.is_approved.is_(True)).order_by(User.full_name)
    if x_user_role != "ADMIN":
        query = query.where(User.id.in_(await colleagues_of(db, x_user_id)))
    result = await db.execute(query)
    return result.scalars().all()

@users_router.post("/", response_model=UserOut, status_code=201, dependencies=[Depends(require_admin)])
async def create_user(
    body: UserCreate, background: BackgroundTasks, db: AsyncSession = Depends(get_db)
):
    _validate_name_parts(body.first_name, body.last_name)
    data = body.model_dump()
    data["email"] = _normalize_email(data["email"])
    user = User(**data)
    db.add(user)
    await db.flush()
    await _ensure_role_profile(user, db)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Email already registered")
    await db.refresh(user)
    background.add_task(
        send_welcome_email, user.email, user.first_name, user.role, set_up_by_staff=True
    )
    return user


class UserWithPasswordCreate(BaseModel):
    email: EmailStr
    first_name: str
    last_name: str
    role: str
    password: str


@users_router.post("/with-password", response_model=UserOut, status_code=201)
async def create_user_with_password(
    body: UserWithPasswordCreate,
    background: BackgroundTasks,
    x_api_key: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """
    ADMIN can create any role. SHOW_SECRETARY can only create SCRIBE accounts.
    """
    from dependencies import INTERNAL_API_KEY
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(status_code=401, detail="Unauthorized")
    if x_user_role == "SHOW_SECRETARY" and body.role != "SCRIBE":
        raise HTTPException(status_code=403, detail="Show Secretaries can only create Scribe accounts")
    if x_user_role == "SHOW_MANAGER" and body.role != "SHOW_SECRETARY":
        raise HTTPException(status_code=403, detail="Show Managers can only create Show Secretary accounts")
    if x_user_role not in ("ADMIN", "SHOW_SECRETARY", "SHOW_MANAGER"):
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    if body.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role. Must be one of: {', '.join(VALID_ROLES)}")
    if len(body.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    _validate_name_parts(body.first_name, body.last_name)

    email = _normalize_email(body.email)
    existing = await db.execute(select(User).where(func.lower(User.email) == email))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Email already registered")

    hashed = bcrypt.hashpw(body.password.encode(), bcrypt.gensalt()).decode()
    user = User(
        email=email,
        first_name=body.first_name.strip(),
        last_name=body.last_name.strip(),
        role=body.role,
        hashed_password=hashed,
    )
    db.add(user)
    await db.flush()
    await _ensure_role_profile(user, db)
    await db.commit()
    await db.refresh(user)
    background.add_task(
        send_welcome_email, user.email, user.first_name, user.role, set_up_by_staff=True
    )
    return user


class RoleUpdate(BaseModel):
    role: str


class UserProfileUpdate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    email: Optional[EmailStr] = None


class AdminUserProfileUpdate(UserProfileUpdate):
    pass


class CurrentUserProfileUpdate(UserProfileUpdate):
    current_password: Optional[str] = None


class PasswordChange(BaseModel):
    current_password: str
    new_password: str


class SecurityQuestionSet(BaseModel):
    question: str
    answer: str
    current_password: str


@users_router.get("/me", response_model=UserOut)
async def get_current_user(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    user = await db.get(User, safe_uuid(user_id))
    if not user:
        raise HTTPException(404, "User not found")
    return user


@users_router.patch("/me", response_model=UserOut)
async def update_current_user(
    body: CurrentUserProfileUpdate,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    user = await db.get(User, safe_uuid(user_id))
    if not user:
        raise HTTPException(404, "User not found")

    # Email is the login identifier — require password confirmation to change it.
    new_email = _normalize_email(body.email) if body.email is not None else None
    if new_email is not None and new_email != user.email.lower():
        if not body.current_password:
            raise HTTPException(400, "Confirm your password to change your email.")
        if not user.hashed_password or not bcrypt.checkpw(body.current_password.encode(), user.hashed_password.encode()):
            raise HTTPException(400, "Password is incorrect.")

    updates = body.model_dump(exclude_unset=True, exclude={'current_password'})
    if "email" in updates and updates["email"] is not None:
        updates["email"] = _normalize_email(updates["email"])
    _validate_name_parts(updates.get("first_name"), updates.get("last_name"))
    # Captured before the edit: the first query below autoflushes the rename,
    # and the flush rewrites full_name.
    old_full_name = user.full_name
    for k, v in updates.items():
        setattr(user, k, v.strip() if isinstance(v, str) else v)
    if "first_name" in updates or "last_name" in updates:
        await _sync_linked_exhibitor_name(user, db)
        await sync_personal_company_name(user, old_full_name, db)
    try:
        await db.commit()
        await db.refresh(user)
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Email already in use")
    return user


@users_router.patch("/me/password", status_code=204)
async def change_current_user_password(
    body: PasswordChange,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    if len(body.new_password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters")
    user = await db.get(User, safe_uuid(user_id))
    if not user:
        raise HTTPException(404, "User not found")
    if not user.hashed_password or not bcrypt.checkpw(body.current_password.encode(), user.hashed_password.encode()):
        raise HTTPException(400, "Current password is incorrect")
    user.hashed_password = bcrypt.hashpw(body.new_password.encode(), bcrypt.gensalt()).decode()
    await db.commit()


@users_router.get("/me/security-question")
async def get_current_user_security_question(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The question only, never the answer — there is nothing to return for the
    answer, since only its bcrypt hash is stored. Kept off UserOut on purpose: a
    question people write themselves tends to hint at its own answer, and UserOut
    is what the admin user list renders."""
    user = await db.get(User, safe_uuid(user_id))
    if not user:
        raise HTTPException(404, "User not found")
    return {
        "question": user.security_question,
        "set_at": user.security_answer_set_at,
    }


@users_router.put("/me/security-question", status_code=204)
async def set_current_user_security_question(
    body: SecurityQuestionSet,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Setting the question needs the current password, for the same reason
    changing the email does: this is a second way into the account. Without the
    check, anyone who found an unlocked laptop could install a question they know
    the answer to and own the account from anywhere, later."""
    question = body.question.strip()
    answer = body.answer.strip()
    if len(question) < 8:
        raise HTTPException(400, "Write a question of at least 8 characters")
    if not question.endswith("?"):
        raise HTTPException(400, "Write the prompt as a question, ending in '?'")
    if len(answer) < 3:
        raise HTTPException(400, "Answer must be at least 3 characters")

    user = await db.get(User, safe_uuid(user_id))
    if not user:
        raise HTTPException(404, "User not found")
    if not user.hashed_password or not bcrypt.checkpw(body.current_password.encode(), user.hashed_password.encode()):
        raise HTTPException(400, "Current password is incorrect")
    # An answer that *is* the password turns one secret into two copies of itself:
    # the reset route would then accept the password in a field that is stored,
    # displayed unmasked while typing, and guessed against with a 5-try budget.
    if bcrypt.checkpw(answer.encode(), user.hashed_password.encode()):
        raise HTTPException(400, "Your answer can't be your password")

    user.security_question = question
    user.security_answer_hash = hash_security_answer(answer)
    user.security_answer_set_at = datetime.now(timezone.utc)
    clear_security_answer_throttle(user)
    await db.commit()


@users_router.delete("/me/security-question", status_code=204)
async def clear_current_user_security_question(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Removing the question closes the self-serve reset route for this account,
    which is a legitimate thing to want — it is one more way in."""
    user = await db.get(User, safe_uuid(user_id))
    if not user:
        raise HTTPException(404, "User not found")
    user.security_question = None
    user.security_answer_hash = None
    user.security_answer_set_at = None
    clear_security_answer_throttle(user)
    await db.commit()


@users_router.get("/me/certifications", response_model=list[StaffCertificationOut])
async def list_own_certifications(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The associations the caller says they are carded with.

    Show staff only in practice, but gated on nothing but a session: the row is
    the caller's own, and a role check here would refuse an ADMIN reading the
    list they are about to edit."""
    return await _certifications_out(safe_uuid(user_id), db)


@users_router.get(
    "/{user_id}/certifications",
    response_model=list[StaffCertificationOut],
    dependencies=[Depends(require_admin)],
)
async def list_user_certifications(user_id: UUID, db: AsyncSession = Depends(get_db)):
    """Somebody else's certifications, for the admin user page."""
    return await _certifications_out(user_id, db)


async def _certifications_out(uid, db: AsyncSession) -> list[StaffCertificationOut]:
    result = await db.execute(
        select(ShowSecretaryCertification)
        .options(selectinload(ShowSecretaryCertification.association))
        .where(ShowSecretaryCertification.user_id == uid)
    )
    rows = result.scalars().all()
    rows.sort(key=lambda r: (r.association.association_type, r.association.name))
    return [
        StaffCertificationOut(
            association_id=row.association_id,
            association_code=row.association.code,
            association_name=row.association.name,
            association_type=row.association.association_type,
            secretary_id_number=row.secretary_id_number,
            completed_on=row.completed_on,
        )
        for row in rows
    ]


@users_router.put("/me/certifications", response_model=list[StaffCertificationOut])
async def replace_own_certifications(
    body: StaffCertificationsReplace,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Replace the caller's certification list with what they just ticked.

    **Nothing is verified and nothing is refused over.** The app holds no
    standing with any of these bodies -- it cannot tell a real APHA show
    management number from a typo, and the one thing worse than an unverified
    number is a registration screen that turns somebody away over one. This is
    the same call `exhibitor_registrations` makes about a membership card.

    An unknown association id is still a 400: that is a malformed request rather
    than an unverifiable claim, and storing a row pointing at nothing would put
    a certification on the profile that no screen could ever render.
    """
    uid = safe_uuid(user_id)

    requested = []
    # A course date only where the screen sent one: an older screen never does,
    # and replacing the list must not wipe a date it could not see.
    completed: dict = {}
    for cert in body.certifications:
        assoc = await db.get(Association, cert.association_id)
        if not assoc:
            raise HTTPException(400, f"Unknown association: {cert.association_id}")
        requested.append((assoc.id, cert.secretary_id_number))
        if "completed_on" in cert.model_fields_set:
            completed[assoc.id] = cert.completed_on

    existing_result = await db.execute(
        select(ShowSecretaryCertification).where(ShowSecretaryCertification.user_id == uid)
    )
    existing = {row.association_id: row for row in existing_result.scalars().all()}

    plan = plan_certification_changes(existing, requested)

    for association_id in plan["remove"]:
        await db.delete(existing[association_id])

    for association_id, number in plan["upsert"].items():
        row = existing.get(association_id)
        if row:
            row.secretary_id_number = number
            if association_id in completed:
                row.completed_on = completed[association_id]
        else:
            db.add(ShowSecretaryCertification(
                user_id=uid,
                association_id=association_id,
                secretary_id_number=number,
                completed_on=completed.get(association_id),
            ))

    await db.commit()
    return await list_own_certifications(user_id=user_id, db=db)


@users_router.get("/me/features", response_model=MyFeaturesOut)
async def list_own_features(
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The paid features the caller's show companies have between them, and
    those companies (migration 142).

    What a page reads to decide whether to *offer* a feature. It is never the
    enforcement -- each gated endpoint asks the company its show is for -- so a
    stale answer here costs a screen an offer it should not have made, never a
    feature somebody did not pay for.
    """
    uid = safe_uuid(user_id)
    features = await enabled_features(db, uid, x_user_role)
    companies = await companies_for_user(db, uid)
    requests = []
    if companies:
        requests = (
            await db.execute(
                select(ShowCompanyUpgradeRequest)
                .where(ShowCompanyUpgradeRequest.company_id.in_([c.id for c in companies]))
                .options(
                    selectinload(ShowCompanyUpgradeRequest.company),
                    selectinload(ShowCompanyUpgradeRequest.requested_by),
                )
            )
        ).scalars().all()
    return MyFeaturesOut(
        features=sorted(features),
        companies=[
            ShowCompanyRef(id=c.id, name=c.name, personal=c.owner_user_id == uid) for c in companies
        ],
        catalog=[
            FeatureInfoOut(key=f.key, label=f.label, plan=f.plan, description=f.description)
            for f in FEATURES.values()
        ],
        upgrade_requests=[_upgrade_request_out(r, uid) for r in requests if r.feature in REQUESTABLE],
        plans=plan_catalog(await load_prices(db)),
        can_set_up_shows=await can_set_up_shows(db, uid, x_user_role),
        can_pay_online=stripe_configured(),
    )


@users_router.get("/me/show-organizations", response_model=ShowOrganizationsOut)
async def list_show_organizations(
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The organizations the caller may set a show up for, each with what New
    Show fills in from it -- its first question (the owner's request,
    2026-12-28): a show starts with its organization's settings, rules and
    lists, so nothing can be filled in before it is known whose it is.

    An offer, like `/me/features`: `show_setup_company_for` is what refuses."""
    organizations, default_id = await show_organizations(db, safe_uuid(user_id), x_user_role)
    ids = [o.id for o in organizations]
    defaults = await defaults_of(db, ids)
    venue_ids = await venue_ids_of(db, ids)
    association_ids = await association_ids_of(db, ids)
    secretaries = await secretaries_of(db, ids)
    companies = {
        c.id: c for c in (await db.execute(select(ShowCompany).where(ShowCompany.id.in_(ids)))).scalars().all()
    }
    return ShowOrganizationsOut(
        organizations=[
            ShowOrganizationOut(
                id=o.id,
                name=o.name,
                personal=o.personal,
                blocked_by=o.blocked_by,
                blocked_message=o.blocked_message,
                features=list(o.features),
                venue_ids=venue_ids.get(o.id, []),
                association_ids=association_ids.get(o.id, []),
                secretaries=[
                    OrganizationSecretaryOut(id=u.id, full_name=u.full_name, email=u.email)
                    for u in secretaries.get(o.id, [])
                ],
                online_payments_on=bool(companies[o.id].accepts_online_payments),
                online_payments_unavailable=show_cannot_take_payments(companies[o.id], o.features),
                **(
                    {
                        "entry_deadline_days_before": row.entry_deadline_days_before,
                        "self_entry_closes": row.self_entry_closes,
                        "self_entry_days_before": row.self_entry_days_before,
                    }
                    if (row := defaults.get(o.id))
                    else {}
                ),
            )
            for o in organizations
        ],
        default_id=default_id,
    )


def _upgrade_request_out(request: ShowCompanyUpgradeRequest, caller_id: UUID) -> UpgradeRequestOut:
    return UpgradeRequestOut(
        feature=request.feature,
        company_id=request.company_id,
        company_name=request.company.name,
        requested_at=request.created_at,
        requested_by_name=request.requested_by.full_name if request.requested_by else None,
        requested_by_me=request.requested_by_user_id == caller_id,
    )


@users_router.post("/me/upgrade-requests", response_model=UpgradeRequestOut, status_code=201)
async def create_upgrade_request(
    body: UpgradeRequestCreate,
    response: Response,
    background: BackgroundTasks,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Ask GaitDesk to switch a paid feature on for one of the caller's show
    companies (migration 144) -- the Request upgrade button on a locked door.

    Stored first, so GaitDesk's admins find it on Manage Subscriptions
    whether or not mail is configured; then each admin is emailed after the
    response, since a slow mail server is not the caller's wait. A request the
    company already made answers 200 with that one and sends nothing: the
    feature is sold to the company, so a colleague's press counts."""
    uid = safe_uuid(user_id)
    company_id, created = await request_upgrade(db, uid, x_user_role, body.feature, body.company_id)
    recipients = await admin_emails(db) if created else []
    await db.commit()

    request = await load_upgrade_request(db, company_id, body.feature)
    if request is None:
        # Answered (switched on, or dismissed) between the write and this read.
        raise HTTPException(409, "That request has already been answered. Reload the page.")
    if not created:
        response.status_code = 200
    elif recipients:
        requester = request.requested_by
        subject, mail_body = upgrade_request_email(
            feature=request.feature,
            company_id=request.company_id,
            company_name=request.company.name,
            personal=request.company.owner_user_id == uid,
            requester_name=requester.full_name if requester else "Somebody",
            requester_email=requester.email if requester else "",
            requester_role=requester.role if requester else x_user_role,
            prices=await load_prices(db),
        )
        background.add_task(email_admins, recipients, subject, mail_body)
    return _upgrade_request_out(request, uid)


@users_router.patch("/{user_id}", response_model=UserOut, dependencies=[Depends(require_admin)])
async def update_user(user_id: UUID, body: AdminUserProfileUpdate, db: AsyncSession = Depends(get_db)):
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    updates = body.model_dump(exclude_unset=True)
    if "email" in updates and updates["email"] is not None:
        updates["email"] = _normalize_email(updates["email"])
    _validate_name_parts(updates.get("first_name"), updates.get("last_name"))
    # Captured before the edit: the first query below autoflushes the rename,
    # and the flush rewrites full_name.
    old_full_name = user.full_name
    for k, v in updates.items():
        setattr(user, k, v.strip() if isinstance(v, str) else v)
    if "first_name" in updates or "last_name" in updates:
        await _sync_linked_exhibitor_name(user, db)
        await sync_personal_company_name(user, old_full_name, db)
    try:
        await db.commit()
        await db.refresh(user)
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Email already in use")
    return user


class PasswordReset(BaseModel):
    new_password: str


@users_router.patch("/{user_id}/password", status_code=204, dependencies=[Depends(require_admin)])
async def reset_user_password(user_id: UUID, body: PasswordReset, db: AsyncSession = Depends(get_db)):
    if len(body.new_password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters")
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    user.hashed_password = bcrypt.hashpw(body.new_password.encode(), bcrypt.gensalt()).decode()
    # The admin has just handed them a working password, so any security-answer
    # lockout has served its purpose. Leaving it set would strand the user on the
    # reset route the next time they need it, for a guessing spree that is over.
    clear_security_answer_throttle(user)
    await db.commit()


@users_router.get("/{user_id}/security-question", dependencies=[Depends(require_admin)])
async def get_user_security_question_status(user_id: UUID, db: AsyncSession = Depends(get_db)):
    """Whether the account has a question and whether its reset route is locked —
    deliberately *not* the question text. An admin never needs to read it, and a
    self-written question usually hints at its own answer; admins can already
    reset the password outright, so showing it would add a leak and no capability."""
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    return {
        "has_question": user.security_question is not None,
        "set_at": user.security_answer_set_at,
        "failed_attempts": user.security_answer_failed_attempts or 0,
        "locked_until": user.security_answer_locked_until,
    }


@users_router.delete("/{user_id}/security-question", status_code=204, dependencies=[Depends(require_admin)])
async def clear_user_security_question(user_id: UUID, db: AsyncSession = Depends(get_db)):
    """For the user who forgot their *answer*. Clearing beats editing: an admin
    setting a replacement question would have to know the new answer too, which
    hands a second credential for someone else's account to whoever is at the
    keyboard. Cleared, the user sets their own on next sign-in."""
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    user.security_question = None
    user.security_answer_hash = None
    user.security_answer_set_at = None
    clear_security_answer_throttle(user)
    await db.commit()


@users_router.patch("/{user_id}/role", response_model=UserOut, dependencies=[Depends(require_admin)])
async def update_user_role(user_id: UUID, body: RoleUpdate, db: AsyncSession = Depends(get_db)):
    if body.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role. Must be one of: {', '.join(VALID_ROLES)}")
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    user.role = body.role
    await _ensure_role_profile(user, db)
    await db.commit()
    await db.refresh(user)
    return user


@users_router.get("/{user_id}", response_model=UserOut, dependencies=[Depends(require_admin)])
async def get_user(user_id: UUID, db: AsyncSession = Depends(get_db)):
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    return user


@users_router.get("/{user_id}/tester", response_model=UserTesterFlag, dependencies=[Depends(require_admin)])
async def get_user_tester(user_id: UUID, db: AsyncSession = Depends(get_db)):
    """Whether the account sees testing-only shows (migration 221). Admin only:
    not on UserOut, which GET /users/me hands the account itself."""
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    return {"is_tester": bool(user.is_tester)}


@users_router.put("/{user_id}/tester", response_model=UserTesterFlag, dependencies=[Depends(require_admin)])
async def set_user_tester(user_id: UUID, body: UserTesterFlag, db: AsyncSession = Depends(get_db)):
    """Let the account see testing-only shows, or stop it (migration 221). Read
    on every list request, so it takes effect on their next page load."""
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    user.is_tester = body.is_tester
    await db.commit()
    return {"is_tester": bool(user.is_tester)}


@users_router.patch("/{user_id}/approve", response_model=UserOut, dependencies=[Depends(require_admin)])
async def approve_user(user_id: UUID, db: AsyncSession = Depends(get_db)):
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    if user.is_approved:
        raise HTTPException(409, "User is already approved")
    user.is_approved = True
    await db.commit()
    await db.refresh(user)
    return user


@users_router.delete("/{user_id}", status_code=204, dependencies=[Depends(require_admin)])
async def delete_user(user_id: UUID, db: AsyncSession = Depends(get_db)):
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    linked_trainer = await db.execute(select(Trainer).where(Trainer.user_id == user_id))
    trainer = linked_trainer.scalar_one_or_none()
    subscription_id = trainer.stripe_subscription_id if trainer else None
    if trainer:
        await db.delete(trainer)
    await db.delete(user)
    try:
        await db.flush()
        await end_with_its_owner(subscription_id)
        await db.commit()
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            409,
            "Cannot delete user: still referenced by other records. "
            "Remove the dependent records first.",
        )


# ── Horses ─────────────────────────────────────────────────────────────────────

horses_router = APIRouter(prefix="/horses", tags=["Horses"])

_horse_options = [
    selectinload(Horse.breed),
    selectinload(Horse.breeds),
    selectinload(Horse.color),
    selectinload(Horse.pattern),
    selectinload(Horse.owner_exhibitor),
    selectinload(Horse.trainer),
]

# Adds what MyHorseOut needs. The document load_only is deliberate: HorseDocument
# carries the file bytes, and this list must never drag them into memory.
_my_horse_options = _horse_options + [
    selectinload(Horse.registrations).selectinload(HorseRegistration.association),
    selectinload(Horse.documents).load_only(
        HorseDocument.document_type,
        HorseDocument.issue_date,
        HorseDocument.expiry_date,
    ),
]


def _my_horse_out(horse: Horse, exhibitor_id: UUID) -> MyHorseOut:
    """Serialize for the profile horse list. Document status is owner-only, matching
    the access rule on the horse documents endpoints."""
    out = MyHorseOut.model_validate(horse)
    if horse.owner_exhibitor_id != exhibitor_id:
        out.documents = []
    return out


def _digits_only(value: Optional[str]) -> str:
    if not value:
        return ""
    return re.sub(r"\D", "", value)


def _number_to_file(number: str) -> str:
    """The number as typed. One with no digit in it is refused: "pending" on file
    for one horse would turn away the next horse's as a duplicate."""
    if not number_key(number):
        raise HTTPException(400, "Enter the registration number, or leave it out until you have it.")
    return number.strip()


def _number_taken(number: str, horse: Horse, if_same_horse: str = "contact your show secretary") -> str:
    owner = owner_of(horse)
    suffix = f" (owner: {owner})" if owner else ""
    return (
        f"Registration number {number} is already on file for horse '{horse.name}'{suffix}. "
        f"If this is the same horse, {if_same_horse}."
    )


async def assert_number_free(
    association_id: UUID, number: str, db: AsyncSession, *, if_same_horse: str = "contact your show secretary"
) -> None:
    """Refuse a new horse a number that is another's. The answer names that horse,
    for the add-a-horse wizard to offer it instead of a second record."""
    number = _number_to_file(number)
    horse = await horse_with_number(association_id, number, db)
    if horse:
        raise HTTPException(
            409,
            {
                "code": "HORSE_ON_FILE",
                "message": _number_taken(number, horse, if_same_horse),
                "association_id": str(association_id),
                "registration_number": number,
                "horse_id": str(horse.id),
                "horse_name": horse.name,
                "owner_name": owner_of(horse),
            },
        )


async def assert_registrations_available(
    registrations: list[HorseRegistrationCreate],
    db: AsyncSession,
    *,
    if_same_horse: str = "contact your show secretary",
) -> None:
    """Every registration number is free and each association appears once.

    Checked up front, before anything is inserted, so a number that is already
    on file for a different horse never leaves a half-created horse behind.
    Shared by the exhibitor's own add-a-horse wizard and the show office's
    on-behalf-of path (`routers/show_office.py`), which says what each can do about
    a horse that is already here in `if_same_horse`.
    """
    seen_association_ids: set[UUID] = set()
    for reg in registrations:
        if reg.association_id in seen_association_ids:
            raise HTTPException(409, "Each association can only have one registration number")
        seen_association_ids.add(reg.association_id)
        await assert_number_free(reg.association_id, reg.registration_number, db, if_same_horse=if_same_horse)


async def build_horse_with_registrations(
    body: HorseWithRegistrationsBase,
    owner_exhibitor_id: Optional[UUID],
    created_by_exhibitor_id: Optional[UUID],
    created_by_user_id: Optional[UUID],
    db: AsyncSession,
) -> Horse:
    """Insert the horse and its registrations, flushed but not committed.

    Left uncommitted so the caller owns the transaction — the registrations must
    land with the horse or not at all, and a caller may have more to write in the
    same unit of work. `assert_registrations_available` is expected to have run
    first; the IntegrityError handling on commit is the race backstop.
    """
    # Take the horse's own fields and nothing else. Owner selection is resolved
    # by the caller and passed explicitly, so no request shape — self-service or
    # staff — can point the horse at an owner through the body.
    dumped = body.model_dump()
    horse_data = {
        key: value
        for key, value in dumped.items()
        if key in HorseCreate.model_fields and key != 'owner_exhibitor_id'
    }
    breeds = await _pop_resolved_horse_breeds(horse_data, db)
    await _resolve_horse_trainer_fields(horse_data, db)
    horse = Horse(
        **horse_data,
        created_by_exhibitor_id=created_by_exhibitor_id,
        created_by_user_id=created_by_user_id,
        owner_exhibitor_id=owner_exhibitor_id,
    )
    if breeds is not None:
        horse.breeds = breeds
    db.add(horse)
    await db.flush()

    for reg in body.registrations:
        db.add(HorseRegistration(
            horse_id=horse.id,
            association_id=reg.association_id,
            registration_number=reg.registration_number.strip(),
            registration_type=(reg.registration_type or "").strip() or None,
        ))
    return horse


async def load_my_horse(horse_id: UUID, exhibitor_id: UUID, db: AsyncSession) -> MyHorseOut:
    """Re-read a horse with everything MyHorseOut serializes."""
    result = await db.execute(select(Horse).options(*_my_horse_options).where(Horse.id == horse_id))
    return _my_horse_out(result.scalar_one(), exhibitor_id)


TRAINER_NEEDS_ACCOUNT = (
    "Pick a trainer from the list. Only trainers with their own GaitDesk trainer "
    "account are listed - if yours isn't there, ask them to sign up as a trainer, "
    "then pick them here."
)


async def _resolve_horse_trainer_fields(data: dict, db: AsyncSession, current: Optional[Horse] = None) -> None:
    """In-place: check the horse's trainer and pop the fields Horse has no column for.

    A horse names a trainer by picking one who has an account, and nothing here
    ever creates a `trainers` row (2026-11-13): a trainer exists because they
    signed up, not because somebody typed them in. So:

    - trainer_id set: it must be a trainer with an account, unless it is the
      horse's trainer already (`current`) - a link made before the rule stays
      until somebody changes it. The free-text fallback is cleared.
    - trainer_first_name / trainer_last_name / trainer_email / trainer_phone:
      what the old "Other - enter trainer details" sent to mint a row. Refused.
    - trainer_name with no trainer_id: free text, refused unless it is the
      text the horse already carries (a legacy value an edit re-sends).

    `current` is the horse being edited; None on create.
    """
    typed = [data.pop(key, None) for key in ("trainer_phone", "trainer_first_name", "trainer_last_name", "trainer_email")]
    if any(str(value).strip() for value in typed if value is not None):
        raise HTTPException(400, TRAINER_NEEDS_ACCOUNT)

    trainer_id = data.get("trainer_id")
    if trainer_id:
        data["trainer_name"] = None
        if current is not None and current.trainer_id == trainer_id:
            return
        trainer = await db.get(Trainer, trainer_id)
        if trainer is None:
            raise HTTPException(400, "Selected trainer is not in the registry.")
        if trainer.user_id is None:
            raise HTTPException(400, TRAINER_NEEDS_ACCOUNT)
        return

    name = (data.get("trainer_name") or "").strip()
    if not name:
        if "trainer_name" in data:
            data["trainer_name"] = None
        return
    if current is not None and current.trainer_id is None and (current.trainer_name or "").strip() == name:
        data["trainer_id"] = None
        return
    raise HTTPException(400, TRAINER_NEEDS_ACCOUNT)


async def _pop_resolved_horse_breeds(data: dict, db: AsyncSession) -> Optional[list[Breed]]:
    """Return selected breeds and remove plural-only input from Horse column data."""
    has_breed_ids = "breed_ids" in data
    breed_ids = data.pop("breed_ids", None)

    if not has_breed_ids:
        if "breed_id" not in data:
            return None
        breed_ids = [data["breed_id"]] if data["breed_id"] else []
    elif breed_ids is None:
        breed_ids = [data["breed_id"]] if data.get("breed_id") else []

    unique_ids = list(dict.fromkeys(breed_ids))
    if not unique_ids:
        data["breed_id"] = None
        return []

    result = await db.execute(select(Breed).where(Breed.id.in_(unique_ids)))
    breeds_by_id = {breed.id: breed for breed in result.scalars().all()}
    missing = [breed_id for breed_id in unique_ids if breed_id not in breeds_by_id]
    if missing:
        raise HTTPException(400, "One or more selected breeds are not valid.")

    data["breed_id"] = unique_ids[0]
    return [breeds_by_id[breed_id] for breed_id in unique_ids]


async def _check_horse_access(horse: Horse, user_id: str, role: str, db: AsyncSession):
    """Raises 403 if caller is not ADMIN and is not the owner of this horse.
    Only the registered owner (an exhibitor) can modify a horse."""
    if role == 'ADMIN':
        return
    result = await db.execute(select(Exhibitor).where(Exhibitor.user_id == safe_uuid(user_id)))
    exhibitor = result.scalar_one_or_none()
    if not exhibitor or horse.owner_exhibitor_id != exhibitor.id:
        raise HTTPException(403, "Only the owner of this horse can modify it")

@horses_router.get("/", response_model=list[HorseOut], dependencies=[Depends(require_admin)])
async def list_horses(
    limit: Optional[int] = Query(None, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    q = select(Horse).options(*_horse_options).order_by(Horse.name).offset(offset)
    if limit is not None:
        q = q.limit(limit)
    result = await db.execute(q)
    return result.scalars().all()


def _horse_registry_conditions(q: str = "", sex: str = "", breed_id: Optional[UUID] = None) -> list:
    """What each filter that was set asks of a horse. A word is looked for in
    everything the page prints about one."""
    conditions = [
        or_(
            has_word(word, Horse.name, Horse.barn_name, Horse.owner_name, Horse.trainer_name, Horse.sex),
            Horse.owner_exhibitor.has(has_word(word, Exhibitor.full_name)),
            Horse.trainer.has(has_word(word, Trainer.name)),
            Horse.breeds.any(has_word(word, Breed.name)),
            Horse.breed.has(has_word(word, Breed.name)),
            Horse.color.has(has_word(word, HorseColor.name)),
            Horse.pattern.has(has_word(word, HorsePattern.name)),
        )
        for word in search_words(q)
    ]
    if sex:
        conditions.append(Horse.sex == sex)
    if breed_id:
        conditions.append(or_(Horse.breeds.any(Breed.id == breed_id), Horse.breed_id == breed_id))
    return conditions


@horses_router.get("/registry", response_model=HorseRegistryOut, dependencies=[Depends(require_admin)])
async def search_horse_registry(
    q: str = Query("", max_length=200),
    sex: str = Query("", pattern="^(Mare|Gelding|Stallion)?$"),
    breed_id: Optional[UUID] = Query(None),
    limit: int = Query(50, ge=1, le=1000),
    db: AsyncSession = Depends(registry_db),
):
    """The Horse Registry page's search. With nothing asked for it is the top of
    the whole list, never all of it. `/search` is the exhibitor's own, to link a
    horse already on file."""
    conditions = _horse_registry_conditions(q, sex, breed_id)
    total = (await db.execute(select(func.count()).select_from(Horse).where(*conditions))).scalar_one()
    horses = (
        await db.execute(
            select(Horse)
            .options(*_horse_options)
            .where(*conditions)
            .order_by(func.lower(Horse.name), Horse.id)
            .limit(limit)
        )
    ).scalars().all()
    return {"total": total, "horses": horses}


@horses_router.get(
    "/registry/options", response_model=HorseRegistryOptions, dependencies=[Depends(require_admin)]
)
async def horse_registry_options(db: AsyncSession = Depends(get_db)):
    """The breeds some horse on file is, and how many horses."""
    breeds = await db.execute(
        select(Breed.id, Breed.name)
        .where(or_(Breed.registered_horses.any(), Breed.horses.any()))
        .order_by(func.lower(Breed.name))
    )
    return {
        "total": (await db.execute(select(func.count()).select_from(Horse))).scalar_one(),
        "breeds": [{"id": row.id, "name": row.name} for row in breeds.all()],
    }


@horses_router.get("/registrations/lookup", dependencies=[Depends(require_authenticated)])
async def lookup_horse_registration(
    association_id: UUID,
    registration_number: str,
    db: AsyncSession = Depends(get_db),
):
    """Find an existing horse by association + registration number.
    Used by create/edit forms to warn before creating a duplicate.
    Returns minimal horse info or 404."""
    number = (registration_number or "").strip()
    if not number:
        raise HTTPException(400, "registration_number is required")
    horse = await horse_with_number(association_id, number, db)
    if not horse:
        raise HTTPException(404, "No matching horse")
    return {
        "horse_id": str(horse.id),
        "horse_name": horse.name,
        "owner_name": owner_of(horse),
    }


@horses_router.get("/search", response_model=list[HorseSearchMatch], dependencies=[Depends(require_authenticated)])
async def search_horses_by_name(
    q: str = Query(min_length=2, max_length=100),
    limit: int = Query(10, ge=1, le=25),
    db: AsyncSession = Depends(get_db),
):
    """Find horses already in the system by registered name, barn name, or
    registration number, so an exhibitor can link one to their profile without
    knowing the exact association number. Barn name is matched because that is
    frequently the only name a rider knows the horse by. Returns the same minimal
    identifying info as the registration lookup."""
    term = q.strip()
    if len(term) < 2:
        raise HTTPException(400, "Enter at least 2 characters to search")
    pattern = f"%{term}%"
    # However the number is written: 01234567 finds 1234567.
    key = number_key(term)
    result = await db.execute(
        select(Horse)
        .options(
            selectinload(Horse.breeds),
            selectinload(Horse.breed),
            selectinload(Horse.owner_exhibitor),
            selectinload(Horse.registrations).selectinload(HorseRegistration.association),
        )
        .outerjoin(HorseRegistration, HorseRegistration.horse_id == Horse.id)
        .where(or_(
            Horse.name.ilike(pattern),
            Horse.barn_name.ilike(pattern),
            HorseRegistration.registration_number.ilike(pattern),
            KEY_ON_FILE.contains(key) if key else false(),
        ))
        .order_by(Horse.name)
        .distinct()
        .limit(limit)
    )
    horses = result.scalars().unique().all()
    return [
        HorseSearchMatch(
            horse_id=h.id,
            horse_name=h.name,
            barn_name=h.barn_name,
            owner_name=h.owner_exhibitor.full_name if h.owner_exhibitor else h.owner_name,
            sex=h.sex,
            breed_name=', '.join(b.name for b in h.breeds) or (h.breed.name if h.breed else None),
            registrations=[
                {
                    "association_id": r.association_id,
                    "association_code": r.association.code if r.association else "",
                    "association_type": r.association.association_type if r.association else "breed",
                    "registration_number": r.registration_number,
                }
                for r in h.registrations
            ],
        )
        for h in horses
    ]


@horses_router.post("/", response_model=HorseOut, status_code=201, dependencies=[Depends(require_admin)])
async def create_horse(body: HorseCreate, db: AsyncSession = Depends(get_db)):
    if body.owner_exhibitor_id is not None and not await db.get(Exhibitor, body.owner_exhibitor_id):
        raise HTTPException(400, "Selected owner is not a valid exhibitor.")
    data = body.model_dump()
    breeds = await _pop_resolved_horse_breeds(data, db)
    await _resolve_horse_trainer_fields(data, db)
    horse = Horse(**data)
    if breeds is not None:
        horse.breeds = breeds
    db.add(horse)
    await db.commit()
    result = await db.execute(select(Horse).options(*_horse_options).where(Horse.id == horse.id))
    return result.scalar_one()

@horses_router.get("/{horse_id}", response_model=HorseOut, dependencies=[Depends(require_api_key)])
async def get_horse(horse_id: UUID, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Horse).options(*_horse_options).where(Horse.id == horse_id))
    horse = result.scalar_one_or_none()
    if not horse:
        raise HTTPException(404, "Horse not found")
    return horse

@horses_router.patch("/{horse_id}", response_model=HorseOut)
async def update_horse(
    horse_id: UUID,
    body: HorseUpdate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Horse).options(*_horse_options).where(Horse.id == horse_id))
    horse = result.scalar_one_or_none()
    if not horse:
        raise HTTPException(404, "Horse not found")
    await _check_horse_access(horse, user_id, x_user_role, db)
    update_data = body.model_dump(exclude_unset=True)
    # Exhibitors cannot reassign ownership
    if x_user_role != 'ADMIN':
        update_data.pop('owner_exhibitor_id', None)
    if 'owner_exhibitor_id' in update_data and update_data['owner_exhibitor_id'] is not None:
        if not await db.get(Exhibitor, update_data['owner_exhibitor_id']):
            raise HTTPException(400, "Selected owner is not a valid exhibitor.")
    breeds = await _pop_resolved_horse_breeds(update_data, db)
    if any(key in update_data for key in (
        'trainer_id', 'trainer_name', 'trainer_phone',
        'trainer_first_name', 'trainer_last_name', 'trainer_email',
    )):
        await _resolve_horse_trainer_fields(update_data, db, current=horse)
    if 'owner_exhibitor_id' in update_data and horse.owner_exhibitor_id not in (
        None, update_data['owner_exhibitor_id'],
    ):
        await forget_owner_ties(db, horse_id)
    for k, v in update_data.items():
        setattr(horse, k, v)
    if breeds is not None:
        horse.breeds = breeds
    await db.commit()
    result = await db.execute(select(Horse).options(*_horse_options).where(Horse.id == horse_id))
    return result.scalar_one()

@horses_router.delete("/{horse_id}", status_code=204, dependencies=[Depends(require_admin)])
async def delete_horse(horse_id: UUID, db: AsyncSession = Depends(get_db)):
    horse = await db.get(Horse, horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    await db.delete(horse)
    await db.commit()


# ── Horse Registrations ─────────────────────────────────────────────────────────

@horses_router.get("/{horse_id}/registrations", response_model=list[HorseRegistrationOut])
async def list_horse_registrations(horse_id: UUID, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(HorseRegistration)
        .options(selectinload(HorseRegistration.association))
        .where(HorseRegistration.horse_id == horse_id)
        .order_by(HorseRegistration.created_at)
    )
    return result.scalars().all()


async def _registration_conflict_message(
    association_id: UUID,
    registration_number: str,
    horse_id: UUID,
    db: AsyncSession,
) -> str:
    """After an IntegrityError on horse_registrations, figure out which constraint hit
    and produce a useful message."""
    other = await horse_with_number(association_id, registration_number, db)
    if other and other.id != horse_id:
        return _number_taken(registration_number, other)
    return "This horse already has a registration for that association"


@horses_router.post("/{horse_id}/registrations", response_model=HorseRegistrationOut, status_code=201)
async def create_horse_registration(
    horse_id: UUID,
    body: HorseRegistrationCreate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    horse = await db.get(Horse, horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    await _check_horse_access(horse, user_id, x_user_role, db)
    number = _number_to_file(body.registration_number)

    # Application-level uniqueness check — runs even if the DB-level unique
    # index hasn't been applied. Same association+number cannot belong to
    # two different horses.
    other = await horse_with_number(body.association_id, number, db)
    if other:
        if other.id != horse_id:
            raise HTTPException(409, _number_taken(number, other))
        # Same horse already has this registration
        raise HTTPException(409, "This horse already has that registration")

    # Per-horse uniqueness on (horse_id, association_id) — one number per horse per association
    same_assoc_q = await db.execute(
        select(HorseRegistration).where(
            HorseRegistration.horse_id == horse_id,
            HorseRegistration.association_id == body.association_id,
        )
    )
    if same_assoc_q.scalar_one_or_none():
        raise HTTPException(409, "This horse already has a registration for that association")

    reg = HorseRegistration(
        horse_id=horse_id,
        association_id=body.association_id,
        registration_number=number,
        registration_type=(body.registration_type or "").strip() or None,
    )
    db.add(reg)
    try:
        await db.commit()
    except IntegrityError:
        # Race-condition safety net (concurrent insert won the application check)
        await db.rollback()
        msg = await _registration_conflict_message(
            body.association_id, body.registration_number, horse_id, db
        )
        raise HTTPException(409, msg)
    result = await db.execute(
        select(HorseRegistration)
        .options(selectinload(HorseRegistration.association))
        .where(HorseRegistration.id == reg.id)
    )
    return result.scalar_one()

@horses_router.delete("/{horse_id}/registrations/{reg_id}", status_code=204)
async def delete_horse_registration(
    horse_id: UUID,
    reg_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    horse = await db.get(Horse, horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    await _check_horse_access(horse, user_id, x_user_role, db)
    result = await db.execute(
        select(HorseRegistration).where(
            HorseRegistration.id == reg_id,
            HorseRegistration.horse_id == horse_id,
        )
    )
    reg = result.scalar_one_or_none()
    if not reg:
        raise HTTPException(404, "Registration not found")
    await db.delete(reg)
    await db.commit()



# ── Horse Riders ────────────────────────────────────────────────────────────────

@horses_router.get("/{horse_id}/riders", response_model=list[HorseRiderOut], dependencies=[Depends(require_api_key)])
async def list_horse_riders(
    horse_id: UUID,
    x_user_id: Optional[str] = Header(None),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Who rides a horse. How each stands to its owner (migration 246) is for
    the people on the horse and an admin: family is not a stranger's to read."""
    result = await db.execute(
        select(ExhibitorHorse)
        .options(selectinload(ExhibitorHorse.exhibitor))
        .where(ExhibitorHorse.horse_id == horse_id)
        .order_by(ExhibitorHorse.created_at)
    )
    rows = result.scalars().all()
    horse = await db.get(Horse, horse_id)
    if horse is None or not await _is_on_horse(horse, rows, x_user_id, x_user_role, db):
        return [HorseRiderOut(exhibitor_id=r.exhibitor_id, full_name=r.exhibitor.full_name) for r in rows]
    ties = await load_horse_ties(db, [horse])
    return [_rider_out(horse, r, ties) for r in rows]


async def _is_on_horse(horse: Horse, links, user_id: Optional[str], role: Optional[str], db: AsyncSession) -> bool:
    if role == "ADMIN":
        return True
    if not user_id:
        return False
    people = {link.exhibitor_id for link in links} | {horse.owner_exhibitor_id}
    mine = await db.execute(select(Exhibitor.id).where(Exhibitor.user_id == safe_uuid(user_id)))
    return mine.scalar_one_or_none() in people - {None}


def _rider_out(horse: Horse, link: ExhibitorHorse, ties) -> HorseRiderOut:
    return HorseRiderOut(
        exhibitor_id=link.exhibitor_id,
        full_name=link.exhibitor.full_name,
        is_co_owner=ties.role(horse, link.exhibitor_id) == CO_OWNER,
        relationship_to_owner=link.relationship_to_owner,
        joint_codes=ties.tie(horse, link.exhibitor_id)["joint_codes"],
    )


@horses_router.patch("/{horse_id}/riders/{exhibitor_id}", response_model=HorseRiderOut)
async def update_horse_rider(
    horse_id: UUID,
    exhibitor_id: UUID,
    body: HorseRiderUpdate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Say that a rider co-owns the horse, and how they are related to its owner
    (migration 246). The owner's to say, and an admin's. Recorded only: it gives
    a co-owner no access to the horse's record."""
    horse = await db.get(Horse, horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    await _check_horse_access(horse, user_id, x_user_role, db)
    result = await db.execute(
        select(ExhibitorHorse)
        .options(selectinload(ExhibitorHorse.exhibitor))
        .where(ExhibitorHorse.horse_id == horse_id, ExhibitorHorse.exhibitor_id == exhibitor_id)
    )
    link = result.scalar_one_or_none()
    if not link:
        raise HTTPException(404, "Rider not found")
    if exhibitor_id == horse.owner_exhibitor_id:
        raise HTTPException(422, "That is the horse's owner already.")

    fields = body.model_dump(exclude_unset=True)
    if "relationship_to_owner" in fields:
        relationship = (fields["relationship_to_owner"] or "").strip() or None
        if relationship is not None and relationship not in RELATIONSHIP_OPTIONS:
            raise HTTPException(422, "That is not one of the recognised relationships.")
        link.relationship_to_owner = relationship
    if fields.get("is_co_owner") is not None:
        link.is_co_owner = fields["is_co_owner"]
    # Read before the commit expires the rows, in a session that cannot reload
    # them on its own.
    await db.flush()
    out = _rider_out(horse, link, await load_horse_ties(db, [horse]))
    await db.commit()
    return out

@horses_router.post("/{horse_id}/riders", response_model=HorseRiderOut, status_code=201)
async def add_horse_rider(
    horse_id: UUID,
    body: HorseRiderCreate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """A GaitDesk admin puts somebody on a horse as its rider, from the admin
    horse page. An owner invites the rider by email instead, and the rider
    accepts (`routers/horse_invites.py`, migration 235): being made somebody's
    rider is the rider's to agree to."""
    if x_user_role != "ADMIN":
        raise HTTPException(
            403,
            {
                "code": "RIDERS_ARE_INVITED",
                "message": "Invite a rider by email from the horse's People tab. They're "
                "added once they accept.",
            },
        )
    horse = await db.get(Horse, horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    exhibitor = await db.get(Exhibitor, body.exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    link = ExhibitorHorse(horse_id=horse_id, exhibitor_id=body.exhibitor_id)
    db.add(link)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "This exhibitor is already a rider for this horse")
    return HorseRiderOut(exhibitor_id=exhibitor.id, full_name=exhibitor.full_name)

@horses_router.delete("/{horse_id}/riders/{exhibitor_id}", status_code=204)
async def remove_horse_rider(
    horse_id: UUID,
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    horse = await db.get(Horse, horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    await _check_horse_access(horse, user_id, x_user_role, db)
    result = await db.execute(
        select(ExhibitorHorse).where(
            ExhibitorHorse.horse_id == horse_id,
            ExhibitorHorse.exhibitor_id == exhibitor_id,
        )
    )
    link = result.scalar_one_or_none()
    if not link:
        raise HTTPException(404, "Rider not found")
    await db.delete(link)
    await db.commit()


# ── Exhibitors ─────────────────────────────────────────────────────────────────

class ExhibitorLink(BaseModel):
    user_id: UUID

exhibitors_router = APIRouter(prefix="/exhibitors", tags=["Exhibitors"])


def _normalize_name(name: str) -> str:
    """Collapse whitespace and lower-case for dedup key."""
    return re.sub(r'\s+', ' ', (name or '').strip()).lower()


def _dedup_exhibitors(rows: list) -> list:
    """Deduplicate by normalized full_name, preferring user-linked records."""
    seen: dict[str, object] = {}
    for ex in rows:
        key = _normalize_name(ex.full_name)
        if not key:
            continue
        if key not in seen or (ex.user_id is not None and seen[key].user_id is None):  # type: ignore[union-attr]
            seen[key] = ex
    return sorted(seen.values(), key=lambda e: _normalize_name(e.full_name))  # type: ignore[arg-type]


class ExhibitorBasic(BaseModel):
    id: UUID
    full_name: str
    #: Whether this record has a login behind it. A picker showing two people of
    #: one name needs to say which is which, and this is the difference.
    has_account: bool = False
    #: Typed in by show staff rather than created by somebody signing up
    #: (migration 140).
    office_record: bool = False

    class Config:
        from_attributes = True


def picker_exhibitors():
    """A SELECT of everybody a GaitDesk admin can add at a desk by name: a person with
    an account, or one a show office typed in (`created_by_user_id`, migration 140). A
    record with neither is seed data or the leftover of a deleted account."""
    return (
        select(Exhibitor)
        .where(or_(Exhibitor.user_id.is_not(None), Exhibitor.created_by_user_id.is_not(None)))
        .order_by(Exhibitor.full_name)
    )


def _exhibitor_basic(exhibitor) -> ExhibitorBasic:
    return ExhibitorBasic(
        id=exhibitor.id,
        full_name=exhibitor.full_name,
        has_account=exhibitor.user_id is not None,
        office_record=exhibitor.user_id is None and exhibitor.created_by_user_id is not None,
    )


# There is no list of exhibitors for an exhibitor to read (migration 235). The
# owner's pickers -- who rides the horse, who it goes to -- read
# `GET /exhibitors/names`, which named every account on GaitDesk to every other.
# An owner now invites by email (`routers/horse_invites.py`).


def _exhibitor_registry_conditions(q: str = "", scope: str = "") -> list:
    """What each filter that was set asks of a record."""
    conditions = [
        or_(
            has_word(word, Exhibitor.full_name, Exhibitor.email),
            Exhibitor.user.has(has_word(word, User.email)),
        )
        for word in search_words(q)
    ]
    if scope == "office":
        conditions.append(
            and_(Exhibitor.user_id.is_(None), Exhibitor.created_by_user_id.is_not(None))
        )
    elif scope == "no_account":
        conditions.append(Exhibitor.user_id.is_(None))
    elif scope == "accounts":
        conditions.append(Exhibitor.user_id.is_not(None))
    return conditions


@exhibitors_router.get(
    "/registry",
    response_model=ExhibitorRegistryOut,
    dependencies=[Depends(require_admin)],
)
async def search_exhibitor_registry(
    q: str = Query("", max_length=200, description="Match on name or email."),
    scope: str = Query(
        "",
        pattern="^(office|no_account|accounts)?$",
        description="office (typed in by staff) | no_account | accounts",
    ),
    limit: int = Query(50, ge=1, le=1000),
    db: AsyncSession = Depends(registry_db),
):
    """The Exhibitor Records page's search, over every exhibitor *record*, which
    is not the same list as every user. With nothing asked for it is the top
    of the whole list, never all of it.

    `/admin/users` is logins — roles, approval, passwords — and a person the
    show office typed in at a desk has none of that, deliberately: an account
    belongs to whoever will sign in to it. So from migration 140 onwards there
    are real exhibitors that screen will never show, and until this endpoint
    there was nowhere in the app that did. A record the office cannot find is
    one it types in again, which is the duplicate this whole feature is trying
    to avoid making.

    Deliberately **not deduplicated**. A picker collapses records sharing a
    name because it wants one row per person; a registry is asking which
    records exist, and hiding one behind another is the exact question it was
    opened to answer.

    The counts come from two aggregates over the whole result rather than a
    query per row: this list is read at a screen somebody is scrolling.
    """
    conditions = _exhibitor_registry_conditions(q, scope)
    total = (await db.execute(select(func.count()).select_from(Exhibitor).where(*conditions))).scalar_one()
    result = await db.execute(
        select(Exhibitor, User)
        .outerjoin(User, User.id == Exhibitor.user_id)
        .where(*conditions)
        .order_by(func.lower(Exhibitor.full_name), Exhibitor.id)
        .limit(limit)
    )
    rows = result.all()
    ids = [exhibitor.id for exhibitor, _ in rows]

    show_counts = dict(
        (
            await db.execute(
                select(ShowEntry.exhibitor_id, func.count())
                .where(ShowEntry.exhibitor_id.in_(ids))
                .group_by(ShowEntry.exhibitor_id)
            )
        ).all()
    )
    entry_counts = dict(
        (
            await db.execute(
                select(Entry.exhibitor_id, func.count())
                .where(Entry.exhibitor_id.in_(ids))
                .group_by(Entry.exhibitor_id)
            )
        ).all()
    )

    found = [
        ExhibitorRegistryRow(
            id=exhibitor.id,
            full_name=exhibitor.full_name,
            email=(user.email if user and user.email else exhibitor.email),
            has_account=exhibitor.user_id is not None,
            office_record=exhibitor.user_id is None and exhibitor.created_by_user_id is not None,
            created_at=exhibitor.created_at,
            shows=int(show_counts.get(exhibitor.id, 0)),
            class_entries=int(entry_counts.get(exhibitor.id, 0)),
        )
        for exhibitor, user in rows
    ]
    return {"total": total, "exhibitors": found}


@exhibitors_router.get(
    "/registry/options",
    response_model=ExhibitorRegistryOptions,
    dependencies=[Depends(require_admin)],
)
async def exhibitor_registry_options(db: AsyncSession = Depends(get_db)):
    total, with_account = (
        await db.execute(select(func.count(), func.count(Exhibitor.user_id)).select_from(Exhibitor))
    ).one()
    return {"total": total, "with_account": with_account}


@exhibitors_router.get("/duplicates", dependencies=[Depends(require_admin)])
async def list_duplicate_exhibitors(db: AsyncSession = Depends(get_db)):
    """People who are on file more than once, grouped, strongest reason first.

    The screen behind `POST /exhibitors/{id}/merge`. Everything else here
    answers a question about one record; this is the only place that asks which
    records ought not both to exist, and it exists because the commonest
    duplicate in this app is now one it creates on purpose — the office types
    somebody in at a show, and that person opens an account afterwards.

    Two groupings, and they are not equally good. An **email** shared between
    two records is the office having written down the address one of them was
    later opened with. A **name** shared between two records is no evidence at
    all: there are two Sarah Johnsons at plenty of shows, and the desk has
    grouped on it for display since it was built precisely *without* merging
    them. Both are listed, labelled, and neither is acted on.

    Accountless records nobody claims are left out for the same reason the name
    pickers leave them out: a seed leftover sharing a name with a real person is
    not a duplicate anybody should be invited to merge.
    """
    result = await db.execute(
        select(Exhibitor, User)
        .outerjoin(User, User.id == Exhibitor.user_id)
        .where(or_(Exhibitor.user_id.is_not(None), Exhibitor.created_by_user_id.is_not(None)))
        .order_by(Exhibitor.full_name)
    )
    rows = result.all()

    by_email: dict[str, list] = {}
    by_name: dict[str, list] = {}
    for exhibitor, user in rows:
        email = ((user.email if user and user.email else exhibitor.email) or "").strip().lower()
        if email:
            by_email.setdefault(email, []).append(exhibitor)
        name = " ".join((exhibitor.full_name or "").split()).lower()
        if name:
            by_name.setdefault(name, []).append(exhibitor)

    groups: list[dict] = []
    claimed: set[UUID] = set()

    async def _pack(members: list, reason: str, label: str) -> dict:
        return {
            "reason": reason,
            "label": label,
            "records": [
                {
                    **_exhibitor_basic(member).model_dump(),
                    "email": member.email,
                    "created_at": member.created_at,
                    "summary": await merge_summary(member.id, db),
                }
                for member in members
            ],
        }

    for email, members in by_email.items():
        if len(members) > 1:
            groups.append(await _pack(members, "email", email))
            claimed.update(m.id for m in members)

    for name, members in by_name.items():
        # Skip a name group already covered by an email group: the same pair
        # listed twice reads as four people to reconcile rather than two.
        remaining = [m for m in members if m.id not in claimed]
        if len(remaining) > 1:
            groups.append(await _pack(remaining, "name", members[0].full_name))

    groups.sort(key=lambda g: (0 if g["reason"] == "email" else 1, g["label"].lower()))
    return groups


@exhibitors_router.get("/", response_model=list[ExhibitorOut], dependencies=[Depends(require_admin)])
async def list_exhibitors(
    limit: Optional[int] = Query(None, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    with_user: bool = Query(False, description="Only return exhibitors with a linked user account"),
    db: AsyncSession = Depends(get_db),
):
    """Everybody's date of birth, home address, phone, emergency contact and
    guardian: an admin's. It was open to the office role, which anybody can sign
    up for. The office reads a person through a show it works (`show_office`),
    and an owner invites a rider by email (`horse_invites`)."""
    q = select(Exhibitor).order_by(Exhibitor.full_name).offset(offset)
    if with_user:
        q = q.where(Exhibitor.user_id.is_not(None))
    if limit is not None:
        q = q.limit(limit)
    result = await db.execute(q)
    rows = list(result.scalars().all())
    return _dedup_exhibitors(rows)

@exhibitors_router.post("/", response_model=ExhibitorOut, status_code=201, dependencies=[Depends(require_admin)])
async def create_exhibitor(body: ExhibitorCreateWithUser, db: AsyncSession = Depends(get_db)):
    exhibitor = Exhibitor(**body.model_dump())
    db.add(exhibitor)
    await db.commit()
    await db.refresh(exhibitor)
    return exhibitor

@exhibitors_router.get("/by-user/{user_id}", response_model=ExhibitorOut, dependencies=[Depends(require_api_key)])
async def get_exhibitor_by_user(user_id: UUID, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Exhibitor).where(Exhibitor.user_id == user_id))
    exhibitor = result.scalar_one_or_none()
    if not exhibitor:
        raise HTTPException(404, "No exhibitor record found for this user")
    return exhibitor

@exhibitors_router.post("/me", response_model=ExhibitorOut, status_code=201)
async def ensure_own_exhibitor(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The caller's own exhibitor row, created if they somehow have none.

    `/profile` has called this since it was written and it has never existed --
    the POST 405'd and the page swallowed it, so an EXHIBITOR whose row was
    missing simply saw no contact fields at all. Registration creates the row
    and so does user creation (`_ensure_role_profile`), which is why nobody
    noticed; this is for the accounts that predate either.

    Returns the existing row rather than refusing, because the caller is asking
    for their own profile and a second row for one person is the thing
    `_dedup_exhibitors` exists to clean up after.
    """
    uid = safe_uuid(user_id)
    result = await db.execute(select(Exhibitor).where(Exhibitor.user_id == uid))
    exhibitor = result.scalar_one_or_none()
    if exhibitor:
        return exhibitor
    user = await db.get(User, uid)
    if not user:
        raise HTTPException(404, "User not found")
    exhibitor = Exhibitor(full_name=_display_name(user.first_name, user.last_name), user_id=user.id)
    db.add(exhibitor)
    await db.commit()
    await db.refresh(exhibitor)
    return exhibitor

@exhibitors_router.get("/{exhibitor_id}", response_model=ExhibitorOut, dependencies=[Depends(require_api_key)])
async def get_exhibitor(exhibitor_id: UUID, db: AsyncSession = Depends(get_db)):
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    return exhibitor

_EXHIBITOR_SELF_SERVICE_FIELDS = {
    'date_of_birth', 'phone', 'address', 'city', 'state', 'zip',
    'emergency_contact_name', 'emergency_contact_phone',
    'parent_guardian_name', 'parent_guardian_phone',
}

@exhibitors_router.patch("/{exhibitor_id}", response_model=ExhibitorOut)
async def update_exhibitor(
    exhibitor_id: UUID,
    body: ExhibitorUpdate,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    if x_user_role != 'ADMIN' and str(exhibitor.user_id) != user_id:
        raise HTTPException(403, "You can only update your own profile")
    updates = body.model_dump(exclude_unset=True)
    if x_user_role != 'ADMIN':
        updates = {k: v for k, v in updates.items() if k in _EXHIBITOR_SELF_SERVICE_FIELDS}
    for k, v in updates.items():
        setattr(exhibitor, k, v)
    await db.commit()
    await db.refresh(exhibitor)
    return exhibitor

class ExhibitorHorseAttach(BaseModel):
    horse_id: UUID

@exhibitors_router.get("/{exhibitor_id}/horses", response_model=list[HorseOut])
async def get_exhibitor_horses(exhibitor_id: UUID, db: AsyncSession = Depends(get_db)):
    """Returns horses owned by, directly attached to, or entered by this exhibitor."""
    from_ownership = select(Horse.id).where(Horse.owner_exhibitor_id == exhibitor_id)
    from_link = select(Horse.id).join(ExhibitorHorse, ExhibitorHorse.horse_id == Horse.id).where(ExhibitorHorse.exhibitor_id == exhibitor_id)
    from_entry = select(Horse.id).join(Entry, Entry.horse_id == Horse.id).where(Entry.exhibitor_id == exhibitor_id)
    combined = union(from_ownership, from_link, from_entry).subquery()
    result = await db.execute(
        select(Horse).options(*_horse_options).where(Horse.id.in_(select(combined.c.id))).order_by(Horse.name)
    )
    return result.scalars().all()

@exhibitors_router.get("/{exhibitor_id}/owned-horses", response_model=list[HorseOut])
async def get_exhibitor_owned_horses(
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Horses where this exhibitor is the registered owner. Theirs and an admin's
    to read."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    result = await db.execute(
        select(Horse).options(*_horse_options)
        .where(Horse.owner_exhibitor_id == exhibitor_id)
        .order_by(Horse.name)
    )
    return result.scalars().all()

@exhibitors_router.post("/{exhibitor_id}/owned-horses", response_model=HorseOut, status_code=201)
async def create_owned_horse(
    exhibitor_id: UUID,
    body: HorseCreate,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Create a horse and set this exhibitor as owner. Caller must own this exhibitor record."""
    result = await db.execute(
        select(Exhibitor).where(Exhibitor.id == exhibitor_id, Exhibitor.user_id == safe_uuid(user_id))
    )
    if not result.scalar_one_or_none():
        raise HTTPException(403, "You can only add horses to your own profile")
    horse_data = body.model_dump(exclude={'owner_exhibitor_id'})
    breeds = await _pop_resolved_horse_breeds(horse_data, db)
    await _resolve_horse_trainer_fields(horse_data, db)
    horse = Horse(**horse_data, owner_exhibitor_id=exhibitor_id)
    if breeds is not None:
        horse.breeds = breeds
    db.add(horse)
    await db.commit()
    result = await db.execute(select(Horse).options(*_horse_options).where(Horse.id == horse.id))
    return result.scalar_one()

@exhibitors_router.delete("/{exhibitor_id}/owned-horses/{horse_id}", status_code=204)
async def remove_owned_horse(
    exhibitor_id: UUID,
    horse_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Clear ownership of a horse. Caller must own this exhibitor record."""
    result = await db.execute(
        select(Exhibitor).where(Exhibitor.id == exhibitor_id, Exhibitor.user_id == safe_uuid(user_id))
    )
    if not result.scalar_one_or_none():
        raise HTTPException(403, "You can only remove horses from your own profile")
    horse = await db.get(Horse, horse_id)
    if not horse or horse.owner_exhibitor_id != exhibitor_id:
        raise HTTPException(404, "Horse not found in your profile")
    horse.owner_exhibitor_id = None
    await db.commit()

@exhibitors_router.get("/{exhibitor_id}/created-horses", response_model=list[HorseOut])
async def get_exhibitor_created_horses(
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Horses created by this exhibitor (they manage the profile regardless of ownership)."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    result = await db.execute(
        select(Horse).options(*_horse_options)
        .where(Horse.created_by_exhibitor_id == exhibitor_id)
        .order_by(Horse.name)
    )
    return result.scalars().all()


async def _assert_horse_not_entered(exhibitor_id: UUID, horse_id: UUID, db: AsyncSession) -> None:
    """Refuse to take a horse off a profile while it is entered in a show ahead.

    Taking a horse off a profile does not delete it, and it does not delete the
    entries either -- so without this the exhibitor is left entered on a horse
    that has vanished from every picker they can reach, billed for classes they
    can no longer withdraw from, and the office reads a card with a horse on it
    that its rider no longer manages. Removing the wrong horse is exactly the
    accident the registration screen's Remove button exists for, so the guard
    belongs on the endpoint rather than on the one screen that has a control.

    Scoped to shows that have not finished. An entry at a show last spring is
    history, and refusing forever would mean a horse could never leave a profile
    once it had been shown -- which is the opposite of the mistake being caught.
    """
    rows = await db.execute(
        select(Show.name, func.count(Entry.id))
        .join(Class, Entry.class_id == Class.id)
        .join(Show, Class.show_id == Show.id)
        .where(
            Entry.exhibitor_id == exhibitor_id,
            Entry.horse_id == horse_id,
            Show.end_date >= func.current_date(),
        )
        .group_by(Show.name)
        .order_by(Show.name)
    )
    entered = rows.all()
    if not entered:
        return
    total = sum(count for _, count in entered)
    show_names = ", ".join(name for name, _ in entered)
    raise HTTPException(
        409,
        {
            "code": "HORSE_HAS_ENTRIES",
            "message": (
                f"This horse is entered in {total} class"
                f"{'' if total == 1 else 'es'} at {show_names}. "
                "Withdraw those entries first, then remove the horse."
            ),
            "entry_count": total,
            "shows": [name for name, _ in entered],
        },
    )


async def _profile_exhibitor(
    exhibitor_id: UUID, user_id: str, role: Optional[str], db: AsyncSession, refusal: str
) -> Exhibitor:
    """The exhibitor whose My Horses list is being changed: the caller's own, or
    any one for a GaitDesk admin, who works the same screens from the admin user
    page. Refuses everybody else with the route's own 403 message."""
    if role == "ADMIN":
        exhibitor = await db.get(Exhibitor, exhibitor_id)
        if not exhibitor:
            raise HTTPException(404, "Exhibitor not found")
        return exhibitor
    result = await db.execute(
        select(Exhibitor).where(Exhibitor.id == exhibitor_id, Exhibitor.user_id == safe_uuid(user_id))
    )
    exhibitor = result.scalar_one_or_none()
    if not exhibitor:
        raise HTTPException(403, refusal)
    return exhibitor


@exhibitors_router.delete("/{exhibitor_id}/created-horses/{horse_id}", status_code=204)
async def remove_created_horse_from_profile(
    exhibitor_id: UUID,
    horse_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Remove a created horse from the calling exhibitor's profile without deleting the horse.
    Clears created_by_exhibitor_id (and owner_exhibitor_id if it matches this exhibitor)."""
    await _profile_exhibitor(exhibitor_id, user_id, x_user_role, db, "You can only remove horses from your own profile")
    horse = await db.get(Horse, horse_id)
    if not horse or horse.created_by_exhibitor_id != exhibitor_id:
        raise HTTPException(404, "Horse not found on your profile")
    await _assert_horse_not_entered(exhibitor_id, horse_id, db)
    horse.created_by_exhibitor_id = None
    if horse.owner_exhibitor_id == exhibitor_id:
        horse.owner_exhibitor_id = None
    await db.commit()


@exhibitors_router.get("/{exhibitor_id}/my-horses", response_model=list[MyHorseOut])
async def get_exhibitor_my_horses(
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """All horses on this exhibitor's profile: created by them OR linked via
    exhibitor_horses. Their own, or the office's, which reads it to enter them in
    a class at the desk (`AddEntryForm`), if it may reach them at all
    (`exhibitor_reach.py`)."""
    if not await caller_may_reach_exhibitor(db, user_id, x_user_role, exhibitor_id):
        await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    from_creator = select(Horse.id).where(Horse.created_by_exhibitor_id == exhibitor_id)
    from_link = select(Horse.id).join(ExhibitorHorse, ExhibitorHorse.horse_id == Horse.id).where(ExhibitorHorse.exhibitor_id == exhibitor_id)
    combined = union(from_creator, from_link).subquery()
    result = await db.execute(
        select(Horse).options(*_my_horse_options).where(Horse.id.in_(select(combined.c.id))).order_by(Horse.name)
    )
    return [_my_horse_out(h, exhibitor_id) for h in result.scalars().all()]


class LinkedHorseAttach(BaseModel):
    horse_id: UUID


@exhibitors_router.post("/{exhibitor_id}/linked-horses", response_model=MyHorseOut, status_code=201)
async def link_existing_horse_to_self(
    exhibitor_id: UUID,
    body: LinkedHorseAttach,
    user_id: str = Depends(require_authenticated),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Self-service: link an existing horse to the calling exhibitor's profile.

    Only horses nobody on the platform owns can be linked outright. If the horse
    has an owner of record, linking it puts that owner's horse in someone else's
    show-registration picker, so it takes the owner's consent — the caller is
    sent to `POST /horse-access-requests` (migration 087) instead.
    """
    await _profile_exhibitor(exhibitor_id, user_id, x_user_role, db, "You can only link horses to your own profile")
    horse = await db.get(Horse, body.horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    if horse.owner_exhibitor_id is not None and horse.owner_exhibitor_id != exhibitor_id:
        owner = await db.get(Exhibitor, horse.owner_exhibitor_id)
        owner_name = owner.full_name if owner else (horse.owner_name or "the owner")
        if owner is not None and owner.user_id is None:
            # Typed in at a show's desk, often for the very person asking, before
            # they had an account. An admin joins the two records.
            raise HTTPException(
                409,
                f"{horse.name} is on file for {owner_name}, who has no GaitDesk account to approve this from. "
                "If it is your horse, contact GaitDesk to have it put on your profile. If you ride it, "
                "the show office can add it to your entry at the desk.",
            )
        raise HTTPException(
            409,
            {
                "code": "OWNER_APPROVAL_REQUIRED",
                "message": (
                    f"{horse.name} is owned by {owner_name}. Send them a request "
                    "and the horse is added to your profile once they approve."
                ),
                "owner_name": owner_name,
                "horse_id": str(horse.id),
                "horse_name": horse.name,
            },
        )
    link = ExhibitorHorse(exhibitor_id=exhibitor_id, horse_id=body.horse_id)
    db.add(link)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "This horse is already on your profile")
    result = await db.execute(select(Horse).options(*_my_horse_options).where(Horse.id == body.horse_id))
    return _my_horse_out(result.scalar_one(), exhibitor_id)


@exhibitors_router.delete("/{exhibitor_id}/linked-horses/{horse_id}", status_code=204)
async def unlink_horse_from_self(
    exhibitor_id: UUID,
    horse_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Self-service: remove a linked horse from the calling exhibitor's profile.
    Does not delete the horse — only removes the rider link."""
    await _profile_exhibitor(exhibitor_id, user_id, x_user_role, db, "You can only unlink horses from your own profile")
    result = await db.execute(
        select(ExhibitorHorse).where(
            ExhibitorHorse.exhibitor_id == exhibitor_id,
            ExhibitorHorse.horse_id == horse_id,
        )
    )
    link = result.scalar_one_or_none()
    if not link:
        raise HTTPException(404, "Horse is not linked to your profile")
    await _assert_horse_not_entered(exhibitor_id, horse_id, db)
    await db.delete(link)
    await db.commit()


@exhibitors_router.post("/{exhibitor_id}/created-horses", response_model=CreatedHorseResult, status_code=201)
async def create_horse_for_exhibitor(
    exhibitor_id: UUID,
    body: HorseCreateWithRegistrations,
    user_id: str = Depends(require_authenticated),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """Create a horse profile via self-service, either claiming it or filing one
    the caller only rides. Optional registrations are validated and inserted in
    the same transaction so a bad number never leaves an orphaned horse behind.

    Filing a horse against somebody else does not carry an owner's authority.
    Two things follow, both matching what the caller would hit on the horse
    itself afterwards (`_check_horse_access`), so creating the record is not a
    way around either rule:

      - The trainer is the owner's to name, so trainer fields are dropped
        unless the caller is claiming the horse.
      - Putting the horse on the caller's own profile is the question
        `horse_access_requests` exists to ask. When the named owner is already
        on the platform they are asked; when they are not — a brand-new owner
        record with no account — there is nobody to ask and the caller is
        attached as before.
    """
    caller = await _profile_exhibitor(exhibitor_id, user_id, x_user_role, db, "You can only create horses for your own profile")

    # Resolve owner from whichever mode was chosen.
    resolved_owner_id: Optional[UUID] = None

    if body.claim_ownership:
        resolved_owner_id = exhibitor_id

    elif body.owner_exhibitor_id is not None:
        owner = await db.get(Exhibitor, body.owner_exhibitor_id)
        if not owner:
            raise HTTPException(400, "Selected owner not found")
        resolved_owner_id = body.owner_exhibitor_id

    elif body.owner_first_name and body.owner_last_name and body.owner_email:
        # Find an existing user by email and use their exhibitor record,
        # or create a new standalone exhibitor record for this owner.
        email_lower = body.owner_email.lower().strip()
        user_result = await db.execute(
            select(User).where(func.lower(User.email) == email_lower)
        )
        existing_user = user_result.scalar_one_or_none()
        if existing_user:
            ex_result = await db.execute(
                select(Exhibitor).where(Exhibitor.user_id == existing_user.id)
            )
            existing_ex = ex_result.scalar_one_or_none()
            if existing_ex:
                resolved_owner_id = existing_ex.id
            else:
                full_name = _display_name(body.owner_first_name, body.owner_last_name)
                new_owner = Exhibitor(full_name=full_name, user_id=existing_user.id)
                db.add(new_owner)
                await db.flush()
                resolved_owner_id = new_owner.id
        else:
            full_name = _display_name(body.owner_first_name, body.owner_last_name)
            new_owner = Exhibitor(full_name=full_name)
            db.add(new_owner)
            await db.flush()
            resolved_owner_id = new_owner.id

    else:
        raise HTTPException(400, "Specify an owner: claim ownership, select an existing owner, or enter owner details.")

    claiming = resolved_owner_id == exhibitor_id
    if body.certificate_read_ids and not claiming:
        raise HTTPException(403, "Only a horse's owner can save its registration certificate.")

    # Somebody who can actually answer: an owner record with no user account
    # behind it — the standalone row the owner-details branch above just wrote —
    # could never approve anything, so asking would only strand the horse.
    approver: Optional[Exhibitor] = None
    if not claiming and resolved_owner_id is not None:
        owner = await db.get(Exhibitor, resolved_owner_id)
        if owner is not None and owner.user_id is not None:
            approver = owner

    if not claiming:
        # Naming a trainer on a horse you don't own is the same edit the horse's
        # own endpoint refuses, and it can mint a registry row: dropped here so
        # the create path can't be used to make it.
        body = body.model_copy(update={
            "trainer_id": None,
            "trainer_name": None,
            "trainer_phone": None,
            "trainer_first_name": None,
            "trainer_last_name": None,
            "trainer_email": None,
        })

    # Pre-validate every registration before inserting anything.
    await assert_registrations_available(body.registrations, db)
    certificates = await waiting_reads(body.certificate_read_ids, exhibitor_id, db)
    numbered = {reg.association_id for reg in body.registrations}
    for read in certificates:
        # A certificate whose own number is another horse's is not saved with a
        # new one that leaves the number out: that is the same horse twice. A
        # number that was misread is typed.
        number = number_read(read)
        if number and read.association_id not in numbered:
            await assert_number_free(read.association_id, number, db)

    horse = await build_horse_with_registrations(
        body,
        owner_exhibitor_id=resolved_owner_id,
        # Profile membership reads created_by_exhibitor_id or an
        # exhibitor_horses link, so while approval is pending this stays NULL —
        # approving writes the link. `created_by_user_id` still records who
        # filed the record.
        created_by_exhibitor_id=None if approver is not None else exhibitor_id,
        created_by_user_id=safe_uuid(user_id),
        db=db,
    )

    request = None
    try:
        # In here because its queries flush the registrations, and that is where
        # a number somebody else saved a moment ago is refused.
        await attach_to_horse(certificates, horse.id, safe_uuid(user_id), body, db)
        if approver is not None:
            request = await build_access_request("link", horse, caller, approver, db)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            409,
            "One of the registrations conflicts with an existing record. Please verify and try again.",
        )

    # Rebuilt through CreatedHorseResult rather than returned as MyHorseOut:
    # a parent instance would be revalidated against this response model and
    # re-enter the ORM projection in MyHorseOut.compute_derived.
    horse_out = await load_my_horse(horse.id, exhibitor_id, db)
    if request is None:
        return CreatedHorseResult(**horse_out.model_dump())

    # After the commit: the request stands whether or not the mail goes out, and
    # the link comes back either way.
    await notify_request(request, db)
    return CreatedHorseResult(
        **horse_out.model_dump(),
        pending_owner_approval=True,
        approval_url=approval_url(request.token),
        approver_name=request.approver_name,
        approval_email_sent=request.email_sent,
    )


@exhibitors_router.post("/{exhibitor_id}/horses", response_model=HorseOut, status_code=201, dependencies=[Depends(require_admin)])
async def attach_horse_to_exhibitor(exhibitor_id: UUID, body: ExhibitorHorseAttach, db: AsyncSession = Depends(get_db)):
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    horse = await db.get(Horse, body.horse_id)
    if not horse:
        raise HTTPException(404, "Horse not found")
    link = ExhibitorHorse(exhibitor_id=exhibitor_id, horse_id=body.horse_id)
    db.add(link)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Horse is already attached to this exhibitor")
    return horse

@exhibitors_router.delete("/{exhibitor_id}/horses/{horse_id}", status_code=204, dependencies=[Depends(require_admin)])
async def detach_horse_from_exhibitor(exhibitor_id: UUID, horse_id: UUID, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(ExhibitorHorse).where(ExhibitorHorse.exhibitor_id == exhibitor_id, ExhibitorHorse.horse_id == horse_id)
    )
    link = result.scalar_one_or_none()
    if not link:
        raise HTTPException(404, "Horse is not attached to this exhibitor")
    await db.delete(link)
    await db.commit()

@exhibitors_router.patch("/{exhibitor_id}/link", response_model=ExhibitorOut, dependencies=[Depends(require_admin)])
async def link_exhibitor(exhibitor_id: UUID, body: ExhibitorLink, db: AsyncSession = Depends(get_db)):
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    exhibitor.user_id = body.user_id
    await db.commit()
    await db.refresh(exhibitor)
    return exhibitor

# ── Merging two records of one person ─────────────────────────────────────────
#
# **Only a GaitDesk admin merges, from here or from a show's desk** (the owner's
# call, 2026-12-14): anybody can sign up as show staff, so an office that could
# merge, or be told that a record matches, would have a way to somebody's profile
# that they never gave it. `tests/test_exhibitor_reach.py` fails on a merge door
# without the admin check. The desk's pair (`routers/show_desk.py`) differs by
# refusing two records that both hold accounts; the merge itself is
# `exhibitor_merge.merge_exhibitors` either way, because what a merge leaves
# behind must not depend on where it was pressed.


@exhibitors_router.get(
    "/{exhibitor_id}/merge-candidates",
    response_model=list[ExhibitorMergeCandidate],
    dependencies=[Depends(require_admin)],
)
async def list_merge_candidates(exhibitor_id: UUID, db: AsyncSession = Depends(get_db)):
    """Records that might be the same person as this one, and what each holds.

    Ranked, never filtered, and never acted on: an email the office wrote down
    matching the one an account was opened with is the best reason this app can
    offer, and it is still a reason to ask somebody rather than a finding.
    """
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    candidates = await merge_candidates(exhibitor, db)
    for candidate in candidates:
        candidate["summary"] = await merge_summary(candidate["exhibitor_id"], db)
    return candidates


@exhibitors_router.get(
    "/{exhibitor_id}/merge-summary",
    dependencies=[Depends(require_admin)],
)
async def get_merge_summary(exhibitor_id: UUID, db: AsyncSession = Depends(get_db)):
    """What this record is carrying — read before deciding which one to keep."""
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    return await merge_summary(exhibitor_id, db)


@exhibitors_router.post(
    "/{exhibitor_id}/merge",
    response_model=ExhibitorMergeResult,
    dependencies=[Depends(require_admin)],
)
async def merge_exhibitor(
    exhibitor_id: UUID,
    body: ExhibitorMergeRequest,
    db: AsyncSession = Depends(get_db),
):
    """Fold one exhibitor record into another. The one in the path stays.

    With none of the desk's guard rails: any two records, including two that
    each hold a login. That last case is the reason this exists separately —
    somebody who made a second account is a real thing, the merge moves every
    entry onto one record, and the account left holding nothing is then an
    ordinary account to close from Users.

    Which record survives is the caller's call. The login is not: an account on
    the record being removed moves across, because a merge that left somebody
    unable to sign in to their own entries would be worse than the duplicate.
    """
    keep = await db.get(Exhibitor, exhibitor_id)
    remove = await db.get(Exhibitor, body.remove_exhibitor_id)
    if not keep or not remove:
        raise HTTPException(404, "Exhibitor not found")
    if keep.id == remove.id:
        raise HTTPException(422, "Pick two different records to merge.")

    result = await merge_exhibitors(keep, remove, db, body.choices)
    await db.commit()
    return result


@exhibitors_router.delete("/{exhibitor_id}", status_code=204, dependencies=[Depends(require_admin)])
async def delete_exhibitor(exhibitor_id: UUID, db: AsyncSession = Depends(get_db)):
    """Remove an exhibitor record that has no login and holds no show history.

    The registry's answer to a record nobody needs -- seed leftovers, a walk-up
    typed in for somebody who never came. Anything a show has to keep refuses
    with a 409 saying what to do instead (`exhibitor_merge.removal_refusal`);
    that used to reach the database's own foreign keys and come back a 500.
    """
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    name = exhibitor.full_name
    refusal = removal_refusal(name, exhibitor.user_id is not None, await merge_summary(exhibitor_id, db))
    if refusal:
        raise HTTPException(409, refusal)
    try:
        await remove_exhibitor(exhibitor, db)
        await db.commit()
    except IntegrityError:
        # Something reached the record between the check and the delete -- a
        # desk entering them a moment ago. The foreign keys are the last word.
        await db.rollback()
        raise HTTPException(
            409,
            {
                "code": "HAS_SHOW_HISTORY",
                "message": f"{name} was just entered somewhere. Reload the list and look again.",
            },
        )


# ── Exhibitor Registrations ───────────────────────────────────────────────────

async def joint_or_refuse(association_id: UUID, is_joint: bool, db: AsyncSession) -> bool:
    """Whether a membership is a joint one (migration 246), refused where the
    association numbers nobody: the primary member's number is all that says
    whose it is."""
    if not is_joint:
        return False
    association = await db.get(Association, association_id)
    if association is None:
        raise HTTPException(422, "Association not found")
    if not numbers_members(association):
        raise HTTPException(
            422,
            f"{association.code} gives its members no number, so a joint membership with it "
            "cannot be tied to its primary member.",
        )
    return True


def joint_change(row, fields: dict) -> bool:
    """Whether a PATCH leaves a membership joint. Going from one to the other
    must bring the number it now goes by, or somebody's own number would stand
    as the primary member's, or the reverse."""
    was = bool(getattr(row, "is_joint", False))
    sent = fields.get("is_joint")
    joint = was if sent is None else bool(sent)
    if joint != was and "member_number" not in fields:
        raise HTTPException(
            422, "Send the primary member's membership number." if joint else "Send their own membership number.",
        )
    return joint


def primary_change(row, fields: dict, is_joint: bool) -> bool:
    """Whether a save leaves a membership the primary one of a joint membership
    (migration 247): the exhibitor's own, with others on it."""
    if is_joint:
        if fields.get("is_joint_primary"):
            raise HTTPException(422, "A membership is their own or somebody else's, not both.")
        return False
    sent = fields.get("is_joint_primary")
    return bool(getattr(row, "is_joint_primary", False)) if sent is None else bool(sent)


def require_primary_date(is_primary: bool, is_life: bool, expires_at) -> None:
    """The primary member gives the date for everybody on the membership, with
    a club too, which asks a member of their own for none."""
    if is_primary and not is_life and expires_at is None:
        raise HTTPException(422, "Give the membership's expiration date, or tick Life. The primary member's covers everybody on it.")


async def _require_expiry_for_breed(
    association_id: UUID, expires_at, db: AsyncSession, is_life: bool = False
) -> None:
    """A breed membership must say when it lapses; a club one need not.

    `expires_at` has always been nullable, and NULL means *unknown* rather than
    current -- so a breed row without one leaves the desk holding a number it
    can report nothing about, at the one body whose good standing is a condition
    of showing (APHA RG-030). A club card is the softer case: several clubs sell
    a membership at the gate, plenty of them run to no fixed date, and refusing
    the number because the date is missing would lose the number too.

    Enforced here rather than by a CHECK because the answer lives in another
    table -- `associations.association_type` -- which a CHECK cannot see. Same
    reason `showbill_source` is guarded in its router.

    A life membership (migration 232) has no date and needs none: it never
    lapses (`membership_terms`).
    """
    if expires_at is not None or is_life:
        return
    association = await db.get(Association, association_id)
    if association is None:
        raise HTTPException(422, "Association not found")
    if association.association_type == "breed":
        raise HTTPException(
            422,
            f"An expiry date is required for a {association.code} membership, "
            "or tick Life for a life membership. Breed memberships have to be "
            "current on the day of the show, and a number with no date beside it "
            "can only be reported as unknown.",
        )


async def _member_number(
    association_id: UUID, member_number: Optional[str], db: AsyncSession, is_joint: bool = False,
) -> Optional[str]:
    """The number to store on a membership, refused blank where the association
    gives its members one (`membership_terms.numbers_members`). WSCA, MNSPHC and
    the saddle clubs give none, so a membership with them may be saved without
    (migrations 193, 233)."""
    number = (member_number or "").strip() or None
    if number is not None:
        return number
    association = await db.get(Association, association_id)
    if association is None:
        raise HTTPException(422, "Association not found")
    if is_joint:
        raise HTTPException(422, f"Enter the primary member's {association.code} membership number.")
    if numbers_members(association):
        raise HTTPException(422, f"Enter the {association.code} membership ID.")
    return None


class MembershipChange(NamedTuple):
    """What an edit leaves a membership's number, date and joint sides at."""

    member_number: Optional[str]
    is_joint: bool
    is_joint_primary: bool
    is_life: bool
    expires_at: Optional[date]

    def apply(self, row) -> None:
        for field, value in self._asdict().items():
            setattr(row, field, value)


async def membership_change(
    db: AsyncSession, exhibitor_id: UUID, association_id: UUID, row, fields: dict,
) -> MembershipChange:
    """The outcome of an edit to a membership on the profile or on a show's
    copy, refused where it breaks a rule: joint or their own (migration 246),
    agreed to by the primary member (247), numbered, and dated. Judged against
    the row as it stands, so each rule sees what the save leaves behind."""
    is_joint = joint_change(row, fields)
    is_primary = primary_change(row, fields, is_joint)
    was_primary = bool(getattr(row, "is_joint_primary", False))
    switched = is_joint != bool(getattr(row, "is_joint", False)) or is_primary != was_primary
    if switched:
        await joint_or_refuse(association_id, is_joint or is_primary, db)
    number = row.member_number
    if "member_number" in fields:
        number = await _member_number(association_id, fields["member_number"], db, is_joint)
    dates = changed_dates(row, fields)
    is_life, expires_at = dates or (bool(row.is_life), row.expires_at)
    if is_joint:
        # The date is the primary member's, whatever was sent.
        is_life, expires_at = bool(row.is_life), row.expires_at
        if switched or member_key(number) != member_key(row.member_number):
            is_life, expires_at = await require_accepted(db, exhibitor_id, association_id, number)
    elif dates is not None or switched:
        require_primary_date(is_primary, is_life, expires_at)
        await _require_expiry_for_breed(association_id, expires_at, db, is_life)
    return MembershipChange(number, is_joint, is_primary, is_life, expires_at)


def _exhibitor_reg_out(reg: ExhibitorRegistration, people: Optional[dict] = None) -> ExhibitorRegistrationOut:
    """`people` is `horse_relationships.joint_people`: who else is on each."""
    return ExhibitorRegistrationOut(
        id=reg.id,
        association_id=reg.association_id,
        association_code=reg.association.code,
        association_name=reg.association.name,
        association_type=reg.association.association_type,
        member_number=reg.member_number,
        expires_at=reg.expires_at,
        is_life=bool(getattr(reg, "is_life", False)),
        # Its type and the rider card on it, with a date of its own (migration
        # 233). Also the shape of a show's copy of the row, which
        # `show_registration._membership_out` serializes here.
        **card_fields(reg),
        eligibility_name=eligibility_name(reg.association),
        is_joint=bool(getattr(reg, "is_joint", False)),
        is_joint_primary=bool(getattr(reg, "is_joint_primary", False)),
        joint_people=(people or {}).get(reg.association_id, []),
    )

async def _check_exhibitor_access(exhibitor_id: UUID, x_user_id: str, x_user_role: str, db: AsyncSession):
    if x_user_role == "ADMIN":
        return
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor or str(exhibitor.user_id) != x_user_id:
        raise HTTPException(403, "Access denied")

@exhibitors_router.get("/{exhibitor_id}/registrations", response_model=list[ExhibitorRegistrationOut])
async def list_exhibitor_registrations(
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Their membership numbers: theirs and an admin's to read. A show's office
    reads the numbers somebody gave that show, through the desk."""
    await _check_exhibitor_access(exhibitor_id, user_id, x_user_role, db)
    result = await db.execute(
        select(ExhibitorRegistration)
        .where(ExhibitorRegistration.exhibitor_id == exhibitor_id)
        .options(selectinload(ExhibitorRegistration.association))
        .order_by(ExhibitorRegistration.created_at)
    )
    regs = result.scalars().all()
    people = await joint_people(db, exhibitor_id, regs)
    return [_exhibitor_reg_out(r, people) for r in regs]

@exhibitors_router.post("/{exhibitor_id}/registrations", response_model=ExhibitorRegistrationOut, status_code=201)
async def add_exhibitor_registration(
    exhibitor_id: UUID,
    body: ExhibitorRegistrationCreate,
    db: AsyncSession = Depends(get_db),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    x_api_key: str = Header(...),
):
    await _check_exhibitor_access(exhibitor_id, x_user_id, x_user_role, db)
    is_life, expires_at = new_dates(body.is_life, body.expires_at)
    is_joint = body.is_joint
    is_primary = primary_change(None, {"is_joint_primary": body.is_joint_primary}, is_joint)
    await joint_or_refuse(body.association_id, is_joint or is_primary, db)
    number = await _member_number(body.association_id, body.member_number, db, is_joint)
    if is_joint:
        # Theirs to add once the primary member has accepted, with the
        # holder's date (migration 247).
        is_life, expires_at = await require_accepted(db, exhibitor_id, body.association_id, number)
    else:
        require_primary_date(is_primary, is_life, expires_at)
        await _require_expiry_for_breed(body.association_id, expires_at, db, is_life)
    # The type is the primary member's membership's, not theirs.
    membership_type = None if is_joint else await resolve_type(db, body.association_id, body.membership_type_id)
    card = await resolve_card(db, body.association_id, body.rider_card)
    reg = ExhibitorRegistration(
        exhibitor_id=exhibitor_id,
        association_id=body.association_id,
        member_number=number,
        expires_at=expires_at,
        is_life=is_life,
        is_joint=is_joint,
        is_joint_primary=is_primary,
    )
    set_type(reg, membership_type)
    set_card(reg, card)
    db.add(reg)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Registration for this association already exists")
    await db.refresh(reg)
    result = await db.execute(
        select(ExhibitorRegistration)
        .where(ExhibitorRegistration.id == reg.id)
        .options(selectinload(ExhibitorRegistration.association))
    )
    reg = result.scalar_one()
    return _exhibitor_reg_out(reg, await joint_people(db, exhibitor_id, [reg]))

@exhibitors_router.patch("/{exhibitor_id}/registrations/{reg_id}", response_model=MembershipSavedOut)
async def update_exhibitor_registration(
    exhibitor_id: UUID,
    reg_id: UUID,
    body: ExhibitorRegistrationUpdate,
    db: AsyncSession = Depends(get_db),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    x_api_key: str = Header(...),
):
    """Correct a membership already on file.

    Added with the breed-expiry rule above, and needed by it: rows created
    before that rule may carry no expiry at all, and without this the only way
    to supply one would be to delete the membership and type it in again --
    losing the number over a missing date, which is the outcome the rule exists
    to avoid.

    `exclude_unset` is what makes a deliberate `expires_at: null` different from
    a request that only renames the number, and the breed rule is re-applied to
    the resulting value so the clear is refused on the same terms as the blank.
    The rider card (migration 233) works the same way: one sent takes the place
    of the one on file, `rider_card: null` takes it off, and leaving it out
    leaves it. So does the number, whose blank is refused where the association
    gives its members one. A date and Life are `membership_terms.changed_dates`:
    either one replaces the other.

    A primary member's that stops being the primary one takes the people on it
    off it, so it is refused until `remove_joint_members` says they were warned.
    Each is emailed, and `not_emailed` names the ones no email reached.
    """
    await _check_exhibitor_access(exhibitor_id, x_user_id, x_user_role, db)
    reg = await db.get(ExhibitorRegistration, reg_id)
    if not reg or reg.exhibitor_id != exhibitor_id:
        raise HTTPException(404, "Registration not found")

    fields = body.model_dump(exclude_unset=True)
    before = (reg.member_number, reg.is_life, reg.expires_at)
    was_primary = bool(getattr(reg, "is_joint_primary", False))
    change = await membership_change(db, exhibitor_id, reg.association_id, reg, fields)
    is_joint = change.is_joint
    notices = []
    if was_primary and not change.is_joint_primary:
        members = await joined_members(db, reg)
        if members and not body.remove_joint_members:
            raise HTTPException(
                409,
                "Other people are on this membership, and this would remove it from their accounts. "
                "Reload the page and try again to confirm it.",
            )
        notices = await end_joint_membership(db, reg, members, datetime.now(timezone.utc))
    change.apply(reg)
    if is_joint:
        set_type(reg, None)
    elif "membership_type_id" in fields:
        set_type(reg, await resolve_type(db, reg.association_id, fields["membership_type_id"]))
    if "rider_card" in fields:
        set_card(reg, await resolve_card(db, reg.association_id, body.rider_card))
    if was_primary and not is_joint and before != (reg.member_number, reg.is_life, reg.expires_at):
        # A renewal, or a corrected number, is the same for the people on it.
        await carry_to_members(db, reg, before[0])

    await db.commit()
    not_emailed = await email_removed(notices)
    result = await db.execute(
        select(ExhibitorRegistration)
        .where(ExhibitorRegistration.id == reg.id)
        .options(selectinload(ExhibitorRegistration.association))
        .execution_options(populate_existing=True)
    )
    reg = result.scalar_one()
    out = _exhibitor_reg_out(reg, await joint_people(db, exhibitor_id, [reg]))
    return MembershipSavedOut(**out.model_dump(), not_emailed=not_emailed)


@exhibitors_router.delete("/{exhibitor_id}/registrations/{reg_id}", response_model=MembershipRemovedOut)
async def delete_exhibitor_registration(
    exhibitor_id: UUID,
    reg_id: UUID,
    db: AsyncSession = Depends(get_db),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    x_api_key: str = Header(...),
):
    """Take a membership off the profile. A primary member's goes from the people
    on it too, who are emailed (the owner, 2026-12-27: "they should keep
    nothing"). Not refused first, as an edit is: this is already a removal, and
    the screen's question names them."""
    await _check_exhibitor_access(exhibitor_id, x_user_id, x_user_role, db)
    reg = await db.get(ExhibitorRegistration, reg_id)
    if not reg or reg.exhibitor_id != exhibitor_id:
        raise HTTPException(404, "Registration not found")
    notices = []
    if reg.is_joint_primary:
        notices = await end_joint_membership(
            db, reg, await joined_members(db, reg), datetime.now(timezone.utc)
        )
    await db.delete(reg)
    await db.commit()
    return MembershipRemovedOut(not_emailed=await email_removed(notices))
