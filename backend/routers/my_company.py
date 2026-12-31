"""My Organizations Staff: a show company's own managers and secretaries managing who
works for it.

The Show Companies screens are a GaitDesk admin's (`routers/show_companies.py`),
because a company's paid features and its billing notes stand for a payment the
app does not take. Who works for the company is a different kind of fact -- the
club knows who its secretary is this season and GaitDesk does not -- so the
people half is handed to the company itself:

  * **Only the companies the caller is in.** Every endpoint loads the company
    and refuses a caller who is not a member, so nobody can reach a company by
    guessing its id, and nobody can add themselves to one: to add anybody you
    must already be inside.
  * **Only show managers and secretaries call it.** Its staff are managers
    and secretaries, who work every show the company runs; its **crew** is its
    scribes and gate stewards (migration 169), a list the office picks from
    for each show -- a crew member works only the shows they are assigned to.
  * **Everybody joins by an emailed invite** (migration 218, the user's
    design 2026-12-04; `company_invites.py`). The company types an address and
    a role and GaitDesk emails a link; whoever has an account under it signs in
    and is in, whoever has none makes one. The answer is the same either way,
    so this screen tells nobody who else uses the app, and nobody is put on a
    company without opening the link. Before 218 an existing account was
    added outright by its email, without being asked.
  * **The company adds people itself** (migration 169). Until then a GaitDesk
    admin approved every addition (migration 149), because membership carried
    paid features bought once for the whole company. A show is now billed for
    itself -- per exhibitor, or inside the company's own Pro+ year -- so who
    works for the company is the company's call. Approving somebody who typed
    its name at sign-up adds them too.
  * **The company picks its own plan** (migration 169): GaitDesk Basic or Pro,
    agreeing to be billed per exhibitor after each show; nothing is charged
    for choosing, and a company on Free cannot set up a show until it does.
    Pro+ is asked for -- it is a prepaid year, started when the payment is
    recorded. Every change is logged for pricing and mailed to the company's
    show managers.
  * **Never the add-on switches or the notes**, which are GaitDesk's. The
    features are named, read-only.
  * **The company's own policies are set here** -- how late an exhibitor may
    cancel their own registration (migration 157), and since migration 217
    what every new show of its starts with (`company_show_defaults.py`). A
    club's policy is the club's to choose, so this door writes it outright; a
    GaitDesk admin can set the cut-off too, on the company's admin page.
  * **Its own details and its own card on each person** (migration 217): who
    to ask for, its addresses, and a phone, address, emergency contact and
    notes for each of its staff and crew -- all typed by the company. Never a
    person's own profile: Step 1 of a show still adds an account by email
    without asking (`show_company_staff.add_company_staff`), so that would
    hand their phone to anybody who knew their email. Their association
    certifications do show: which associations they are certified with and
    the number each gave them, which is what a club hires them on.
  * **What shows it puts on** (migration 251, the owner's request,
    2026-12-28): the breed associations and clubs it picks, on the same form.
    They decide whose divisions, events and classes it is offered, and whose
    rules and points systems (`company_associations.py`).
  * **Its own name**, on the same form. Tidied and refused blank the way the
    admin's rename is, and never one an organization already goes by -- it
    is what people type to ask to join. GaitDesk's admins are emailed each
    rename, so a company stays one they know.
  * **More than one organization, made and deleted here** (the owner's call,
    2026-12-13). A show manager or secretary creates another, with its own
    name, staff, settings and plan, and deletes one that has no shows and
    nothing left to pay (`delete_refusal`).

Removing and declining run through the same functions as the admin's buttons
(`show_companies.remove_company_member` and `decline_join_request`), with one
rule more on this door: a company's own staff cannot leave it empty.
"""
import os
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Literal, Optional, Sequence
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from cancellations import MAX_SELF_CANCEL_DAYS_BEFORE
from company_associations import associations_of, set_associations
from database import get_db
from dependencies import require_admin_or_show_admin, safe_uuid
from models import (
    Association,
    Class,
    ClassCardPhoto,
    GaitDeskInvoice,
    Result,
    ResultAudit,
    Show,
    ShowCompany,
    ShowCompanyMember,
    ShowCompanyPerson,
    ShowCompanyShowDefaults,
    ShowGateSteward,
    ShowManager,
    ShowScribe,
    ShowSecretary,
    ShowSecretaryCertification,
    User,
    UserInvite,
)
from account_setup import awaiting_confirmation, discard_unconfirmed
from company_invites import INVITE_TTL_DAYS, invite_email, is_staff_invite
from mailer import send_email
from plan_moves import PlanMoveOut, ProDraftsOut, move_down, plan_move_out, pro_drafts
from routers.show_companies import _assert_name_free, _load, _require_name, close_company
from subscription_prices import PriceBook, load_prices
from show_companies import (
    FEATURES,
    PLANS,
    PRO_PLUS,
    RENEWAL_NOTICE_DAYS,
    SHOW_OFFICE_ROLES,
    add_company_member,
    company_features,
    company_manager_emails,
    covering_grant,
    covering_subscription,
    decline_join_request,
    effective_label,
    lifting_grant,
    admin_emails,
    company_renamed_email,
    email_admins,
    keep_pro_plus,
    loaded_effective_plan,
    loaded_pro_plus_lapse,
    plan_confirmation_email,
    remove_company_member,
    set_company_plan,
    sets_up_shows,
    utc_today,
)

router = APIRouter(
    prefix="/my-company",
    tags=["My Organizations Staff"],
    dependencies=[Depends(require_admin_or_show_admin)],
)


class StaffMemberOut(BaseModel):
    user_id: UUID
    full_name: str
    email: str
    role: str
    added_at: Optional[datetime] = None
    # An account the office made that nobody has confirmed (migration 258).
    unconfirmed: bool = False
    is_me: bool = False
    # The independent whose own company this is; they cannot be removed from it.
    is_owner: bool = False


class StaffRequestOut(BaseModel):
    user_id: UUID
    full_name: str
    email: str
    role: str
    requested_at: Optional[datetime] = None
    # "signup": they typed the company's name when they signed up. "company":
    # somebody in the company asked for them.
    source: str = "signup"
    # Set once somebody in the company stands behind it -- it is then waiting
    # on GaitDesk rather than on the company.
    vouched_by_name: Optional[str] = None
    vouched_at: Optional[datetime] = None
    vouched_by_me: bool = False


class CompanyFeatureLabel(BaseModel):
    key: str
    label: str
    plan: str


class CrewMemberOut(BaseModel):
    """A scribe or gate steward on the company's crew (migration 169)."""
    user_id: UUID
    full_name: str
    email: str
    role: str
    added_at: Optional[datetime] = None
    # As on `StaffMemberOut`.
    unconfirmed: bool = False


class CompanyInviteOut(BaseModel):
    """An invite from My Organizations still waiting to be accepted. No name since
    migration 218: whoever accepts types their own."""
    id: UUID
    email: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    role: str
    expires_at: datetime
    # Only on the response that sent it: the link, for when the email did not
    # go (`email_sent` false, or None where the server sends no mail), so the
    # company can send it itself.
    accept_url: Optional[str] = None
    email_sent: Optional[bool] = None


class ProPlusYearOut(BaseModel):
    starts_on: date
    ends_on: date
    # Within `RENEWAL_NOTICE_DAYS` of the end with nothing after it -- the
    # banner that says so, whether or not the reminder email arrived.
    renewal_due: bool = False


class MyPlanOut(BaseModel):
    """The plan the company is on, as My Organizations shows it (migration 169)."""
    plan: str
    plan_label: str
    effective_plan: str
    effective_plan_label: str
    rate_cents: int
    sets_up_shows: bool
    # Migration 179: on a comp or trial today, and when it ends (none: no end).
    # Or `upgrade` (migration 188): Pro's features on the plan it pays for.
    grant_kind: Optional[str] = None
    grant_ends_on: Optional[date] = None
    pro_plus: Optional[ProPlusYearOut] = None
    pro_plus_requested_at: Optional[datetime] = None
    # Migration 175: the company is on Pro+ and renews it -- rather than moving
    # to `plan` when its year ends -- and, while that renewal is unpaid, the
    # day its last year ended (its unfinished shows frozen since the next).
    renews_pro_plus: bool = False
    pro_plus_ended_on: Optional[date] = None
    # The drafts made on Pro that it can't keep without it, where its Pro ends on its own
    # or has (`plan_moves.pro_drafts`).
    pro_drafts: Optional[ProDraftsOut] = None


class MyCompanyOut(BaseModel):
    id: UUID
    name: str
    # The caller's own company, named after them (migration 143). Nobody can
    # ask to join one by name, so its join-request list is always empty.
    personal: bool
    members: list[StaffMemberOut] = Field(default_factory=list)
    join_requests: list[StaffRequestOut] = Field(default_factory=list)
    # Switched on for this company, and so for everybody in it. Read-only.
    features: list[CompanyFeatureLabel] = Field(default_factory=list)
    # Migration 157: days before a show's first day that exhibitors stop being
    # able to cancel their own registration. 0 is until the show starts.
    self_cancel_days_before: int = 0
    # Migration 169.
    plan: Optional[MyPlanOut] = None
    crew: list[CrewMemberOut] = Field(default_factory=list)
    invites: list[CompanyInviteOut] = Field(default_factory=list)
    # Migration 217: the Details tab.
    details: Optional["CompanyDetailsOut"] = None
    # The breed associations and clubs whose shows it puts on (migration 251),
    # asked on that tab.
    associations: list["CompanyAssociationOut"] = Field(default_factory=list)


class CompanyAssociationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    association_type: str


class CompanyDetailsOut(BaseModel):
    """The company's own details (migration 217). Every field is the
    company's to fill in; nothing here is checked by GaitDesk."""
    contact_name: Optional[str] = None
    contact_title: Optional[str] = None
    contact_email: Optional[str] = None
    contact_phone: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    website: Optional[str] = None
    mailing_address: Optional[str] = None
    mailing_city: Optional[str] = None
    mailing_state: Optional[str] = None
    mailing_zip: Optional[str] = None
    billing_same_as_mailing: bool = True
    billing_name: Optional[str] = None
    billing_address: Optional[str] = None
    billing_city: Optional[str] = None
    billing_state: Optional[str] = None
    billing_zip: Optional[str] = None
    billing_email: Optional[str] = None
    updated_at: Optional[datetime] = None


def _blank_is_none(value):
    """A box cleared to whitespace is no value, so it is stored as NULL."""
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


_EMAIL_FIELDS = ("contact_email", "email", "billing_email")


class CompanyDetailsIn(BaseModel):
    """Written whole: the tab sends every box, so a cleared one clears. The name
    and the associations may be left out, and then stay as they are."""
    name: Optional[str] = Field(default=None, max_length=200)
    # All of those whose shows it puts on: none at all is an answer too.
    association_ids: Optional[list[UUID]] = Field(default=None, max_length=200)
    contact_name: Optional[str] = Field(default=None, max_length=200)
    contact_title: Optional[str] = Field(default=None, max_length=100)
    contact_email: Optional[EmailStr] = None
    contact_phone: Optional[str] = Field(default=None, max_length=40)
    phone: Optional[str] = Field(default=None, max_length=40)
    email: Optional[EmailStr] = None
    website: Optional[str] = Field(default=None, max_length=300)
    mailing_address: Optional[str] = Field(default=None, max_length=300)
    mailing_city: Optional[str] = Field(default=None, max_length=100)
    mailing_state: Optional[str] = Field(default=None, max_length=50)
    mailing_zip: Optional[str] = Field(default=None, max_length=20)
    billing_same_as_mailing: bool = True
    billing_name: Optional[str] = Field(default=None, max_length=200)
    billing_address: Optional[str] = Field(default=None, max_length=300)
    billing_city: Optional[str] = Field(default=None, max_length=100)
    billing_state: Optional[str] = Field(default=None, max_length=50)
    billing_zip: Optional[str] = Field(default=None, max_length=20)
    billing_email: Optional[EmailStr] = None

    @model_validator(mode="before")
    @classmethod
    def blanks(cls, data):
        if isinstance(data, dict):
            return {key: _blank_is_none(value) for key, value in data.items()}
        return data

    @model_validator(mode="after")
    def billing_follows_mailing(self):
        # A bill that goes to the mailing address keeps no second copy of it,
        # so the two can never disagree.
        if self.billing_same_as_mailing:
            self.billing_name = None
            self.billing_address = None
            self.billing_city = None
            self.billing_state = None
            self.billing_zip = None
        return self


class PersonCardOut(BaseModel):
    """The company's own card on one of its people (migration 217)."""
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip: Optional[str] = None
    emergency_contact_name: Optional[str] = None
    emergency_contact_phone: Optional[str] = None
    notes: Optional[str] = None
    updated_at: Optional[datetime] = None
    updated_by_name: Optional[str] = None


class PersonCardIn(BaseModel):
    phone: Optional[str] = Field(default=None, max_length=40)
    address: Optional[str] = Field(default=None, max_length=300)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)
    emergency_contact_name: Optional[str] = Field(default=None, max_length=200)
    emergency_contact_phone: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=5000)

    @model_validator(mode="before")
    @classmethod
    def blanks(cls, data):
        if isinstance(data, dict):
            return {key: _blank_is_none(value) for key, value in data.items()}
        return data


class PersonCertificationOut(BaseModel):
    association_code: str
    association_name: str
    secretary_id_number: Optional[str] = None
    # When they completed this body's course for show staff (migration 225).
    completed_on: Optional[date] = None


class ShowWorkedOut(BaseModel):
    """One of the company's shows, and what this person did at it."""
    show_id: UUID
    name: str
    start_date: date
    end_date: date
    status: str
    # "Show Manager", "Show Secretary", "Scribe", "Gate Steward" (assigned to
    # the show), "Company staff" (worked it through the company), "Set it up".
    roles: list[str] = Field(default_factory=list)
    card_photos: int = 0
    placings_changed: int = 0


class PersonOut(BaseModel):
    """Somebody on the company's staff or crew, as the Staff tab opens them."""
    user_id: UUID
    full_name: str
    email: str
    role: str
    kind: Literal["staff", "crew"]
    added_at: Optional[datetime] = None
    added_by_name: Optional[str] = None
    on_gaitdesk_since: Optional[datetime] = None
    is_me: bool = False
    # What they said about themselves on their profile.
    certifications: list[PersonCertificationOut] = Field(default_factory=list)
    card: PersonCardOut = Field(default_factory=PersonCardOut)
    shows: list[ShowWorkedOut] = Field(default_factory=list)


class ShowDefaultsBody(BaseModel):
    """What a new show of the company's starts with (migration 217), as the
    Show Settings tab saves it. Back numbers and the membership and papers
    checks moved to the Show Rules page (migration 225): they are on
    `ShowDefaultsOut`, and an older page that still sends them here is ignored."""
    # None: no default, so Step 1 asks.
    self_entry_closes: Optional[Literal["class_start", "office_only", "on_date"]] = None
    self_entry_days_before: Optional[int] = Field(default=None, ge=0, le=365)
    entry_deadline_days_before: Optional[int] = Field(default=None, ge=0, le=365)
    requires_coggins: bool = True
    requires_health_certificate: bool = False
    health_certificate_valid_days: int = Field(default=30, ge=1, le=3650)
    requires_vaccination: bool = False
    vaccination_valid_days: int = Field(default=365, ge=1, le=3650)
    vaccination_notes: Optional[str] = Field(default=None, max_length=2000)
    requires_physical_document_check: bool = True
    requires_horse_age_check: bool = True
    requires_class_eligibility_check: bool = False
    shavings_ban_outside: bool = False
    stall_per_horse_required: bool = False
    stall_inspection_required: bool = False
    stall_inspection_fee_cents: Optional[int] = Field(default=None, ge=1, le=10_000_000)
    stall_groups_enabled: bool = False
    public_notes: Optional[str] = Field(default=None, max_length=5000)

    @field_validator("vaccination_notes", "public_notes")
    @classmethod
    def blank_notes(cls, value):
        return _blank_is_none(value)

    @model_validator(mode="after")
    def days_go_with_a_date(self):
        if self.self_entry_closes == "on_date":
            if self.self_entry_days_before is None:
                raise ValueError("Say how many days before the show exhibitors' own class changes close.")
        else:
            self.self_entry_days_before = None
        if not self.stall_inspection_required:
            self.stall_inspection_fee_cents = None
        return self


#: What the Show Rules page sets on the same row (`routers/company_show_rules.py`).
SHOW_RULE_DEFAULT_FIELDS = (
    "back_number_per",
    "requires_membership_card_check",
    "requires_registration_papers_check",
    "places_required",
    "ties_must_be_broken",
)


class ShowDefaultsOut(ShowDefaultsBody):
    back_number_per: Literal["exhibitor", "horse", "pair"] = "exhibitor"
    requires_membership_card_check: bool = True
    requires_registration_papers_check: bool = True
    places_required: Optional[int] = None
    ties_must_be_broken: bool = False
    # False until the company first saves: these are then the app's own.
    saved: bool = False
    updated_at: Optional[datetime] = None
    updated_by_name: Optional[str] = None


SHOW_SETTINGS_FIELDS = tuple(ShowDefaultsBody.model_fields)
SHOW_DEFAULT_FIELDS = SHOW_SETTINGS_FIELDS + SHOW_RULE_DEFAULT_FIELDS

MyCompanyOut.model_rebuild()


class StaffAdd(BaseModel):
    email: str = Field(min_length=3, max_length=320)


class CompanyCreate(BaseModel):
    """Another organization of the caller's. Everything else about it is
    filled in on its own tabs."""
    name: str = Field(max_length=200)


class PlanChoice(BaseModel):
    # Basic or Pro; or, during a Pro+ year, Pro+ again -- to renew it after
    # choosing Basic or Pro to follow it (migration 175).
    plan: Literal["basic", "pro", "pro_plus"]
    # The office agrees to be billed per exhibitor after each show. Required
    # for Basic and Pro: choosing a plan is agreeing to its price.
    agree: bool = False
    # The draft shows moving to Basic deletes, as it named them (`plan_moves.py`).
    delete_shows: list[UUID] = Field(default_factory=list, max_length=500)


class CompanyInviteCreate(BaseModel):
    """An address and the role it is invited to (migration 218)."""
    email: EmailStr
    role: Literal["SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD"]


class CompanySettingsUpdate(BaseModel):
    self_cancel_days_before: int = Field(ge=0, le=MAX_SELF_CANCEL_DAYS_BEFORE)




def _plan_out(company: ShowCompany, prices: PriceBook, drafts: Optional[ProDraftsOut]) -> MyPlanOut:
    today = utc_today()
    effective = loaded_effective_plan(company, today)
    lapse = loaded_pro_plus_lapse(company, today)
    # A comp or trial, or an upgrade lifting the plan it pays for (migration 188).
    grant = lifting_grant(company.plan, effective, covering_grant(company.grants, today))
    on_grant = grant is not None
    base = PLANS.get(company.plan) or PLANS["free"]
    year = covering_subscription(company.subscriptions, today)
    pro_plus = None
    if year is not None:
        renewed = any(t.starts_on > year.ends_on for t in company.subscriptions)
        pro_plus = ProPlusYearOut(
            starts_on=year.starts_on,
            ends_on=year.ends_on,
            renewal_due=not renewed and year.ends_on - timedelta(days=RENEWAL_NOTICE_DAYS) <= today,
        )
    ask = next((r for r in company.upgrade_requests if r.feature == PRO_PLUS), None)
    return MyPlanOut(
        plan=base.key,
        plan_label=base.label,
        effective_plan=effective,
        effective_plan_label=effective_label(effective, lapse, grant, company.plan),
        rate_cents=prices.rate(base.key, today),
        grant_kind=grant.kind if on_grant else None,
        grant_ends_on=grant.ends_on if on_grant else None,
        sets_up_shows=sets_up_shows(effective),
        pro_plus=pro_plus,
        pro_plus_requested_at=ask.created_at if ask else None,
        renews_pro_plus=bool(company.renews_pro_plus),
        pro_plus_ended_on=lapse - timedelta(days=1) if lapse else None,
        pro_drafts=drafts,
    )


def _details_out(company: ShowCompany) -> CompanyDetailsOut:
    return CompanyDetailsOut(
        **{name: getattr(company, name) for name in DETAIL_COLUMNS},
        updated_at=company.details_updated_at,
    )


# The details columns: everything on the form but the name and the associations,
# which are at the top of `MyCompanyOut`.
DETAIL_COLUMNS = tuple(name for name in CompanyDetailsIn.model_fields if name not in ("name", "association_ids"))


def _renaming(company: ShowCompany, value: Optional[str]) -> Optional[str]:
    """The company's new name, tidied the way the admin's rename tidies it, or
    None when it keeps the one it has. A blank is refused: a company is always
    called something."""
    name = _require_name(value)
    return None if name == company.name else name


def _needs_a_free_name(old: str, new: str) -> bool:
    """Whether a rename must be checked against the organizations' names: any
    rename but one that only changes capitals, which takes nobody's name."""
    return new.lower() != old.strip().lower()


def _out(
    company: ShowCompany,
    caller: UUID,
    prices: PriceBook,
    invites: Sequence[UserInvite] = (),
    associations: Sequence[Association] = (),
    drafts: Optional[ProDraftsOut] = None,
) -> MyCompanyOut:
    members = sorted(
        (m for m in company.members if m.user is not None),
        key=lambda m: (m.user.last_name.lower(), m.user.first_name.lower()),
    )
    requests = sorted(
        (r for r in company.join_requests if r.user is not None),
        key=lambda r: r.created_at or company.created_at,
    )
    # Its plan's features and its add-ons alike (migration 168).
    switched_on = company_features(company)
    return MyCompanyOut(
        id=company.id,
        name=company.name,
        personal=company.owner_user_id == caller,
        details=_details_out(company),
        associations=[CompanyAssociationOut.model_validate(a) for a in associations],
        members=[
            StaffMemberOut(
                user_id=m.user.id,
                full_name=m.user.full_name,
                email=m.user.email,
                role=m.user.role,
                added_at=m.created_at,
                unconfirmed=awaiting_confirmation(m.user),
                is_me=m.user.id == caller,
                is_owner=company.owner_user_id == m.user.id,
            )
            for m in members
        ],
        join_requests=[
            StaffRequestOut(
                user_id=r.user.id,
                full_name=r.user.full_name,
                email=r.user.email,
                role=r.user.role,
                requested_at=r.created_at,
                source=r.source or "signup",
                vouched_by_name=r.vouched_by.full_name if r.vouched_by else None,
                vouched_at=r.vouched_at,
                vouched_by_me=r.vouched_by_user_id == caller,
            )
            for r in requests
        ],
        features=[
            CompanyFeatureLabel(key=f.key, label=f.label, plan=f.plan)
            for f in FEATURES.values()
            if f.key in switched_on
        ],
        self_cancel_days_before=company.self_cancel_days_before or 0,
        plan=_plan_out(company, prices, drafts),
        crew=sorted(
            (
                CrewMemberOut(
                    user_id=c.user.id,
                    full_name=c.user.full_name,
                    email=c.user.email,
                    role=c.user.role,
                    added_at=c.created_at,
                    unconfirmed=awaiting_confirmation(c.user),
                )
                for c in company.crew
                if c.user is not None
            ),
            key=lambda c: (c.role, c.full_name.lower()),
        ),
        invites=[
            CompanyInviteOut(
                id=i.id,
                email=i.email,
                first_name=i.first_name,
                last_name=i.last_name,
                role=i.role,
                expires_at=i.expires_at,
            )
            for i in invites
        ],
    )


async def _pending_invites(db: AsyncSession, company_id: UUID) -> list[UserInvite]:
    now = datetime.now(timezone.utc)
    return list(
        (
            await db.execute(
                select(UserInvite)
                .where(
                    UserInvite.company_id == company_id,
                    UserInvite.show_id.is_(None),
                    UserInvite.status == "pending",
                    UserInvite.expires_at > now,
                )
                .order_by(UserInvite.created_at)
            )
        ).scalars().all()
    )


async def _full_out(db: AsyncSession, company_id: UUID, caller: UUID) -> MyCompanyOut:
    """The company as this screen shows it, re-read after a write."""
    company = await _load(db, company_id)
    return _out(
        company,
        caller,
        await load_prices(db),
        await _pending_invites(db, company_id),
        await associations_of(db, company_id),
        await pro_drafts(db, company),
    )


def _caller(x_user_id: str, x_user_role: str) -> UUID:
    """Show managers and secretaries only. A GaitDesk admin manages every
    company from Show Companies and belongs to none."""
    if x_user_role not in SHOW_OFFICE_ROLES:
        raise HTTPException(403, "My Organizations is for show managers and secretaries.")
    return safe_uuid(x_user_id)


async def _my_company(company_id: UUID, caller: UUID, db: AsyncSession) -> ShowCompany:
    """The company, loaded for writing -- if the caller works for it."""
    company = await _load(db, company_id)
    if not any(m.user_id == caller for m in company.members):
        raise HTTPException(403, "You can only manage the staff of an organization you work for.")
    return company


async def _commit(db: AsyncSession, message: str) -> None:
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, message)


@router.get("", response_model=list[MyCompanyOut])
async def list_my_companies(
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Every company the caller works for, with its staff and waiting requests."""
    caller = _caller(x_user_id, x_user_role)
    ids = (
        await db.execute(
            select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == caller)
        )
    ).scalars().all()
    companies = [await _load(db, company_id) for company_id in ids]
    # An organization before the caller's own company: it is the one with
    # colleagues in it, and so the one this screen is mostly for.
    companies.sort(key=lambda c: (c.owner_user_id == caller, c.name.lower()))
    prices = await load_prices(db)
    return [
        _out(
            c, caller, prices, await _pending_invites(db, c.id), await associations_of(db, c.id), await pro_drafts(db, c)
        )
        for c in companies
    ]


# ── Creating and deleting an organization ──────────────────────────────────────


@router.post("", response_model=MyCompanyOut, status_code=201)
async def create_my_company(
    body: CompanyCreate,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Another organization, with the caller its first member: its own staff,
    settings, plan and invoices. It starts on GaitDesk Free, whatever
    their others are on, since each is billed for itself.

    What another of theirs owes doesn't stop it (the owner's call, 2026-12-13):
    the settle-up rule (migration 173) holds back that organization's next
    show, not this one's."""
    caller = _caller(x_user_id, x_user_role)
    name = _require_name(body.name)
    await _assert_name_free(db, name)
    company_id = uuid4()
    db.add(ShowCompany(id=company_id, name=name, created_by_user_id=caller))
    db.add(ShowCompanyMember(company_id=company_id, user_id=caller, added_by_user_id=caller))
    await _commit(db, f"There is already a show management organization called {name}.")
    return await _full_out(db, company_id, caller)


def delete_refusal(
    company: ShowCompany,
    caller: UUID,
    *,
    show_names: Sequence[str],
    unpaid_invoices: int,
    in_another: bool,
    today: date,
) -> Optional[str]:
    """Why the caller may not delete this organization, or None.

    A show is billed through its organization (`usage_statement`) and its
    exhibitors' online payments go to the organization's Stripe account, so one
    with a show is never deleted from here: the show would be on nobody's bill.
    A GaitDesk admin closes one that has run shows."""
    if company.owner_user_id is not None and company.owner_user_id != caller:
        return f"{company.name} is somebody's own organization, so only they can delete it."
    if show_names:
        listed = ", ".join(show_names[:3]) + (f" and {len(show_names) - 3} more" if len(show_names) > 3 else "")
        return (
            f"{company.name} has {'a show' if len(show_names) == 1 else f'{len(show_names)} shows'}: {listed}. "
            "Delete a show you don't need, or move it to another of your organizations in its setup, first. "
            "To close an organization that has run shows, message GaitDesk."
        )
    if unpaid_invoices:
        return (
            f"{company.name} has {'an invoice' if unpaid_invoices == 1 else f'{unpaid_invoices} invoices'} "
            "to pay. Pay it on the Subscription tab first."
        )
    if company.pro_plus_payment_pending_at is not None:
        return f"{company.name} has a Pro+ payment on its way. Message GaitDesk to close it."
    year = next(
        (
            t
            for t in company.subscriptions
            if t.ends_on >= today or (t.payment_received_on is None and t.price_cents > 0)
        ),
        None,
    )
    if year is not None:
        return f"{company.name} has a GaitDesk Pro+ year. Message GaitDesk to close it."
    if company.owner_user_id == caller and not in_another:
        return (
            "This is the only organization you are in, and you need at least one to run shows. "
            "Create another first, or change this one's name."
        )
    return None


@router.delete("/{company_id}", response_model=list[MyCompanyOut])
async def delete_my_company(
    company_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Delete an organization that has no shows and nothing left to pay. Its
    staff and crew lists, settings, invites and points templates go with it;
    nobody's account does, and a manager or secretary it leaves in none gets
    one of their own back. Answers with every organization the caller is still
    in."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    show_names = (
        await db.execute(select(Show.name).where(Show.company_id == company_id).order_by(Show.start_date.desc()))
    ).scalars().all()
    unpaid = await db.scalar(
        select(func.count())
        .select_from(GaitDeskInvoice)
        .where(
            GaitDeskInvoice.company_id == company_id,
            GaitDeskInvoice.voided_at.is_(None),
            GaitDeskInvoice.paid_on.is_(None),
            GaitDeskInvoice.amount_cents > 0,
        )
    )
    others = await db.scalar(
        select(func.count())
        .select_from(ShowCompanyMember)
        .where(ShowCompanyMember.user_id == caller, ShowCompanyMember.company_id != company_id)
    )
    refusal = delete_refusal(
        company,
        caller,
        show_names=show_names,
        unpaid_invoices=unpaid or 0,
        in_another=bool(others),
        today=utc_today(),
    )
    if refusal:
        raise HTTPException(409, refusal)
    await close_company(db, company)
    await db.commit()
    return await list_my_companies(x_user_id=x_user_id, x_user_role=x_user_role, db=db)


@router.put("/{company_id}/settings", response_model=MyCompanyOut)
async def update_settings(
    company_id: UUID,
    body: CompanySettingsUpdate,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The company's own policies for the shows it runs. So far: how many days
    before a show exhibitors stop cancelling themselves (0: until it starts).

    Written outright rather than requested, unlike a new member: it hands
    nobody a paid feature, and it is the club's policy to set. It reaches every
    show the company runs (`shows.company_id`) from the next read -- the rule
    is looked up each time, never copied onto the show.
    """
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    company.self_cancel_days_before = body.self_cancel_days_before
    await db.commit()
    return await _full_out(db, company_id, caller)


@router.put("/{company_id}/details", response_model=MyCompanyOut)
async def update_details(
    company_id: UUID,
    body: CompanyDetailsIn,
    background: BackgroundTasks,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The company's own details (migration 217): its name, what shows it puts
    on, who to ask for, its phone, email and website, and where post and bills
    go. Written whole, outright -- they are the company's to keep, like its
    policies.

    The name is checked the way the admin's rename checks it, and more: only
    organizations need a name nobody else has (migration 143), but no company
    renaming itself may take one an organization already goes by, since it is
    what people type to ask to join and what exhibitors see on every show. A
    person's own company that is renamed here stops following their profile
    (`sync_personal_company_name` renames it only while it carries their name).
    GaitDesk's admins are told, after the fact: nothing waits on them."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    old_name = company.name
    new_name = _renaming(company, body.name) if "name" in body.model_fields_set else None
    if new_name is not None:
        if _needs_a_free_name(old_name, new_name):
            await _assert_name_free(db, new_name, except_id=company.id)
        company.name = new_name
    for name in DETAIL_COLUMNS:
        setattr(company, name, getattr(body, name))
    if body.association_ids is not None:
        await set_associations(db, company_id, body.association_ids)
    company.details_updated_at = datetime.now(timezone.utc)
    if new_name is not None:
        # Written before the commit, which expires what was loaded.
        me = next(m.user for m in company.members if m.user_id == caller)
        renamed_by = me.email
        subject, mail = company_renamed_email(old_name, new_name, company_id, me.full_name, renamed_by)
    await _commit(db, f"There is already a show management organization called {new_name}.")
    if new_name is not None:
        background.add_task(email_admins, await admin_emails(db), subject, mail, renamed_by)
    return await _full_out(db, company_id, caller)


# ── The Staff tab: one person, opened (migration 217) ──────────────────────────


def _on_company(company: ShowCompany, user_id: UUID):
    """Their staff or crew row, and which: only somebody the company already
    has may be opened, so a guessed id reads nothing."""
    member = next((m for m in company.members if m.user_id == user_id and m.user is not None), None)
    if member is not None:
        return member, "staff"
    crew = next((c for c in company.crew if c.user_id == user_id and c.user is not None), None)
    if crew is not None:
        return crew, "crew"
    raise HTTPException(404, "That person isn't on this organization's staff or crew.")


async def _name_of(db: AsyncSession, user_id: Optional[UUID]) -> Optional[str]:
    if user_id is None:
        return None
    return (await db.execute(select(User.full_name).where(User.id == user_id))).scalar_one_or_none()


async def _shows_worked(
    db: AsyncSession, company_id: UUID, user_id: UUID, staff_since: Optional[date]
) -> list[ShowWorkedOut]:
    """The company's shows this person worked, newest first -- never another
    company's, which is not this company's business.

    What counts: a per-show assignment (the only way a scribe or gate steward
    works one), setting the show up, a card photo taken, a posted placing
    changed (`result_audit` records only those, so it is no count of classes
    scribed), and for staff every show the company has run since they joined,
    since staff work every one (migration 156)."""
    company_shows = select(Show.id).where(Show.company_id == company_id)
    roles: dict[UUID, list[str]] = {}

    def note(show_id: UUID, label: str) -> None:
        labels = roles.setdefault(show_id, [])
        if label not in labels:
            labels.append(label)

    created = (
        await db.execute(
            select(Show.id).where(Show.company_id == company_id, Show.created_by_user_id == user_id)
        )
    ).scalars().all()
    for show_id in created:
        note(show_id, "Set it up")
    for table, label in (
        (ShowManager, "Show Manager"),
        (ShowSecretary, "Show Secretary"),
        (ShowScribe, "Scribe"),
        (ShowGateSteward, "Gate Steward"),
    ):
        assigned = (
            await db.execute(
                select(table.show_id).where(table.user_id == user_id, table.show_id.in_(company_shows))
            )
        ).scalars().all()
        for show_id in assigned:
            note(show_id, label)
    if staff_since is not None:
        since = (
            await db.execute(
                select(Show.id).where(Show.company_id == company_id, Show.end_date >= staff_since)
            )
        ).scalars().all()
        for show_id in since:
            note(show_id, "Organization staff")

    photos = dict(
        (
            await db.execute(
                select(Class.show_id, func.count(ClassCardPhoto.id))
                .join(Class, Class.id == ClassCardPhoto.class_id)
                .where(ClassCardPhoto.uploaded_by_user_id == user_id, Class.show_id.in_(company_shows))
                .group_by(Class.show_id)
            )
        ).all()
    )
    changed = dict(
        (
            await db.execute(
                select(Class.show_id, func.count(ResultAudit.id))
                .join(Result, Result.id == ResultAudit.result_id)
                .join(Class, Class.id == Result.class_id)
                .where(ResultAudit.changed_by == user_id, Class.show_id.in_(company_shows))
                .group_by(Class.show_id)
            )
        ).all()
    )
    ids = set(roles) | set(photos) | set(changed)
    if not ids:
        return []
    rows = (
        await db.execute(
            select(Show.id, Show.name, Show.start_date, Show.end_date, Show.status)
            .where(Show.id.in_(ids))
            .order_by(Show.start_date.desc(), Show.name)
        )
    ).all()
    return [
        ShowWorkedOut(
            show_id=row.id,
            name=row.name,
            start_date=row.start_date,
            end_date=row.end_date,
            status=row.status,
            roles=roles.get(row.id, []),
            card_photos=photos.get(row.id, 0),
            placings_changed=changed.get(row.id, 0),
        )
        for row in rows
    ]


async def _person_out(db: AsyncSession, company: ShowCompany, user_id: UUID, caller: UUID) -> PersonOut:
    row, kind = _on_company(company, user_id)
    user = row.user
    card_row = (
        await db.execute(
            select(ShowCompanyPerson).where(
                ShowCompanyPerson.company_id == company.id, ShowCompanyPerson.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    card = PersonCardOut()
    if card_row is not None:
        card = PersonCardOut(
            **{name: getattr(card_row, name) for name in PersonCardIn.model_fields},
            updated_at=card_row.updated_at,
            updated_by_name=await _name_of(db, card_row.updated_by_user_id),
        )

    # What they said about themselves professionally, never their contact
    # details: those are the company's own card, above.
    certs = (
        await db.execute(
            select(ShowSecretaryCertification)
            .options(selectinload(ShowSecretaryCertification.association))
            .where(ShowSecretaryCertification.user_id == user_id)
        )
    ).scalars().all()
    certifications = [
        PersonCertificationOut(
            association_code=c.association.code,
            association_name=c.association.name,
            secretary_id_number=c.secretary_id_number,
            completed_on=c.completed_on,
        )
        for c in sorted((c for c in certs if c.association is not None), key=lambda c: c.association.name)
    ]

    joined = row.created_at.date() if kind == "staff" and row.created_at else None
    return PersonOut(
        user_id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=user.role,
        kind=kind,
        added_at=row.created_at,
        added_by_name=await _name_of(db, row.added_by_user_id),
        on_gaitdesk_since=user.created_at,
        is_me=user.id == caller,
        certifications=certifications,
        card=card,
        shows=await _shows_worked(db, company.id, user_id, joined),
    )


@router.get("/{company_id}/people/{user_id}", response_model=PersonOut)
async def get_person(
    company_id: UUID,
    user_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """One of the company's staff or crew: the company's own card on them,
    the shows of its they worked, and the certifications on their profile."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    return await _person_out(db, company, user_id, caller)


@router.put("/{company_id}/people/{user_id}", response_model=PersonOut)
async def update_person_card(
    company_id: UUID,
    user_id: UUID,
    body: PersonCardIn,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The company's card on one of its people, written whole. Everybody on
    the company's staff reads it, the person included when they are staff."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    _on_company(company, user_id)
    card = (
        await db.execute(
            select(ShowCompanyPerson).where(
                ShowCompanyPerson.company_id == company_id, ShowCompanyPerson.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if card is None:
        card = ShowCompanyPerson(company_id=company_id, user_id=user_id)
        db.add(card)
    for name, value in body.model_dump().items():
        setattr(card, name, value)
    card.updated_by_user_id = caller
    card.updated_at = datetime.now(timezone.utc)
    await _commit(db, "That card was saved by somebody else at the same moment. Try again.")
    return await _person_out(db, await _load(db, company_id), user_id, caller)


# ── The Show Settings tab: what a new show starts with (migration 217) ─────────


async def _defaults_out(db: AsyncSession, row: Optional[ShowCompanyShowDefaults]) -> ShowDefaultsOut:
    if row is None:
        return ShowDefaultsOut()
    return ShowDefaultsOut(
        **{name: getattr(row, name) for name in SHOW_DEFAULT_FIELDS},
        saved=True,
        updated_at=row.updated_at,
        updated_by_name=await _name_of(db, row.updated_by_user_id),
    )


@router.get("/{company_id}/show-defaults", response_model=ShowDefaultsOut)
async def get_show_defaults(
    company_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """What a new show of the company's starts with, for the Show Settings tab.
    New Show reads its two sign-up answers from `GET /users/me/show-organizations`."""
    caller = _caller(x_user_id, x_user_role)
    await _my_company(company_id, caller, db)
    return await _defaults_out(db, await db.get(ShowCompanyShowDefaults, company_id))


@router.put("/{company_id}/show-defaults", response_model=ShowDefaultsOut)
async def update_show_defaults(
    company_id: UUID,
    body: ShowDefaultsBody,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Set what every new show starts with. Copied onto a show when it is
    created (`company_show_defaults.apply_to_new_show`), so this changes no
    show that already exists."""
    caller = _caller(x_user_id, x_user_role)
    await _my_company(company_id, caller, db)
    row = await db.get(ShowCompanyShowDefaults, company_id)
    if row is None:
        row = ShowCompanyShowDefaults(company_id=company_id)
        db.add(row)
    for name, value in body.model_dump().items():
        setattr(row, name, value)
    row.updated_by_user_id = caller
    row.updated_at = datetime.now(timezone.utc)
    await _commit(db, "Those settings were saved by somebody else at the same moment. Try again.")
    return await _defaults_out(db, await db.get(ShowCompanyShowDefaults, company_id))


@router.delete("/{company_id}/members/{user_id}", response_model=list[MyCompanyOut])
async def remove_staff(
    company_id: UUID,
    user_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take a colleague out of the company, or leave it yourself. Answers with
    every company the caller is still in: leaving one takes it off the screen."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    await remove_company_member(company, user_id, db, caller_user_id=caller)
    await discard_unconfirmed(db, user_id)
    await db.commit()
    return await list_my_companies(x_user_id=x_user_id, x_user_role=x_user_role, db=db)


@router.post("/{company_id}/join-requests/{user_id}", response_model=MyCompanyOut)
async def approve_request(
    company_id: UUID,
    user_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Approve somebody who typed the company's name at sign-up: adds them
    (migration 169)."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    request = next((r for r in company.join_requests if r.user_id == user_id), None)
    if request is None or request.user is None:
        raise HTTPException(404, "That account has not asked to join this organization.")
    await add_company_member(company, request.user, caller, db)
    await _commit(db, f"{request.user.full_name} is already in {company.name}.")
    return await _full_out(db, company_id, caller)


@router.delete("/{company_id}/join-requests/{user_id}", response_model=MyCompanyOut)
async def decline_request(
    company_id: UUID,
    user_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Turn a request down, or withdraw one the company made. Somebody who
    asked at sign-up keeps the company of their own it gave them."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    decline_join_request(company, user_id)
    await db.commit()
    return await _full_out(db, company_id, caller)


# ── The plan (migration 169) ───────────────────────────────────────────────────


@router.get("/{company_id}/plan-move", response_model=PlanMoveOut)
async def get_plan_move(
    company_id: UUID,
    plan: Literal["basic", "pro"],
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """What choosing this plan would do to the organization's shows: the ones it has to
    wait for, and the drafts it deletes. Asked before *I accept* is offered."""
    company = await _my_company(company_id, _caller(x_user_id, x_user_role), db)
    return await plan_move_out(db, company, plan)


@router.put("/{company_id}/plan", response_model=MyCompanyOut)
async def choose_plan(
    company_id: UUID,
    body: PlanChoice,
    background: BackgroundTasks,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Put the company on GaitDesk Basic or Pro. Nothing is charged now: each
    show is invoiced after it runs, at the highest plan the company held across
    its dates, so moving down mid-show does not lower that show's bill. The
    company's show managers are emailed. Pro+ is not bought here -- it is a
    year billed up front.

    **During a Pro+ year this is what follows it** (migration 175): Basic or
    Pro stops Pro+ renewing, and Pro+ puts the renewal back. With an unpaid
    renewal, Basic or Pro is the way out of the freeze without paying it.

    **Moving down from Pro** waits for every show that is published or in
    progress, and deletes the drafts made on Pro (`plan_moves.py`)."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    deleted: list[str] = []
    if body.plan == PRO_PLUS:
        changed = keep_pro_plus(company, caller, db)
    else:
        if not body.agree:
            raise HTTPException(422, "Agree to be billed per exhibitor after each show to choose a plan.")
        deleted = await move_down(db, company, body.plan, body.delete_shows)
        changed = set_company_plan(company, body.plan, caller, db)
    await db.commit()
    company = await _load(db, company_id)
    if changed:
        recipients = await company_manager_emails(db, company_id)
        if recipients:
            year = covering_subscription(company.subscriptions, utc_today())
            subject, mail = plan_confirmation_email(
                company.name,
                loaded_effective_plan(company),
                prices=await load_prices(db),
                term=(year.starts_on, year.ends_on) if year is not None else None,
                returns_to=company.plan,
                renews=bool(company.renews_pro_plus),
                deleted=deleted,
            )
            background.add_task(email_admins, recipients, subject, mail)
    return await _full_out(db, company_id, caller)


# ── The crew: scribes and gate stewards (migration 169) ────────────────────────


@router.delete("/{company_id}/crew/{user_id}", response_model=MyCompanyOut)
async def remove_crew(
    company_id: UUID,
    user_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take somebody off the crew -- and off every show of the company's that
    has not finished, since they were only there as its crew. A finished show
    keeps its record of who scribed it."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    row = next((c for c in company.crew if c.user_id == user_id), None)
    if row is None:
        raise HTTPException(404, "That person isn't on this organization's crew.")
    company.crew.remove(row)
    open_shows = select(Show.id).where(Show.company_id == company_id, Show.status != "COMPLETED")
    for table in (ShowScribe, ShowGateSteward):
        await db.execute(delete(table).where(table.user_id == user_id, table.show_id.in_(open_shows)))
    await discard_unconfirmed(db, user_id)
    await db.commit()
    return await _full_out(db, company_id, caller)


# ── Invites (migration 169) ────────────────────────────────────────────────────


def _accept_url(token: str) -> str:
    return f"{os.getenv('PUBLIC_APP_URL', 'http://localhost:3000').rstrip('/')}/invite/{token}"


@router.post("/{company_id}/invites", response_model=CompanyInviteOut, status_code=201)
async def invite(
    company_id: UUID,
    body: CompanyInviteCreate,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Email an invite to any address (migration 218): a manager or secretary
    onto the staff, a scribe or gate steward onto the crew. Whether the address
    has an account is never said -- the email reads the same either way.

    Inviting an address that already has one waiting sends it again: a new
    link, which stops the old one, for the role chosen now, and another 14
    days. Answers with the link as well, for when the email does not go."""
    caller = _caller(x_user_id, x_user_role)
    company = await _my_company(company_id, caller, db)
    email = body.email.strip().lower()
    staff = is_staff_invite(body.role)
    already = (
        next((m.user for m in company.members if m.user and m.user.email.strip().lower() == email), None)
        if staff
        else next((c.user for c in company.crew if c.user and c.user.email.strip().lower() == email), None)
    )
    if already is not None:
        where = "staff" if staff else "crew"
        raise HTTPException(409, f"{already.full_name} is already on {company.name}'s {where}.")
    me = next(m.user for m in company.members if m.user_id == caller)
    inviter, company_name = me.full_name, company.name
    row = next((i for i in await _pending_invites(db, company_id) if i.email == email), None)
    if row is None:
        row = UserInvite(email=email, company_id=company.id)
        db.add(row)
    row.token = secrets.token_urlsafe(24)
    row.role = body.role
    row.expires_at = datetime.now(timezone.utc) + timedelta(days=INVITE_TTL_DAYS)
    row.invited_by_user_id = caller
    await db.commit()
    url = _accept_url(row.token)
    subject, mail = invite_email(company_name=company_name, inviter=inviter, role=body.role, url=url)
    sent = await send_email(email, subject, mail, reply_to=me.email)
    return CompanyInviteOut(
        id=row.id,
        email=row.email,
        first_name=row.first_name,
        last_name=row.last_name,
        role=row.role,
        expires_at=row.expires_at,
        accept_url=url,
        email_sent=sent,
    )


@router.delete("/{company_id}/invites/{invite_id}", response_model=MyCompanyOut)
async def cancel_invite(
    company_id: UUID,
    invite_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    caller = _caller(x_user_id, x_user_role)
    await _my_company(company_id, caller, db)
    row = await db.get(UserInvite, invite_id)
    if row is None or row.company_id != company_id or row.status != "pending":
        raise HTTPException(404, "That invite isn't waiting any more.")
    row.status = "cancelled"
    await db.commit()
    return await _full_out(db, company_id, caller)
