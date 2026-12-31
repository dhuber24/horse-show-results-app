"""Exhibitor self-registration for a published show, or a running one.

Registration is three steps, in order:

1. **Complete your details** (`/profile-status`, `/details`, `/memberships`,
   `/horses`). Contact details, date of birth, an emergency contact, and one
   horse, enforced by `PUT /signup` — see `exhibitor_profile.py` for what
   blocks and what only prompts. The office used to reach a stall chart before
   it had the exhibitor's telephone number, and nobody goes back afterwards to
   fill that in. **Prefilled from the profile and never written to it**
   (migration 145): every edit here lands on this show's copy, and a step reads
   the profile until something in it is changed — see `registration_profile.py`.

2. **Sign up for the show** (`/signup`). Creates the `show_entries` row — the
   show-level record that carries the back number — and captures what the show
   office needs to run the grounds: stalls, bags of shavings, camping. Those
   are quantities against the show's own `show_fees` catalog, so the exhibitor
   only ever sees what the secretary configured, at the secretary's prices.

3. **Enter classes** (`POST /`). Requires a completed sign-up: an exhibitor
   whose `show_entries.registered_at` is NULL is turned away with a 409 rather
   than silently having a shell row created for them. That ordering is the
   point — the office wants stall counts *before* it has a ring full of horses.

**Cancelling** (`DELETE /signup`) undoes the lot, while registration is open and
up to the cut-off the show company chose (migration 157) — past it
`cancellations.may_self_cancel` is False and the exhibitor is sent to the show
office, which cancels from the desk. The row is marked, not deleted; see
migration 126. A cancelled registration no longer appears on My Shows.

Each class entry creates one `entries` row per (class, horse) pair and runs the
same association validation as the secretary entry path.

Health paperwork does **not** gate any of this. A horse whose Coggins is
missing, undated, or lapsed by the show's last day is entered like any other and
shows up on the screen — and on the show office's health flags — as something to
sort out before shipping in.

The exhibitor is derived from the authenticated user — never trusted from the
request body — so a logged-in EXHIBITOR can only register themselves.

**Sign-up closes on the show's last day to sign up online**
(`shows.entry_deadline`, migration 159), which can be as late as the show's last
day, so a running show takes sign-ups for as long as its office wants
(`self_entry.signup_open`). After it `PUT /signup` refuses anybody not already on
the roster with `SIGNUP_CLOSED`. The office cannot add them, since only their own
sign-up shares their details (`exhibitor_reach.py`): it moves the day, or types
them in as somebody new.

**What closes when the show starts (ACTIVE):**

* Stalls, shavings and camping somebody has already booked
  (`BOOKINGS_CLOSED`). Their first sign-up books what is still on offer.
* Asking for a back number, futurity entries, and cancelling. All the office's.
* Details, memberships and horses, unless sign-up is still open
  (`self_entry.registration_open`).

**The class doors** (`POST /`, `DELETE /entries/{id}` and the `/preview` they are
drawn from) have an answer of their own, `shows.self_entry_closes`. A class the
ring has finished is closed whatever it says, and only the show office takes an
exhibitor out of it. A DRAFT or COMPLETED show answers 403 to everything here.
"""
import uuid
from datetime import date
from types import SimpleNamespace
from uuid import UUID
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from cancellations import (
    CancellationBlocked,
    cancel_registration,
    cancellation_window,
    is_on_roster,
    may_self_cancel,
    self_cancel_days_before,
)
from exhibitor_profile import missing_blocking, profile_checklist
from horse_eligibility import (
    effective_relationship,
    horse_registration_flags,
    owns_horse,
    registration_codes,
)
from registration_profile import (
    DETAIL_FIELDS,
    ShowExhibitorView,
    add_horse,
    details_match,
    get_or_create_copy,
    horse_links,
    load_copy,
    owns_details,
    owns_horses,
    owns_memberships,
    profile_horse_links,
    take_details,
    take_horses,
    take_memberships,
)
from reservations import minimum_shortfall
from stabling import (
    load_stall_periods,
    pass_refusal,
    stall_checks_for_exhibitor,
    stall_kind_of,
    still_bookable,
)
from stall_groups import group_for, group_mates_booking, leader_pays_refusal, pooled_booking
from show_associations import membership_associations, registration_associations, show_associations
from show_companies import signup_paused
from billing import (
    judges_counted,
    build_bill,
    class_fee_cents,
    class_fee_unit,
    class_price_lines,
    early_rate_is_open,
    fee_rate_cents,
    class_sanction_cents,
    offers_lodging,
    per_class_charges,
    reservable_fees,
    sanction_charge_lines,
    sanction_rates,
    show_charge_lines,
)
from database import get_db
from class_numbers import class_label
from horse_rider_rules import (
    EntryFacts,
    EntryRules,
    class_facts,
    conflict_breaches,
    discipline_names,
    full_rules,
    picker_limits,
    refusal as horse_rider_refusal,
    rides_several_horses,
)
from dependencies import INTERNAL_API_KEY, require_authenticated, safe_uuid
from models import (
    Association,
    Class,
    ClassAssociation,
    Entry,
    EntryTeamMember,
    Exhibitor,
    ExhibitorRegistration,
    Futurity,
    FuturityClass,
    FuturityEntry,
    Horse,
    HorseRegistration,
    Result,
    Show,
    ShowEntry,
    ShowEntryReservation,
    ShowFee,
    ShowRegistrationDraft,
    ShowRegistrationMembership,
)
from routers.futurities import load_billable_futurities, missing_horse_details
from horse_relationships import joint_people, load_horse_ties, members_of
from joint_requests import require_accepted
from routers.people import (
    _exhibitor_reg_out,
    _member_number,
    _require_expiry_for_breed,
    joint_or_refuse,
    membership_change,
    primary_change,
    require_primary_date,
)
from routers.horse_documents import health_by_horse
from division_ages import age_breach, age_reason
from membership_cards import resolve_card, resolve_type, set_card, set_type
from membership_terms import new_dates
from division_requirements import (
    RELATIONSHIP_OPTIONS,
    entry_issues,
    requirements_summary,
    wants_statement,
)
from attestations import _attester_name, build_attestations
from class_levels import (
    LEVEL_LABELS,
    answer_key,
    class_levelings,
    known_answers,
    known_out,
    leveling_out,
    missing_horse_answers,
    questions_for,
    record_entry_answers,
)
from backnumbers import (
    PER_EXHIBITOR,
    assign_back_number_if_missing,
    assign_horse_number_if_missing,
    number_kind,
    number_table,
)
from futurity_enrollment import (
    class_ids_of,
    entered_class_ids as futurity_entered_class_ids,
    futurities_covering_class,
    load_show_futurities,
    release_scratched_enrollments,
)
from self_entry import (
    SELF_ENTRY_STATUSES,
    bookings_closed_refusal,
    class_completed,
    class_entry_closed_refusal,
    class_entry_open,
    class_under_way,
    entry_refusal,
    futurities_without_entry,
    futurity_entry_closed_refusal,
    futurity_entry_open,
    registration_closed_refusal,
    registration_open,
    registration_window,
    scratch_refusal,
    signup_closed_refusal,
    signup_open,
    signup_paused_refusal,
)
from side_pot_membership import (
    assert_pots_joinable,
    billed_pots,
    join_pots,
    joined_pot_ids as side_pot_joined_ids,
    load_show_pots,
    pots_covering_class,
    release_scratched_pots,
    settled_run_refusal,
    requirement_detail,
    unmet_pots,
)
from schemas import (
    EntryOut,
    ExhibitorRegistrationCreate,
    ExhibitorRegistrationUpdate,
    RegistrationLevelAnswerIn,
    StallCheckOut,
    TeamReplace,
)
from club_points import save_team_clubs, seat_clubs_for
from breed_associations import breed_code, breed_codes
from teams import (
    TeammateRequest,
    already_riding,
    at_show,
    horses_at_show,
    is_team_class,
    reload_entry,
    replace_team,
    riders_in_class,
    rides_together,
    team_out,
    teammates_of,
)
from whose import codes_of

router = APIRouter(prefix="/shows/{show_id}/register", tags=["Show Registration"])


# ── Request / response schemas ────────────────────────────────────────────────

class ShowRegistrationItem(BaseModel):
    class_id: UUID
    horse_id: UUID
    relationship_to_owner: Optional[str] = Field(default=None, max_length=200)
    # `["division_statement"]` where the exhibitor signed the class's division's
    # statement. Names only -- the wording is the division's own
    # (`divisions.attestation_text`) and is copied in server-side.
    attestations: list[str] = Field(default_factory=list)
    # The side pots to buy into with this class. A class an open pot covers may
    # only be entered by somebody in that pot, so the choice rides on the entry
    # and commits with it. Per item rather than per request because the picker
    # offers it against the class that obliges it — one buy-in still covers
    # every class that pot names, and repeats are ignored.
    side_pot_ids: list[UUID] = Field(default_factory=list)


class ShowRegistrationCreate(BaseModel):
    entries: list[ShowRegistrationItem] = Field(min_length=1)
    # Levels answered while entering (migration 240), for the questions the
    # preview said these classes ask (`classes[].levels`). Each is kept only
    # where a class in this batch asks it.
    level_answers: list[RegistrationLevelAnswerIn] = Field(default_factory=list, max_length=200)


class FeeBreakdownItem(BaseModel):
    class_id: UUID
    class_number: str
    class_name: str
    fee_cents: int
    sanction_cents: int = 0


class ShowRegistrationResult(BaseModel):
    show_entry_id: UUID
    created_entries: list[EntryOut]
    fee_breakdown: list[FeeBreakdownItem]
    subtotal_fee_cents: int
    sanction_total_cents: int = 0
    # The show's own automatic charges on this batch — the office charge among
    # them since migration 132 made it an ordinary fee row. Was
    # `office_charge_total_cents`, which special-cased the one charge that had a
    # column and silently left a drug fee or an assessment out of the receipt.
    charge_total_cents: int = 0
    total_fee_cents: int


def _class_sanction_cents(show: Show, class_: Class) -> int:
    """The club sanction fees one entry in this class owes.

    Thin wrapper over `billing.class_sanction_cents` so this router keeps
    quoting the number the bill will actually charge rather than deriving a
    second one. It re-reads `sanction_rates` per call, which is fine for the
    handful of callers here; `build_bill` hoists it out of its loop.
    """
    return class_sanction_cents(class_, sanction_rates(show))


# ── Helpers ───────────────────────────────────────────────────────────────────

async def _load_exhibitor_for_user(user_id: UUID, db: AsyncSession) -> Exhibitor:
    result = await db.execute(
        select(Exhibitor)
        # The association on each membership, not just the row: the wizard's
        # memberships step renders the code and the name, and whether an expiry
        # is required depends on whether the body is a breed registry or a club.
        .options(
            selectinload(Exhibitor.registrations).selectinload(
                ExhibitorRegistration.association
            )
        )
        .where(Exhibitor.user_id == user_id)
    )
    exhibitor = result.scalar_one_or_none()
    if not exhibitor:
        raise HTTPException(403, "Only exhibitors can self-register for a show")
    return exhibitor


async def _load_published_show_or_403(
    show_id: UUID, db: AsyncSession, allowed: frozenset[str] = frozenset({"PUBLISHED"})
) -> Show:
    result = await db.execute(
        select(Show)
        .options(
            selectinload(Show.breed_association),
            # Needed by _class_sanction_cents: the per-class rate is read
            # off the show's club sanctioning rows.
            selectinload(Show.sanctioning),
            # Read by `billing.charge_lines` off the Show row, the same way
            # `sanctioning` is: the show's own per-horse and per-judge charges
            # (the office charge among them), and the panel size they multiply by.
            selectinload(Show.fees),
            selectinload(Show.judges),
        )
        .where(Show.id == show_id)
    )
    show = result.scalar_one_or_none()
    if not show:
        raise HTTPException(404, "Show not found")
    if show.status not in allowed:
        # A running show may still be taking sign-ups, so what is shut is this one
        # change (a back number, a futurity, cancelling), not registration.
        if show.status == "ACTIVE":
            raise HTTPException(
                403, "The show is under way, so the show office makes this change now."
            )
        raise HTTPException(
            403,
            "Self-registration is only available while the show is open for "
            f"registration (current status: {show.status}). "
            "Contact the show secretary to be added.",
        )
    return show


async def _load_entry_window_show_or_403(show_id: UUID, db: AsyncSession) -> Show:
    """The class doors' loader: PUBLISHED, or ACTIVE while the show runs --
    unless the show office named a last day for exhibitors' class changes and it
    has passed, or answered that the office makes every class change
    (`shows.self_entry_closes`, migrations 159, 185 and 206).

    Signing up has a day of its own (`_load_registration_show_or_403`), and the
    rest of this router stays PUBLISHED-only.
    """
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    if not class_entry_open(show.status, show.self_entry_closes, show.self_entry_closes_on):
        raise HTTPException(
            403, class_entry_closed_refusal(show.self_entry_closes, show.self_entry_closes_on)
        )
    return show


async def _refuse_while_paused(show: Show, db: AsyncSession) -> None:
    """For what adds somebody or something to a show: nothing new while its organization's
    plan has it locked or frozen. Never asked of a cancellation, a scratch or a withdrawal."""
    if show.id in await signup_paused(db, [show]):
        raise HTTPException(403, signup_paused_refusal())


async def _load_registration_show_or_403(show_id: UUID, db: AsyncSession) -> Show:
    """The loader for the steps before sign-up -- details, memberships, horses:
    PUBLISHED, or ACTIVE for as long as somebody may still sign up."""
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    if not registration_open(show.status, show.entry_deadline):
        raise HTTPException(403, registration_closed_refusal())
    return show


async def _registration_horses(
    show_id: UUID, exhibitor_id: UUID, copy, db: AsyncSession
) -> tuple[dict, dict]:
    """The horses on this registration, and the ones on the profile.

    Returned as a pair because every caller that needs the first needs the
    second: the registration's list is the profile's until the horses step is
    changed (`registration_profile.horse_links`), and the preview offers the
    profile horses the registration has since dropped. Both are
    `{horse_id: stored relationship}`.
    """
    profile_links = await profile_horse_links(exhibitor_id, db)
    return horse_links(copy, profile_links), profile_links


async def _load_show_entry(
    show_id: UUID, exhibitor_id: UUID, db: AsyncSession
) -> Optional[ShowEntry]:
    result = await db.execute(
        select(ShowEntry)
        .options(
            selectinload(ShowEntry.reservations).selectinload(ShowEntryReservation.show_fee),
            # The office's changes to what they owe (migration 197), on the bill.
            selectinload(ShowEntry.adjustments),
        )
        .where(ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id)
    )
    return result.scalar_one_or_none()


async def _load_reservable_fees(show_id: UUID, db: AsyncSession) -> list[ShowFee]:
    result = await db.execute(
        select(ShowFee).where(ShowFee.show_id == show_id).order_by(ShowFee.sort_order, ShowFee.label)
    )
    return reservable_fees(result.scalars().all())


async def _bookable_fees(
    show: Show, show_entry: Optional[ShowEntry], periods, db: AsyncSession
) -> list[ShowFee]:
    """What this exhibitor may book. Somebody signing up once the show is running
    is not offered what is already over (`stabling.still_bookable`)."""
    fees = await _load_reservable_fees(show.id, db)
    if show.status == "PUBLISHED" or is_on_roster(show_entry):
        return fees
    return still_bookable(fees, {p.id: p for p in periods}, date.today())


def _fee_options_out(fees: list[ShowFee], show_entry: Optional[ShowEntry]) -> list[dict]:
    """The reservable fees, each priced for *this* exhibitor.

    `rate_cents` is what they will actually be charged, and is the only number
    the sign-up screen should multiply by a quantity — quoting `amount_cents`
    while `build_bill` charges the early rate is exactly the disagreement
    billing.py exists to prevent.

    Two rates can be in play at once on the same screen: a line they already
    booked keeps the rate it was booked at, while a line they have not booked
    is quoted at today's. `early_rate_open` is the second of those, so the
    screen can nudge someone to reserve before the deadline.
    """
    booked_on = {
        r.show_fee_id: r.reserved_at for r in (show_entry.reservations if show_entry else []) or []
    }
    return [
        {
            "id": str(f.id),
            "code": f.code,
            "label": f.label,
            "unit": f.unit,
            "amount_cents": f.amount_cents,
            "rate_cents": fee_rate_cents(f, booked_on.get(f.id)),
            "early_amount_cents": f.early_amount_cents,
            "early_deadline": f.early_deadline,
            # The hour on that day (migration 190), printed beside it.
            "early_deadline_time": f.early_deadline_time,
            "early_rate_open": early_rate_is_open(f),
            # The fewest of this line the exhibitor may book once they book any
            # (migration 128). Sent so the picker can start at the floor and
            # refuse to go under it, rather than letting somebody type 2 into a
            # show that requires 4 and find out on save.
            "min_quantity": f.min_quantity or 0,
            "notes": f.notes,
            # On a stall line (migration 194): what it sells, the period it is
            # sold for (null is the whole show), and a tack stall's minimum.
            # The picker groups stall lines by period and prints each one's
            # move-in and move-out from `stall_periods`.
            "stall_kind": stall_kind_of(f),
            "stall_period_id": str(f.stall_period_id) if f.stall_period_id else None,
            "horses_per_tack_stall": f.horses_per_tack_stall,
            # When holders may move in (migration 195) -- the Early Move-In
            # Pass's own day and hour, printed on its line and beside the
            # arrival date.
            "move_in_date": f.move_in_date,
            "move_in_time": f.move_in_time,
            # ...and until when (migration 203).
            "move_in_end_date": f.move_in_end_date,
            "move_in_end_time": f.move_in_end_time,
            # Booked once and priced per exhibitor (migration 196): the form
            # offers a tick box rather than a count.
            "one_per_exhibitor": bool(f.one_per_exhibitor),
        }
        for f in fees
    ]


def _stall_periods_out(periods) -> list[dict]:
    """The show's stall periods for the sign-up form, in the office's order."""
    return [
        {
            "id": str(p.id),
            "name": p.name,
            "move_in_date": p.move_in_date,
            "move_in_time": p.move_in_time,
            "move_out_date": p.move_out_date,
            "move_out_time": p.move_out_time,
            "move_out_note": p.move_out_note,
            # What to know about moving in for this period (migration 199),
            # printed under its heading above the stalls.
            "move_in_notes": p.move_in_notes,
        }
        for p in periods
    ]


def _signup_out(show_entry: Optional[ShowEntry]) -> Optional[dict]:
    # A cancelled registration is not a sign-up. Every screen keys off this
    # being null to decide whether the exhibitor is in the show, so reading
    # `registered_at` alone would leave somebody who cancelled looking entered
    # right up to the gate. `cancellations.is_on_roster` is the one place that
    # rule is written.
    if not is_on_roster(show_entry):
        return None
    return {
        "show_entry_id": str(show_entry.id),
        "registered_at": show_entry.registered_at,
        "back_number": show_entry.back_number,
        # What they asked for, which is not always what they hold — the office
        # can renumber. The screen shows both when they differ.
        "preferred_back_number": show_entry.preferred_back_number,
        "arrival_date": show_entry.arrival_date,
        "departure_date": show_entry.departure_date,
        "notes": show_entry.registration_notes,
        # Stabling requests, apart from the general notes: the office reads
        # every one of these at once while drawing the stall chart, and reads
        # "arriving late Friday" at the gate.
        "stall_request": show_entry.stall_request,
        "reservations": [
            {
                "show_fee_id": str(r.show_fee_id),
                "quantity": r.quantity,
            }
            for r in (show_entry.reservations or [])
            if r.quantity > 0
        ],
    }


async def _show_associations(show: Show, db: AsyncSession) -> list[tuple]:
    """The bodies this show runs under, as `(association_id, code)` pairs.

    Moved to `show_associations.py` so the registration screen, the horse picker
    and the registration desk read one list rather than three. Kept as a name
    here because this module calls it from three places.
    """
    return await show_associations(show, db)


async def _profile_status(
    show: Show, exhibitor: Exhibitor, copy, db: AsyncSession
) -> dict:
    """The first three steps of registration, as data.

    Assembled here rather than on each screen so the checklist the exhibitor
    reads and the list `PUT /signup` refuses on are the same list — a form that
    says "you're done" over an endpoint that says otherwise is the disagreement
    this is shaped to prevent.

    Judged on what *this show* holds (migration 145): the registration's own
    details, memberships and horses where a step has been changed, the profile
    where it has not. `copy` is the exhibitor's `show_registration_profiles`
    row, or None while every step still follows the profile.
    """
    view = ShowExhibitorView(exhibitor, copy)
    links, _profile = await _registration_horses(show.id, exhibitor.id, copy, db)
    checklist = profile_checklist(
        view,
        horse_count=len(links),
        # Only while the show's rules check membership numbers.
        associations=await membership_associations(show, db),
        registered_association_ids={r.association_id for r in (view.registrations or [])},
        # A minor is judged on the show's first day: that is when somebody has
        # to be answerable for them, and a birthday the week before the show
        # means they sign for themselves.
        as_of=show.start_date,
    )
    missing = missing_blocking(checklist)
    return {
        "complete": not missing,
        "missing": missing,
        "checklist": checklist,
        # The values the inline form on the registration screen edits -- this
        # show's, prefilled from the profile until the step is saved.
        "exhibitor": {
            "id": str(exhibitor.id),
            "full_name": exhibitor.full_name,
            **{field: getattr(view, field) for field in DETAIL_FIELDS},
        },
        # Which steps this show has its own answer for. False means the step is
        # still reading the profile, so a change made there will reach this
        # show; true means it was changed here and no longer follows it.
        "own_copy": {
            "details": owns_details(copy),
            "memberships": owns_memberships(copy),
            "horses": owns_horses(copy),
        },
    }


def _profile_incomplete(missing: list[str]) -> HTTPException:
    return HTTPException(
        409,
        {
            "code": "PROFILE_INCOMPLETE",
            "message": (
                "Finish your profile before signing up for this show. Still "
                "needed: " + ", ".join(missing).lower() + "."
            ),
            "missing": missing,
        },
    )


# ── Sign-up ───────────────────────────────────────────────────────────────────

class ReservationItem(BaseModel):
    show_fee_id: UUID
    quantity: int = Field(ge=0, le=999)


class ShowSignupBody(BaseModel):
    reservations: list[ReservationItem] = Field(default_factory=list)
    arrival_date: Optional[date] = None
    departure_date: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=1000)
    stall_request: Optional[str] = Field(default=None, max_length=1000)


class StallChecksBody(BaseModel):
    """A booking the sign-up form has not saved, to check (migration 194)."""
    reservations: list[ReservationItem] = Field(default_factory=list, max_length=200)


@router.get("/profile-status")
async def get_profile_status(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Step one: is this exhibitor's profile good enough to enter this show?

    A read of the exhibitor's own record against the show's affiliations.
    Nothing here writes, and nothing here is a fact about the show — it is on
    this router because it is the first step of *this* flow, and because which
    memberships are worth prompting for depends on which bodies the show runs
    under.
    """
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    copy = await load_copy(show.id, exhibitor.id, db)
    return await _profile_status(show, exhibitor, copy, db)


@router.get("/signup")
async def get_signup(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The sign-up screen: what this show offers, and what the caller booked.

    `signup` is null until they complete it, which is also what the class
    registration screen keys off to decide whether to let them in.

    Readable while the show runs, sign-up closed or not: it is the page releases
    are signed on. `registration` says what is still theirs to change.
    """
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    show_entry = await _load_show_entry(show_id, exhibitor.id, db)
    periods = await load_stall_periods(db, show.id)
    fees = await _bookable_fees(show, show_entry, periods, db)

    return {
        "show": {
            "id": str(show.id),
            "name": show.name,
            "status": show.status,
            "start_date": show.start_date,
            "end_date": show.end_date,
            "shavings_ban_outside": show.shavings_ban_outside,
            # When stalls open (migration 181), printed beside the arrival date
            # the exhibitor is about to pick.
            "stalls_open_date": show.stalls_open_date,
            "stalls_open_time": show.stalls_open_time,
            # Every horse entered needs its own stall (migration 194), said
            # above the stall lines. Flagged, never refused.
            "stall_per_horse_required": show.stall_per_horse_required,
            # The stall rules every period shares (migration 207), above the
            # stall lines; each period's own notes sit under its heading.
            "stalling_notes": show.stalling_notes,
        },
        "exhibitor": {"id": str(exhibitor.id), "full_name": exhibitor.full_name},
        "fee_options": _fee_options_out(fees, show_entry),
        # The windows stall lines are sold for (migration 194). Empty at a show
        # selling every stall for the whole show.
        "stall_periods": _stall_periods_out(periods),
        # What the show would want to know about these stalls -- horses
        # without one, a tack stall short of horses (`stabling.stall_checks`).
        # Of the saved booking; the form asks `POST .../stall-checks` again as
        # the quantities change.
        "stall_checks": (
            await stall_checks_for_exhibitor(db, show, exhibitor.id)
            if is_on_roster(show_entry)
            else []
        ),
        "signup": _signup_out(show_entry),
        # Step one, so the screen can lock this half rather than offering a
        # form the save is going to refuse.
        "profile": await _profile_status(
            show, exhibitor, await load_copy(show.id, exhibitor.id, db), db
        ),
        # What the cancel control says and whether it is the exhibitor's to
        # press. Always sent, even before sign-up, because it costs nothing and
        # a screen that only learns the rule after signing up cannot warn
        # anybody about the deadline in advance.
        "cancellation": cancellation_window(
            show.status, show.start_date, await self_cancel_days_before(show, db)
        ),
        # The show's two registration cut-offs (migration 159). A screen offering
        # sign-up to somebody not on the roster reads `signup_open` first.
        "registration": registration_window(show, paused=show.id in await signup_paused(db, [show])),
    }


@router.post("/signup/stall-checks", response_model=list[StallCheckOut])
async def preview_stall_checks(
    show_id: UUID,
    body: StallChecksBody,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The stall checks for a booking the sign-up form has not saved yet.

    The form asks as the quantities change, so "two horses show Saturday and
    one stall covers it" appears and clears while the number is being typed,
    from the same rule the class page and the desk read
    (`stabling.stall_checks`) rather than a copy of it in the browser. Writes
    nothing; a line the show does not offer is ignored rather than refused,
    because this is a question, not a booking.
    """
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    booked = {item.show_fee_id: item.quantity for item in body.reservations if item.quantity > 0}
    return await stall_checks_for_exhibitor(db, show, exhibitor.id, booked=booked)


@router.put("/signup")
async def save_signup(
    show_id: UUID,
    body: ShowSignupBody,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Complete or amend show sign-up.

    Idempotent by design — the exhibitor can come back and change their stall
    count while the show is still PUBLISHED, and the same call handles both the
    first sign-up and every edit after it. The body is the complete booking, so
    a fee the exhibitor removed disappears instead of lingering at its old
    quantity. At a running show it takes the first sign-up and no edit: somebody
    could otherwise hand back a stall they have slept a horse in.

    Lines they still want are updated in place rather than deleted and
    recreated, because `reserved_at` is what decides whether they get the
    fee's early rate. Recreating the row would re-date it, so an exhibitor who
    reserved stalls in April would silently lose their early rate the moment
    they came back in July to change their arrival date.
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    # The last day to sign up online (migration 159). It closes *new* sign-ups:
    # somebody already signed up is amending a registration, not making one, and
    # keeps that until the show starts. Signing up again after cancelling is a
    # new sign-up -- they called it off, and past the deadline the office takes
    # them back. Checked first, because nothing further down is worth reporting
    # to somebody who cannot sign up here at all.
    show_entry = await _load_show_entry(show_id, exhibitor.id, db)
    if is_on_roster(show_entry):
        if show.status != "PUBLISHED":
            raise HTTPException(409, bookings_closed_refusal())
    elif not signup_open(show.status, show.entry_deadline):
        raise HTTPException(403, signup_closed_refusal(show))
    else:
        await _refuse_while_paused(show, db)

    # Step one, and this is the first write in the flow — so this is where it
    # is enforced. Refused rather than flagged: unlike health paperwork, every
    # item on the blocking list is something only this caller holds and can
    # type in a minute, and nobody at the desk can produce their date of birth
    # for them. See `exhibitor_profile.py` for what blocks and what prompts.
    missing = missing_blocking(
        (await _profile_status(
            show, exhibitor, await load_copy(show.id, exhibitor.id, db), db
        ))["checklist"]
    )
    if missing:
        raise _profile_incomplete(missing)

    if body.arrival_date and body.departure_date and body.departure_date < body.arrival_date:
        raise HTTPException(400, "Departure date cannot be before the arrival date")

    periods = await load_stall_periods(db, show_id)
    fees_by_id = {f.id: f for f in await _bookable_fees(show, show_entry, periods, db)}
    for item in body.reservations:
        if item.show_fee_id not in fees_by_id:
            raise HTTPException(400, "One or more selected options are not offered by this show")

    # The fewest of each line this show will take, checked against the whole
    # booking rather than line by line. A range check on the lines that were
    # sent cannot see the one that was left out, and leaving it out is the
    # easiest way to book none of something -- "at least four bags" would have
    # been satisfied by sending no bags at all.
    #
    # The floor is two facts, not one. `show_fees.min_quantity` (migration 128)
    # is a number the secretary typed; `shows.shavings_ban_outside` is the show
    # saying bedding must be bought here, which almost every show that means it
    # records instead of the number. Both are the same requirement, and only the
    # first was ever enforced -- so a show banning outside shavings took sign-ups
    # with no bedding at all. `reservations.required_quantity` is where the two
    # are reconciled, including why the ban does not bind a day-haul entry with
    # no stall.
    #
    # Zero is not an escape hatch. A show sets a minimum because it will not have
    # horses bedded on less, which is a statement about everybody who stables
    # here; a show that wants day-haul entries exempt says so in the fee's notes.
    requested = {item.show_fee_id: item.quantity for item in body.reservations}
    shortfall = minimum_shortfall(fees_by_id.values(), show=show, requested=requested)
    if shortfall is not None:
        fee, floor, booked = shortfall
        booked_text = "none booked" if booked == 0 else f"{booked} booked"
        message = f"This show requires at least {floor} of {fee.label} ({booked_text})."
        # Say where the floor came from when it came from the show's shavings
        # policy rather than from a number on the fee. Otherwise the refusal
        # quotes a minimum the exhibitor cannot find printed anywhere.
        if fee.unit == "per_bag" and show.shavings_ban_outside and not fee.min_quantity:
            message += (
                " Outside shavings are not allowed here, so bedding has to be"
                " bought from the show."
            )
        raise HTTPException(
            422,
            {
                "code": "BELOW_MINIMUM_QUANTITY",
                "message": message,
                "show_fee_id": str(fee.id),
                "min_quantity": floor,
            },
        )

    # A line sold once per exhibitor (migration 196) -- an Early Move-In Pass
    # priced per exhibitor -- is booked once or not at all. More than one is a
    # count the price was never quoted for, so it is refused like a malformed
    # quantity rather than flagged.
    for item in body.reservations:
        fee = fees_by_id[item.show_fee_id]
        if fee.one_per_exhibitor and item.quantity > 1:
            raise HTTPException(
                422,
                {
                    "code": "ONE_PER_EXHIBITOR",
                    "message": f"{fee.label} is one per exhibitor.",
                    "show_fee_id": str(fee.id),
                },
            )

    # An Early Move-In Pass moves a stall in early, so an exhibitor books one
    # only with the stall it is for: a stall in the pass's own period (the
    # whole show's pass, any stall), one pass per stall, or for a pass sold per
    # exhibitor, at least one stall. Refused here, where everything else in
    # `stabling` is a flag, because the show office asked for it: a pass with
    # nothing to move in is money taken for nothing.
    #
    # Only passes this save *adds*: a booking already holding one can still be
    # saved for its other lines. The desk's bookings refuse the same way.
    #
    # In a stalling group (migration 216) the stall may be a group-mate's, so
    # the group's booking is what is counted. And a member of a group whose
    # leader pays for everybody's stalls may not add one of their own -- the
    # double payment the leader's choice is there to prevent
    # (`stall_groups.leader_pays_refusal`).
    saved = {r.show_fee_id: r.quantity for r in (show_entry.reservations if show_entry else [])}
    group = await group_for(db, show, exhibitor.id)
    refusal = leader_pays_refusal(group, exhibitor.id, fees_by_id.values(), requested, saved)
    if refusal is not None:
        raise HTTPException(422, refusal)
    others = await group_mates_booking(db, show_id, group, exhibitor.id)
    refusal = pass_refusal(
        fees_by_id.values(),
        pooled_booking([others, requested]),
        pooled_booking([others, saved]),
        {period.id: period for period in periods},
    )
    if refusal is not None:
        raise HTTPException(422, refusal)

    if show_entry is None:
        show_entry = ShowEntry(show_id=show_id, exhibitor_id=exhibitor.id)
        # Initialize the collection before the flush makes the row persistent:
        # assigning to it afterwards would ask SQLAlchemy to diff against a
        # collection it has never loaded, which is a lazy load in an async
        # session (MissingGreenlet). The loaded path is safe because
        # _load_show_entry selectinloads it.
        show_entry.reservations = []
        db.add(show_entry)
        await db.flush()

    show_entry.registered_at = show_entry.registered_at or func.now()
    # Signing up again is the way back in after a cancellation — the same call,
    # the same row, so a back number and any payment history survive it.
    show_entry.cancelled_at = None
    show_entry.cancelled_by_user_id = None
    show_entry.cancellation_reason = None
    show_entry.arrival_date = body.arrival_date
    show_entry.departure_date = body.departure_date
    show_entry.registration_notes = body.notes
    show_entry.stall_request = body.stall_request

    wanted = {
        item.show_fee_id: item.quantity for item in body.reservations if item.quantity > 0
    }
    existing_by_fee = {r.show_fee_id: r for r in (show_entry.reservations or [])}
    if show.status != "PUBLISHED":
        # What the office booked for somebody it added stays booked: this sign-up
        # may add to it, but a stall in use at a running show is not theirs to drop.
        for fee_id, row in existing_by_fee.items():
            wanted[fee_id] = max(row.quantity, wanted.get(fee_id, 0))
    for fee_id, quantity in wanted.items():
        row = existing_by_fee.get(fee_id)
        if row is None:
            # Set here rather than left to the column default: an unset
            # server-default column comes back expired after the INSERT, and
            # reading it below would be a lazy load in an async session.
            show_entry.reservations.append(
                ShowEntryReservation(
                    show_fee_id=fee_id, quantity=quantity, reserved_at=date.today()
                )
            )
        else:
            row.quantity = quantity
    for fee_id, row in existing_by_fee.items():
        if fee_id not in wanted:
            # delete-orphan on the relationship turns this into a DELETE.
            show_entry.reservations.remove(row)

    # The bookmark, if they had one, in the same transaction as the row that
    # supersedes it (migration 136). From here the `show_entries` row is what
    # puts this show on My Shows, and a draft beside it would list it twice.
    await _drop_draft(show_id, exhibitor.id, db)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "You have already signed up for this show")

    # Everybody who signs up leaves with a number. One they asked for is granted
    # on its own endpoint; somebody who asked for nothing gets the lowest free
    # one here, after the sign-up is safely committed, so a collision on the
    # number can never cost them the sign-up. A row that already holds a number
    # -- a cancelled registration signing up again, say -- keeps it.
    await assign_back_number_if_missing(show_entry, db)
    await db.commit()

    show_entry = await _load_show_entry(show_id, exhibitor.id, db)
    reservation_total = sum(
        fee_rate_cents(fees_by_id[r.show_fee_id], r.reserved_at) * r.quantity
        for r in (show_entry.reservations or [])
        if r.show_fee_id in fees_by_id
    )
    return {
        "signup": _signup_out(show_entry),
        "reservation_total_cents": reservation_total,
    }


class CancelSignupBody(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


@router.delete("/signup")
async def cancel_signup(
    show_id: UUID,
    body: CancelSignupBody = CancelSignupBody(),
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Cancel your own registration, up to the cut-off the show company chose.

    While registration is open and, where the company set one, until its
    cut-off (`show_companies.self_cancel_days_before`, migration 157; 0 is until
    the show starts). Past it this returns `CANCELLATION_WINDOW_CLOSED` and the
    exhibitor asks the office, which cancels from the desk. Nothing about the
    money is decided here either way -- payments stay on the row as a credit
    for the office to refund.

    Not a DELETE of the row. See `cancellations.cancel_registration` for what
    goes and what stays, and migration 126 for why the row survives.
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    user_uuid = safe_uuid(x_user_id)
    show = await _load_published_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(user_uuid, db)

    show_entry = await db.execute(
        select(ShowEntry)
        .options(
            selectinload(ShowEntry.reservations),
            selectinload(ShowEntry.side_pot_entries),
        )
        .where(ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor.id)
    )
    show_entry = show_entry.scalar_one_or_none()
    if not is_on_roster(show_entry):
        raise HTTPException(404, "You are not registered for this show")

    # The status half is also the loader's, above; asked again through the
    # rule's own home so widening the loader for some other door cannot quietly
    # widen who may cancel. The date half is the company's cut-off.
    days_before = await self_cancel_days_before(show, db)
    if not may_self_cancel(show.status, show.start_date, days_before):
        raise HTTPException(
            409,
            {
                "code": "CANCELLATION_WINDOW_CLOSED",
                "message": (
                    f"Within {days_before} days of the show the show office "
                    "cancels a registration — message them and they will take "
                    "it off."
                    if days_before and show.status == "PUBLISHED"
                    else "This show is under way, so the show office cancels a "
                    "registration now — message them and they will take it off."
                ),
                "cancellation": cancellation_window(show.status, show.start_date, days_before),
            },
        )

    try:
        await cancel_registration(show_entry, show_id, user_uuid, body.reason, db)
    except CancellationBlocked as blocked:
        raise HTTPException(409, {"code": blocked.code, "message": blocked.message}) from None

    return {"cancelled": True, "show_id": str(show_id)}


# ── This show's copy of the profile ───────────────────────────────────────────
#
# Migration 145. The first three steps of the wizard used to write the
# exhibitor's own profile -- `PATCH /exhibitors/{id}` for the details,
# `exhibitor_registrations` for the memberships, the profile's horse links for
# the horses -- so taking a horse off one show's registration took it off the
# profile. Every write below lands on this show's `show_registration_profiles`
# row instead, and none of them touches the profile. A step keeps reading the
# profile until something in it is changed here; see `registration_profile.py`.
#
# One door still reaches the profile, by decision: a horse *created* during
# registration goes through the add-a-horse wizard onto the profile, and then
# `POST /horses` puts it on this registration too.


class RegistrationDetailsBody(BaseModel):
    """The details step. Same fields and limits as `ExhibitorUpdate`, because
    the form prefills from the profile and a value it could not save back here
    would be one it could never have been prefilled with."""

    date_of_birth: Optional[date] = None
    phone: Optional[str] = Field(default=None, max_length=30)
    address: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)
    emergency_contact_name: Optional[str] = Field(default=None, max_length=200)
    emergency_contact_phone: Optional[str] = Field(default=None, max_length=30)
    parent_guardian_name: Optional[str] = Field(default=None, max_length=200)
    parent_guardian_phone: Optional[str] = Field(default=None, max_length=30)


def _check_internal_key(x_api_key: str) -> None:
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")


@router.put("/details")
async def save_registration_details(
    show_id: UUID,
    body: RegistrationDetailsBody,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Save the details step for this show. The profile is not written.

    A form that says exactly what the profile says is not a change, so pressing
    *Save & continue* over boxes that were only prefilled leaves the step
    following the profile -- a correction made on `/profile` next week still
    reaches this show. Anything else copies the details into the registration
    and keeps them there.
    """
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)
    values = body.model_dump()

    copy = await load_copy(show.id, exhibitor.id, db)
    if owns_details(copy) or not details_match(values, exhibitor):
        copy = copy or await get_or_create_copy(show.id, exhibitor.id, db)
        take_details(copy, exhibitor)
        for field in DETAIL_FIELDS:
            value = values.get(field)
            if isinstance(value, str):
                value = value.strip() or None
            setattr(copy, field, value)
        await db.commit()
        copy = await load_copy(show.id, exhibitor.id, db)

    return await _profile_status(show, exhibitor, copy, db)


# ── Horses on this registration ───────────────────────────────────────────────


class RegistrationHorseBody(BaseModel):
    horse_id: UUID


@router.post("/horses", status_code=204)
async def add_registration_horse(
    show_id: UUID,
    body: RegistrationHorseBody,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Put one of the caller's profile horses on this show's registration.

    How a horse removed from this show comes back, and how one just created in
    the add-a-horse wizard reaches a registration that has stopped following
    the profile. A no-op while the horses step still follows it -- every profile
    horse is already listed -- and for a horse already on the list.
    """
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    profile_links = await profile_horse_links(exhibitor.id, db)
    if body.horse_id not in profile_links:
        # A horse pending its owner's approval is not on the profile yet, and
        # neither is anybody else's horse. The wizard ignores this answer for
        # the first case; the second is not the caller's to enter.
        raise HTTPException(404, "That horse is not on your profile.")

    await add_horse(
        show.id, exhibitor.id, body.horse_id, profile_links[body.horse_id], db
    )
    await db.commit()


@router.delete("/horses/{horse_id}", status_code=204)
async def remove_registration_horse(
    show_id: UUID,
    horse_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take a horse off this show's registration. It stays on the profile.

    This is the bug the change was made for: the button here used to clear the
    horse's creator or drop its rider link, which took it off the profile and
    every other show's picker with it.

    Refused while the horse is entered in a class or enrolled in a futurity at
    this show, the same guard the profile's own removal has: a horse removed out
    from under its entries leaves the exhibitor billed for classes they can no
    longer withdraw from.
    """
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    copy = await load_copy(show.id, exhibitor.id, db)
    links, profile_links = await _registration_horses(show.id, exhibitor.id, copy, db)
    if horse_id not in links:
        raise HTTPException(404, "That horse is not on this registration.")

    entered = await db.scalar(
        select(func.count(Entry.id))
        .join(Class, Entry.class_id == Class.id)
        .where(
            Class.show_id == show.id,
            Entry.exhibitor_id == exhibitor.id,
            Entry.horse_id == horse_id,
        )
    )
    enrolled = await db.scalar(
        select(func.count(FuturityEntry.id))
        .join(ShowEntry, ShowEntry.id == FuturityEntry.show_entry_id)
        .where(
            ShowEntry.show_id == show.id,
            ShowEntry.exhibitor_id == exhibitor.id,
            FuturityEntry.horse_id == horse_id,
        )
    )
    if entered or enrolled:
        what = []
        if entered:
            what.append(f"{entered} class{'' if entered == 1 else 'es'}")
        if enrolled:
            what.append("a futurity")
        raise HTTPException(
            409,
            {
                "code": "HORSE_HAS_ENTRIES",
                "message": (
                    f"This horse is entered in {' and '.join(what)} at this show. "
                    "Withdraw those first, then remove the horse."
                ),
                "entry_count": entered or 0,
            },
        )

    copy = copy or await get_or_create_copy(show.id, exhibitor.id, db)
    take_horses(copy, profile_links)
    for row in list(copy.horses):
        if row.horse_id == horse_id:
            # delete-orphan on the relationship turns this into a DELETE.
            copy.horses.remove(row)
    await db.commit()


# A division whose Show Rules ask for it (`divisions.requires_relationship_to_owner`,
# migration 225) needs the exhibitor's relationship to the horse's owner on each
# entry. Asking it per class meant answering "Self" eight times for eight
# classes, and answering it differently on the eighth was a data error nothing
# would catch. Asked once on the wizard's horses step and copied onto every
# entry at this show from there.

class HorseRelationshipBody(BaseModel):
    relationship_to_owner: Optional[str] = Field(default=None, max_length=200)


@router.put("/horses/{horse_id}/relationship")
async def set_horse_relationship(
    show_id: UUID,
    horse_id: UUID,
    body: HorseRelationshipBody,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Record how the caller is entitled to show a horse, at this show.

    It used to be written to the profile's link row and read by every entry the
    caller made anywhere; it is this registration's answer now, prefilled from
    that row. Answering it is a change to the horses step, so the step stops
    following the profile's horse list -- unless the answer is the one already
    on file, which changes nothing.
    """
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    copy = await load_copy(show.id, exhibitor.id, db)
    links, profile_links = await _registration_horses(show.id, exhibitor.id, copy, db)
    if horse_id not in links:
        raise HTTPException(404, "That horse is not on this registration.")

    value = (body.relationship_to_owner or "").strip() or None
    if value is not None and value not in RELATIONSHIP_OPTIONS:
        # Checked against the same list the picker offers, for the reason a
        # paperwork verification never takes its value from the client: the
        # relationship goes onto an entry the office reports, and free text
        # there is a relationship nobody can report against.
        raise HTTPException(422, "That is not one of the recognised relationships.")

    if owns_horses(copy) or links[horse_id] != value:
        copy = copy or await get_or_create_copy(show.id, exhibitor.id, db)
        take_horses(copy, profile_links)
        for row in copy.horses:
            if row.horse_id == horse_id:
                row.relationship_to_owner = value
        await db.commit()

    return {"horse_id": str(horse_id), "relationship_to_owner": value}


# ── Memberships on this registration ──────────────────────────────────────────


async def _membership_out(show_id: UUID, exhibitor_id: UUID, association_id: UUID, db):
    copy = await load_copy(show_id, exhibitor_id, db)
    for row in copy.memberships if copy else []:
        if row.association_id == association_id:
            # Same shape as the profile's own membership rows, so the one editor
            # component serves both screens.
            return _exhibitor_reg_out(row, await joint_people(db, exhibitor_id, [row]))
    raise HTTPException(404, "Membership not found")


def _membership_association(exhibitor, copy, membership_id: UUID) -> Optional[UUID]:
    """Which association a membership id on the screen refers to.

    The screen prefills from the profile, so until the step is changed the ids
    it holds are the profile's rows -- and even after, the other rows it already
    rendered keep those ids. Both kinds are accepted and resolved to the
    association, which is what is unique on either side.
    """
    rows = list(copy.memberships) if owns_memberships(copy) else []
    for row in rows + list(exhibitor.registrations or []):
        if row.id == membership_id:
            return row.association_id
    return None


@router.post("/memberships", status_code=201)
async def add_registration_membership(
    show_id: UUID,
    body: ExhibitorRegistrationCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Add a membership to this show's registration. The profile is not written.

    Held to the profile's own rule: a breed membership must say when it lapses
    (`_require_expiry_for_breed`), because the desk judges it against the show.
    """
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    if await db.get(Association, body.association_id) is None:
        raise HTTPException(422, "Association not found")
    is_life, expires_at = new_dates(body.is_life, body.expires_at)
    is_joint = body.is_joint
    is_primary = primary_change(None, {"is_joint_primary": body.is_joint_primary}, is_joint)
    await joint_or_refuse(body.association_id, is_joint or is_primary, db)
    number = await _member_number(body.association_id, body.member_number, db, is_joint)
    if is_joint:
        is_life, expires_at = await require_accepted(db, exhibitor.id, body.association_id, number)
    else:
        require_primary_date(is_primary, is_life, expires_at)
        await _require_expiry_for_breed(body.association_id, expires_at, db, is_life)
    membership_type = None if is_joint else await resolve_type(db, body.association_id, body.membership_type_id)
    card = await resolve_card(db, body.association_id, body.rider_card)

    copy = await get_or_create_copy(show.id, exhibitor.id, db)
    take_memberships(copy, exhibitor.registrations or [])
    if any(row.association_id == body.association_id for row in copy.memberships):
        raise HTTPException(
            409, "A membership for this association is already on this registration"
        )
    row = ShowRegistrationMembership(
        id=uuid.uuid4(),
        association_id=body.association_id,
        member_number=number,
        expires_at=expires_at,
        is_life=is_life,
        is_joint=is_joint,
        is_joint_primary=is_primary,
    )
    set_type(row, membership_type)
    set_card(row, card)
    copy.memberships.append(row)
    await db.commit()
    return await _membership_out(show.id, exhibitor.id, body.association_id, db)


@router.patch("/memberships/{membership_id}")
async def update_registration_membership(
    show_id: UUID,
    membership_id: UUID,
    body: ExhibitorRegistrationUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Correct a membership on this show's registration: its number, its date or
    type, or the rider card on it, each on the terms the profile's own edit is
    (`people.update_exhibitor_registration`). The profile's row is not touched."""
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    copy = await load_copy(show.id, exhibitor.id, db)
    association_id = _membership_association(exhibitor, copy, membership_id)
    if association_id is None:
        raise HTTPException(404, "Membership not found")

    fields = body.model_dump(exclude_unset=True)
    type_sent = "membership_type_id" in fields
    if type_sent:
        membership_type = await resolve_type(db, association_id, fields["membership_type_id"])
    if "rider_card" in fields:
        card = await resolve_card(db, association_id, body.rider_card)

    copy = copy or await get_or_create_copy(show.id, exhibitor.id, db)
    take_memberships(copy, exhibitor.registrations or [])
    row = next((m for m in copy.memberships if m.association_id == association_id), None)
    if row is None:
        raise HTTPException(404, "Membership not found")
    # On the profile's own terms, a joint membership's agreement included.
    change = await membership_change(db, exhibitor.id, association_id, row, fields)
    change.apply(row)
    if change.is_joint:
        set_type(row, None)
    elif type_sent:
        set_type(row, membership_type)
    if "rider_card" in fields:
        set_card(row, card)
    await db.commit()
    return await _membership_out(show.id, exhibitor.id, association_id, db)


@router.delete("/memberships/{membership_id}", status_code=204)
async def remove_registration_membership(
    show_id: UUID,
    membership_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take a membership off this show's registration. It stays on the profile."""
    _check_internal_key(x_api_key)
    show = await _load_registration_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    copy = await load_copy(show.id, exhibitor.id, db)
    association_id = _membership_association(exhibitor, copy, membership_id)
    if association_id is None:
        raise HTTPException(404, "Membership not found")

    copy = copy or await get_or_create_copy(show.id, exhibitor.id, db)
    take_memberships(copy, exhibitor.registrations or [])
    for row in list(copy.memberships):
        if row.association_id == association_id:
            copy.memberships.remove(row)
    await db.commit()


# ── Back number ──────────────────────────────────────────────

class BackNumberRequestBody(BaseModel):
    """`null` clears the request. Bounded because a back number is worn on a
    person's back — four digits is already generous for a cloth number."""

    preferred_back_number: Optional[int] = Field(default=None, ge=1, le=9999)
    # Which horse the number is for, at a show that numbers horses (migration
    # 161) or each exhibitor on each horse (migration 178). Ignored at a show
    # that numbers exhibitors.
    horse_id: Optional[UUID] = None


async def _horse_numbers_out(show: Show, exhibitor_id: UUID, db: AsyncSession) -> list[dict]:
    """The horses this exhibitor has entered, each with the number they wear on
    it -- the horse's at a show that numbers horses (migration 161), theirs on
    it at one that numbers pairs (migration 178). Empty at a show that numbers
    exhibitors."""
    table = number_table(number_kind(show))
    if table is None:
        return []
    model = table.model
    rows = await db.execute(
        select(Horse.id, Horse.name, model.back_number, model.preferred_back_number)
        .join(Entry, Entry.horse_id == Horse.id)
        .join(Class, Class.id == Entry.class_id)
        .outerjoin(
            model,
            and_(model.show_id == show.id, *table.matches(table.key(exhibitor_id, Horse.id))),
        )
        .where(Class.show_id == show.id, Entry.exhibitor_id == exhibitor_id)
        .distinct()
    )
    out = [
        {
            "horse_id": str(horse_id),
            "horse_name": name,
            "back_number": number,
            "preferred_back_number": asked,
        }
        for horse_id, name, number, asked in rows.all()
    ]
    out.sort(key=lambda h: (h["back_number"] is None, h["back_number"] or 0, h["horse_name"].lower()))
    return out


def _back_number_taken(wanted: int) -> HTTPException:
    return HTTPException(
        409,
        {
            "code": "BACK_NUMBER_TAKEN",
            "message": (
                f"Back number {wanted} is already taken at this show. "
                "Pick a different one."
            ),
        },
    )


@router.put("/back-number")
async def request_back_number(
    show_id: UUID,
    body: BackNumberRequestBody,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Ask for a back number, and get it when nothing else at the show holds it.

    This grants outright rather than queueing a request for the office to
    approve. A number nobody else wants is not a decision anyone needs to make,
    and a "preference" that still leaves the exhibitor waiting on a secretary
    is the workflow this replaces, with an extra table. The office keeps every
    power it had: the desk can renumber anyone, and `preferred_back_number`
    survives that so staff can still see what was asked for.

    Only while the show is PUBLISHED. `_load_published_show_or_403` closes this
    the moment the show goes ACTIVE, which is the right boundary — by then
    numbers are printed, hanging on backs, and written on the judge's cards.

    Clearing (`null`) drops the *wish*, never the number already issued. Giving
    a number back is not something anyone asks for at a horse show, and
    releasing an assignment the office may have made independently would be a
    surprising thing for an empty text box to do.
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    show = await _load_published_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    show_entry = await _load_show_entry(show.id, exhibitor.id, db)
    if not is_on_roster(show_entry):
        raise HTTPException(
            409,
            {
                "code": "SHOW_SIGNUP_REQUIRED",
                "message": (
                    "Sign up for this show before choosing a back number."
                ),
            },
        )

    wanted = body.preferred_back_number

    if number_kind(show) != PER_EXHIBITOR:
        return await _request_horse_number(show, exhibitor.id, body.horse_id, wanted, show_entry, db)

    if wanted is not None and wanted != show_entry.back_number:
        # Checked before writing so the common collision gets a message naming
        # the number, rather than an IntegrityError we can only report vaguely.
        # The constraint is still what makes it safe — see the except below.
        clash = await db.execute(
            select(ShowEntry.id).where(
                ShowEntry.show_id == show.id,
                ShowEntry.back_number == wanted,
                ShowEntry.id != show_entry.id,
            )
        )
        if clash.first() is not None:
            raise _back_number_taken(wanted)

    show_entry.preferred_back_number = wanted
    if wanted is not None:
        show_entry.back_number = wanted

    try:
        await db.commit()
    except IntegrityError:
        # Two exhibitors asking for the same free number in the same instant.
        # The unique constraint on (show_id, back_number) is the real guard,
        # and this is it firing. Only reachable when a number was written:
        # clearing the wish touches no constrained column.
        await db.rollback()
        raise _back_number_taken(wanted) from None

    show_entry = await _load_show_entry(show.id, exhibitor.id, db)
    return {"signup": _signup_out(show_entry)}


async def _request_horse_number(
    show: Show,
    exhibitor_id: UUID,
    horse_id: Optional[UUID],
    wanted: Optional[int],
    show_entry: ShowEntry,
    db: AsyncSession,
) -> dict:
    """`PUT .../back-number` at a show that numbers horses (migration 161) or
    each exhibitor on each horse (migration 178): the same grant-outright rule,
    applied to one of the exhibitor's horses.

    The horse has to be one they have entered here. At a horse-numbered show a
    horse shown by two exhibitors has one number, so either of them may ask
    for it -- the second ask simply replaces the first, as a renumber at the
    desk would. At a pair-numbered show the number is this exhibitor's own on
    that horse, and asking touches nobody else's.
    """
    if horse_id is None:
        raise HTTPException(
            422,
            "This show gives a back number for each horse. Say which horse it is for.",
        )
    table = number_table(number_kind(show))
    key = table.key(exhibitor_id, horse_id)
    model = table.model
    entered = await db.execute(
        select(Horse.name)
        .join(Entry, Entry.horse_id == Horse.id)
        .join(Class, Class.id == Entry.class_id)
        .where(
            Class.show_id == show.id,
            Entry.exhibitor_id == exhibitor_id,
            Entry.horse_id == horse_id,
        )
        .limit(1)
    )
    if entered.first() is None:
        raise HTTPException(
            409,
            {
                "code": "HORSE_NOT_ENTERED",
                "message": "Enter this horse in a class first -- its number comes with its first entry.",
            },
        )

    row = (
        await db.execute(
            select(model).where(model.show_id == show.id, *table.matches(key))
        )
    ).scalar_one_or_none()

    if wanted is not None and (row is None or wanted != row.back_number):
        clash = await db.execute(
            select(model.id).where(
                model.show_id == show.id,
                model.back_number == wanted,
                ~and_(*table.matches(key)),
            )
        )
        if clash.first() is not None:
            raise _back_number_taken(wanted)

    if row is None:
        row = table.new_row(show.id, key)
        db.add(row)
    row.preferred_back_number = wanted
    if wanted is not None:
        row.back_number = wanted

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _back_number_taken(wanted) from None

    horses = await _horse_numbers_out(show, exhibitor_id, db)
    return {
        "signup": _signup_out(show_entry),
        "horse_number": next((h for h in horses if h["horse_id"] == str(horse_id)), None),
        "horse_numbers": horses,
    }


# ── Endpoints ─────────────────────────────────────────────────────────────────

async def _drop_draft(show_id: UUID, exhibitor_id: UUID, db: AsyncSession) -> None:
    """Forget the bookmark for this (show, exhibitor).

    Called when they sign up -- from then on the `show_entries` row is the
    record and My Shows lists the show as a registration rather than as
    something half-started -- and when they dismiss it outright. Not committed
    here: the caller owns the transaction, and on the sign-up path the delete
    belongs in the same unit of work as the row that supersedes it.
    """
    existing = await db.execute(
        select(ShowRegistrationDraft).where(
            ShowRegistrationDraft.show_id == show_id,
            ShowRegistrationDraft.exhibitor_id == exhibitor_id,
        )
    )
    draft = existing.scalar_one_or_none()
    if draft is not None:
        await db.delete(draft)


@router.post("/draft", status_code=204)
async def start_registration_draft(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Bookmark this show as one the caller has started registering for.

    Fired by the registration screen when it opens. It exists because the first
    three steps of the wizard leave nothing against the show until something in
    them is changed -- they read the exhibitor's own profile -- so somebody who opened
    the form, saw they needed the horse's Coggins and closed the tab left no
    trace at all, and My Shows had nothing to remind them with.

    **Every failure here is silent, and that is the point.** This is a beacon on
    a page load, not an action the exhibitor took: a caller who is not an
    exhibitor, or who is already signed up, gets 204 and no row rather than an
    error, because the alternative is a registration screen showing somebody a
    red box about a bookmark they never asked for. Nothing downstream depends
    on the row existing.

    Idempotent -- reopening the screen only moves `last_opened_at`, which is
    what My Shows sorts on.
    """
    show = await db.get(Show, show_id)
    # A bookmark points at a form. Registration closes after the last day to sign
    # up online (migration 159), or when the show is over, so a draft for anything
    # else would point at a screen that turns them away -- see
    # `self_entry.signup_open`.
    if show is None or not signup_open(show.status, show.entry_deadline) or await signup_paused(db, [show]):
        return

    exhibitor_result = await db.execute(
        select(Exhibitor).where(Exhibitor.user_id == safe_uuid(user_id))
    )
    exhibitor = exhibitor_result.scalar_one_or_none()
    if exhibitor is None:
        return

    # Already on the roster in some form -- signed up, cancelled, or a shell row
    # the office created. All three already put this show on My Shows with a
    # record of its own, and a bookmark beside it would be the same show twice.
    show_entry = await db.execute(
        select(ShowEntry.id).where(
            ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor.id
        )
    )
    if show_entry.scalar_one_or_none() is not None:
        await _drop_draft(show_id, exhibitor.id, db)
        await db.commit()
        return

    existing = await db.execute(
        select(ShowRegistrationDraft).where(
            ShowRegistrationDraft.show_id == show_id,
            ShowRegistrationDraft.exhibitor_id == exhibitor.id,
        )
    )
    draft = existing.scalar_one_or_none()
    if draft is None:
        db.add(
            ShowRegistrationDraft(show_id=show_id, exhibitor_id=exhibitor.id)
        )
    else:
        draft.last_opened_at = func.now()

    try:
        await db.commit()
    except IntegrityError:
        # Two tabs opening the screen at once. The row exists either way, which
        # is the whole outcome this endpoint is after.
        await db.rollback()


@router.delete("/draft", status_code=204)
async def dismiss_registration_draft(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """"I am not entering this show" -- drop the bookmark from My Shows.

    Deletes rather than marking. A dismissal is not a decision worth keeping:
    somebody who opens the registration screen again has changed their mind,
    and the honest response is to bookmark it again rather than to remember
    that they once said no. That also keeps the table to what it claims to
    hold -- registrations in progress.

    Deliberately not status-scoped, unlike the rest of this router. Those
    endpoints close because they *change a registration*; this one clears a
    bookmark, and a stale bookmark on a show that has since closed its sign-up is
    exactly the one somebody wants rid of.
    """
    exhibitor_result = await db.execute(
        select(Exhibitor).where(Exhibitor.user_id == safe_uuid(user_id))
    )
    exhibitor = exhibitor_result.scalar_one_or_none()
    if exhibitor is None:
        return
    await _drop_draft(show_id, exhibitor.id, db)
    await db.commit()


@router.get("/preview")
async def preview_registration(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Return the published-show classes the caller can register for, along
    with the horses on their registration for this show and existing entries.

    The frontend uses this to render the registration form: a horse picker per
    class, with already-entered (class, horse) combinations preselected.

    Open while the show is ACTIVE too, for the class doors and for a sign-up
    that is still open. Each class says whether it is under way or completed, and
    each entry whether its exhibitor may still scratch it, so the screen offers
    exactly what `POST /` and `DELETE /entries/{id}` will accept.
    """
    # Readable whenever the class page is, even where the class doors have shut
    # (`self_entry_closes = on_date` past its day, or `office_only` at
    # any): the page still lists what they are entered in, and `registration`
    # says the doors are shut.
    show = await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    # The bodies this show runs under. The same list the membership checklist
    # is built from, so the exhibitor's card and the horse's papers are judged
    # against one set of associations rather than two that can drift apart --
    # less WSCA and MNSPHC, which number nothing, horses included.
    # Only while the show's rules check registration papers: once the office
    # has turned that off, a missing number is not GaitDesk's to flag.
    association_pairs = await registration_associations(show, db)

    classes_result = await db.execute(
        select(Class)
        .options(
            selectinload(Class.associations).selectinload(ClassAssociation.association),
            # The division, whose Show Rules say what an entry in it needs.
            # Eager-loaded because the payload below reads it per class, and a
            # lazy relationship in an async request is a MissingGreenlet rather
            # than a slow query.
            selectinload(Class.division),
        )
        .where(Class.show_id == show_id, Class.status != "CLOSED")
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    classes = classes_result.scalars().all()
    # Whose each class is (`whose.py`), which the picker marks it with.
    owner_codes = await codes_of(db, (c.division_association_id for c in classes))
    # Which classes take several horses from one exhibitor, and the show's
    # ceiling where one does (migration 210) -- read from the same
    # `horse_rider_rules` answers the POST holds the exhibitor to.
    preview_disciplines = await discipline_names(db, (c.discipline_id for c in classes))
    preview_facts = await class_facts(db, classes)
    preview_rules = await full_rules(db, show)

    # The horses on this show's registration -- the profile's until the horses
    # step is changed here, its own rows after (migration 145) -- with the
    # relationship this show holds for each.
    copy = await load_copy(show.id, exhibitor.id, db)
    view = ShowExhibitorView(exhibitor, copy)
    relationship_by_horse, profile_links = await _registration_horses(
        show.id, exhibitor.id, copy, db
    )
    horse_ids = set(relationship_by_horse)
    horses: list[Horse] = []
    # Advisory only. This used to decide whether the horse could be entered at
    # all; it now tells the exhibitor what to sort out before they ship in, and
    # the same evaluation reaches the show office through the desk and
    # `GET /shows/{id}/health-flags` so staff can chase it. Shared with the
    # office so the two can never disagree about a horse — same documents, same
    # requirements, same deadline.
    health_by_horse_id: dict[UUID, list[dict]] = {}
    registrations_by_horse: dict[UUID, list] = {}
    if horse_ids:
        horses_result = await db.execute(
            select(Horse).where(Horse.id.in_(horse_ids)).order_by(Horse.name)
        )
        horses = horses_result.scalars().all()
        health_by_horse_id = await health_by_horse(list(horse_ids), show, db)

        # Which associations each horse holds papers with. One query for every
        # horse rather than a relationship read per horse, and it feeds two
        # things at once: what the picker prints beside a horse, and the
        # warnings `horse_registration_flags` derives from the gap between that
        # and what the show runs under.
        reg_rows = await db.execute(
            select(HorseRegistration)
            .options(selectinload(HorseRegistration.association))
            .where(HorseRegistration.horse_id.in_(horse_ids))
        )
        for row in reg_rows.scalars().all():
            registrations_by_horse.setdefault(row.horse_id, []).append(row)

    # Who else owns each horse, and whose membership each person is on
    # (migration 246), going by the memberships on this registration.
    horse_ties = await load_horse_ties(
        db, horses, members_of(exhibitor.id, exhibitor.full_name, view.registrations), [exhibitor.id],
    )
    on_membership = await joint_people(db, exhibitor.id, view.registrations)

    # Profile horses this registration no longer lists, so the horses step can
    # offer them back. Empty while the step follows the profile, when every one
    # of them is already listed.
    dropped_ids = set(profile_links) - horse_ids
    other_profile_horses: list[Horse] = []
    if dropped_ids:
        dropped_result = await db.execute(
            select(Horse).where(Horse.id.in_(dropped_ids)).order_by(Horse.name)
        )
        other_profile_horses = dropped_result.scalars().all()

    # `class_` and `horse` come along because `build_bill` reads both. The
    # screen's entered-class table *is* the bill's class lines, so the fee shown
    # beside a class is the fee the office will collect. Not filtered to open
    # classes: a class that closed after the entry went in is still owed for,
    # and dropping it here would quietly shrink the total.
    existing_result = await db.execute(
        select(Entry)
        .join(Class, Entry.class_id == Class.id)
        .options(selectinload(Entry.class_), selectinload(Entry.horse))
        .where(Class.show_id == show_id, Entry.exhibitor_id == exhibitor.id)
    )
    existing = existing_result.scalars().all()

    # The rider's live entries as the class conflicts read them (migration
    # 228), so a class one of them rules out is greyed out before it is ticked.
    rider_entries = [
        EntryFacts(
            class_id=e.class_id,
            exhibitor_id=exhibitor.id,
            horse_id=e.horse_id,
            division_id=e.class_.division_id,
            discipline_id=e.class_.discipline_id,
            team=is_team_class(e.class_),
            class_date=e.class_.class_date,
        )
        for e in existing
        if e.status != "WITHDRAWN" and e.class_ is not None
    ]

    def conflict_reason(c) -> Optional[str]:
        if not preview_rules.conflicts:
            return None
        breaches = conflict_breaches(
            preview_rules,
            preview_facts[c.id],
            EntryFacts(class_id=c.id, exhibitor_id=exhibitor.id, horse_id=None),
            rider_entries,
            you=True,
        )
        return breaches[0].message if breaches else None

    # The clubs team seats ride for, where not the rider's primary (migration 193).
    seat_clubs = await seat_clubs_for(db, [e.id for e in existing])

    # Which of those already have a placing or a score on a judge's card, so the
    # screen can say which it will no longer scratch. One query for the lot.
    with_results: set[UUID] = set()
    if existing:
        result_rows = await db.execute(
            select(Result.entry_id)
            .where(Result.entry_id.in_([e.id for e in existing]))
            .distinct()
        )
        with_results = {entry_id for (entry_id,) in result_rows.all()}

    show_entry = await _load_show_entry(show_id, exhibitor.id, db)

    # The show's side pots, for the class payload below. A class an open pot
    # bundles cannot be entered without buying into it, so the picker needs the
    # pot's name and price up front — and whether this exhibitor has already
    # bought in, since a second class in the same pot asks for nothing more.
    preview_pots = await load_show_pots(show_id, db)
    joined_pot_ids_for_exhibitor = side_pot_joined_ids(
        preview_pots, show_entry.id if show_entry else None
    )
    # Levels (migration 240): what each leveled class asks, and what this
    # show's copy and the profiles already answer for the show's year, so the
    # screen asks only the rest.
    preview_levelings = await class_levelings(classes, db)
    preview_level_answers = (
        known_out(
            await known_answers(
                exhibitor_id=exhibitor.id,
                horse_ids=horse_ids,
                show_year=show.start_date.year,
                registration_id=copy.id if copy else None,
                db=db,
            )
        )
        if preview_levelings
        else []
    )

    return {
        # Null until show sign-up is done. The screen reads this to send the
        # exhibitor to sign-up first rather than letting them fill in a class
        # picker the POST would reject.
        "signup": _signup_out(show_entry),
        # What the show would want to know about their stalls now that classes
        # are entered -- a horse showing on a day none of their horse stalls
        # covers, a tack stall short of horses (migration 194). A flag with a
        # link back to the stalls, never a refusal: `stabling.stall_checks`.
        "stall_checks": (
            await stall_checks_for_exhibitor(db, show, exhibitor.id)
            if is_on_roster(show_entry)
            else []
        ),
        # Who a back number belongs to at this show (migrations 161, 178).
        # Where it is the horse or the pair, `horse_numbers` carries one per
        # horse they have entered, and the exhibitor's own
        # `signup.back_number` is not issued.
        "back_number_per": show.back_number_per or "exhibitor",
        "horse_numbers": await _horse_numbers_out(show, exhibitor.id, db),
        # Step one. The screen locks the stalls half on this, the same way it
        # locks the classes half on `signup` — and `PUT /signup` refuses on the
        # identical list, so the lock and the refusal cannot disagree.
        "profile": await _profile_status(show, exhibitor, copy, db),
        # The memberships on this registration -- the profile's until the
        # memberships step is changed here. Sent with the preview rather than
        # fetched separately because both halves are already loaded, and the
        # membership row on the checklist above is built from these same rows.
        "registrations": [_exhibitor_reg_out(r, on_membership) for r in (view.registrations or [])],
        # Whether cancelling is still the exhibitor's to do, and by when.
        "cancellation": cancellation_window(
            show.status, show.start_date, await self_cancel_days_before(show, db)
        ),
        # Whether signing up and entering classes are still theirs to do, and
        # until when (migration 159). `class_entry_open` false means the class
        # doors refuse everything, whatever each class's own state says.
        "registration": registration_window(show, paused=show.id in await signup_paused(db, [show])),
        "show": {
            "id": str(show.id),
            "name": show.name,
            "status": show.status,
            "start_date": show.start_date,
            "end_date": show.end_date,
            # The codes of the breed associations it runs under; none at an Open
            # show (migration 256), and the first alone for older pages.
            "breed_association_codes": breed_codes(show),
            "breed_association_code": breed_code(show),
            # Whose papers every horse is flagged without: each of the show's
            # associations that gives horses a number.
            "papers_association_codes": [code for _, code in association_pairs],
            # Whether there is a stalls, shavings & camping step at all. A show
            # that sells none of them (its Lodging step skipped or left empty)
            # registers without one: finishing the horses step is the sign-up.
            "offers_lodging": offers_lodging(show.fees or []),
        },
        "exhibitor": {
            "id": str(exhibitor.id),
            "full_name": exhibitor.full_name,
        },
        # The Levels already answered for this show's year (migration 240):
        # this show's copy first, then the exhibitor's and the horses'
        # profiles. A question a ticked class asks that is not here is asked.
        "levels": {"show_year": show.start_date.year, "answers": preview_level_answers},
        "classes": [
            {
                "id": str(c.id),
                "class_number": c.class_number,
                "class_name": c.class_name,
                "class_date": c.class_date,
                "score_type": c.score_type,
                # Where a second horse is allowed: an individually worked class
                # -- pattern or timed -- is judged one horse at a time, so one
                # exhibitor may show several in it; everything else is once per
                # exhibitor. `horse_limit` is the most different horses one
                # rider may show where this class is counted (migration 210),
                # None for none; classes sharing a `horse_scope` are counted
                # together. Only what a picker needs -- the POST holds the
                # exhibitor to every rule.
                "several_horses": rides_several_horses(c, preview_disciplines.get(c.discipline_id)),
                **picker_limits(preview_rules, preview_facts[c.id]),
                # The price the show set, how it is charged (migration 259), and
                # what that makes one entry here: nothing where the price is
                # charged once over several classes.
                "entry_fee_cents": c.entry_fee_cents,
                "entry_fee_unit": class_fee_unit(c),
                "entry_cents": class_fee_cents(show, c),
                # The office made it free (migration 166), so the picker says
                # "Free" rather than leaving the price blank.
                "is_free": c.is_free,
                # Where the ring has got to (`self_entry.py`). A class under way
                # or completed is not offered for entry; a completed one cannot
                # be scratched from here either.
                "under_way": class_under_way(c),
                "completed": class_completed(c),
                # Reached by placing first or second in a qualifying class, not
                # by signing up (migration 129). Sent so the picker can leave it
                # out and say why -- offering a Grand & Reserve Champion class in
                # a dropdown is offering something nobody can accept, and the
                # POST refuses it anyway.
                "entered_by_qualification": c.entered_by_qualification,
                # Ridden by a team of this many riders (migration 192), or None.
                # Whoever enters it names the rest of the team afterwards.
                "team_size": c.team_size if is_team_class(c) else None,
                # What the class's division asks of an entry (Show Rules,
                # migration 225): the relationship to the horse's owner, a
                # signed statement in the organizer's words, a competition
                # card. None when it asks nothing. Flags, never a refusal.
                "requirements": requirements_summary(c.division),
                # What the class asks about the rider's and the horse's level
                # (migration 240, `class_levels`), or None. A horse's question
                # must be answered, an exhibitor's is asked.
                "levels": (
                    leveling_out(preview_levelings[c.id]) if c.id in preview_levelings else None
                ),
                # Why this rider may not enter it -- outside the division's
                # rider ages as the division counts them, or no date of birth
                # to count from (`division_ages`) -- or None. The picker greys
                # the class out with it; the POST refuses the same entry.
                "age_refusal": age_reason(c.division, view.date_of_birth, show.start_date),
                # A class this rider's entries rule out under the show's class
                # conflicts (migration 228) -- those that follow the rider; one
                # that follows a horse waits for the horse, at the POST.
                "conflict_refusal": conflict_reason(c),
                # Whose class it is, by code, and None for an open one.
                "association_code": owner_codes.get(c.division_association_id),
                # Which clubs sanction this class, and what that adds to the
                # entry — not every class at a sanctioned show carries a
                # sanction fee (migration 113).
                "sanctioning_codes": [
                    row.association.code
                    for row in (c.sanctioning or [])
                    if row.association is not None
                ],
                "sanction_cents": _class_sanction_cents(show, c),
                # The show's own per-class fees one entry here would be charged
                # -- a "$5 per judge, per class" assessment on a $0 class. The
                # picker quotes them before the press, from the same rule the
                # bill charges by (`billing.per_class_charges`), rather than
                # saying "No entry fee" over a class that costs $5.
                "per_class_charges": [
                    {"label": charge["label"], "cents": charge["cents"]}
                    for charge in per_class_charges(show.fees or [], c, judges_counted(show, [c])[0])
                ],
                # The open side pots this class is bundled into, and what each
                # costs. Entering the class means buying into one of them, so
                # the picker has to show the choice and its price before the
                # press rather than surface it as a refusal afterwards. Empty
                # for the great majority of classes, which no pot names.
                "side_pots": [
                    {
                        "id": str(pot.id),
                        "name": pot.name,
                        "entry_fee_cents": pot.entry_fee_cents,
                        "joined": pot.id in joined_pot_ids_for_exhibitor,
                    }
                    for pot in pots_covering_class(preview_pots, c.id)
                ],
            }
            for c in classes
        ],
        # `health` is a warning, never a gate: every horse on the profile can be
        # entered. The show office sees the same flags and follows up.
        "horses": [
            {
                "id": str(h.id),
                "name": h.name,
                # What this horse is registered with, and what the show would
                # ask for that is not there. Warnings only: refusing the entry
                # would not register the horse, a number can be typed in from
                # the phone in somebody's hand, and whether the papers describe
                # this animal is a question only the desk can answer. Same
                # reasoning as health paperwork -- see `horse_eligibility.py`.
                "registrations": registration_codes(
                    registrations_by_horse.get(h.id, [])
                ),
                "registration_flags": horse_registration_flags(
                    h,
                    association_pairs,
                    {
                        r.association_id
                        for r in registrations_by_horse.get(h.id, [])
                    },
                ),
                # How this exhibitor is entitled to show this horse. Derived
                # from ownership wherever it can be -- somebody showing their
                # own horse is "Self" and there is nothing to ask -- and only
                # stored for a horse somebody else owns, where no record
                # anywhere says how the two are related.
                "relationship_to_owner": effective_relationship(
                    h, exhibitor.id, relationship_by_horse.get(h.id)
                ),
                # True when the answer came from the horse's own record rather
                # than from an answer somebody typed. The screen states it
                # instead of offering a picker.
                "owns_horse": owns_horse(h, exhibitor.id),
                # Whether they own it, co-own it or ride it, with whom, and the
                # associations they are on the owner's membership with
                # (migration 246). Said on the screen, asked of nobody.
                "tie": horse_ties.tie(h, exhibitor.id),
                # How many classes at *this* show it is entered in. Removing a
                # horse from the registration is refused while it is down the
                # card, so the control says what it would cost rather than
                # offering a button the endpoint will turn down.
                "entered_class_count": sum(
                    1 for e in existing if e.horse_id == h.id
                ),
                # Who the relationship is being asked *about*, so the question
                # names a person rather than "this horse's owner". Only the
                # free-text column: the owning exhibitor's own name would mean
                # a join to serve a label, and a horse whose owner has an
                # account is one the exhibitor was given access to by that
                # person, who they can therefore name themselves.
                "owner_name": h.owner_name,
                # `file_snapshot` is the desk's staleness bookkeeping and
                # means nothing to an exhibitor. The staff endpoints drop it via
                # their response_model; this one has none, so it is dropped here.
                "health": [
                    {k: v for k, v in check.items() if k != "file_snapshot"}
                    for check in health_by_horse_id.get(h.id, [])
                ],
            }
            for h in horses
        ],
        # On the profile, and taken off this registration. Offered back on the
        # horses step; never enterable until they are.
        "other_profile_horses": [
            {"id": str(h.id), "name": h.name} for h in other_profile_horses
        ],
        # Which (class, horse) pairs are already taken. Display comes from
        # `bill.class_lines`; this list is what the pickers filter against.
        "existing_entries": [
            {
                "id": str(e.id),
                "class_id": str(e.class_id),
                "horse_id": str(e.horse_id) if e.horse_id else None,
                # A scratch the office made at the desk stays on file as
                # WITHDRAWN. It still holds the horse's place in the class, but
                # it is not a horse being shown, so it does not count toward
                # the show's ceiling on horses (migration 210).
                "status": e.status,
                # Why the exhibitor can no longer scratch this entry themselves
                # -- the class has started or finished, or the horse has a
                # result -- or null. The same rule `DELETE /entries/{id}` refuses on.
                "scratch_locked": (
                    (scratch_refusal(e.class_, e.id in with_results) or {}).get("message")
                    if e.class_ is not None
                    else None
                ),
                # The rest of the team in a team class (migration 192), how many
                # riders are still to be named, and why the team can no longer
                # be changed here, if it cannot -- the class doors' own rule.
                **(
                    {
                        **team_out(e.class_, teammates_of(e), seat_clubs, e),
                        "team_locked": (entry_refusal(e.class_) or {}).get("message"),
                    }
                    if e.class_ is not None and is_team_class(e.class_)
                    else {}
                ),
            }
            for e in existing
        ],
        # Teams somebody else entered with this exhibitor on them (migration
        # 192). Their entry, their bill -- listed so the class page says this
        # rider rides in the class too.
        "team_rides": await _team_rides(show_id, exhibitor.id, db),
        # What this show costs so far, straight from `billing.build_bill` — the
        # same call behind the My Shows bill and the office's account screen.
        # Entries commit one at a time now, so there is always a real bill to
        # quote; the batch form this replaced had to add the fees up in the
        # browser, which is the disagreement billing.py exists to prevent.
        "bill": build_bill(
            show,
            existing,
            show_entry.reservations if show_entry else [],
            await load_billable_futurities(
                show_id, [show_entry.id] if show_entry else [], db
            ),
            # The pots they are in. Entering a bundled class is what buys them
            # in, so the buy-in has to be quoted on the screen that takes the
            # entry rather than discovered on the bill afterwards.
            billed_pots(preview_pots, show_entry.id if show_entry else None),
            list(show_entry.adjustments) if show_entry else [],
        ),
    }


def _level_refusal(unanswered: list, horses_by_id: dict, show_year: int) -> dict:
    """The 409 for a horse's level nobody has answered, naming each question
    so the screen can ask it. Levels run by calendar year (SHW251), and the
    show's is the one asked: a January show is entered in December."""
    first = unanswered[0]
    horse = horses_by_id.get(first.horse_id)
    horse_name = horse.name if horse is not None else "this horse"
    return {
        "code": "LEVEL_ANSWER_REQUIRED",
        "message": (
            f"Say whether {horse_name} is eligible for {LEVEL_LABELS[first.level]} in "
            f"{first.class_name} for {show_year}. Its profile does not say, and the class asks."
        ),
        "questions": [
            {
                "association_id": str(q.association_id),
                "subject": q.subject,
                "horse_id": str(q.horse_id) if q.horse_id else None,
                "division": q.division,
                "class_key": q.class_key,
                "class_name": q.class_name,
                "level": q.level,
            }
            for q in unanswered
        ],
    }


@router.post("/", response_model=ShowRegistrationResult, status_code=201)
async def register_for_show(
    show_id: UUID,
    body: ShowRegistrationCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    user_uuid = safe_uuid(x_user_id)
    show = await _load_entry_window_show_or_403(show_id, db)
    await _refuse_while_paused(show, db)
    exhibitor = await _load_exhibitor_for_user(user_uuid, db)

    # Every horse has to be on this show's registration -- the profile's horses
    # until the horses step was changed here, the registration's own list after.
    # Checked before anything touches the database.
    requested_horse_ids = {item.horse_id for item in body.entries}
    copy = await load_copy(show.id, exhibitor.id, db)
    relationship_by_horse, _profile_links = await _registration_horses(
        show.id, exhibitor.id, copy, db
    )
    not_yours = requested_horse_ids - set(relationship_by_horse)
    if not_yours:
        raise HTTPException(
            403,
            "One or more horses are not on your registration for this show. "
            "Add them on the horses step first.",
        )

    # Resolve classes once, with association data for validation rules.
    requested_class_ids = {item.class_id for item in body.entries}
    classes_result = await db.execute(
        select(Class)
        .options(
            selectinload(Class.associations).selectinload(ClassAssociation.association),
            selectinload(Class.division),
        )
        .where(Class.id.in_(requested_class_ids))
    )
    classes_by_id = {c.id: c for c in classes_result.scalars().all()}
    for class_id in requested_class_ids:
        cls = classes_by_id.get(class_id)
        if not cls or cls.show_id != show_id:
            raise HTTPException(400, "One or more classes do not belong to this show")
        if cls.status == "CLOSED":
            raise HTTPException(
                400,
                f"{class_label(cls)} is closed and not "
                "accepting entries.",
            )
        # Under way or already run. Only reachable at a running show, where this
        # door now stays open -- a late entry into a class in the ring is the
        # gate's and the office's to take (`self_entry.py`).
        refusal = entry_refusal(cls)
        if refusal:
            raise HTTPException(409, {**refusal, "class_id": str(cls.id)})
        # A Grand & Reserve Champion class is reached by placing first or second
        # in a qualifying class, not by signing up for it (migration 129).
        # Refused rather than flagged, and this is not the health-paperwork rule
        # bending: a missing Coggins can be produced at the desk, but nobody can
        # produce a placing in a class that has not been judged yet. The show
        # office still enters these from the desk -- the office is standing there
        # when the judge calls the horses back, and the app has no idea which
        # classes feed which championship.
        if cls.entered_by_qualification:
            raise HTTPException(
                409,
                {
                    "code": "CLASS_BY_QUALIFICATION",
                    "message": (
                        f"{class_label(cls)} is not "
                        "entered directly -- the top two from each qualifying "
                        "class are called back to it. Enter the qualifying "
                        "class instead."
                    ),
                    "class_id": str(cls.id),
                },
            )

    # Sign-up comes first. A missing (or unfinished) show_entries row means the
    # office does not have this exhibitor on its roster -- no back number, and
    # at a show that sells them, no stall/shavings/camping numbers -- so we
    # refuse rather than quietly creating the shell row this used to create. At
    # a show selling none of those, the registration screen signs up as the
    # horses step is finished, so this is still one press away.
    show_entry = await _load_show_entry(show_id, exhibitor.id, db)
    if not is_on_roster(show_entry):
        raise HTTPException(
            409,
            {
                "code": "SHOW_SIGNUP_REQUIRED",
                "message": (
                    "Finish signing up for this show before entering classes."
                ),
            },
        )

    # Eager-load horse registration data once per requested horse so the rules
    # engine can read it without lazy loads.
    horses_result = await db.execute(
        select(Horse)
        .options(selectinload(Horse.registrations))
        .where(Horse.id.in_(requested_horse_ids))
    )
    horses_by_id = {h.id: h for h in horses_result.scalars().all()}

    # How this exhibitor is entitled to show each horse, read with the horse
    # list above. Derived from ownership where it can be -- almost every entry
    # ever made is somebody showing their own horse, and
    # `horses.owner_exhibitor_id` already says so -- and read from this show's
    # registration where it cannot, which is only a horse somebody else owns.
    # The entry form used to ask this per class from a list of twenty-five, so
    # entering eight classes on your own horse meant answering "Self" eight
    # times and could produce a different answer on the eighth. A value on the
    # request still wins, for an API caller with a reason.

    # Pull all of this exhibitor's existing entries for the requested classes
    # so we can pre-check "one horse per exhibitor" in the classes that allow
    # only one, and reject duplicates inside the submitted batch too. An
    # individually worked class -- pattern or timed -- allows several, up to the
    # show's own ceiling (migration 210, `horse_rider_rules`).
    discipline_by_id = await discipline_names(db, (c.discipline_id for c in classes_by_id.values()))
    several_allowed: set[UUID] = {
        cid for cid, cls in classes_by_id.items()
        if rides_several_horses(cls, discipline_by_id.get(cls.discipline_id))
    }
    existing_entries_result = await db.execute(
        select(Entry.class_id).where(
            Entry.exhibitor_id == exhibitor.id,
            Entry.class_id.in_(requested_class_ids),
        )
    )
    existing_non_pattern_classes: set[UUID] = {
        cid for (cid,) in existing_entries_result.all()
        if cid not in several_allowed
    }
    batch_non_pattern_classes: set[UUID] = set()
    # The show's own Horses & Riders rules (migration 210) and every live entry
    # they read -- added to as the batch goes, so horses entered together count
    # against each other.
    horse_rules = await EntryRules.load(db, show, classes_by_id.values())
    # The rider's date of birth as this show reads it, for a class whose
    # division has ages (`division_ages.py`).
    date_of_birth = ShowExhibitorView(exhibitor, copy).date_of_birth

    # Side pot buy-ins for this batch. Validated up front and joined once, ahead
    # of the entry loop, so the pot requirement each class is checked against
    # already counts everything this request is buying into — six classes in one
    # jackpot is one buy-in, and the order the items arrive in must not decide
    # whether they are accepted.
    pots = await load_show_pots(show_id, db)
    chosen_pot_ids = {
        pot_id for item in body.entries for pot_id in item.side_pot_ids
    }
    if chosen_pot_ids:
        try:
            joining = assert_pots_joinable(pots, chosen_pot_ids, requested_class_ids)
        except ValueError as exc:
            raise HTTPException(422, str(exc))
        join_pots(show_entry.id, joining, db)

    # A futurity class is priced by the horse's futurity entry, and once the show
    # is running the futurity step is closed -- so a live show refuses a futurity
    # class the horse has no futurity entry in, rather than taking an entry that
    # bills nothing and leaves the desk to chase it. Before the show the futurity
    # step is on the same screen, and this does not apply.
    if show.status == "ACTIVE":
        live_futurities = await load_show_futurities(show_id, db)
        for item in body.entries:
            cls = classes_by_id[item.class_id]
            missing = futurities_without_entry(
                futurities_covering_class(live_futurities, cls.id),
                show_entry.id,
                item.horse_id,
            )
            if missing:
                names = " or ".join(f.name for f in missing)
                raise HTTPException(
                    409,
                    {
                        "code": "FUTURITY_ENTRY_REQUIRED",
                        "message": (
                            f"{class_label(cls)} is judged "
                            f"in {names}, and this horse has no futurity entry. Now "
                            "the show is under way, the show office takes futurity "
                            "entries."
                        ),
                        "class_id": str(cls.id),
                    },
                )

    # Levels (migration 240). What each leveled class in the batch asks the
    # rider and the horse. A horse's question nobody has answered -- not now,
    # not on this show's copy, not on its profile -- refuses the batch: the
    # rider must answer it (the owner, 2026-12-23). The exhibitor's own is
    # asked and never required (SHW250.3 puts somebody who names no level in
    # Level 3). Written before the entries are added, because a query flushes
    # the session and a duplicate entry must surface at the commit below.
    level_questions = []
    levelings = await class_levelings(classes_by_id.values(), db)
    for item in body.entries:
        if item.class_id in levelings:
            leveled = levelings[item.class_id]
            level_questions.extend(questions_for(leveled.association_id, leveled.leveling, item.horse_id))
    if level_questions:
        level_year = show.start_date.year
        known_levels = await known_answers(
            exhibitor_id=exhibitor.id,
            horse_ids=requested_horse_ids,
            show_year=level_year,
            registration_id=copy.id if copy else None,
            db=db,
        )
        asked = {q.key for q in level_questions}
        given_levels = {}
        for answer in body.level_answers:
            key = answer_key(
                answer.association_id,
                answer.subject,
                answer.horse_id if answer.subject == "horse" else None,
                answer.division,
                answer.class_key,
                answer.level,
            )
            if key in asked:
                given_levels[key] = answer.eligible
        unanswered = missing_horse_answers(level_questions, given_levels, known_levels)
        if unanswered:
            raise HTTPException(409, _level_refusal(unanswered, horses_by_id, level_year))
        await record_entry_answers(
            db,
            copy=copy or await get_or_create_copy(show.id, exhibitor.id, db),
            exhibitor_id=exhibitor.id,
            owned_horse_ids={h.id for h in horses_by_id.values() if owns_horse(h, exhibitor.id)},
            questions=level_questions,
            given=given_levels,
            known=known_levels,
            show_year=level_year,
            user_id=user_uuid,
            user_name=await _attester_name(x_user_id, db),
        )

    created: list[Entry] = []
    billed: list[SimpleNamespace] = []
    fee_breakdown: list[FeeBreakdownItem] = []
    subtotal = 0
    sanction_total = 0

    for item in body.entries:
        cls = classes_by_id[item.class_id]
        horse = horses_by_id.get(item.horse_id)
        if not horse:
            raise HTTPException(404, "Horse not found")

        if cls.id not in several_allowed:
            if cls.id in existing_non_pattern_classes or cls.id in batch_non_pattern_classes:
                raise HTTPException(
                    409,
                    f"You can only enter {class_label(cls)} once.",
                )
            batch_non_pattern_classes.add(cls.id)

        # The show's own rules, set on its Horses & Riders step: an exhibitor
        # entering online is held to them. Only the desk may make an exception.
        new_entry = horse_rules.new_entry(
            cls.id,
            exhibitor.id,
            item.horse_id,
            rider_name=exhibitor.full_name or "",
            horse_name=horse.name or "",
        )
        breaches = horse_rules.check(new_entry, you=True)
        # And the ages of the class's division, where the organizer typed any.
        age = age_breach(cls.division, date_of_birth, show.start_date, class_label=class_label(cls), you=True)
        if age is not None:
            breaches.append(age)
        if breaches:
            raise horse_rider_refusal(cls.id, breaches, desk=False)

        # A rail team class has every team in the ring at once (migration 192):
        # somebody already named on another team in it cannot enter one too.
        if is_team_class(cls) and rides_together(cls):
            whose_team = (await riders_in_class(db, cls.id)).get(exhibitor.id)
            if whose_team:
                raise already_riding(cls, None, whose_team)

        # A class the show has bundled into an open side pot comes with the
        # buy-in. `join_pots` above has already put this batch's choices on the
        # loaded pots, so this reads the state after them — and refuses a class
        # whose pot was not among them, naming the pot and its price rather than
        # leaving somebody to work out what is wanted.
        unmet = unmet_pots(pots, cls.id, show_entry.id)
        if unmet:
            raise HTTPException(409, requirement_detail(cls, unmet))

        entry = Entry(
            class_id=item.class_id,
            exhibitor_id=exhibitor.id,
            horse_id=item.horse_id,
            # Explicit, not left to the column default, which is applied at flush.
            status="ENTERED",
            # A class the show lets a horse into more than once (migration
            # 213): the entry carries that answer, which keeps it out of
            # `entries_class_horse_uniq`.
            horse_more_than_once=horse_rules.allows_horse_again(cls.id),
            relationship_to_owner=(
                item.relationship_to_owner
                or effective_relationship(
                    horse, exhibitor.id, relationship_by_horse.get(item.horse_id)
                )
            ),
        )
        # Before commit, so the cascade writes it. The words are the division's
        # own, never the request's.
        division = cls.division
        entry.attestations = await build_attestations(
            item.attestations, division.attestation_text if division else None, x_user_id, db
        )
        # What the class's division asks that this entry has not given: flags,
        # carried back on the entry for the exhibitor to read.
        entry.association_warnings = entry_issues(
            division,
            relationship=entry.relationship_to_owner,
            signed_statement=wants_statement(item.attestations),
            class_id=cls.id,
            class_text=class_label(cls),
        )

        db.add(entry)
        created.append(entry)
        # The entry as billing reads one. An entry not yet flushed has no class
        # of its own to read, only the id of one.
        billed.append(SimpleNamespace(id=None, class_=cls, horse_id=item.horse_id, horse=horse))
        horse_rules.add(new_entry)
        sanction_cents = _class_sanction_cents(show, cls)
        fee_breakdown.append(
            FeeBreakdownItem(
                class_id=cls.id,
                class_number=cls.class_number,
                class_name=cls.class_name,
                fee_cents=class_fee_cents(show, cls),
                sanction_cents=sanction_cents,
            )
        )
        subtotal += class_fee_cents(show, cls)
        sanction_total += sanction_cents

    # Scoped to the entries just created, which is the same scope the office
    # charge's own distinct-horse count used before it became a fee row.
    _, charge_total = show_charge_lines(show, billed)
    # The clubs that charge per horse or per exhibitor rather than per class
    # (migration 133). Scoped to this batch for the same reason the charges
    # above are: this is a receipt for what was just entered, not the whole
    # show bill — which `build_bill` gives them on the sign-up screen.
    _, club_charge_total = sanction_charge_lines(show, billed)
    sanction_total += club_charge_total
    # And the class prices charged once (migration 259), which are class fees.
    subtotal += class_price_lines(show, billed)[1]
    total_fee = subtotal + sanction_total + charge_total

    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        msg = str(exc.orig) if exc.orig is not None else ""
        if "entries_class_horse_rider_uniq" in msg:
            raise HTTPException(
                409,
                "You already show one of the selected horses in that class.",
            )
        if "entries_class_horse_uniq" in msg:
            raise HTTPException(
                409,
                "One of the selected horses is already entered in that class.",
            )
        raise HTTPException(
            409,
            "One or more selections conflict with an existing entry.",
        )

    # At a show that numbers horses (migration 161) or pairs (migration 178),
    # each newly entered horse gets its number now -- after the entries commit,
    # so a collision on a number can never cost anybody an entry. A no-op
    # elsewhere.
    for exhibitor_id, horse_id in {
        (e.exhibitor_id, e.horse_id) for e in created if e.horse_id is not None
    }:
        await assign_horse_number_if_missing(show_id, exhibitor_id, horse_id, db)
    await db.commit()

    for entry in created:
        await db.refresh(entry)

    return ShowRegistrationResult(
        show_entry_id=show_entry.id,
        created_entries=[EntryOut.model_validate(e) for e in created],
        fee_breakdown=fee_breakdown,
        subtotal_fee_cents=subtotal,
        sanction_total_cents=sanction_total,
        charge_total_cents=charge_total,
        total_fee_cents=total_fee,
    )


@router.delete("/entries/{entry_id}", status_code=204)
async def withdraw_entry(
    show_id: UUID,
    entry_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Exhibitor-self scratch of a single entry.

    Allowed while the show is PUBLISHED or ACTIVE and the calling user owns the
    entry's exhibitor profile. Refused once the class has started at the gate,
    is finished or posted, or the entry has a result recorded -- from then on
    only the show office takes somebody out of a class, through the desk
    (`self_entry.scratch_refusal`).
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    await _load_entry_window_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    entry_result = await db.execute(
        select(Entry)
        .options(selectinload(Entry.class_))
        .where(Entry.id == entry_id)
    )
    entry = entry_result.scalar_one_or_none()
    if not entry:
        raise HTTPException(404, "Entry not found")
    if entry.exhibitor_id != exhibitor.id:
        raise HTTPException(403, "You can only withdraw your own entries")
    if not entry.class_ or entry.class_.show_id != show_id:
        raise HTTPException(404, "Entry not found in this show")

    # Deleting the entry cascades to its results, so a class the ring has
    # finished -- or a horse with a placing already on a card -- is the office's
    # to change, never a side effect of an exhibitor tidying their list.
    result_exists = await db.execute(
        select(Result.id).where(Result.entry_id == entry_id).limit(1)
    )
    refusal = scratch_refusal(entry.class_, result_exists.scalar_one_or_none() is not None)
    if refusal:
        raise HTTPException(409, refusal)
    # A run in a settled time pot funded its payouts (migration 205).
    refusal = await settled_run_refusal([entry.id], db)
    if refusal:
        raise HTTPException(409, refusal)

    scratched_class_id = entry.class_id
    scratched_horse_id = entry.horse_id
    await db.delete(entry)
    # Flushed first so the release reads the entries that are actually left.
    await db.flush()
    # The same release the desk's door does. A rule only one door honoured would
    # mean a buy-in that survives or not depending on who pressed the button.
    await release_scratched_pots(show_id, exhibitor.id, scratched_class_id, db)
    await release_scratched_enrollments(
        show_id, exhibitor.id, scratched_horse_id, scratched_class_id, db
    )
    await db.commit()


# ── Teams, exhibitor side ─────────────────────────────────────────────────────
#
# Whoever enters a team class names the rest of the team (migration 192), from
# the riders at this show; the office can change it at the desk. The rules are
# `backend/teams.py`'s, shared with the desk's door -- this side only adds who
# may ask (the entry's own exhibitor) and until when (the class doors, and the
# class not yet in the ring).

# Below this a search would list most of the show for one letter.
TEAMMATE_QUERY_MIN = 2
TEAMMATE_RESULTS_MAX = 20


async def _caller_at_show(show_id: UUID, user_id: str, db: AsyncSession) -> Exhibitor:
    """The calling exhibitor, refused unless they are at this show themselves.

    Finding teammates is for somebody entering a team here: a stranger with an
    account has no team to name, and no reason to look through who is coming.
    """
    exhibitor = await _load_exhibitor_for_user(safe_uuid(user_id), db)
    if not at_show(await _load_show_entry(show_id, exhibitor.id, db)):
        raise HTTPException(403, "Sign up for this show before naming a team.")
    return exhibitor


async def _team_rides(show_id: UUID, exhibitor_id: UUID, db: AsyncSession) -> list[dict]:
    """The team entries at this show that name this exhibitor as a teammate."""
    rows = await db.execute(
        select(Entry)
        .join(EntryTeamMember, EntryTeamMember.entry_id == Entry.id)
        .join(Class, Class.id == Entry.class_id)
        .options(selectinload(Entry.class_), selectinload(Entry.exhibitor), selectinload(Entry.horse))
        .where(Class.show_id == show_id, EntryTeamMember.exhibitor_id == exhibitor_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    rides = []
    for entry in rows.scalars().all():
        mine = next((t for t in teammates_of(entry) if t.exhibitor_id == exhibitor_id), None)
        rides.append(
            {
                "entry_id": str(entry.id),
                "class_id": str(entry.class_id),
                "class_number": entry.class_.class_number,
                "class_name": entry.class_.class_name,
                "class_date": entry.class_.class_date,
                "entrant_name": entry.exhibitor.full_name if entry.exhibitor else None,
                "team_horse_name": entry.horse.name if entry.horse else None,
                "horse_name": mine.horse_name if mine else None,
            }
        )
    return rides


@router.get("/teammates")
async def find_teammates(
    show_id: UUID,
    q: str = "",
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Riders at this show whose name contains `q`, to put on a team.

    Names only -- the same names the public class schedule prints for anybody
    entered. Everybody at the show is offered, the office's own additions
    included: the second rider of a tandem team often shows nothing else and is
    put on the roster by the office for exactly this.
    """
    await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    caller = await _caller_at_show(show_id, user_id, db)
    needle = " ".join(q.split())
    if len(needle) < TEAMMATE_QUERY_MIN:
        return []
    # Matched as typed: a "%" or "_" in a name is a character, not a wildcard.
    pattern = "%" + needle.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    rows = await db.execute(
        select(Exhibitor.id, Exhibitor.full_name)
        .join(ShowEntry, ShowEntry.exhibitor_id == Exhibitor.id)
        .where(
            ShowEntry.show_id == show_id,
            ShowEntry.cancelled_at.is_(None),
            Exhibitor.id != caller.id,
            Exhibitor.full_name.ilike(pattern, escape="\\"),
        )
        .order_by(func.lower(Exhibitor.full_name))
        .limit(TEAMMATE_RESULTS_MAX)
    )
    return [{"exhibitor_id": str(eid), "full_name": name} for eid, name in rows.all()]


@router.get("/teammates/{exhibitor_id}/horses")
async def teammate_horses(
    show_id: UUID,
    exhibitor_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """The horses a teammate has at this show, for the horse they ride on the team.

    Names only, and only for somebody at the show -- the same horses the public
    schedule names once they are entered.
    """
    await _load_published_show_or_403(show_id, db, SELF_ENTRY_STATUSES)
    await _caller_at_show(show_id, user_id, db)
    if not at_show(await _load_show_entry(show_id, exhibitor_id, db)):
        raise HTTPException(404, "That rider is not at this show.")
    horse_ids = await horses_at_show(db, show_id, exhibitor_id)
    if not horse_ids:
        return []
    rows = await db.execute(
        select(Horse.id, Horse.name).where(Horse.id.in_(horse_ids)).order_by(Horse.name)
    )
    return [{"id": str(hid), "name": name} for hid, name in rows.all()]


@router.put("/entries/{entry_id}/team")
async def name_my_team(
    show_id: UUID,
    entry_id: UUID,
    body: TeamReplace,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Name the rest of the team on the caller's own entry (migration 192).

    The whole team but the caller, in order, every time. Open while the class
    doors are and the class has not gone into the ring -- the team that rode is
    the office's to correct after that, the same moment a scratch becomes theirs.
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    await _load_entry_window_show_or_403(show_id, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)
    entry_result = await db.execute(
        select(Entry).options(selectinload(Entry.class_)).where(Entry.id == entry_id)
    )
    entry = entry_result.scalar_one_or_none()
    if not entry or not entry.class_ or entry.class_.show_id != show_id:
        raise HTTPException(404, "Entry not found")
    if entry.exhibitor_id != exhibitor.id:
        raise HTTPException(403, "Only the rider who entered a team can name it.")
    refusal = entry_refusal(entry.class_)
    if refusal:
        raise HTTPException(409, refusal)

    class_ = entry.class_
    await replace_team(
        db,
        show_id,
        entry,
        class_,
        [TeammateRequest(m.exhibitor_id, m.horse_id) for m in body.members],
    )
    await save_team_clubs(db, show_id, entry, body)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            409,
            {
                "code": "TEAM_CHANGED",
                "message": "Your team was changed somewhere else while it saved. Reload and try again.",
            },
        )
    entry = await reload_entry(db, entry_id)
    return team_out(class_, teammates_of(entry), await seat_clubs_for(db, [entry.id]), entry)


# ── Futurities, exhibitor side ────────────────────────────────────────────────
#
# The office manages a futurity at /admin/shows/{id}/futurities. These three
# endpoints are the exhibitor's own door into the same tables: which futurities
# the show runs, which of their horses are in one, and enrolling or withdrawing
# a horse they own.
#
# Deliberately narrower than the staff endpoints. An exhibitor may only enroll a
# horse on their own profile, only against their own `show_entries` row, and
# only while the show is PUBLISHED — after that the numbers are printed and the
# office takes over, exactly as with class entries. At a show whose office makes
# every class change (`self_entry_closes = office_only`) the office files these
# too (`self_entry.futurity_entry_open`).
#
# A futurity entry is not a nomination. Nominating is the futurity's own
# eligibility process, often paid long before any show; GaitDesk never takes or
# checks one. What it keeps is what entering this show's futurity classes costs.


async def _load_futurity_for_show(show_id: UUID, futurity_id: UUID, db: AsyncSession):
    result = await db.execute(
        select(Futurity)
        .where(Futurity.id == futurity_id, Futurity.show_id == show_id)
        .options(
            selectinload(Futurity.fee_tiers),
            selectinload(Futurity.membership_options),
            selectinload(Futurity.futurity_classes),
        )
    )
    futurity = result.scalar_one_or_none()
    if not futurity:
        raise HTTPException(404, "Futurity not found")
    return futurity


@router.get("/futurities")
async def list_futurities_for_exhibitor(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The show's futurities, with the caller's own enrollments marked.

    Not status-gated on read: somebody who entered while the show was PUBLISHED
    still needs to see what they entered once it goes ACTIVE. Writing is gated
    below.
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)
    show_entry = await _load_show_entry(show_id, exhibitor.id, db)

    futurities = (
        await db.execute(
            select(Futurity)
            .where(Futurity.show_id == show_id)
            .options(
                selectinload(Futurity.fee_tiers),
                selectinload(Futurity.membership_options),
                selectinload(Futurity.futurity_classes).selectinload(FuturityClass.class_),
            )
            .order_by(Futurity.created_at)
        )
    ).scalars().all()
    if not futurities:
        return []

    mine = []
    if show_entry is not None:
        mine = (
            await db.execute(
                select(FuturityEntry)
                .where(
                    FuturityEntry.show_entry_id == show_entry.id,
                    FuturityEntry.futurity_id.in_([f.id for f in futurities]),
                )
                .options(
                    selectinload(FuturityEntry.horse),
                    selectinload(FuturityEntry.fee_tier),
                    selectinload(FuturityEntry.membership_option),
                )
            )
        ).scalars().all()

    by_futurity: dict[UUID, list] = {}
    for enrollment in mine:
        by_futurity.setdefault(enrollment.futurity_id, []).append(enrollment)

    # Which futurity classes each of the caller's horses is entered in, so the
    # screen can say what withdrawing a futurity entry also scratches.
    entered_pairs: set[tuple[UUID, UUID]] = set()
    futurity_class_ids = {fc.class_id for f in futurities for fc in f.futurity_classes}
    if mine and futurity_class_ids:
        entered_pairs = {
            (horse_id, class_id)
            for horse_id, class_id in (
                await db.execute(
                    select(Entry.horse_id, Entry.class_id).where(
                        Entry.exhibitor_id == exhibitor.id,
                        Entry.class_id.in_(futurity_class_ids),
                    )
                )
            ).all()
        }

    today = date.today()
    return [
        {
            "id": str(f.id),
            "name": f.name,
            "description": f.description,
            "entry_deadline": f.entry_deadline,
            "entry_deadline_time": (
                f.entry_deadline_time.isoformat() if f.entry_deadline_time else None
            ),
            "entry_deadline_timezone": f.entry_deadline_timezone,
            "late_fee_cents": f.late_fee_cents,
            "office_fee_member_cents": f.office_fee_member_cents,
            "office_fee_nonmember_cents": f.office_fee_nonmember_cents,
            # The words on the entry form. An exhibitor entering here is filling
            # in the same form the show prints, so it has to say the same things
            # — which categories exist, what is won, what happens to the money.
            "entry_instructions": f.entry_instructions,
            "award_notice": f.award_notice,
            "rules_notice": f.rules_notice,
            "refund_policy": f.refund_policy,
            "requires_horse_pedigree": f.requires_horse_pedigree,
            # Quoted, so the screen can warn before someone enters rather than
            # after the bill arrives. What an existing enrollment is actually
            # charged is settled by its own `entered_at`.
            "is_past_deadline": f.entry_deadline is not None and today > f.entry_deadline,
            "classes": [
                {
                    "class_id": str(fc.class_id),
                    "class_number": fc.class_.class_number if fc.class_ else None,
                    "class_name": fc.class_.class_name if fc.class_ else None,
                }
                for fc in f.futurity_classes
                if fc.class_ is not None
            ],
            "fee_tiers": [
                {
                    "id": str(t.id),
                    "name": t.name,
                    "description": t.description,
                    "amount_cents": t.amount_cents,
                }
                for t in sorted(f.fee_tiers, key=lambda t: (t.sort_order, t.name))
            ],
            "membership_options": [
                {
                    "id": str(m.id),
                    "name": m.name,
                    "description": m.description,
                    "amount_cents": m.amount_cents,
                }
                for m in sorted(
                    f.membership_options, key=lambda m: (m.sort_order, m.name)
                )
            ],
            "my_entries": [
                {
                    "id": str(e.id),
                    "horse_id": str(e.horse_id) if e.horse_id else None,
                    "horse_name": e.horse.name if e.horse else None,
                    "fee_tier_id": str(e.fee_tier_id) if e.fee_tier_id else None,
                    "fee_tier_name": e.fee_tier.name if e.fee_tier else None,
                    "membership_option_id": (
                        str(e.membership_option_id) if e.membership_option_id else None
                    ),
                    "membership_option_name": (
                        e.membership_option.name if e.membership_option else None
                    ),
                    "is_member": e.is_member,
                    "shown_by_name": e.shown_by_name,
                    "entered_at": e.entered_at,
                    # What `DELETE /futurities/{id}` scratches along with it.
                    "entered_classes": [
                        {
                            "class_id": str(fc.class_id),
                            "class_number": fc.class_.class_number,
                            "class_name": fc.class_.class_name,
                        }
                        for fc in f.futurity_classes
                        if fc.class_ is not None
                        and (e.horse_id, fc.class_id) in entered_pairs
                    ],
                }
                for e in by_futurity.get(f.id, [])
            ],
        }
        for f in futurities
    ]


class FuturityEnrollRequest(BaseModel):
    futurity_id: UUID
    horse_id: UUID
    fee_tier_id: Optional[UUID] = None
    membership_option_id: Optional[UUID] = None
    is_member: bool = False
    shown_by_name: Optional[str] = None


@router.post("/futurities", status_code=201)
async def enroll_in_futurity(
    show_id: UUID,
    body: FuturityEnrollRequest,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Enroll one of the caller's own horses in a futurity."""
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    show = await _load_published_show_or_403(show_id, db)
    if not futurity_entry_open(show.self_entry_closes):
        raise HTTPException(403, futurity_entry_closed_refusal())
    await _refuse_while_paused(show, db)
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)

    show_entry = await _load_show_entry(show_id, exhibitor.id, db)
    # Same rule as class self-registration: sign-up is what creates the roster
    # row a back number, a pot entry and now a futurity entry all hang off.
    if not is_on_roster(show_entry):
        raise HTTPException(409, "SHOW_SIGNUP_REQUIRED")

    futurity = await _load_futurity_for_show(show_id, body.futurity_id, db)

    links, _profile_links = await _registration_horses(
        show_id, exhibitor.id, await load_copy(show_id, exhibitor.id, db), db
    )
    if body.horse_id not in links:
        raise HTTPException(403, "You can only enter a horse on your registration for this show")

    if futurity.fee_tiers:
        if body.fee_tier_id is None:
            raise HTTPException(422, "Pick an entry category.")
        if not any(t.id == body.fee_tier_id for t in futurity.fee_tiers):
            raise HTTPException(422, "That category does not belong to this futurity.")

    if body.membership_option_id is not None and not any(
        m.id == body.membership_option_id for m in futurity.membership_options
    ):
        raise HTTPException(422, "That membership does not belong to this futurity.")

    # The entry form asks for foaling date, sire and dam, and a futurity judged
    # in age divisions cannot do without them. Refused here and only here: the
    # values live on a horse record this caller owns and can fix in a minute,
    # where the office taking a paper entry across the counter has no such
    # option and gets the same shortfall reported as a flag instead.
    horse = await db.get(Horse, body.horse_id)
    missing = missing_horse_details(futurity, horse)
    if missing:
        raise HTTPException(
            422,
            f"This futurity needs the horse's {', '.join(missing)}. Add "
            "it on the horse's profile, then enter.",
        )

    clash = (
        await db.execute(
            select(FuturityEntry.id).where(
                FuturityEntry.futurity_id == futurity.id,
                FuturityEntry.horse_id == body.horse_id,
            )
        )
    ).scalars().first()
    if clash:
        raise HTTPException(409, "That horse is already entered in this futurity.")

    # The same rule the office's door enforces: a futurity entry with no futurity
    # class behind it owes the office fee and is judged in nothing. The
    # exhibitor's screen enters the classes before it files the futurity entry,
    # so this is the enforcement rather than the first the caller hears of it.
    futurity_class_ids = class_ids_of(futurity)
    if futurity_class_ids:
        entered = await futurity_entered_class_ids(
            show_entry, body.horse_id, futurity_class_ids, db
        )
        if not entered:
            raise HTTPException(
                409,
                {
                    "code": "FUTURITY_CLASS_REQUIRED",
                    "message": (
                        f"Enter {horse.name if horse else 'this horse'} in at "
                        f"least one {futurity.name} class first — the futurity "
                        "entry is what prices its classes."
                    ),
                    "futurity_id": str(futurity.id),
                },
            )

    enrollment = FuturityEntry(
        futurity_id=futurity.id,
        show_entry_id=show_entry.id,
        horse_id=body.horse_id,
        fee_tier_id=body.fee_tier_id,
        membership_option_id=body.membership_option_id,
        is_member=body.is_member,
        shown_by_name=(body.shown_by_name or "").strip() or None,
        entered_at=date.today(),
    )
    db.add(enrollment)
    await db.commit()
    return {"id": str(enrollment.id)}


@router.delete("/futurities/{entry_id}", status_code=204)
async def withdraw_from_futurity(
    show_id: UUID,
    entry_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Withdraw one of the caller's own futurity entries, and its classes with it.

    **Withdrawing scratches the horse from that futurity's classes in the same
    press.** A futurity class carries `entry_fee_cents = 0` -- the futurity entry
    is what prices it -- so taking the futurity entry off and leaving the class
    entries behind kept the horse showing in the futurity's classes with the
    category charge gone from the bill. It is the mirror of the rule at the
    scratch door, where scratching the last futurity class releases the
    futurity entry (`release_scratched_enrollments`).

    Each class is scratched under the exhibitor's own scratch rules
    (`self_entry.scratch_refusal`), and one that refuses refuses the whole
    withdrawal, so nothing is half done. The office's own Withdraw, on the
    desk, deliberately keeps the class entries: the office can re-file the
    futurity entry, and the desk flags the horse until it does.
    """
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")

    show = await _load_published_show_or_403(show_id, db)
    if not futurity_entry_open(show.self_entry_closes):
        raise HTTPException(403, futurity_entry_closed_refusal())
    exhibitor = await _load_exhibitor_for_user(safe_uuid(x_user_id), db)
    show_entry = await _load_show_entry(show_id, exhibitor.id, db)
    if show_entry is None:
        raise HTTPException(404, "Futurity entry not found")

    enrollment = await db.get(FuturityEntry, entry_id)
    if enrollment is None or enrollment.show_entry_id != show_entry.id:
        raise HTTPException(404, "Futurity entry not found")
    futurity = await _load_futurity_for_show(show_id, enrollment.futurity_id, db)

    horse_id = enrollment.horse_id
    futurity_class_ids = class_ids_of(futurity)
    class_entries: list[Entry] = []
    if horse_id is not None and futurity_class_ids:
        class_entries = list(
            (
                await db.execute(
                    select(Entry)
                    .options(selectinload(Entry.class_))
                    .where(
                        Entry.exhibitor_id == exhibitor.id,
                        Entry.horse_id == horse_id,
                        Entry.class_id.in_(futurity_class_ids),
                    )
                )
            )
            .scalars()
            .all()
        )

    if class_entries:
        with_results = set(
            (
                await db.execute(
                    select(Result.entry_id).where(
                        Result.entry_id.in_([e.id for e in class_entries])
                    )
                )
            )
            .scalars()
            .all()
        )
        for entry in class_entries:
            refusal = scratch_refusal(entry.class_, entry.id in with_results)
            if refusal:
                raise HTTPException(409, refusal)
    # A run in a settled time pot funded its payouts (migration 205).
    refusal = await settled_run_refusal([entry.id for entry in class_entries], db)
    if refusal:
        raise HTTPException(409, refusal)

    scratched_class_ids = [entry.class_id for entry in class_entries]
    for entry in class_entries:
        await db.delete(entry)
    # Flushed first so the releases read the entries that are actually left.
    await db.flush()

    # The same releases the scratch door runs for each class. The futurity one
    # also takes this futurity entry off, since none of its classes is left --
    # and any other futurity's entry that judged only the same classes.
    released: set[UUID] = set()
    for class_id in scratched_class_ids:
        await release_scratched_pots(show_id, exhibitor.id, class_id, db)
        for f in await release_scratched_enrollments(
            show_id, exhibitor.id, horse_id, class_id, db
        ):
            released.add(f.id)
    # A futurity entry with no class behind it (filed before that was refused)
    # is still the caller's to withdraw.
    if futurity.id not in released:
        await db.delete(enrollment)
    await db.commit()
