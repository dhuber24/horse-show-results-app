"""Show companies, and the paid features GaitDesk switches on for them.

A **show company** is the business that runs shows -- a club, an association
affiliate, a management firm (migration 142). It exists because the first
thing in this app a customer pays for, starting a show from its printed show
bill, is sold to that business: not to one of its staff, who come and go, and
not to one show, which does not exist yet at the moment the feature is used.

**A feature belongs to a company and reaches every account in it, for that
company's shows.** A freelance secretary working for two clubs has at each
club's shows what that club has paid for, never what the other has. An
ADMIN has every feature, because GaitDesk staff support every customer and
cannot do that from behind a paywall.

**The app collects no payment.** Paying is an arrangement between the company
and GaitDesk, recorded in `show_companies.notes`, and a GaitDesk admin turns
the feature on by hand once it is settled. So nothing here reads a
subscription period or an expiry: a feature is on until an admin turns it off.
When payment arrives it will need its own record of periods paid; the switch
this module reads should stay the one thing every gate asks.

**Every show manager and secretary belongs to a company** (migration 143),
because a feature can only reach an account through one. Somebody who works
for no club gets **a company of their own, named after them**
(`owner_user_id`), made with their account by `place_in_company` -- on the
sign-up screens, when an admin creates the account, and when a role change
makes somebody show office. The sign-up form's optional Company / Organization
box decides which: blank is their own company, a name nobody has used creates
that organization, and **a name that already exists is a request to join it,
never a membership** -- joining carries the company's paid features, so typing
a club's name must not buy its subscription. See `plan_placement`.

**Adding a paid feature is one entry in `FEATURES` and a gate.** The column
carries no CHECK (see the migration), so a feature key nobody registered is
inert -- `features_for` drops it -- rather than an error, and a key that is
registered but gates nothing is a switch that does nothing. Gate an endpoint
with `Depends(require_show_feature(KEY))` and a page by reading `GET
/shows/{id}/plan`; the endpoint is the enforcement and the page only decides
what to offer, the same split as every screen lock in this app.

**A company is on a plan, and the plan carries the features** (migration 168).
GaitDesk Basic runs the show; GaitDesk Pro adds the back office (`PLANS`). Both
are charged per exhibitor registered to a show, which GaitDesk invoices off the
usage statement (`billing.platform_usage`). **A company has a feature through
its plan and no other way** (migration 170): the per-feature switches of
migrations 142 and 168 are retired, since every paid feature is in Pro and
Pro+, and a company moves itself to Pro from My Organizations.

**Whether a feature may be used is asked of the show's own company**, since the
show is what is billed (`require_show_feature`, `show_features`): a freelance
secretary whose other club is on Pro does not bring Pro reports to a Basic
club's show. The show bill import is used before there is a show, so it asks
the company the show is *for*, at the upload and again at Create
(`show_setup_company_for`'s `feature`). It asked only whether any of the
caller's companies had it until 2026-12-29, so somebody in a Pro club could set
up a Basic club's show from its bill. `require_feature` still asks that, to
keep out somebody none of whose companies has it.

**A locked door asks for the upgrade itself** (migration 144). The button
beside it writes a `show_company_upgrade_requests` row for the company, which
GaitDesk's admins find on Manage Subscriptions and as a count on the
admin home; each of them is also emailed, best-effort. The row is the
notification and the email a courtesy, because `mailer.py` does nothing without
SMTP. One request per company and feature -- the feature is sold to the
company, so a second colleague pressing the button is told the first already
asked -- and **switching the feature on answers it**, in the same transaction.
"""
import asyncio
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Iterable, Sequence
from uuid import UUID

from fastapi import Depends, Header, HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from database import get_db
from dependencies import safe_uuid
from mailer import public_app_url, send_email
from models import (
    Show,
    ShowCompany,
    ShowCompanyGrant,
    ShowCompanyJoinRequest,
    ShowCompanyMember,
    ShowCompanyPlanChange,
    ShowCompanySubscription,
    ShowCompanyUpgradeRequest,
    ShowManager,
    ShowSecretary,
    Trainer,
    User,
)
from schemas import PlanInfoOut
from subscription_prices import BASIC_RATE as PRICE_BASIC, PRO_PLUS_ANNUAL as PRICE_PRO_PLUS, PriceBook, load_prices
from trainer_registry import grant_reminder_email as trainer_grant_reminder_email, lead_recipient

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Feature:
    key: str
    label: str
    description: str
    # The subscription a company upgrades to for this feature -- what the
    # locked button and the 403 name. The one place the plan is spelled.
    plan: str


PRO_LABEL = "GaitDesk Pro"

SHOWBILL_IMPORT = "showbill_import"
FINANCIAL_REPORTS = "financial_reports"
ASSOCIATION_EXPORT = "association_export"
DATA_EXPORT = "data_export"
LIVE_BOARDS = "live_boards"
ONLINE_PAYMENTS = "online_payments"
CARD_PHOTOS = "card_photos"
PATTERN_READING = "pattern_reading"

FEATURES: dict[str, Feature] = {
    SHOWBILL_IMPORT: Feature(
        key=SHOWBILL_IMPORT,
        label="AI automated show setup",
        description=(
            "Upload the printed show bill and GaitDesk reads the dates, venue, judges, "
            "clubs, classes and fees into a draft show for the office to check."
        ),
        plan=PRO_LABEL,
    ),
    FINANCIAL_REPORTS: Feature(
        key=FINANCIAL_REPORTS,
        label="Financial reports",
        description=(
            "Revenue by category, registration counts, balances, stalls and the rest of "
            "the show's money reports, ready to print or export."
        ),
        plan=PRO_LABEL,
    ),
    ASSOCIATION_EXPORT: Feature(
        key=ASSOCIATION_EXPORT,
        label="Export Show Results",
        description=(
            "Export the show's results in the file format a breed association asks for, "
            "such as an association's entries CSV."
        ),
        plan=PRO_LABEL,
    ),
    # Its own key rather than the association export's: that one is a format
    # a breed body specifies, this is the show's results in the columns the
    # office picks (`data_export.py`), and the locked screen and the plan card
    # describe each by its own label.
    DATA_EXPORT: Feature(
        key=DATA_EXPORT,
        label="Data export",
        description=(
            "Every placing or entry at a show, with the membership and registration numbers "
            "on file, in the columns you pick — for circuit standings, year-end awards and "
            "club records."
        ),
        plan=PRO_LABEL,
    ),
    LIVE_BOARDS: Feature(
        key=LIVE_BOARDS,
        label="Live Boards",
        description=(
            "The Results Board, Results & High Point and the Gate Board, full screen on "
            "a lobby or ring-side TV for exhibitors and spectators. Monitors not included."
        ),
        plan=PRO_LABEL,
    ),
    # Migration 172: the company connects its own Stripe account on My Organizations,
    # and exhibitors pay their balance from What I Owe. Gated where the company
    # connects (`company_billing.connect_stripe`) and where an exhibitor pays
    # (`payments.unavailable_reason`, on the show's plan).
    ONLINE_PAYMENTS: Feature(
        key=ONLINE_PAYMENTS,
        label="Online payments",
        description=(
            "Exhibitors pay their balance online, by card or bank transfer, straight to your "
            "organization's own Stripe account. You choose whether credit card payers cover the fee."
        ),
        plan=PRO_LABEL,
    ),
    # Migration 177: the scribe photographs the judge's card and exhibitors read
    # it under the class's results once it is posted. Gated where a photo is
    # taken or removed (`routers/card_photos.py`), on the show's plan.
    CARD_PHOTOS: Feature(
        key=CARD_PHOTOS,
        label="Photos of the judge's card",
        description=(
            "The scribe photographs each judge's card, and exhibitors see how the judge scored "
            "them under the class's results once it is posted."
        ),
        plan=PRO_LABEL,
    ),
    # 2026-11-20: the Patterns step reads an uploaded pattern book, files each
    # pattern and attaches it to its classes. Basic keeps the upload itself
    # and attaches classes by hand. Gated where the file is read
    # (`routers/show_patterns.read_patterns_file`), on the show's plan.
    PATTERN_READING: Feature(
        key=PATTERN_READING,
        label="Patterns read and attached to their classes",
        description=(
            "Upload the show's patterns -- one page or the whole book -- and GaitDesk files each "
            "pattern and attaches it to the classes that run it."
        ),
        plan=PRO_LABEL,
    ),
}


@dataclass(frozen=True)
class Plan:
    key: str
    label: str
    # Which plan beats which when a show is priced at the highest a company
    # held. What a plan costs is `subscription_prices` (migration 179), not here.
    rank: int
    features: frozenset[str]
    # One line each, for the plan's card on the admin screens and My Organizations.
    includes: tuple[str, ...]
    # Migration 169. Free sets up no show; every other plan does.
    sets_up_shows: bool = True
    # A company may move itself onto it from My Organizations. Pro+ is billed for
    # up front, so a GaitDesk admin starts it (paid or not, migration 171).
    self_serve: bool = False


FREE = "free"
BASIC = "basic"
PRO = "pro"
PRO_PLUS = "pro_plus"

PLANS: dict[str, Plan] = {
    FREE: Plan(
        key=FREE,
        label="GaitDesk Free",
        rank=0,
        features=frozenset(),
        includes=(
            "Your organization's managers, secretaries, scribes and gate stewards",
            "Choose GaitDesk Basic or Pro to set up a show -- nothing is charged until after it",
        ),
        sets_up_shows=False,
    ),
    BASIC: Plan(
        key=BASIC,
        label="GaitDesk Basic",
        rank=1,
        features=frozenset(),
        includes=(
            "Registration, back numbers, the gate, scribing and judge's cards",
            "Live results on the show's public pages",
            "Billing and payment recording",
        ),
        self_serve=True,
    ),
    PRO: Plan(
        key=PRO,
        label=PRO_LABEL,
        rank=2,
        features=frozenset(FEATURES),
        includes=(
            "Everything in GaitDesk Basic",
            "Financial reports",
            "AI automated show setup",
            "Export Show Results",
            "Data export of every placing and entry, in the columns you pick",
            "Live Boards for exhibitors and spectators (monitors not included)",
            "Online payments from exhibitors, to your own Stripe account",
            "Photos of the judge's card on each class's results",
            "Patterns read and attached to their classes",
        ),
        self_serve=True,
    ),
    PRO_PLUS: Plan(
        key=PRO_PLUS,
        label="GaitDesk Pro+",
        rank=3,
        features=frozenset(FEATURES),
        includes=(
            "Everything in GaitDesk Pro",
            "Unlimited shows and exhibitors for a year, billed once",
            "Made for organizations running more than one mid-sized show a year",
        ),
    ),
}

# The values `show_companies.plan` takes -- the plans billed per exhibitor, and
# Free. Pro+ is a prepaid year on top (`show_company_subscriptions`).
COLUMN_PLANS = (FREE, BASIC, PRO)

# What a company made from now on starts on -- the column's default.
DEFAULT_PLAN = FREE

# How long before a Pro+ year ends its company's managers are reminded.
RENEWAL_NOTICE_DAYS = 30

# How long before a comp or a trial ends whoever has it is reminded (migration 179).
GRANT_NOTICE_DAYS = 7

GRANT_KINDS = {"comp": "complimentary", "trial": "free trial", "upgrade": "free upgrade"}

# Migration 188: Pro's features while the company still pays for its own plan.
# The other two kinds make a show free; this one leaves its price alone.
UPGRADE = "upgrade"

# The plans a company can be given. Not Pro+: Pro at no charge already has
# everything Pro+ has, and a free Pro+ year is still a price of 0 on a year.
GRANTABLE_PLANS = ("basic", "pro")

# An upgrade is to Pro: Basic adds no feature to anything, and Pro+ has Pro's
# features -- what it adds is a way of paying, which an upgrade leaves alone.
UPGRADE_PLANS = (PRO,)


def grant_name(kind: str, plan: str) -> str:
    """A grant in words, after "a": "free trial of GaitDesk Pro"."""
    label = plan_label(plan)
    if kind == UPGRADE:
        return f"free upgrade to {label}"
    if kind == "trial":
        return f"free trial of {label}"
    return f"complimentary {label}"

# What a company may ask GaitDesk for from a locked door: a feature, or Pro+.
REQUESTABLE = frozenset(FEATURES) | {PRO_PLUS}


def plan_catalog(prices: PriceBook) -> list[PlanInfoOut]:
    """Every plan, for a page that says what each includes, what it costs today,
    and any change on the way -- choosing a plan is agreeing to its price."""
    today = utc_today()
    catalog = []
    for p in PLANS.values():
        key = prices.plan_key(p.key)
        upcoming = prices.upcoming(key, today) if key else None
        catalog.append(
            PlanInfoOut(
                key=p.key,
                label=p.label,
                rate_cents=prices.rate(p.key, today),
                annual_cents=prices.annual(today) if p.key == PRO_PLUS else 0,
                upcoming_cents=upcoming[1] if upcoming else None,
                upcoming_on=upcoming[0] if upcoming else None,
                sets_up_shows=p.sets_up_shows,
                self_serve=p.self_serve,
                features=sorted(p.features),
                includes=list(p.includes),
            )
        )
    return catalog


def plan_features(plan: str | None) -> frozenset[str]:
    """The features a plan includes. An unknown plan includes nothing."""
    entry = PLANS.get(plan or "")
    return entry.features if entry else frozenset()


def includes_pro(plan: str | None) -> bool:
    """Whether this plan is GaitDesk Pro or above it."""
    return plan in PLANS and PLANS[plan].rank >= PLANS[PRO].rank


def plan_label(plan: str | None) -> str:
    entry = PLANS.get(plan or "")
    return entry.label if entry else PLANS[FREE].label


def covering_subscription(subscriptions: Iterable, on: date):
    """The Pro+ year that covers a day, or None. Overlapping years (a renewal
    recorded early) are one cover; the one running longest is returned."""
    covering = [s for s in subscriptions if s.starts_on <= on <= s.ends_on]
    return max(covering, key=lambda s: s.ends_on) if covering else None


def covering_grant(grants: Iterable, on: date):
    """The comp or trial that covers a day, or None (migration 179). Grants don't
    overlap (`grant_plan` refuses it)."""
    return next(
        (g for g in grants if g.starts_on <= on and (g.ends_on is None or on <= g.ends_on)),
        None,
    )


def lifting_grant(plan: str | None, effective: str, grant):
    """The covering grant when it is what puts the company on today's plan, or
    None: a paid Pro+ year beats it, and so does a higher plan the company chose;
    an upgrade lifts only a plan below its own that sets up shows
    (`effective_plan`). What a label or a line names."""
    if grant is None or effective != grant.plan:
        return None
    if grant.kind == UPGRADE and not upgrade_lifts(plan, grant):
        return None
    return grant


def pro_plus_lapse(renews: bool, subscriptions: Iterable, on: date, grants: Iterable = ()) -> date | None:
    """The day an unpaid Pro+ renewal froze the company, or None (migration 175).

    A company on Pro+ renews Pro+ (`renews_pro_plus`) -- it does not drop onto
    a per-exhibitor plan when its year runs out. From the day after its latest
    year ended until it pays the renewal or picks Basic or Pro, it is on no
    plan at all: it sets up no show, and every show of its that had not
    finished by that day is frozen (`frozen_since`). A company whose only year
    is still to start is not lapsed; it has not had one yet. **A comp or trial
    lifts it for as long as it runs** (migration 179): GaitDesk gave the company
    a plan, and a plan is what a frozen company is short of. **An upgrade does
    not** (migration 188): it lifts a plan the company pays for, and a frozen
    one pays for none."""
    if not renews or covering_subscription(subscriptions, on) is not None:
        return None
    grant = covering_grant(grants, on)
    if grant is not None and grant.kind != UPGRADE:
        return None
    ended = [s.ends_on for s in subscriptions if s.ends_on < on]
    return max(ended) + timedelta(days=1) if ended else None


def frozen_since(renews: bool, subscriptions: Iterable, show_end: date, on: date, grants: Iterable = ()) -> date | None:
    """The day a show froze, or None: its company's Pro+ renewal has lapsed and
    the show had not finished by the day it did -- **a show running when the
    year ran out freezes too**, mid-show. A show that finished inside a paid
    year stays open: its results and records are history, not a show being
    run."""
    lapse = pro_plus_lapse(renews, subscriptions, on, grants)
    return lapse if lapse is not None and show_end >= lapse else None


def effective_plan(
    plan: str | None, subscriptions: Iterable, on: date, renews: bool = False, grants: Iterable = ()
) -> str:
    """The plan a company is on today: Pro+ while a paid year covers the day;
    the plan of a **comp or trial** that covers it (migration 179); **Free while
    a Pro+ renewal is unpaid** (`pro_plus_lapse`) -- no show set up, no feature
    -- and otherwise its per-exhibitor plan, which is what a company that chose
    one returns to when its year runs out.

    **A plan it chose above its comp or trial's is the one it is on** (the owner,
    2026-12-31: "get it the minute they upgrade"): Pro during a free Basic is Pro
    at once, at Pro's price. While Pro+ renews, `plan` is not its choice.

    **An upgrade** (migration 188) lifts that last one to its plan's features,
    and only a plan that sets up shows: on Free the company has chosen no price,
    so an upgrade setting up its shows would bill it for one it never agreed to.
    Its shows are priced at its own plan all the same (`usage_statement`)."""
    if covering_subscription(subscriptions, on) is not None:
        return PRO_PLUS
    grant = covering_grant(grants, on)
    base = plan if plan in PLANS else FREE
    if grant is not None and grant.kind != UPGRADE:
        return base if not renews and PLANS[base].rank > PLANS[grant.plan].rank else grant.plan
    if pro_plus_lapse(renews, subscriptions, on, grants) is not None:
        return FREE
    if grant is not None and upgrade_lifts(base, grant):
        return grant.plan
    return base


def pro_ends_on(company, today: date) -> date | None:
    """The last day of the organization's Pro where it ends on its own: a trial, an
    upgrade, a Pro+ year followed by Basic. None where it is not on Pro, chose Pro, or
    renews Pro+, whose unpaid renewal freezes it instead (`pro_plus_lapse`).
    `company.subscriptions` and `company.grants` must be loaded."""

    def on_pro(day: date) -> bool:
        return includes_pro(effective_plan(company.plan, company.subscriptions, day, grants=company.grants))

    if company.renews_pro_plus or not on_pro(today):
        return None
    ends = {row.ends_on for row in (*company.subscriptions, *company.grants) if row.ends_on and row.ends_on >= today}
    return next((day for day in sorted(ends) if not on_pro(day + timedelta(days=1))), None)


def pro_ended_on(company, today: date) -> date | None:
    """The last day of a Pro that ended on its own (`pro_ends_on`), for an organization
    that isn't on it now. None where it had none: one that chose Basic over Pro was held
    to its published shows then (`plan_moves.plan_move`)."""

    def on_pro(day: date) -> bool:
        return includes_pro(effective_plan(company.plan, company.subscriptions, day, grants=company.grants))

    ends = {row.ends_on for row in (*company.subscriptions, *company.grants) if row.ends_on and row.ends_on < today}
    return next((day for day in sorted(ends, reverse=True) if on_pro(day)), None)


def sets_up_shows(plan: str | None) -> bool:
    entry = PLANS.get(plan or "")
    return bool(entry and entry.sets_up_shows)


def show_billing_plan(changes: Iterable, subscriptions: Iterable, start: date, end: date) -> str:
    """The plan one show is invoiced at (migration 169).

    **Pro+ when a paid year covers the show's first day** -- the year is
    unlimited, so a show that starts inside it costs nothing per exhibitor.
    Otherwise **the highest plan the company was on at any point across the
    show's dates** (a comp or trial is priced by the caller, `usage_statement`): a company picks its own plan, and pricing the show at
    whatever it is on the day it is invoiced would let it run Pro and move to
    Basic the night the show closed. Free counts as Basic -- no show is free --
    and so does a day on Pro+ that no year covered (migration 175: the log
    records Pro+ as a choice too, and an unpaid renewal is on no plan), so a
    show that started while a renewal was unpaid is priced by whatever the
    company picked to come out of it.

    `changes` are `(changed_at, plan)` pairs, or rows with those attributes;
    each is in effect from the UTC day it was made. With no change on or
    before the first day, the earliest one is taken as the start.
    """
    if covering_subscription(subscriptions, start) is not None:
        return PRO_PLUS
    ordered = sorted(((_change_day(c), _change_plan(c)) for c in changes), key=lambda pair: pair[0])
    if not ordered:
        return BASIC
    before = [plan for day, plan in ordered if day <= start]
    held = [before[-1] if before else ordered[0][1]]
    held += [plan for day, plan in ordered if start < day <= end]
    priced = [BASIC if plan in (FREE, PRO_PLUS) or plan not in PLANS else plan for plan in held]
    return max(priced, key=lambda plan: PLANS[plan].rank)


def comp_covers_show(grant, changes: Iterable, billed: str, end: date) -> bool:
    """Whether a comp or trial makes this show free: unless the company had chosen a plan
    above it by the show's last day, which is then the plan `billed` (`show_billing_plan`).
    A choice made since doesn't reach back to it, though with nothing chosen before it is
    the one `billed` names."""
    if PLANS[grant.plan].rank >= PLANS[billed].rank:
        return True
    return not any(_change_day(change) <= end for change in changes)


def _change_day(change) -> date:
    when = change[0] if isinstance(change, tuple) else change.changed_at
    return when.astimezone(timezone.utc).date() if isinstance(when, datetime) else when


def _change_plan(change) -> str:
    return change[1] if isinstance(change, tuple) else change.plan


def next_pro_plus_term(latest_end: date | None, today: date, renewing: bool = False) -> tuple[date, date]:
    """The year a new Pro+ payment buys: from today, or from the day after the
    current year ends when it is a renewal paid early -- so paying a month
    ahead never loses the month. A year runs to the day before its anniversary.

    **A renewal paid late is backdated** (migration 175): a company that
    renews Pro+ (`renewing`) and let its year run out picks up the day after
    it ended, so its years run back to back and every show in between --
    frozen until now -- is covered by the renewal. Paying late never buys a
    later year-end. Once a whole renewal year has gone by unpaid, the next
    year starts today."""
    if latest_end is None:
        starts = today
    elif latest_end >= today or (renewing and _term_from(latest_end + timedelta(days=1))[1] >= today):
        starts = latest_end + timedelta(days=1)
    else:
        starts = today
    return _term_from(starts)


def _term_from(starts: date) -> tuple[date, date]:
    try:
        anniversary = starts.replace(year=starts.year + 1)
    except ValueError:  # 29 February
        anniversary = starts.replace(year=starts.year + 1, day=28)
    return starts, anniversary - timedelta(days=1)


def renewal_reminder_due(subscription, terms: Iterable, today: date) -> bool:
    """Whether a Pro+ year's one renewal reminder should go today: within
    `RENEWAL_NOTICE_DAYS` of its end, not yet sent, and not already renewed by
    another year that picks up by the day after it ends."""
    if subscription.renewal_reminder_sent_at is not None:
        return False
    if not (subscription.ends_on - timedelta(days=RENEWAL_NOTICE_DAYS) <= today <= subscription.ends_on):
        return False
    return not any(
        t is not subscription
        and t.starts_on <= subscription.ends_on + timedelta(days=1)
        and t.ends_on > subscription.ends_on
        for t in terms
    )


# Roles that have every feature without belonging to a company.
ALL_FEATURE_ROLES = frozenset({"ADMIN"})

# Roles that always belong to a company -- the ones that create shows, which
# is where every paid feature so far is used.
SHOW_OFFICE_ROLES = frozenset({"SHOW_MANAGER", "SHOW_SECRETARY"})

FEATURE_NOT_ENABLED = (
    "{label} needs the {plan} subscription, and {whose} isn't on it yet. "
    "Choose GaitDesk Pro on My Organizations -- nothing is charged until after the show."
)


def features_for(role: str, company_features: Iterable[str]) -> set[str]:
    """What a caller may use: every feature for an ADMIN, otherwise whatever
    their companies have that is still a registered feature.

    A key in the table that `FEATURES` no longer names is dropped rather than
    passed on, so retiring a feature is deleting its entry here -- no gate can
    be satisfied by a switch for something that no longer exists.
    """
    if role in ALL_FEATURE_ROLES:
        return set(FEATURES)
    return {key for key in company_features if key in FEATURES}


def normalize_company_name(value: str | None) -> str | None:
    """A company name with its edges trimmed and inner runs of space closed up,
    or None when nothing is left. The unique index compares `lower(btrim(name))`,
    so "Minnesota  Paint Club" and "Minnesota Paint Club" would otherwise be two
    companies that print identically."""
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


def personal_company_name(first_name: str | None, last_name: str | None) -> str:
    """What an independent person's own company is called: their name, the way
    `users.full_name` composes it."""
    return " ".join(p for p in ((first_name or "").strip(), (last_name or "").strip()) if p)


@dataclass(frozen=True)
class Placement:
    """Where an account goes: a new organization to create and join, an
    existing one it has asked to join, and whether it needs its own company."""
    create_organization: str | None = None
    request_to_join: UUID | None = None
    personal: bool = False


def plan_placement(
    role: str,
    typed_name: str | None,
    existing_organization_id: UUID | None,
    member_of: set[UUID],
) -> Placement:
    """Decide where a show manager or secretary belongs.

    `typed_name` is the Company / Organization box, already normalized;
    `existing_organization_id` is the organization of that name, if there is
    one; `member_of` is every company the account is already in.

    * A role that does not create shows goes nowhere.
    * A name nobody has used is a new organization, and joining it is safe --
      a company made a moment ago has no features to hand out.
    * A name that exists is **a request, never a membership**: a paid feature
      reaches every account in a company, so a typed name must not be enough
      to get one. They get their own company meanwhile, so they are never in
      none.
    * Nothing typed: their own company, unless they are already in one.
    """
    if role not in SHOW_OFFICE_ROLES:
        return Placement()
    if typed_name:
        if existing_organization_id is None:
            return Placement(create_organization=typed_name)
        if existing_organization_id in member_of:
            return Placement()
        return Placement(request_to_join=existing_organization_id, personal=not member_of)
    return Placement(personal=not member_of)


async def _organization_named(db: AsyncSession, name: str) -> UUID | None:
    return (
        await db.execute(
            select(ShowCompany.id).where(
                ShowCompany.owner_user_id.is_(None),
                func.lower(func.btrim(ShowCompany.name)) == name.lower(),
            )
        )
    ).scalar_one_or_none()


async def place_in_company(user: User, db: AsyncSession, organization_name: str | None = None) -> Placement:
    """Put a show-office account where `plan_placement` says, in the caller's
    transaction. The user must be flushed. Never refuses over a company: an
    account being created must not fail because of the company it lands in.
    """
    typed = normalize_company_name(organization_name)
    member_of = set(
        (
            await db.execute(select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == user.id))
        ).scalars().all()
    )
    existing = await _organization_named(db, typed) if typed else None
    plan = plan_placement(user.role, typed, existing, member_of)

    if plan.create_organization:
        try:
            # A savepoint, so that two people creating the same organization in
            # the same second cost the second one a join request rather than
            # their whole sign-up.
            async with db.begin_nested():
                company = ShowCompany(name=plan.create_organization, created_by_user_id=user.id)
                db.add(company)
                await db.flush()
                db.add(ShowCompanyMember(company_id=company.id, user_id=user.id, added_by_user_id=user.id))
                await db.flush()
        except IntegrityError:
            existing = await _organization_named(db, plan.create_organization)
            plan = plan_placement(user.role, typed, existing, member_of)

    if plan.request_to_join is not None:
        already = (
            await db.execute(
                select(ShowCompanyJoinRequest.id).where(
                    ShowCompanyJoinRequest.company_id == plan.request_to_join,
                    ShowCompanyJoinRequest.user_id == user.id,
                )
            )
        ).first()
        if already is None:
            db.add(ShowCompanyJoinRequest(company_id=plan.request_to_join, user_id=user.id))

    if plan.personal:
        own = (
            await db.execute(select(ShowCompany).where(ShowCompany.owner_user_id == user.id))
        ).scalar_one_or_none()
        if own is None:
            own = ShowCompany(
                name=personal_company_name(user.first_name, user.last_name) or user.email,
                owner_user_id=user.id,
                created_by_user_id=user.id,
            )
            db.add(own)
            await db.flush()
        if own.id not in member_of:
            db.add(ShowCompanyMember(company_id=own.id, user_id=user.id, added_by_user_id=user.id))

    await db.flush()
    return plan


def is_spare_personal_company(
    owner_user_id: UUID | None,
    user_id: UUID,
    paid_years: int,
    show_count: int,
    member_ids: set[UUID],
    filled_in: bool = False,
) -> bool:
    """Whether somebody's own company can go now that they work for an
    organization: it is theirs, nobody else is in it, it has no Pro+ year, it
    runs no show, and they never filled it in. Saving its details on My
    Organizations (`filled_in`), its name included, says it is an organization
    they mean to keep: somebody may have several. A Pro+ year is
    something paid for, and a show is something to invoice -- the usage
    statement lists a company's own shows, so deleting the company would leave
    the show on nobody's (migration 170, which retired the feature switches
    that used to mark a company as paid for)."""
    return (
        owner_user_id == user_id
        and paid_years == 0
        and show_count == 0
        and member_ids <= {user_id}
        and not filled_in
    )


async def retire_spare_personal_company(user_id: UUID, joined_company_id: UUID, db: AsyncSession) -> bool:
    """Remove somebody's own company once they have joined an organization, if
    it is spare -- otherwise the list keeps an "Independent" row for everybody
    who ever signed up before their club added them."""
    own = (
        await db.execute(
            select(ShowCompany).where(
                ShowCompany.owner_user_id == user_id, ShowCompany.id != joined_company_id
            )
        )
    ).scalar_one_or_none()
    if own is None:
        return False
    paid_years = await db.scalar(
        select(func.count()).select_from(ShowCompanySubscription).where(ShowCompanySubscription.company_id == own.id)
    )
    # A comp or trial is GaitDesk's word to this person, and counts the same.
    paid_years = (paid_years or 0) + (
        await db.scalar(select(func.count()).select_from(ShowCompanyGrant).where(ShowCompanyGrant.company_id == own.id))
        or 0
    )
    show_count = await db.scalar(select(func.count()).select_from(Show).where(Show.company_id == own.id))
    member_ids = set(
        (
            await db.execute(select(ShowCompanyMember.user_id).where(ShowCompanyMember.company_id == own.id))
        ).scalars().all()
    )
    if not is_spare_personal_company(
        own.owner_user_id,
        user_id,
        paid_years or 0,
        show_count or 0,
        member_ids,
        filled_in=own.details_updated_at is not None,
    ):
        return False
    # The shows they ran on their own stay theirs: they move to no company, and
    # the owner keeps them through a row each (migration 156). Which company
    # they belong to now is the owner's to say on Step 1, not a guess made here.
    await pin_company_shows(own, db)
    await db.delete(own)
    return True


def member_removal_refusal(
    *,
    company_name: str,
    owner_user_id: UUID | None,
    target_user_id: UUID,
    target_name: str,
    member_ids: set[UUID],
    caller_user_id: UUID | None = None,
) -> str | None:
    """Why this member may not be taken out of the company, or None.

    * **Nobody leaves their own company** -- it goes by itself once they join
      the company they work for, and removing them would only make it again.
    * **A company's own staff cannot leave it empty** (`caller_user_id` set, the
      My Organizations Staff door): the last person out would take the company's
      paid features and its join requests with them, with nobody left who
      could answer either. A GaitDesk admin passes no caller and may.
    """
    if owner_user_id is not None and owner_user_id == target_user_id:
        return (
            f"This is {target_name}'s own organization. Add them to the organization they work "
            "for instead -- this one goes by itself once they have joined it."
        )
    if caller_user_id is not None and not (member_ids - {target_user_id}):
        return (
            f"{target_name} is the only person in {company_name}, and an organization needs "
            "somebody in it. Add a colleague first, or ask GaitDesk to close the organization."
        )
    return None


async def add_company_member(company: ShowCompany, user: User, added_by: UUID, db: AsyncSession) -> None:
    """Put an account in a company, in the caller's transaction.

    One implementation behind both doors -- a GaitDesk admin's Show Companies
    screen and a member's My Organizations Staff -- because who may press the button
    differs and what the press does must not. The company must be loaded with
    its members and join requests.
    """
    if any(m.user_id == user.id for m in company.members):
        raise HTTPException(409, f"{user.full_name} is already in {company.name}.")
    db.add(ShowCompanyMember(company_id=company.id, user_id=user.id, added_by_user_id=added_by))
    # Adding somebody who asked to join is approving the request.
    request = next((r for r in company.join_requests if r.user_id == user.id), None)
    if request is not None:
        company.join_requests.remove(request)
    # And somebody who now works for an organization is no longer independent:
    # their own company goes, if nothing is on it and nobody else is in it.
    if company.owner_user_id is None:
        await retire_spare_personal_company(user.id, company.id, db)


async def remove_company_member(
    company: ShowCompany,
    user_id: UUID,
    db: AsyncSession,
    caller_user_id: UUID | None = None,
) -> None:
    """Take an account out of a company, in the caller's transaction. Pass
    `caller_user_id` from the My Organizations Staff door, which may not empty the
    company. Nobody who creates shows is left in no company (migration 143)."""
    member = next((m for m in company.members if m.user_id == user_id), None)
    if member is None:
        raise HTTPException(404, "That account is not in this organization.")
    refusal = member_removal_refusal(
        company_name=company.name,
        owner_user_id=company.owner_user_id,
        target_user_id=user_id,
        target_name=member.user.full_name if member.user else "This account",
        member_ids={m.user_id for m in company.members},
        caller_user_id=caller_user_id,
    )
    if refusal:
        raise HTTPException(409, refusal)
    removed = member.user
    company.members.remove(member)
    await db.flush()
    await release_company_shows(company.id, user_id, db)
    if removed is not None and removed.role in SHOW_OFFICE_ROLES:
        await place_in_company(removed, db)


async def release_company_shows(company_id: UUID, user_id: UUID, db: AsyncSession) -> None:
    """Take somebody who has left a company off every show it runs.

    The company is what put them on those shows (migration 156), so leaving it
    takes them off -- including through a per-show row, which a show created
    before the column, or one they were also assigned to by hand, may carry.
    Left in place, that row would keep somebody the company has let go working
    its shows, with nothing on the company's screens to say so. A show of some
    other company, or of none, is not this company's to clear."""
    shows = select(Show.id).where(Show.company_id == company_id)
    for table in (ShowManager, ShowSecretary):
        await db.execute(
            delete(table).where(table.user_id == user_id, table.show_id.in_(shows))
        )


async def pin_company_shows(company: ShowCompany, db: AsyncSession) -> None:
    """Before a company is deleted, give its staff a per-show row on each of
    its shows. The show loses its company (`ON DELETE SET NULL`), which would
    otherwise lose every one of them a show they were working the moment an
    admin tidied the company list -- a company closing is not its people
    leaving its shows."""
    show_ids = (
        await db.execute(select(Show.id).where(Show.company_id == company.id))
    ).scalars().all()
    if not show_ids:
        return
    staff = (
        await db.execute(
            select(User.id, User.role)
            .join(ShowCompanyMember, ShowCompanyMember.user_id == User.id)
            .where(ShowCompanyMember.company_id == company.id, User.role.in_(tuple(SHOW_OFFICE_ROLES)))
        )
    ).all()
    for table, role in ((ShowManager, "SHOW_MANAGER"), (ShowSecretary, "SHOW_SECRETARY")):
        people = [uid for uid, r in staff if r == role]
        if not people:
            continue
        existing = set(
            (
                await db.execute(
                    select(table.show_id, table.user_id).where(
                        table.show_id.in_(show_ids), table.user_id.in_(people)
                    )
                )
            ).all()
        )
        for show_id in show_ids:
            for uid in people:
                if (show_id, uid) not in existing:
                    db.add(table(show_id=show_id, user_id=uid))
    await db.flush()


def default_show_company(companies: Sequence[tuple[UUID, UUID | None]]) -> UUID | None:
    """Which company a new show runs under, from the creator's companies as
    `(id, owner_user_id)` pairs -- or None, and Step 1 asks.

    * **Their only company** -- nearly everybody, since an independent has their
      own (migration 143) and joining a club retires it.
    * **Their one organization**, when they also kept a company of their own
      (it had a feature on, or somebody else in it): the club is who they work
      for, and their own company is the fallback that made sure they had one.
    * **Otherwise nothing.** A freelance secretary working for two clubs could
      be setting up either one's show, and guessing hands it to the wrong
      club's staff.
    """
    if len(companies) == 1:
        return companies[0][0]
    organizations = [cid for cid, owner in companies if owner is None]
    if len(organizations) == 1:
        return organizations[0]
    return None


def vouch_for_member(company: ShowCompany, user: User, voucher_id: UUID) -> bool:
    """A company member asks for somebody to be added (migration 149).

    **Never a membership.** Membership carries the company's paid features, so
    the company's own say-so is a request a GaitDesk admin approves -- adding
    them on the company's page, which clears it like any join request. Somebody
    who already asked at sign-up has that request vouched for rather than a
    second one made. Returns whether anything changed: a colleague vouching
    again for somebody already vouched for is not news to anybody.

    The company must be loaded with its members and join requests.
    """
    if any(m.user_id == user.id for m in company.members):
        raise HTTPException(409, f"{user.full_name} is already in {company.name}.")
    request = next((r for r in company.join_requests if r.user_id == user.id), None)
    if request is not None and request.vouched_by_user_id is not None:
        return False
    now = datetime.now(timezone.utc)
    if request is None:
        company.join_requests.append(
            ShowCompanyJoinRequest(
                company_id=company.id,
                user_id=user.id,
                source="company",
                vouched_by_user_id=voucher_id,
                vouched_at=now,
                created_at=now,
            )
        )
    else:
        request.vouched_by_user_id = voucher_id
        request.vouched_at = now
    return True


def staff_request_email(
    *,
    company_id: UUID,
    company_name: str,
    voucher_name: str,
    voucher_email: str,
    person_name: str,
    person_email: str,
    person_role: str,
    asked_at_signup: bool,
    features: Sequence[str],
) -> tuple[str, str]:
    """What GaitDesk's admins are sent when a company asks to add somebody.
    Best-effort, like the upgrade email: the request on the company's page is
    the notification, and the count on the admin home points at it."""
    role = _ROLE_LABEL.get(person_role, person_role)
    subject = f"{company_name} asked to add {person_name}"
    how = (
        f"{person_name} asked to join when they signed up, and {voucher_name} ({voucher_email}) "
        f"approved it for {company_name}."
        if asked_at_signup
        else f"{voucher_name} ({voucher_email}) asked to add {person_name} to {company_name}."
    )
    gets = (
        f"Members get the organization's paid features: {', '.join(features)}."
        if features
        else "The organization has no paid features switched on yet."
    )
    body = (
        f"{how}\n\n"
        f"{person_name}: {person_email}, {role}.\n{gets}\n\n"
        "Add them or decline on the organization's page:\n"
        f"{public_app_url()}/admin/companies/{company_id}\n"
    )
    return subject, body


def decline_join_request(company: ShowCompany, user_id: UUID) -> None:
    """Turn down somebody who asked to join at sign-up. They keep the company of
    their own that sign-up gave them."""
    request = next((r for r in company.join_requests if r.user_id == user_id), None)
    if request is None:
        raise HTTPException(404, "That account has not asked to join this organization.")
    company.join_requests.remove(request)


async def sync_personal_company_name(user: User, old_full_name: str, db: AsyncSession) -> None:
    """Carry a rename through to the person's own company -- **only while it
    still carries their old name**. A company somebody has renamed (to the
    business they have since set up) is left as they named it.

    `old_full_name` is taken from the caller, captured before the account was
    edited: any query autoflushes the rename, and the listener in `models.py`
    rewrites `user.full_name` on that flush, so by the time this runs the
    account no longer remembers what it was called."""
    own = (
        await db.execute(select(ShowCompany).where(ShowCompany.owner_user_id == user.id))
    ).scalar_one_or_none()
    if own is not None and own.name == old_full_name:
        own.name = personal_company_name(user.first_name, user.last_name) or own.name


async def company_features_for_user(db: AsyncSession, user_id: UUID) -> set[str]:
    """Every feature any company this account belongs to has -- through its
    plan or through an add-on switch."""
    company_ids = (
        await db.execute(select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == user_id))
    ).scalars().all()
    if not company_ids:
        return set()
    return combined_features((await effective_plans(db, company_ids)).values())


def utc_today() -> date:
    return datetime.now(timezone.utc).date()


async def effective_plans(db: AsyncSession, company_ids: Iterable[UUID], on: date | None = None) -> dict[UUID, str]:
    """Each company's plan on a day (today by default): Pro+ while a paid year
    covers it, Free while its Pro+ renewal is unpaid, else
    `show_companies.plan` -- `effective_plan`, for many companies at once."""
    return {cid: plan for cid, (plan, _lapse) in (await plan_states(db, company_ids, on)).items()}


async def plans_as_read(db: AsyncSession, company_ids: Iterable[UUID]) -> dict[UUID, SimpleNamespace]:
    """What each company's plan is worked out from, in the shape of a `ShowCompany` with its
    Pro+ years and grants loaded. Columns alone: reading the row itself again would
    refresh one the request is changing (docs/design/conventions.md)."""
    ids = list(company_ids)
    if not ids:
        return {}
    named = select(ShowCompany.id, ShowCompany.name, ShowCompany.plan, ShowCompany.renews_pro_plus)
    read = {
        row.id: SimpleNamespace(
            name=row.name, plan=row.plan, renews_pro_plus=row.renews_pro_plus, subscriptions=[], grants=[]
        )
        for row in (await db.execute(named.where(ShowCompany.id.in_(ids)))).all()
    }
    years = select(
        ShowCompanySubscription.company_id, ShowCompanySubscription.starts_on, ShowCompanySubscription.ends_on
    )
    for year in (await db.execute(years.where(ShowCompanySubscription.company_id.in_(ids)))).all():
        read[year.company_id].subscriptions.append(year)
    given = select(
        ShowCompanyGrant.company_id,
        ShowCompanyGrant.plan,
        ShowCompanyGrant.kind,
        ShowCompanyGrant.starts_on,
        ShowCompanyGrant.ends_on,
    )
    for grant in (await db.execute(given.where(ShowCompanyGrant.company_id.in_(ids)))).all():
        read[grant.company_id].grants.append(grant)
    return read


async def plan_states(
    db: AsyncSession, company_ids: Iterable[UUID], on: date | None = None
) -> dict[UUID, tuple[str, date | None]]:
    """Each company's effective plan on a day, with the day its Pro+ renewal
    lapsed (`pro_plus_lapse`) or None."""
    on = on or utc_today()
    return {
        cid: (loaded_effective_plan(company, on), loaded_pro_plus_lapse(company, on))
        for cid, company in (await plans_as_read(db, company_ids)).items()
    }


def combined_features(plans: Iterable[str | None]) -> set[str]:
    """What some companies have between them: every one of their plans'
    features. A plan is the only way to a feature (migration 170)."""
    features: set[str] = set()
    for plan in plans:
        features |= plan_features(plan)
    return features


def company_features(company: ShowCompany, on: date | None = None) -> set[str]:
    """What one loaded company has: its plan's features, today's plan being Pro+
    while a paid year covers it. `company.subscriptions` must be loaded."""
    return combined_features([loaded_effective_plan(company, on)])


def loaded_effective_plan(company: ShowCompany, on: date | None = None) -> str:
    """`effective_plan` for a company loaded with its subscriptions."""
    return effective_plan(
        company.plan, company.subscriptions, on or utc_today(), company.renews_pro_plus, company.grants
    )


def loaded_pro_plus_lapse(company: ShowCompany, on: date | None = None) -> date | None:
    """`pro_plus_lapse` for a company loaded with its subscriptions."""
    return pro_plus_lapse(company.renews_pro_plus, company.subscriptions, on or utc_today(), company.grants)


# What a company is called while its Pro+ renewal is unpaid: on no plan, and
# not "Free", which it never chose.
LAPSED_LABEL = "GaitDesk Pro+ (renewal unpaid)"


def effective_label(effective: str, lapse: date | None, grant=None, plan: str | None = None) -> str:
    """`grant` is the comp, trial or upgrade covering today, if any, and `plan`
    the company's own. The label mentions it only when it is what put the
    company on today's plan (`lifting_grant`): a paid Pro+ year beats it, and an
    upgrade on Free or on Pro changes nothing."""
    if lapse is not None:
        return LAPSED_LABEL
    if grant is not None and grant.kind == UPGRADE:
        grant = lifting_grant(plan, effective, grant)
    if grant is not None and effective == grant.plan:
        return f"{plan_label(effective)} ({GRANT_KINDS[grant.kind]})"
    return plan_label(effective)


def online_payments_on(show: Show, company: ShowCompany) -> bool:
    """Whether a show takes payments online, as far as anybody's choice goes
    (migration 222): the show's own answer, else its company's switch. Whether
    it *can* -- a finished Stripe account, a plan that includes it -- is asked
    beside this."""
    if show.online_payments is not None:
        return bool(show.online_payments)
    return bool(company.accepts_online_payments)


def online_payments_answer(choice: str) -> bool | None:
    """`shows.online_payments` for what Basics & Staff and New Show ask: follow the
    organization, or take no cards at this show (the owner, 2026-12-30)."""
    return False if choice == "off" else None


def show_cannot_take_payments(company, features) -> str | None:
    """Why a show can take nothing online whatever its setup answers, in words
    for its office, or None. The exhibitor's side is `routers.payments.unavailable_reason`."""
    # Imported here: only this asks it.
    from stripe_gateway import configured

    if not configured():
        return "Online payment isn't available on GaitDesk yet."
    if company is None:
        return "Choose the organization that runs this show first. Payments go to its Stripe account."
    if ONLINE_PAYMENTS not in features:
        return f"Taking exhibitors' payments online is part of GaitDesk Pro, which {company.name} is not on."
    if not company.stripe_account_id or not company.stripe_charges_enabled:
        return f"{company.name} has not finished connecting a Stripe account."
    return None


async def secretaries_of(db: AsyncSession, company_ids: list[UUID]) -> dict[UUID, list[User]]:
    """The show secretaries on several companies' staff, by company id: they work every
    show it runs (migration 156), and New Show lists them."""
    people: dict[UUID, list[User]] = {}
    if company_ids:
        rows = await db.execute(
            select(ShowCompanyMember.company_id, User)
            .join(User, User.id == ShowCompanyMember.user_id)
            .where(ShowCompanyMember.company_id.in_(company_ids), User.role == "SHOW_SECRETARY")
            .order_by(User.last_name, User.first_name)
        )
        for company_id, user in rows:
            people.setdefault(company_id, []).append(user)
    return people


async def show_company_ids(db: AsyncSession, show_id: UUID) -> list[UUID]:
    """The companies whose plan a show is on.

    The show's own company (migration 156). A show from before then, which its
    office has not given a company yet, is run by its managers, so it is on
    whatever their companies are on -- the same people who had every screen of
    it before plans existed, which is what grandfathering promised them.
    """
    company_id = (await db.execute(select(Show.company_id).where(Show.id == show_id))).scalar_one_or_none()
    if company_id is not None:
        return [company_id]
    rows = await db.execute(
        select(ShowCompanyMember.company_id)
        .join(ShowManager, ShowManager.user_id == ShowCompanyMember.user_id)
        .where(ShowManager.show_id == show_id)
        .distinct()
    )
    return list(rows.scalars().all())


async def show_features(db: AsyncSession, show_id: UUID) -> set[str]:
    """Every feature a show's company has, through its plan or an add-on."""
    company_ids = await show_company_ids(db, show_id)
    if not company_ids:
        return set()
    return combined_features((await effective_plans(db, company_ids)).values())


async def enabled_features(db: AsyncSession, user_id: UUID, role: str) -> set[str]:
    """The features this caller has. An ADMIN never needs the query."""
    if role in ALL_FEATURE_ROLES:
        return set(FEATURES)
    return features_for(role, await company_features_for_user(db, user_id))


async def companies_for_user(db: AsyncSession, user_id: UUID) -> list[ShowCompany]:
    """The companies this account works for, by name."""
    rows = await db.execute(
        select(ShowCompany)
        .join(ShowCompanyMember, ShowCompanyMember.company_id == ShowCompany.id)
        .where(ShowCompanyMember.user_id == user_id)
        .order_by(ShowCompany.name)
    )
    return list(rows.scalars().all())


def resolve_upgrade_company(role: str, requested: UUID | None, member_of: Sequence[UUID]) -> UUID:
    """Which company an upgrade request is for.

    Only a company the caller works for: asking on behalf of somebody else's
    club would put a request in front of GaitDesk that the club never made.
    Somebody in exactly one company -- nearly everybody, since an independent
    has their own (migration 143) -- need not say which.
    """
    if role in ALL_FEATURE_ROLES:
        raise HTTPException(409, "GaitDesk admins already have every feature.")
    if not member_of:
        raise HTTPException(
            409,
            "Your account isn't in a show management organization yet, so there is nothing to upgrade. "
            "Ask GaitDesk to set your show management organization up.",
        )
    if requested is None:
        if len(member_of) == 1:
            return member_of[0]
        raise HTTPException(422, "You work for more than one show management organization. Choose which one the upgrade is for.")
    if requested not in member_of:
        raise HTTPException(403, "You can only ask for an upgrade for a show management organization you work for.")
    return requested


_ROLE_LABEL = {"SHOW_MANAGER": "Show Manager", "SHOW_SECRETARY": "Show Secretary"}


def upgrade_request_email(
    *,
    feature: str,
    company_id: UUID,
    company_name: str,
    personal: bool,
    requester_name: str,
    requester_email: str,
    requester_role: str,
    prices: PriceBook,
) -> tuple[str, str]:
    """The subject and body GaitDesk's admins are sent when a company asks.

    An independent's company is named after them, so "Jane Smith asked for Pro
    for Jane Smith" would say nothing -- it names what they are instead."""
    whom = "their own account (an independent -- no club or firm)" if personal else company_name
    role = _ROLE_LABEL.get(requester_role, requester_role)
    if feature == PRO_PLUS:
        pro_plus = PLANS[PRO_PLUS]
        return (
            f"{requester_name if personal else company_name} asked for {pro_plus.label}",
            f"{requester_name} ({requester_email}, {role}) asked for {pro_plus.label} for {whom}: "
            f"a year of unlimited shows and exhibitors for {_dollars(prices.annual(utc_today()))}.\n\n"
            "Arrange the payment with them, then start the year at Manage Subscriptions -- that "
            "answers the request:\n"
            f"{public_app_url()}/admin/subscriptions?company={company_id}\n",
        )
    entry = FEATURES[feature]
    subject = f"{requester_name if personal else company_name} asked for {entry.plan}"
    body = (
        f"{requester_name} ({requester_email}, {role}) asked for {entry.plan} for {whom}, "
        f"to use: {entry.label}.\n\n"
        f"The organization can choose {entry.plan} itself on My Organizations. To move it yourself, use Manage "
        "Subscriptions -- that answers the request:\n"
        f"{public_app_url()}/admin/subscriptions?company={company_id}\n"
    )
    return subject, body


async def load_upgrade_request(db: AsyncSession, company_id: UUID, feature: str) -> ShowCompanyUpgradeRequest | None:
    """A company's request for a feature, with the company and the requester
    loaded -- refreshed, since the write path has the row in the identity map
    and would otherwise keep its unloaded relationships (see CLAUDE.md)."""
    return (
        await db.execute(
            select(ShowCompanyUpgradeRequest)
            .where(
                ShowCompanyUpgradeRequest.company_id == company_id,
                ShowCompanyUpgradeRequest.feature == feature,
            )
            .options(
                selectinload(ShowCompanyUpgradeRequest.company),
                selectinload(ShowCompanyUpgradeRequest.requested_by),
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def request_upgrade(
    db: AsyncSession, user_id: UUID, role: str, feature: str, company_id: UUID | None
) -> tuple[UUID, bool]:
    """Record that a company wants `feature`, in the caller's transaction.

    Returns the company and whether this call made the request -- False when
    one was already standing, so nobody is emailed twice. Refuses a feature the
    company already has: the caller's page is stale, and a request for
    something that is on would sit on the admin's list with nothing to do.
    """
    if feature not in REQUESTABLE:
        raise HTTPException(404, "No such feature")
    member_of = [c.id for c in await companies_for_user(db, user_id)]
    target = resolve_upgrade_company(role, company_id, member_of)

    company = await db.get(ShowCompany, target)
    current = (await effective_plans(db, [target]))[target]
    if feature == PRO_PLUS:
        # Pro+ is asked for, never pressed on: a GaitDesk admin starts the
        # year (migrations 169, 171).
        if current == PRO_PLUS:
            raise HTTPException(409, f"{company.name} is already on {PLANS[PRO_PLUS].label}.")
    else:
        if feature in plan_features(current):
            raise HTTPException(
                409, f"{company.name} already has {FEATURES[feature].label}. Reload the page to use it."
            )

    try:
        # A savepoint, so a request the company already made -- a colleague's
        # earlier press, or two in the same second -- is found rather than
        # doubled, without costing the caller's transaction.
        async with db.begin_nested():
            db.add(ShowCompanyUpgradeRequest(company_id=target, feature=feature, requested_by_user_id=user_id))
            await db.flush()
    except IntegrityError:
        return target, False
    return target, True


async def admin_emails(db: AsyncSession) -> list[str]:
    """Where mail for GaitDesk's admins goes -- an upgrade request, a join
    request, a contact-form message: the address of every ADMIN account that is
    not locked (`users.is_approved` is the account lock), each once.

    A locked admin is left out on purpose: locking is how an account is shut
    off, and a shut-off account should stop receiving customers' messages too.
    """
    rows = await db.execute(select(User.email).where(User.role == "ADMIN", User.is_approved.is_(True)))
    return unique_addresses(rows.scalars().all())


def unique_addresses(addresses: Iterable[str | None]) -> list[str]:
    """Each address once, blanks dropped, first spelling kept -- two spellings
    of one mailbox are one recipient, not two copies of the same email."""
    seen: set[str] = set()
    out: list[str] = []
    for address in addresses:
        cleaned = (address or "").strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            out.append(cleaned)
    return out


# How long a failed send waits before its one retry. Long enough for a
# per-second rate limit (Resend's is counted per second) to have moved on.
ADMIN_EMAIL_RETRY_SECONDS = 2.0


async def email_admins(
    recipients: Sequence[str], subject: str, body: str, reply_to: str | None = None
) -> dict[str, bool | None]:
    """Send each admin their own copy, one after another, and retry a failed
    send once.

    Best-effort, and run after the response: `send_email` never raises, and
    nothing about the request depends on whether it arrived. But every admin
    is meant to get it, so two things are guarded against:

    - **A burst.** These went out all at once, and Resend refuses a team's
      sends past its per-second limit -- so the more admins there were, the
      likelier the last few were refused. One at a time keeps the rate down.
    - **One refusal.** A send that fails (`False`: attempted, refused) is tried
      once more after a pause. `None` -- no SMTP configured -- is not retried;
      there is nothing to retry against.

    Returns each address's outcome, and logs a line saying how many admins were
    reached, so a missed admin shows up in the service's logs by address.
    """
    results: dict[str, bool | None] = {}
    for to in unique_addresses(recipients):
        sent = await send_email(to, subject, body, reply_to)
        if sent is False:
            await asyncio.sleep(ADMIN_EMAIL_RETRY_SECONDS)
            sent = await send_email(to, subject, body, reply_to)
        results[to] = sent

    failed = [to for to, sent in results.items() if sent is False]
    if failed:
        logger.warning(
            "Admin email %r reached %d of %d admins; not delivered to %s",
            subject, len(results) - len(failed), len(results), ", ".join(failed),
        )
    elif any(sent for sent in results.values()):
        logger.info("Admin email %r sent to all %d admins", subject, len(results))
    return results


def feature_not_enabled_message(feature: str, whose: str = "your show management organization") -> str:
    entry = FEATURES[feature]
    return FEATURE_NOT_ENABLED.format(label=entry.label, plan=entry.plan, whose=whose)


def require_feature(feature: str):
    """A dependency refusing a caller none of whose companies has paid for `feature`.

    Not enough by itself where it is known which company the feature is used
    for: one of the caller's others having it is no answer there. Ask that
    company (`show_setup_company_for`'s `feature`, `require_show_feature`).

    Raises at import time on an unregistered key, so a typo in a gate is a
    failed startup rather than an endpoint nobody can ever reach.
    """
    if feature not in FEATURES:
        raise ValueError(f"Unknown feature: {feature}")

    async def dependency(
        x_user_id: str = Header(...),
        x_user_role: str = Header(...),
        db: AsyncSession = Depends(get_db),
    ) -> None:
        if feature not in await enabled_features(db, safe_uuid(x_user_id), x_user_role):
            raise HTTPException(403, feature_not_enabled_message(feature))

    return dependency


SHOW_FEATURE_NOT_ENABLED = (
    "{label} needs the {plan} subscription, and this show's organization isn't on it yet. "
    "Its office can choose GaitDesk Pro on My Organizations -- nothing is charged until after the show."
)


def show_feature_not_enabled_message(feature: str) -> str:
    entry = FEATURES[feature]
    return SHOW_FEATURE_NOT_ENABLED.format(label=entry.label, plan=entry.plan)


def require_show_feature(feature: str):
    """A dependency refusing a caller at a show whose company has not paid for
    `feature` -- for a feature used at a show and billed for that show. Reads
    the `show_id` path parameter, so it only goes on a route under a show; who
    may open the show at all is still the route's own `_assert_show_access`.

    An ADMIN passes without a lookup, as everywhere.
    """
    if feature not in FEATURES:
        raise ValueError(f"Unknown feature: {feature}")

    async def dependency(
        show_id: UUID,
        x_user_role: str = Header(...),
        db: AsyncSession = Depends(get_db),
    ) -> None:
        if x_user_role in ALL_FEATURE_ROLES:
            return
        if feature not in await show_features(db, show_id):
            raise HTTPException(403, show_feature_not_enabled_message(feature))

    return dependency


# ── A show frozen by an unpaid Pro+ renewal (migration 175) ─────────────────────


FROZEN_SHOW = (
    "{name}'s GaitDesk Pro+ year ended on {ended}, so this show is frozen until the organization renews "
    "Pro+ or chooses GaitDesk Pro on My Organizations. Its entries and results are kept, but nobody can "
    "sign up or enter a class until then."
)


# What a show made on Pro is, at an organization that isn't on Pro any more: a draft (the
# owner, 2026-12-30: "They have to either renew at Pro (or Pro+) or lose the show"), and
# one published that hadn't started by the day Pro ended ("lock them", the same day).
DRAFT_NEEDS_PRO = (
    "{show} was set up on GaitDesk Pro, and {name} is on {plan} now. A draft set up on Pro can't be kept "
    "without it. Choose GaitDesk Pro or Pro+ on My Organizations to go on with it, or delete it."
)
PUBLISHED_NEEDS_PRO = (
    "{show} was set up on GaitDesk Pro, and {name} is on {plan} now. Its Pro ended on {ended}, before the show "
    "started, so the show is locked. Choose GaitDesk Pro or Pro+ on My Organizations to go on with it. Its "
    "entries are kept, but nobody can sign up or enter a class until you do."
)


def shows_made_on_pro():
    """The shows made on Pro that aren't over. Which of them an organization can't keep
    without it, `waits_for_pro` says. A testing-only show is GaitDesk's."""
    return select(Show).where(Show.status.in_(("DRAFT", "PUBLISHED", "ACTIVE")), Show.made_on_pro, ~Show.is_testing)


def waits_for_pro(status: str, start_date: date, last_day: date | None) -> bool:
    """Whether a show made on Pro can't go on past Pro's last day without it: a draft, and
    one published that starts after that day. By its first day and not by its status, so
    that publishing it the day before keeps nothing. One that has started runs on."""
    if status == "DRAFT":
        return True
    return status in ("PUBLISHED", "ACTIVE") and last_day is not None and start_date > last_day


def locked_without_pro(company, status: str, start_date: date, today: date) -> bool:
    """Whether a show made on Pro is locked at this organization today. `company` needs its
    Pro+ years and grants (`plans_as_read`)."""
    # With its Pro+ renewal unpaid it hasn't moved to another plan: `frozen_since`.
    if includes_pro(loaded_effective_plan(company, today)) or loaded_pro_plus_lapse(company, today) is not None:
        return False
    return waits_for_pro(status, start_date, pro_ended_on(company, today))


async def show_needs_pro(db: AsyncSession, show_id: UUID) -> str | None:
    """Why this show is locked until its organization is on Pro again, or None. A draft is
    deleted by its office, or by the organization choosing Basic (`plan_moves.py`), and
    never by a date passing. A published one has exhibitors' entries, and is not deleted."""
    asked = shows_made_on_pro().where(Show.id == show_id, Show.company_id.is_not(None))
    asked = asked.with_only_columns(Show.name, Show.status, Show.start_date, Show.company_id)
    show = (await db.execute(asked)).first()
    if show is None:
        return None
    company = (await plans_as_read(db, [show.company_id]))[show.company_id]
    today = utc_today()
    if not locked_without_pro(company, show.status, show.start_date, today):
        return None
    said = dict(show=show.name, name=company.name, plan=plan_label(loaded_effective_plan(company, today)))
    if show.status == "DRAFT":
        return DRAFT_NEEDS_PRO.format(**said)
    return PUBLISHED_NEEDS_PRO.format(**said, ended=_day(pro_ended_on(company, today)))


async def signup_paused(db: AsyncSession, shows: Iterable[Show]) -> set[UUID]:
    """Which of these take no sign-up and no new entry because their office can't work them
    (`show_freeze`): one locked until its organization is on Pro again (the owner,
    2026-12-30: "block sign ups on locked shows"), and one frozen by an unpaid Pro+ renewal,
    until it is renewed or a GaitDesk admin extends the year (2026-12-31). What somebody
    already has there is still theirs to cancel or scratch."""
    asked = [s for s in shows if s.status in ("PUBLISHED", "ACTIVE") and s.company_id]
    if not asked:
        return set()
    waiting = {s.id for s in asked if s.made_on_pro and not s.is_testing}
    # Read for every list of shows, so only the organizations that could be short of a plan
    # cost more than this.
    could_be = ShowCompany.renews_pro_plus.is_(True)
    if waiting:
        could_be |= ShowCompany.plan != PRO
    short = select(ShowCompany.id).where(ShowCompany.id.in_({s.company_id for s in asked}), could_be)
    companies = await plans_as_read(db, (await db.execute(short)).scalars().all())
    today = utc_today()

    def closed(show) -> bool:
        company = companies.get(show.company_id)
        if company is None:
            return False
        if frozen_since(company.renews_pro_plus, company.subscriptions, show.end_date, today, company.grants):
            return True
        return show.id in waiting and locked_without_pro(company, show.status, show.start_date, today)

    return {s.id for s in asked if closed(s)}


async def show_freeze(db: AsyncSession, show_id: UUID) -> str | None:
    """Why the office, the gate and the scribes can't work this show, or None.

    Frozen while its company's Pro+ renewal is unpaid, if the show had not
    finished when the year ran out (`frozen_since`), and while it was made on Pro
    and waits for it at a company that isn't on it (`show_needs_pro`). Only a show's own
    company counts: a show from before migration 156 with none is never
    frozen. The caller exempts an ADMIN."""
    row = (
        await db.execute(
            select(
                Show.end_date,
                Show.made_on_pro,
                ShowCompany.id,
                ShowCompany.name,
                ShowCompany.plan,
                ShowCompany.renews_pro_plus,
            )
            .join(ShowCompany, ShowCompany.id == Show.company_id)
            .where(Show.id == show_id)
        )
    ).first()
    if row is None:
        return None
    if not row.renews_pro_plus:
        # Asked on every office request, so the ordinary answers read nothing more.
        if not row.made_on_pro or includes_pro(row.plan):
            return None
        return await show_needs_pro(db, show_id)
    terms = (
        await db.execute(
            select(ShowCompanySubscription.starts_on, ShowCompanySubscription.ends_on).where(
                ShowCompanySubscription.company_id == row.id
            )
        )
    ).all()
    grants = (
        await db.execute(
            select(ShowCompanyGrant.kind, ShowCompanyGrant.starts_on, ShowCompanyGrant.ends_on).where(
                ShowCompanyGrant.company_id == row.id
            )
        )
    ).all()
    since = frozen_since(True, terms, row.end_date, utc_today(), grants)
    if since is None:
        return await show_needs_pro(db, show_id)
    return FROZEN_SHOW.format(name=row.name, ended=_day(since - timedelta(days=1)))


async def refuse_frozen_show(
    show_id: UUID,
    x_user_role: str | None = Header(None),
    db: AsyncSession = Depends(get_db),
) -> None:
    """A dependency refusing (403) work on a frozen show (`show_freeze`), for a
    route under a show whose own access check is a role, not the show office
    (`_assert_show_access` asks itself). An ADMIN passes."""
    if x_user_role in ALL_FEATURE_ROLES:
        return
    message = await show_freeze(db, show_id)
    if message:
        raise HTTPException(403, message)


# ── Choosing a plan, Pro+ years, and setting up a show (migration 169) ─────────


def _dollars(cents: int) -> str:
    return f"${cents / 100:,.0f}" if cents % 100 == 0 else f"${cents / 100:,.2f}"


def set_company_plan(company: ShowCompany, plan: str, changed_by: UUID | None, db: AsyncSession) -> bool:
    """Move a company onto a per-exhibitor plan (or Free), in the caller's
    transaction, and log it -- the log is what a show is priced from
    (`show_billing_plan`). Answers every upgrade request for a feature the
    company now has. Returns False when it was already on that plan.

    **It also stops Pro+ renewing** (migration 175): picking Basic or Pro is
    how a company on Pro+ chooses what follows its year, and how one whose
    renewal is unpaid unfreezes without paying it. So the plan it is already
    on is still a change while Pro+ renews, and is logged as one: the log is
    the company's choice, Pro+ included.

    `company.upgrade_requests` and `company.subscriptions` must be loaded."""
    if plan not in COLUMN_PLANS:
        raise HTTPException(422, "Choose GaitDesk Free, Basic or Pro.")
    if company.plan == plan and not company.renews_pro_plus:
        return False
    company.renews_pro_plus = False
    company.plan = plan
    _log_plan(company, plan, changed_by, db)
    now_has = plan_features(effective_plan(plan, company.subscriptions, utc_today(), grants=company.grants))
    for request in [r for r in company.upgrade_requests if r.feature in now_has]:
        company.upgrade_requests.remove(request)
    return True


def grant_plan(
    company: ShowCompany,
    *,
    plan: str,
    kind: str,
    starts_on: date,
    ends_on: date | None,
    note: str | None,
    granted_by: UUID | None,
) -> ShowCompanyGrant:
    """Give a company Basic or Pro for free, in the caller's transaction
    (migration 179): a comp, which may run with no end, or a trial, which has one.
    `company.plan` is untouched and the plan log gets no row: a grant is not the
    company's choice, and what it chose is what follows the grant. It may start
    in the past, so a show already run can be comped; an invoice already issued
    keeps its lines. Answers the upgrade requests it satisfies, as moving a
    company onto the plan does. `company.upgrade_requests` must be loaded.

    **An upgrade** (migration 188) is to Pro, and the company goes on paying
    for its own plan; on Free it waits for the company to choose Basic, so it
    answers no request there."""
    if plan not in GRANTABLE_PLANS:
        raise HTTPException(422, "A comp or trial is on GaitDesk Basic or Pro.")
    if kind not in GRANT_KINDS:
        raise HTTPException(422, "Choose a comp, a trial or an upgrade.")
    if kind == UPGRADE and plan not in UPGRADE_PLANS:
        raise HTTPException(422, "An upgrade is to GaitDesk Pro.")
    if kind == "trial" and ends_on is None:
        raise HTTPException(422, "A trial needs an end date.")
    if ends_on is not None and ends_on < starts_on:
        raise HTTPException(422, "It can't end before it starts.")
    today = utc_today()
    chosen = PLANS.get(company.plan) or PLANS[FREE]
    # It would change nothing (`effective_plan`). One that is over covers shows already
    # run, which may have been on a lower plan.
    if chosen.rank > PLANS[plan].rank and not company.renews_pro_plus and (ends_on is None or ends_on >= today):
        raise HTTPException(
            409,
            f"{company.name} is on {chosen.label}, so {plan_label(plan)} would change nothing. "
            f"Give it {chosen.label} instead.",
        )
    for other in company.grants:
        if (ends_on is None or other.starts_on <= ends_on) and (other.ends_on is None or starts_on <= other.ends_on):
            raise HTTPException(
                409,
                f"{company.name} already has a {grant_name(other.kind, other.plan)} over those dates. End it first.",
            )
    grant = ShowCompanyGrant(
        company_id=company.id,
        plan=plan,
        kind=kind,
        starts_on=starts_on,
        ends_on=ends_on,
        note=(note or "").strip() or None,
        granted_by_user_id=granted_by,
    )
    company.grants.append(grant)
    lifts = kind != UPGRADE or upgrade_lifts(company.plan, grant)
    if lifts and starts_on <= today and (ends_on is None or today <= ends_on):
        for request in [r for r in company.upgrade_requests if r.feature in plan_features(plan)]:
            company.upgrade_requests.remove(request)
    return grant


def end_grant(company: ShowCompany, grant: ShowCompanyGrant, today: date) -> None:
    """End a comp or trial now: its last day was yesterday. One that had not
    started, or started today, covered nothing, so it goes altogether. Shows
    that started while it ran stay covered."""
    if grant.starts_on >= today:
        company.grants.remove(grant)
    elif grant.ends_on is None or grant.ends_on >= today:
        grant.ends_on = today - timedelta(days=1)


def _shows_not_kept(follows: str | None, shows: Sequence[str] = ()) -> str:
    """What the end of Pro does to the shows made on it, where Pro isn't what follows:
    `show_needs_pro`. `shows` are the ones there are, by name. Nothing on Pro."""
    if includes_pro(follows):
        return ""
    said = (
        f"\n\nA show set up on GaitDesk Pro that hasn't started by then can't be kept on {plan_label(follows)}, "
        "published or not. Choose GaitDesk Pro or Pro+ on My Organizations to keep it. Until you do it is locked: "
        "your office can't work on it and nobody can sign up for it. You can delete it if it is still a draft."
    )
    return said + "".join([" The ones you have now:"] * bool(shows) + [f"\n  - {name}" for name in shows])


def _nothing_lost(follows: str | None) -> str:
    if includes_pro(follows):
        return "Nothing is lost -- your shows, entries and results stay as they are."
    return "Your other shows, and every entry and result, stay as they are."


def _after_grant(company_name: str, ends_on: date, follows: str, prices: PriceBook) -> str:
    """What happens the day after a grant ends: the company is on the plan it
    chose. A show set up during it and starting later is still billed, and on
    Free that is at Basic's price -- no show is free."""
    after = ends_on + timedelta(days=1)
    if follows in (BASIC, PRO):
        return (
            f"After {_day(ends_on)}, {company_name} goes back to {plan_label(follows)}, and a show that starts "
            f"after then is billed {_dollars(prices.rate(follows, after))} per exhibitor."
        )
    return (
        f"After {_day(ends_on)}, {company_name} goes back to {plan_label(FREE)} and can't set up a new show until "
        f"it chooses GaitDesk Basic or Pro on My Organizations. A show already set up that starts after then is billed "
        f"{_dollars(prices.rate(BASIC, after))} per exhibitor, or the price of the plan you choose."
    )


def upgrade_lifts(follows: str | None, grant) -> bool:
    """Whether an upgrade lifts the plan a company chose -- Basic to Pro -- and
    so whether its ending changes anything (`effective_plan`)."""
    return sets_up_shows(follows) and PLANS[grant.plan].rank > PLANS[follows].rank


def _after_upgrade(company_name: str, grant, prices: PriceBook) -> str:
    """What happens the day after an upgrade ends, for a company it lifts: back to
    what its plan includes. What it pays never changed."""
    after = grant.ends_on + timedelta(days=1)
    label = plan_label(grant.plan)
    return (
        f"After {_day(grant.ends_on)}, {label}'s features turn off and {company_name} has what "
        f"{plan_label(BASIC)} includes, unless you choose {label} on My Organizations, at "
        f"{_dollars(prices.rate(grant.plan, after))} per exhibitor."
    )


def _upgrade_email(company_name: str, grant, follows: str, prices: PriceBook) -> tuple[str, str]:
    """A free upgrade (migration 188): the company has Pro's features and pays for
    its own plan -- or, on Free, will once it chooses Basic."""
    label = plan_label(grant.plan)
    basic = f"{plan_label(BASIC)}'s {_dollars(prices.rate(BASIC, max(grant.starts_on, utc_today())))} per exhibitor"
    lines = [
        f"GaitDesk has upgraded {company_name} to {label} at no extra charge, from {_day(grant.starts_on)}"
        + (f" through {_day(grant.ends_on)}." if grant.ends_on else ", with no end date."),
        "",
    ]
    if follows == BASIC:
        lines.append(
            f"You have everything {label} includes, and your shows are still billed at {basic}, "
            "after each show as usual."
        )
    elif not sets_up_shows(follows):
        lines.append(
            f"It applies once you choose {plan_label(BASIC)} on My Organizations: you'll have everything {label} "
            f"includes, and your shows are billed at {basic}, after each show."
        )
    else:
        lines.append(
            f"{company_name} already pays for {label}, so nothing changes now. If you move to "
            f"{plan_label(BASIC)} while it runs, you keep {label}'s features at {basic}."
        )
    if grant.ends_on and follows == BASIC:
        lines += ["", _after_upgrade(company_name, grant, prices) + _shows_not_kept(follows)]
    lines += ["", "What it includes:"] + [f"  - {line}" for line in PLANS[grant.plan].includes]
    lines += ["", f"Your plan, any time: {public_app_url()}/admin/my-company?tab=subscription"]
    return f"{company_name} is upgraded to {label} at no extra charge", "\n".join(lines) + "\n"


def grant_email(company_name: str, grant: ShowCompanyGrant, follows: str, *, prices: PriceBook) -> tuple[str, str]:
    """What a company's show managers are sent when GaitDesk gives it a plan."""
    if grant.kind == UPGRADE:
        return _upgrade_email(company_name, grant, follows, prices)
    label = plan_label(grant.plan)
    what = GRANT_KINDS[grant.kind]
    lines = [
        f"GaitDesk has given {company_name} {label} as a {what}, from {_day(grant.starts_on)}"
        + (f" through {_day(grant.ends_on)}." if grant.ends_on else ", with no end date."),
        "",
        f"You have everything {label} includes, and there is no per-exhibitor charge for a show that starts "
        "while it runs.",
    ]
    if grant.ends_on:
        kept = _shows_not_kept(follows) if includes_pro(grant.plan) else ""
        lines += ["", _after_grant(company_name, grant.ends_on, follows, prices) + kept]
    lines += ["", "What it includes:"] + [f"  - {line}" for line in PLANS[grant.plan].includes]
    lines += ["", f"Your plan, any time: {public_app_url()}/admin/my-company?tab=subscription"]
    return f"{company_name} has {label} as a {what}", "\n".join(lines) + "\n"


def grant_reminder_email(
    company_name: str, grant, follows: str, *, prices: PriceBook, shows: Sequence[str] = ()
) -> tuple[str, str]:
    """The one reminder a week before a comp, trial or upgrade ends. An upgrade's
    is only sent while it lifts the company's plan (`send_grant_reminders`).
    `shows` are the ones made on Pro that would be locked, by name."""
    label = plan_label(grant.plan)
    what = f"{GRANT_KINDS[grant.kind]} {'to' if grant.kind == UPGRADE else 'of'} {label}"
    after = (
        _after_upgrade(company_name, grant, prices)
        if grant.kind == UPGRADE
        else _after_grant(company_name, grant.ends_on, follows, prices)
    )
    ends_pro = includes_pro(grant.plan)
    body = (
        f"{company_name}'s {what} ends on {_day(grant.ends_on)}.\n\n"
        f"{after}{_shows_not_kept(follows, shows) if ends_pro else ''}\n\n"
        f"{_nothing_lost(follows if ends_pro else PRO)}\n\n"
        f"Your plan, any time: {public_app_url()}/admin/my-company?tab=subscription\n"
    )
    return f"{company_name}'s {what} ends {_day(grant.ends_on)}", body


def keep_pro_plus(company: ShowCompany, changed_by: UUID | None, db: AsyncSession) -> bool:
    """Put a company back on renewing Pro+ during a year it has -- the way back
    after choosing Basic or Pro to follow it. Refused (409) with no year in
    force: a lapsed renewal is paid for, never switched back on, or it would
    freeze the company the moment it was pressed. Returns False when it
    already renews. `company.subscriptions` must be loaded."""
    if covering_subscription(company.subscriptions, utc_today()) is None:
        raise HTTPException(409, "Buy a GaitDesk Pro+ year to go back on Pro+.")
    if company.renews_pro_plus:
        return False
    company.renews_pro_plus = True
    _log_plan(company, PRO_PLUS, changed_by, db)
    return True


def _log_plan(company: ShowCompany, plan: str, changed_by: UUID | None, db: AsyncSession) -> None:
    """One row of the plan log a show is priced from (`show_billing_plan`)."""
    db.add(
        ShowCompanyPlanChange(
            company_id=company.id, plan=plan, changed_at=datetime.now(timezone.utc), changed_by_user_id=changed_by
        )
    )


def company_renamed_email(
    old_name: str,
    new_name: str,
    company_id: UUID,
    renamed_by_name: str,
    renamed_by_email: str,
) -> tuple[str, str]:
    """What GaitDesk's admins are sent when a company renames itself on My
    Organizations. The name has already changed; this is so they know who they
    are billing."""
    body = (
        f"{renamed_by_name} ({renamed_by_email}) renamed {old_name} to {new_name} on My Organizations.\n\n"
        f"See it on Manage Subscriptions: {public_app_url()}/admin/subscriptions?company={company_id}\n"
    )
    return f"{old_name} is now {new_name}", body


def record_pro_plus(
    company: ShowCompany,
    *,
    starts_on: date,
    ends_on: date,
    price_cents: int,
    payment_method: str | None,
    payment_reference: str | None,
    recorded_by: UUID | None,
    db: AsyncSession,
    payment_received_on: date | None = None,
) -> ShowCompanySubscription:
    """Start a Pro+ year, in the caller's transaction. A GaitDesk admin starts
    one by hand -- paid for, owed (`payment_received_on` None, marked paid
    when the money comes) or complimentary (a price of 0) -- and a card
    processor's confirmation would call this the same way, paid. The year is
    in force from `starts_on` regardless: being paid for it is a fact about
    the money, not about what the company may use (migration 171).

    **The company is on Pro+ from now on, and renews it** (migration 175):
    when the year runs out unpaid it is frozen (`pro_plus_lapse`) until it
    pays the renewal or picks Basic or Pro -- it is not dropped onto `plan`,
    which is left as it was; the plan log records Pro+ as its choice. Answers
    every upgrade request the company has, Pro+ included. `company` must be
    loaded with its upgrade requests and subscriptions."""
    if ends_on < starts_on:
        raise HTTPException(422, "The year can't end before it starts.")
    if price_cents < 0:
        raise HTTPException(422, "The price can't be negative.")
    term = ShowCompanySubscription(
        company_id=company.id,
        plan=PRO_PLUS,
        starts_on=starts_on,
        ends_on=ends_on,
        price_cents=price_cents,
        payment_method=(payment_method or "").strip() or None,
        payment_reference=(payment_reference or "").strip() or None,
        # Nothing is owed on a complimentary year, so it is never "unpaid".
        payment_received_on=payment_received_on if price_cents else (payment_received_on or utc_today()),
        recorded_by_user_id=recorded_by,
    )
    company.subscriptions.append(term)
    if not company.renews_pro_plus:
        company.renews_pro_plus = True
        _log_plan(company, PRO_PLUS, recorded_by, db)
    for request in list(company.upgrade_requests):
        if request.feature in REQUESTABLE:
            company.upgrade_requests.remove(request)
    return term


def _last_year(company: ShowCompany, term: ShowCompanySubscription) -> None:
    """Refuses (409) a year another follows: the next one starts the day after it ends."""
    if any(other.starts_on > term.starts_on for other in company.subscriptions if other is not term):
        raise HTTPException(409, "Another Pro+ year follows this one. Extend the last one instead.")


def extended_through(ends_on: date, days: int, today: date) -> date:
    """The last day of a year given this many more days: counted from its last day, or
    from today where that has gone by, so a frozen company gets every one of them."""
    return max(ends_on, today - timedelta(days=1)) + timedelta(days=days)


def extend_pro_plus(company: ShowCompany, term: ShowCompanySubscription, days: int, today: date) -> None:
    """Give a Pro+ year more days at no charge, in the caller's transaction (migration 264;
    the owner, 2026-12-31: "allow the GaitDesk admin to extend their plan by any number of
    days"). It is the same year running longer: a show that starts in it is covered, the next
    year starts the day after, and one that had run out unpaid is no longer lapsed
    (`pro_plus_lapse`), with every day since it ended covered.

    Refused where the company went on to another plan when the year ended: it is on that one,
    and a comp, trial or upgrade is how GaitDesk gives it more."""
    _last_year(company, term)
    if term.ends_on < today and not company.renews_pro_plus:
        raise HTTPException(
            409,
            f"{company.name} moved to {plan_label(company.plan)} when this year ended. "
            "Give it a comp, trial or upgrade instead.",
        )
    if term.extended_from is None:
        term.extended_from = term.ends_on
    term.ends_on = extended_through(term.ends_on, days, today)
    # The email about the extension says when it ends now. Where that is a while off, the
    # reminder goes again a month before.
    soon = term.ends_on <= today + timedelta(days=RENEWAL_NOTICE_DAYS)
    term.renewal_reminder_sent_at = datetime.now(timezone.utc) if soon else None


def take_back_extension(company: ShowCompany, term: ShowCompanySubscription) -> None:
    """A Pro+ year back to its own last day. If that has gone by and the renewal isn't paid,
    the company is frozen again."""
    if term.extended_from is None:
        raise HTTPException(409, "This Pro+ year hasn't been extended.")
    _last_year(company, term)
    term.ends_on, term.extended_from = term.extended_from, None


SHOW_SETUP_LOCKED = (
    "{name} is on GaitDesk Free, which doesn't set up shows. Choose GaitDesk Basic or Pro on "
    "My Organizations to set one up -- nothing is charged until after the show."
)


# What New Show says of an organization on Free, with the plans right beneath it.
# The refusal above has to say where to find them.
SHOW_SETUP_NEEDS_PLAN = "{name} is on GaitDesk Free, which lets you build your team but not set up a show yet."


PRO_PLUS_LAPSED = (
    "{name}'s GaitDesk Pro+ year ended on {ended}. Renew it, or choose GaitDesk Basic or Pro, on "
    "My Organizations to set up a show."
)


def _day(value: date) -> str:
    return f"{value:%B} {value.day}, {value.year}"


def _lapsed_refusal(companies: Iterable[tuple[UUID, UUID | None, str]], lapsed: dict[UUID, date]) -> str | None:
    """`PRO_PLUS_LAPSED` for the first of these companies whose Pro+ renewal
    is unpaid, or None. An independent's own company is "Your account"."""
    for cid, owner, name in companies:
        if cid in lapsed:
            return PRO_PLUS_LAPSED.format(
                name=name if owner is None else "Your account",
                ended=_day(lapsed[cid] - timedelta(days=1)),
            )
    return None


def show_setup_choice(
    companies: Sequence[tuple[UUID, UUID | None, str, str]],
    role: str,
    lapsed: dict[UUID, date] | None = None,
) -> UUID | None:
    """Which company a new show runs under, from the creator's companies as
    `(id, owner_user_id, name, effective plan)` -- or None, and Step 1 asks.

    Refuses outright (403) when none of them sets up shows: a Free company can
    staff itself, but a show needs a plan it will be invoiced on. Among the
    ones that do, `default_show_company` decides as before -- a company on
    Free is never picked for a show, even as somebody's only organization.
    An ADMIN is in no company and chooses on Step 1. A company whose Pro+
    renewal is unpaid is on Free until it pays or picks a plan, and `lapsed`
    (company id -> the day it lapsed) lets the refusal say so.
    """
    if role in ALL_FEATURE_ROLES or role not in SHOW_OFFICE_ROLES:
        return None
    able = [(cid, owner) for cid, owner, _name, plan in companies if sets_up_shows(plan)]
    if not able:
        # An independent's own company is named after them; "Jane Smith is on
        # Free" reads their own name back at them.
        named = next((name for _cid, owner, name, _plan in companies if owner is None), None)
        refusal = _lapsed_refusal([(cid, owner, name) for cid, owner, name, _plan in companies], lapsed or {})
        raise HTTPException(403, refusal or SHOW_SETUP_LOCKED.format(name=named or "Your account"))
    return default_show_company(able)


async def show_setup_company_for(
    db: AsyncSession, user_id: UUID, role: str, chosen: UUID | None = None, *, feature: str | None = None
) -> UUID | None:
    """`show_setup_choice` for the account creating a show: the gate on every
    path that makes one (a new show, a show bill's Create). Also refuses
    (403) while that company has a finished show to pay for (migration 173,
    `gaitdesk_invoices.settle_up_block`).

    `chosen` is the company New Show asked for (`show_organizations`). It is
    held to the same rules as the default: one they work for, on a plan that
    sets up shows. An ADMIN may name any company.

    `feature` is a paid one the show is set up with -- the show bill import --
    and this company's own plan must include it (`_refuse_without`)."""
    if chosen is None:
        company_id = await _show_setup_company(db, user_id, role)
    elif role in ALL_FEATURE_ROLES:
        if await db.get(ShowCompany, chosen) is None:
            raise HTTPException(404, "Show management organization not found")
        return chosen
    elif role not in SHOW_OFFICE_ROLES:
        return None
    else:
        works_for = {cid for cid, _owner, _name in await _member_companies(db, user_id)}
        if chosen not in works_for or not sets_up_shows((await effective_plans(db, [chosen])).get(chosen)):
            raise HTTPException(
                403, "You can only set up a show under an organization you work for that is on Basic or Pro."
            )
        company_id = chosen
    block = await settle_up_block(db, company_id)
    if block:
        raise HTTPException(403, block)
    if feature is not None and role not in ALL_FEATURE_ROLES:
        await _refuse_without(db, user_id, company_id, feature)
    return company_id


async def _refuse_without(db: AsyncSession, user_id: UUID, company_id: UUID | None, feature: str) -> None:
    """Refuse to set up a company's show with a paid feature its own plan
    doesn't include, whatever the caller's other companies are on. With no
    company to ask, the caller has to say which it is."""
    if company_id is None:
        raise HTTPException(422, "Say which organization this show is for.")
    if feature in plan_features((await effective_plans(db, [company_id])).get(company_id)):
        return
    # An independent's own company is named after them.
    names = {cid: "your account" if owner else name for cid, owner, name in await _member_companies(db, user_id)}
    raise HTTPException(403, feature_not_enabled_message(feature, names[company_id]))


@dataclass(frozen=True)
class ShowOrganization:
    """One company New Show offers, and why it can't set up a show yet."""
    id: UUID
    name: str
    personal: bool
    # "free", "pro_plus_lapsed" or "settle_up", and the words for it. None when it can.
    blocked_by: str | None = None
    blocked_message: str | None = None
    # The paid features its own plan includes today; every one for an ADMIN.
    features: tuple[str, ...] = ()


async def show_organizations(
    db: AsyncSession, user_id: UUID, role: str
) -> tuple[list[ShowOrganization], UUID | None]:
    """Every company a new show could be for, organizations first, and the one
    it is for unless New Show is told otherwise (`default_show_company`) --
    None asks.

    **A company that can't set up a show yet is listed all the same**, with why.
    It used to be left out, so somebody in three organizations with one on a
    plan was never asked: the show went under that one without a word (the
    owner, 2026-12-28).

    One that can't is never the one picked for them while there is another.

    An ADMIN works for none, so every company is offered and none is picked for
    them. Theirs is never refused."""
    if role in ALL_FEATURE_ROLES:
        rows = (await db.execute(select(ShowCompany.id, ShowCompany.owner_user_id, ShowCompany.name))).all()
    elif role in SHOW_OFFICE_ROLES:
        rows = await _member_companies(db, user_id)
    else:
        return [], None
    rows = sorted(rows, key=lambda c: (c[1] is not None, c[2].lower()))
    if role in ALL_FEATURE_ROLES:
        every = tuple(sorted(FEATURES))
        everybodys = [ShowOrganization(cid, name, owner is not None, features=every) for cid, owner, name in rows]
        return everybodys, everybodys[0].id if len(everybodys) == 1 else None

    states = await plan_states(db, [cid for cid, _owner, _name in rows])
    organizations = []
    for cid, owner, name in rows:
        plan, lapse = states.get(cid, (FREE, None))
        why = message = None
        if sets_up_shows(plan):
            message = await settle_up_block(db, cid)
            why = "settle_up" if message else None
        elif lapse is not None:
            why, message = "pro_plus_lapsed", _lapsed_refusal([(cid, owner, name)], {cid: lapse})
        else:
            # An independent's own company is named after them.
            why, message = "free", SHOW_SETUP_NEEDS_PLAN.format(name="Your account" if owner else name)
        organizations.append(
            ShowOrganization(cid, name, owner is not None, why, message, tuple(sorted(plan_features(plan))))
        )
    default = default_show_company([(cid, owner) for cid, owner, _name in rows])
    if len(rows) > 1 and any(o.id == default and o.blocked_by for o in organizations):
        default = None
    return organizations, default


async def settle_up_block(db: AsyncSession, company_id: UUID | None) -> str | None:
    """Why this company cannot set up another show until it pays for one it
    ran, or None. An ADMIN's shows are never held back -- the gate is only
    asked on a show office's own paths."""
    # Imported here: gaitdesk_invoices reads PLANS and pricing from this module.
    from gaitdesk_invoices import settle_up_block as block_for

    return await block_for(db, company_id)


async def _member_companies(db: AsyncSession, user_id: UUID) -> list:
    return (
        await db.execute(
            select(ShowCompany.id, ShowCompany.owner_user_id, ShowCompany.name)
            .join(ShowCompanyMember, ShowCompanyMember.company_id == ShowCompany.id)
            .where(ShowCompanyMember.user_id == user_id)
        )
    ).all()


async def _show_setup_company(db: AsyncSession, user_id: UUID, role: str) -> UUID | None:
    if role in ALL_FEATURE_ROLES or role not in SHOW_OFFICE_ROLES:
        return None
    rows = await _member_companies(db, user_id)
    states = await plan_states(db, [r[0] for r in rows])
    return show_setup_choice(
        [(cid, owner, name, states.get(cid, (FREE, None))[0]) for cid, owner, name in rows],
        role,
        lapsed={cid: lapse for cid, (_plan, lapse) in states.items() if lapse is not None},
    )


async def can_set_up_shows(db: AsyncSession, user_id: UUID, role: str) -> bool:
    """Whether the caller may create a show at all -- what the New Show button
    asks. Never the enforcement; `show_setup_company_for` is."""
    if role in ALL_FEATURE_ROLES:
        return True
    if role not in SHOW_OFFICE_ROLES:
        return False
    company_ids = (
        await db.execute(select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == user_id))
    ).scalars().all()
    return any(sets_up_shows(plan) for plan in (await effective_plans(db, company_ids)).values())


# ── Telling the company's show managers (migration 169) ───────────────────────


async def company_manager_emails(db: AsyncSession, company_id: UUID) -> list[str]:
    """Who hears about the company's plan: its show managers, or -- for a
    company with none, an independent secretary's own -- everybody in it."""
    rows = (
        await db.execute(
            select(User.email, User.role)
            .join(ShowCompanyMember, ShowCompanyMember.user_id == User.id)
            .where(ShowCompanyMember.company_id == company_id)
        )
    ).all()
    managers = [email for email, role in rows if role == "SHOW_MANAGER"]
    return unique_addresses(managers or [email for email, _role in rows])


def billing_address(billing_email: str | None, contact_email: str | None) -> str | None:
    """Where a company's bills go beside its show managers: the billing email
    on its Details tab (migration 217), often a treasurer with no account --
    or, while that is blank, its main contact's email (the owner's call,
    2026-12-04)."""
    return billing_email or contact_email


async def company_billing_emails(db: AsyncSession, company_id: UUID) -> list[str]:
    """Who gets GaitDesk's invoices: the people `company_manager_emails`
    names, and the company's `billing_address`."""
    recipients = await company_manager_emails(db, company_id)
    row = (
        await db.execute(
            select(ShowCompany.billing_email, ShowCompany.contact_email).where(ShowCompany.id == company_id)
        )
    ).one_or_none()
    billing = billing_address(*row) if row else None
    return unique_addresses(recipients + ([billing] if billing else []))


def plan_confirmation_email(
    company_name: str,
    plan: str,
    *,
    prices: PriceBook,
    term: tuple[date, date] | None = None,
    returns_to: str | None = None,
    renews: bool = False,
    deleted: Sequence[str] = (),
) -> tuple[str, str]:
    """What the company's show managers are sent once it is on a plan. For a
    Pro+ year, what follows it: Pro+ again when it `renews` (and the freeze
    while that is unpaid), else the plan it `returns_to`. `deleted` are the
    draft shows the move took with it (`plan_moves.py`)."""
    entry = PLANS[plan]
    rate = prices.rate(plan, utc_today())
    lines = [f"{company_name} is now on {entry.label}.", ""]
    if deleted:
        lines += ["These draft shows were set up on GaitDesk Pro, and were deleted by the move:"]
        lines += [f"  - {name}" for name in deleted] + [""]
    if plan == PRO_PLUS and term is not None:
        starts, ends = term
        lines += [
            f"Your year runs from {starts:%B %-d, %Y} through {ends:%B %-d, %Y}: unlimited shows and "
            "exhibitors, with every GaitDesk Pro feature, and no per-exhibitor charge for any show "
            "that starts in it.",
            "",
            (
                f"It renews as {entry.label} for {_dollars(prices.annual(ends + timedelta(days=1)))}, and we'll email you a month "
                f"before it ends. Until the renewal is paid, from the day after {ends:%B %-d, %Y} "
                f"{company_name} can't set up a show, and its shows still running or still to come are "
                "frozen. Choose GaitDesk Basic or Pro on My Organizations any time to follow it with one of those "
                "instead."
            )
            if renews
            else (
                f"We'll email you a month before it ends. If it isn't renewed by {ends:%B %-d, %Y}, "
                f"{company_name} moves to {plan_label(returns_to)}"
                + (f", billed {_dollars(prices.rate(returns_to, ends))} per exhibitor after each show." if prices.rate(returns_to, ends) else ".")
            ),
        ]
    elif rate:
        lines += [
            f"Each show is billed {_dollars(rate)} per exhibitor registered to it, after the "
            "show -- nothing is charged until then. You can set up shows now; once a show has finished, "
            "it is paid for before the next one is set up. Settle up on My Organizations by card or bank "
            "transfer, or by check.",
        ]
    else:
        lines += ["Choose GaitDesk Basic or Pro on My Organizations when you're ready to set up a show."]
    if plan == PRO_PLUS and not renews and _shows_not_kept(returns_to):
        lines += ["", _shows_not_kept(returns_to).strip()]
    elif includes_pro(plan):
        lines += [
            "",
            "A show set up on GaitDesk Pro can't be kept on GaitDesk Basic: moving down deletes the ones still in "
            "draft, and has to wait while a show is published or in progress.",
        ]
    lines += ["", "What it includes:"] + [f"  - {line}" for line in entry.includes]
    lines += ["", f"Your plan, any time: {public_app_url()}/admin/my-company?tab=subscription"]
    return f"{company_name} is on {entry.label}", "\n".join(lines) + "\n"


def price_notice_email(
    company_name: str, key: str, old_cents: int, new_cents: int, effective_on: date
) -> tuple[str, str]:
    """The notice the Terms promise before a price goes up (section 6): what it
    was, what it will be, from when, and what it doesn't touch."""
    if key == PRICE_PRO_PLUS:
        label, per = PLANS[PRO_PLUS].label, "a year"
        keeps = "A Pro+ year already paid for keeps its price for the rest of that year."
    else:
        label, per = PLANS[BASIC if key == PRICE_BASIC else PRO].label, "per exhibitor"
        keeps = f"A show that starts before {_day(effective_on)} is billed at the old price."
    body = (
        f"The price of {label} goes from {_dollars(old_cents)} to {_dollars(new_cents)} {per} on "
        f"{_day(effective_on)}.\n\n"
        f"{keeps}\n\n"
        f"{company_name} can change plans on My Organizations at any time: "
        f"{public_app_url()}/admin/my-company?tab=subscription\n"
    )
    return f"The price of {label} changes on {_day(effective_on)}", body


def _if_not_renewed(
    company_name: str, ends_on: date, returns_to: str, renews: bool, prices: PriceBook, shows: Sequence[str] = ()
) -> str:
    """What follows a Pro+ year nobody renews: the freeze when the company renews Pro+
    (migration 175), else the plan it chose to follow it."""
    pro_plus = PLANS[PRO_PLUS]
    after = PLANS.get(returns_to) or PLANS[PRO]
    next_day = ends_on + timedelta(days=1)
    after_rate = prices.rate(after.key, next_day)
    consequence = (
        f"{company_name} moves to {after.label}: it keeps setting up shows"
        + (
            f", and each show that starts after then is billed {_dollars(after_rate)} per exhibitor "
            "registered to it."
            if after_rate
            else "."
        )
    )
    if not after.sets_up_shows:
        consequence = f"{company_name} moves to {after.label} and can't set up new shows until it picks a plan."
    if after.features != pro_plus.features:
        consequence += " The GaitDesk Pro features -- reports, Live Boards, the show bill import and exports -- turn off."
    if renews:
        consequence = (
            f"{company_name} can't set up a show, and its shows still running or still to come are frozen -- "
            "nobody in its office, at its gate or scribing can work them -- until you renew, or choose "
            "GaitDesk Basic or Pro on My Organizations. Nobody can sign up for those shows or enter a class until then."
        )
    # A renewing one is frozen, not moved to another plan.
    kept = _shows_not_kept(PRO if renews else after.key, shows)
    lost = f"{kept}\n\n{_nothing_lost(after.key)}" if kept else f" {_nothing_lost(PRO)}"
    return f"If it isn't renewed by {ends_on:%B %-d, %Y}: {consequence}{lost}"


def renewal_reminder_email(
    company_name: str,
    ends_on: date,
    returns_to: str,
    renews: bool = False,
    *,
    prices: PriceBook,
    shows: Sequence[str] = (),
) -> tuple[str, str]:
    """The one reminder a month before a Pro+ year ends: what happens without
    the renewal -- the freeze when the company renews Pro+ (migration 175),
    else the plan it chose to follow it. `shows` are the ones made on Pro that
    would be locked, by name."""
    pro_plus = PLANS[PRO_PLUS]
    next_day = ends_on + timedelta(days=1)
    body = (
        f"{company_name}'s {pro_plus.label} year ends on {ends_on:%B %-d, %Y}.\n\n"
        f"Renew for another year of unlimited shows and exhibitors for {_dollars(prices.annual(next_day))}: "
        "reply to this email or contact GaitDesk, and the new year starts the day after this one ends.\n\n"
        f"{_if_not_renewed(company_name, ends_on, returns_to, renews, prices, shows)}\n\n"
        f"Your plan, any time: {public_app_url()}/admin/my-company?tab=subscription\n"
    )
    return f"{company_name}'s {pro_plus.label} year ends {ends_on:%B %-d}", body


def extension_email(
    company_name: str,
    days: int,
    ends_on: date,
    returns_to: str,
    renews: bool,
    *,
    was_frozen: bool,
    prices: PriceBook,
    shows: Sequence[str] = (),
) -> tuple[str, str]:
    """What a company's show managers are sent when GaitDesk extends its Pro+ year."""
    label = PLANS[PRO_PLUS].label
    body = (
        f"GaitDesk has given {company_name} {days} more {'day' if days == 1 else 'days'} of {label} at no charge. "
        f"It now runs through {_day(ends_on)}.\n\n"
        + ("Your shows aren't frozen any more, and exhibitors can sign up for them again.\n\n" if was_frozen else "")
        + f"{_if_not_renewed(company_name, ends_on, returns_to, renews, prices, shows)}\n\n"
        f"A renewal starts the day after {_day(ends_on)}.\n\n"
        f"Your plan, any time: {public_app_url()}/admin/my-company?tab=subscription\n"
    )
    return f"{company_name} has {label} through {_day(ends_on)}", body


async def shows_waiting_for_pro(db: AsyncSession, company_id: UUID, last_day: date | None) -> list[Show]:
    """The organization's shows that Pro's end on this day locks, or has (`waits_for_pro`)."""
    made = shows_made_on_pro().where(Show.company_id == company_id).order_by(Show.start_date, Show.name)
    return [s for s in (await db.execute(made)).scalars() if waits_for_pro(s.status, s.start_date, last_day)]


async def _waiting_names(db: AsyncSession, company_id: UUID, last_day: date) -> list[str]:
    return [show.name for show in await shows_waiting_for_pro(db, company_id, last_day)]


async def send_renewal_reminders(db: AsyncSession, today: date | None = None) -> int:
    """Send each Pro+ year's renewal reminder, once, to its company's managers.

    Each is **claimed before it is sent**: the row is marked in an UPDATE that
    only succeeds while it is unmarked, so two workers running the check at
    once send it once between them. Nothing is claimed without SMTP -- the
    renewal banner on My Organizations tells the company either way, and a reminder
    claimed with nowhere to send it would never go. Returns how many went."""
    from mailer import smtp_configured

    if not smtp_configured():
        return 0
    today = today or utc_today()
    prices = await load_prices(db)
    window_end = today + timedelta(days=RENEWAL_NOTICE_DAYS)
    candidates = (
        await db.execute(
            select(ShowCompanySubscription).where(
                ShowCompanySubscription.renewal_reminder_sent_at.is_(None),
                ShowCompanySubscription.ends_on >= today,
                ShowCompanySubscription.ends_on <= window_end,
            )
        )
    ).scalars().all()
    sent = 0
    for term in candidates:
        terms = (
            await db.execute(
                select(ShowCompanySubscription).where(ShowCompanySubscription.company_id == term.company_id)
            )
        ).scalars().all()
        if not renewal_reminder_due(term, terms, today):
            continue
        claimed = (
            await db.execute(
                update(ShowCompanySubscription)
                .where(
                    ShowCompanySubscription.id == term.id,
                    ShowCompanySubscription.renewal_reminder_sent_at.is_(None),
                )
                .values(renewal_reminder_sent_at=datetime.now(timezone.utc))
                .returning(ShowCompanySubscription.id)
            )
        ).first()
        await db.commit()
        if claimed is None:
            continue
        company = await db.get(ShowCompany, term.company_id)
        recipients = await company_manager_emails(db, term.company_id)
        if company is None or not recipients:
            continue
        subject, body = renewal_reminder_email(
            company.name,
            term.ends_on,
            company.plan,
            company.renews_pro_plus,
            prices=prices,
            shows=await _waiting_names(db, company.id, term.ends_on),
        )
        await email_admins(recipients, subject, body)
        sent += 1
    return sent


async def send_grant_reminders(db: AsyncSession, today: date | None = None) -> int:
    """Remind whoever has a comp or trial, once, a week before it ends -- each
    claimed before it is sent, as `send_renewal_reminders` does, and nothing
    claimed without SMTP. A trainer whose card now pays for Pro is skipped: their
    Pro doesn't end with the grant. Returns how many went."""
    from mailer import smtp_configured

    if not smtp_configured():
        return 0
    today = today or utc_today()
    prices = await load_prices(db)
    window_end = today + timedelta(days=GRANT_NOTICE_DAYS)
    sent = 0
    grants = (
        await db.execute(
            select(ShowCompanyGrant).where(
                ShowCompanyGrant.reminder_sent_at.is_(None),
                ShowCompanyGrant.ends_on >= today,
                ShowCompanyGrant.ends_on <= window_end,
            )
        )
    ).scalars().all()
    for grant in grants:
        claimed = (
            await db.execute(
                update(ShowCompanyGrant)
                .where(ShowCompanyGrant.id == grant.id, ShowCompanyGrant.reminder_sent_at.is_(None))
                .values(reminder_sent_at=datetime.now(timezone.utc))
                .returning(ShowCompanyGrant.id)
            )
        ).first()
        await db.commit()
        if claimed is None:
            continue
        company = await db.get(ShowCompany, grant.company_id)
        recipients = await company_manager_emails(db, grant.company_id)
        if company is None or not recipients:
            continue
        # An upgrade on Free or on Pro gives nothing, and neither does a comp or trial of a plan
        # below the one it chose, so its end changes nothing.
        if grant.kind == UPGRADE and not upgrade_lifts(company.plan, grant):
            continue
        if not company.renews_pro_plus and PLANS[company.plan].rank > PLANS[grant.plan].rank:
            continue
        subject, body = grant_reminder_email(
            company.name,
            grant,
            company.plan,
            prices=prices,
            shows=await _waiting_names(db, company.id, grant.ends_on),
        )
        await email_admins(recipients, subject, body)
        sent += 1
    trainers = (
        await db.execute(
            select(Trainer)
            .options(selectinload(Trainer.user))
            .where(
                Trainer.pro_grant.is_not(None),
                Trainer.pro_grant_reminder_sent_at.is_(None),
                Trainer.stripe_subscription_id.is_(None),
                Trainer.pro_until >= today,
                Trainer.pro_until <= window_end,
            )
        )
    ).scalars().all()
    for trainer in trainers:
        claimed = (
            await db.execute(
                update(Trainer)
                .where(Trainer.id == trainer.id, Trainer.pro_grant_reminder_sent_at.is_(None))
                .values(pro_grant_reminder_sent_at=datetime.now(timezone.utc))
                .returning(Trainer.id)
            )
        ).first()
        await db.commit()
        recipient = lead_recipient(trainer)
        if claimed is None or not recipient:
            continue
        subject, body = trainer_grant_reminder_email(trainer)
        await email_admins([recipient], subject, body)
        sent += 1
    return sent


# How often the renewal check runs. Daily is enough -- a reminder is a month
# early -- and six hours means a restart never costs more than a quarter-day.
RENEWAL_CHECK_SECONDS = 6 * 60 * 60


async def renewal_reminder_loop(session_factory) -> None:
    """Run `send_renewal_reminders` now and every `RENEWAL_CHECK_SECONDS`, for
    the life of the process. One failure is logged and the loop carries on."""
    while True:
        try:
            async with session_factory() as db:
                count = await send_renewal_reminders(db)
                granted = await send_grant_reminders(db)
            if count:
                logger.info("Sent %d Pro+ renewal reminder(s)", count)
            if granted:
                logger.info("Sent %d comp or trial reminder(s)", granted)
        except Exception:  # noqa: BLE001 -- a bad night must not end the loop
            logger.exception("Pro+ renewal reminder check failed")
        await asyncio.sleep(RENEWAL_CHECK_SECONDS)
