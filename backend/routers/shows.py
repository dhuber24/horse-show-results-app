import csv
import io
from fastapi import APIRouter, Depends, HTTPException, Header, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import aliased, selectinload
from uuid import UUID
from datetime import date
from typing import Optional, Sequence

from backnumbers import (
    PER_EXHIBITOR,
    assign_back_number_if_missing,
    assign_missing_horse_numbers,
    back_numbers_for_show,
    show_number_kind,
)
from cancellations import is_on_roster
from teams import horse_label, load_teammates, rider_label
from database import get_db
from dependencies import require_admin, INTERNAL_API_KEY, safe_uuid
from models import (
    Show,
    ShowCompany,
    ShowSecretary,
    ShowScribe,
    ShowGateSteward,
    ShowManager,
    Entry,
    Class,
    Horse,
    Exhibitor,
    Judge,
    Result,
    ShowEntry,
    ShowJudge,
    HorseRegistration,
    User,
)
from schemas import (
    CLASS_CHANGES_DATE_AFTER_END,
    CLASS_CHANGES_DATE_MISSING,
    SIGNUP_DEADLINE_AFTER_END,
    ShowCreate,
    ShowUpdate,
    ShowOut,
    ShowOfficeNotesOut,
    ShowPlanOut,
    ShowTestingFlag,
)
from billing import class_carries_sanction
from breed_associations import (
    ShowBreed,
    breed_ids,
    breeds_asked_for,
    breeds_out,
    require_breeds,
    set_breeds,
    show_breeds,
    show_type_code,
)
from exhibitor_reach import hidden_at_show
from show_associations import show_associations
from show_clubs import club_ids, require_clubs, set_clubs
from show_deletion import load_to_delete
from registration_profile import exhibitor_views, load_copies_for_show
from horse_rider_rules import rules_summary
from venue_rings import adopt_venue_rings, apply_venue_change
from self_entry import ON_DATE, class_entry_open, signup_open
from show_access import SHOW_OFFICE_TABLES, show_office_users, worked_show_ids, works_show
from testing_visibility import sees_testing_shows, without_testing_shows
from company_show_defaults import apply_to_new_show, load_defaults
from plan_moves import on_pro
from company_classes_on_show import copy_classes_to_new_show, has_one_day
from company_show_rules import copy_lists_to_new_show
from company_venues import keep_venue
from show_companies import (
    online_payments_answer,
    ALL_FEATURE_ROLES,
    ASSOCIATION_EXPORT,
    PLANS,
    companies_for_user,
    effective_label,
    locked_without_pro,
    plan_states,
    plans_as_read,
    require_show_feature,
    show_company_ids,
    show_features,
    show_freeze,
    show_needs_pro,
    show_setup_company_for,
    signup_paused,
    utc_today,
)

router = APIRouter(prefix="/shows", tags=["Shows"])


def _settle_stalls_open(updates: dict, show) -> None:
    """Check the stall move-in day and hour (migration 181) as they will be
    stored, and clear the hour along with the day.

    Either half can arrive alone in a PATCH, so the pair is judged against what
    is already on the row. Clearing the day clears the hour too: "noon" on no
    day is the one thing the CHECK refuses, and a manager who blanks the date
    has plainly meant "we have not said yet", not "send me a 500".

    The day must not fall after the show's last day -- nobody moves in to a
    show that has finished. Checked only when the move-in day itself is set,
    so moving the show's own dates is never refused over it; Lodging warns.
    """
    if "stalls_open_date" in updates and updates["stalls_open_date"] is None:
        updates["stalls_open_time"] = None
    day = updates.get("stalls_open_date", show.stalls_open_date)
    hour = updates.get("stalls_open_time", show.stalls_open_time)
    if hour is not None and day is None:
        raise HTTPException(422, "Give the day stalls open as well as the time.")
    if updates.get("stalls_open_date") is not None:
        end = updates.get("end_date", show.end_date)
        if end and updates["stalls_open_date"] > end:
            raise HTTPException(422, "Stalls cannot open after the show's last day.")


def _venue_address(venue) -> str | None:
    """The venue's street address on one line -- "1421 3rd Ave SE, Rochester,
    MN 55904" -- or None.

    The pin beside a show opens the venue in a maps app, searching for its name
    and this. Any part may be missing on a venue typed in by hand, and what is
    there still reads; the name alone still finds most fairgrounds.
    """
    if venue is None:
        return None
    state_zip = " ".join(p.strip() for p in (venue.state, venue.zip) if p and p.strip())
    parts = [p.strip() for p in (venue.address, venue.city) if p and p.strip()]
    if state_zip:
        parts.append(state_zip)
    return ", ".join(parts) or None


def _serialize(show: Show, paused: bool = False) -> dict:
    """`paused`: locked or frozen by its organization's plan, so taking nobody new
    (`show_companies.signup_paused`). `_payloads` asks."""
    return {
        "id": show.id,
        "name": show.name,
        "venue": show.venue_rel.name if show.venue_rel else None,
        "venue_id": show.venue_id,
        "venue_address": _venue_address(show.venue_rel),
        # The breed associations it runs under; none at an Open show (migration
        # 256), and the first of them again for pages built before that.
        "breed_associations": breeds_out(show),
        "breed_association_id": show.breed_association_id,
        "breed_association_code": show.breed_association.code if show.breed_association else None,
        "breed_association_name": show.breed_association.name if show.breed_association else None,
        # For pages built before 236; removed with the contract migration.
        "show_type_code": show_type_code(show),
        "start_date": show.start_date,
        "end_date": show.end_date,
        # The day entries close (migration 123): since migration 159 the last day
        # to sign up online. It bills nothing.
        "entry_deadline": show.entry_deadline,
        # How late exhibitors enter and scratch their own classes (migration 159).
        "self_entry_closes": show.self_entry_closes,
        # The last day of an `on_date` answer (migration 206).
        "self_entry_closes_on": show.self_entry_closes_on,
        "class_entry_open": class_entry_open(
            show.status, show.self_entry_closes, show.self_entry_closes_on
        ),
        # Who a back number belongs to (migration 161): `exhibitor` or `horse`.
        "back_number_per": show.back_number_per or "exhibitor",
        "signup_open": not paused and signup_open(show.status, show.entry_deadline),
        "signup_paused": paused,
        "status": show.status,
        # Serialized here because this function builds the payload by hand and
        # ShowOut would otherwise fill the gap with its own default -- and the
        # edit form, loading that default and posting it back, would wipe the
        # stored value on the next save (migration 225; see migration 097 below).
        "show_number": show.show_number,
        "region": show.region,
        # Show Rules, Judging & Results (migration 225).
        "places_required": show.places_required,
        "ties_must_be_broken": bool(show.ties_must_be_broken),
        "shavings_ban_outside": show.shavings_ban_outside,
        # Every horse entered needs its own stall (migration 194).
        "stall_per_horse_required": show.stall_per_horse_required,
        # A stall inspection before checkout, and its fee (migration 209).
        "stall_inspection_required": show.stall_inspection_required,
        "stall_inspection_fee_cents": show.stall_inspection_fee_cents,
        # Stalling groups, and the last day exhibitors change them (migration 216).
        "stall_groups_enabled": bool(show.stall_groups_enabled),
        "stall_groups_close_on": show.stall_groups_close_on,
        # The show's Horses & Riders answers (migration 210), None until it
        # answers: rules exhibitors are held to, so they are public.
        "horse_rider_rules": rules_summary(show),
        # When exhibitors may move into their stalls (migration 181).
        "stalls_open_date": show.stalls_open_date,
        "stalls_open_time": show.stalls_open_time,
        # Migration 207: the stall rules every period shares.
        "stalling_notes": show.stalling_notes,
        # General notes for exhibitors (migration 184). `office_notes` is
        # never named here: this payload answers anybody, signed in or not.
        # The office reads its own through GET /shows/{id}/office-notes.
        "public_notes": show.public_notes,
        # Which show bill the Show Bill button opens (migration 127). Named here
        # as well as on ShowOut because this function builds the payload by hand
        # -- the `show_number` note above is what happens when a column is in
        # only one of the two.
        "showbill_source": show.showbill_source,
        # Migration 191: whether the class numbers are the bill's, kept as
        # printed, so a move knows to leave them alone.
        "class_numbers_as_printed": show.class_numbers_as_printed,
        # Which health papers this show requires (migration 097). Serialized
        # here rather than left to ShowOut's defaults: this function builds the
        # payload by hand, so a column missing from it reads back as the schema
        # default and a show that requires a CVI would report that it does not.
        "requires_coggins": show.requires_coggins,
        "requires_health_certificate": show.requires_health_certificate,
        "health_certificate_valid_days": show.health_certificate_valid_days,
        "requires_vaccination": show.requires_vaccination,
        "vaccination_valid_days": show.vaccination_valid_days,
        "vaccination_notes": show.vaccination_notes,
        # Whether the originals are produced at the counter (migration 138).
        "requires_physical_document_check": show.requires_physical_document_check,
        # Which of the other desk sign-offs the office does (migration 160).
        "requires_membership_card_check": show.requires_membership_card_check,
        "requires_horse_age_check": show.requires_horse_age_check,
        "requires_registration_papers_check": show.requires_registration_papers_check,
        "requires_class_eligibility_check": show.requires_class_eligibility_check,
        # Club sanctioning (NSBA, WSCA, ...). Program information — it is on the
        # front of every show bill, and an exhibitor deciding whether to enter
        # needs it to know which of their memberships earn points here. Distinct
        # from the breed association above, which is what the show runs under.
        # Both relationships are lazy="selectin" on the model, so this adds no
        # options to any caller.
        "sanctioning": [
            {
                "association_id": str(s.association_id),
                "code": s.association.code if s.association else "",
                "name": s.association.name if s.association else "",
                "fee_amount_cents": s.fee_amount_cents,
                # What that amount counts (migration 133). On the payload
                # because the show bill prints the rate, and "$45.00" with no
                # unit against it is a number nobody can check.
                "fee_unit": s.fee_unit,
            }
            for s in (show.sanctioning or [])
        ],
        "created_at": show.created_at,
    }


async def _payloads(db: AsyncSession, shows: Sequence[Show]) -> list[dict]:
    """Every show as it is sent, with whether it takes sign-ups asked once for them all."""
    paused = await signup_paused(db, shows)
    return [_serialize(show, show.id in paused) for show in shows]


async def _breeds_asked_for(
    db: AsyncSession, body: ShowCreate | ShowUpdate, show: Show | None = None
) -> list[ShowBreed] | None:
    """The breed associations a create or an update gives the show; None where it
    says nothing of them.

    A page built before migration 256 names one, with its number and region beside
    it. One that names the show's first changes nothing: the others were picked on
    a newer page.
    """
    current = breed_ids(show) if show is not None else []
    if body.breed_associations is not None:
        return await breeds_asked_for(db, body.breed_associations, current=current)
    if "breed_association_id" not in body.model_fields_set or [body.breed_association_id] == current[:1]:
        return None
    wanted = [] if body.breed_association_id is None else [body.breed_association_id]
    return [ShowBreed(a, body.show_number, body.region) for a in await require_breeds(db, wanted, current=current)]


async def _get_show_with_type(db: AsyncSession, show_id: UUID) -> Show | None:
    result = await db.execute(
        select(Show).options(selectinload(Show.breed_association), selectinload(Show.venue_rel)).where(Show.id == show_id)
    )
    return result.scalar_one_or_none()


async def _company_names(db: AsyncSession, company_ids: set[UUID]) -> dict[UUID, str]:
    if not company_ids:
        return {}
    rows = await db.execute(select(ShowCompany.id, ShowCompany.name).where(ShowCompany.id.in_(company_ids)))
    return dict(rows.all())


@router.get("/")
async def list_shows(
    scope: Optional[str] = Query(None),
    x_api_key: Optional[str] = Header(None),
    x_user_id: Optional[str] = Header(None),
    x_user_role: Optional[str] = Header(None),
    db: AsyncSession = Depends(get_db),
):
    """The shows the caller may list. `?scope=public` asks for the public list
    -- every show but DRAFTs -- whatever the caller's role, so a public page
    can send who is signed in (for testing-only shows, migration 221) without
    a show manager getting only the shows they work."""
    is_authenticated = x_api_key and x_api_key == INTERNAL_API_KEY
    is_admin = bool(is_authenticated and x_user_role == "ADMIN")
    public = scope == "public"
    office = bool(not public and is_authenticated and x_user_role in SHOW_OFFICE_TABLES and x_user_id)

    if is_admin and not public:
        # Admins see all shows including DRAFTs
        query = select(Show).options(selectinload(Show.breed_association), selectinload(Show.venue_rel)).order_by(Show.start_date)
    elif office:
        # Show managers and secretaries see the shows they work, DRAFTs
        # included: their company's, and any they are assigned to by hand.
        query = (
            select(Show)
            .options(selectinload(Show.breed_association), selectinload(Show.venue_rel))
            .where(Show.id.in_(worked_show_ids(safe_uuid(x_user_id), x_user_role)))
            .order_by(Show.start_date)
        )
    elif not public and is_authenticated and x_user_role == "SCRIBE" and x_user_id:
        # Scribes see their assigned shows, but not DRAFTs
        query = (
            select(Show)
            .options(selectinload(Show.breed_association), selectinload(Show.venue_rel))
            .join(ShowScribe, ShowScribe.show_id == Show.id)
            .where(ShowScribe.user_id == safe_uuid(x_user_id), Show.status != "DRAFT")
            .order_by(Show.start_date)
        )
    elif not public and is_authenticated and x_user_role == "GATE_STEWARD" and x_user_id:
        # Gate stewards see their assigned shows, but not DRAFTs
        query = (
            select(Show)
            .options(selectinload(Show.breed_association), selectinload(Show.venue_rel))
            .join(ShowGateSteward, ShowGateSteward.show_id == Show.id)
            .where(ShowGateSteward.user_id == safe_uuid(x_user_id), Show.status != "DRAFT")
            .order_by(Show.start_date)
        )
    else:
        # Public / exhibitors — no DRAFTs
        query = (
            select(Show)
            .options(selectinload(Show.breed_association), selectinload(Show.venue_rel))
            .where(Show.status != "DRAFT")
            .order_by(Show.start_date)
        )

    # Migration 221: a testing-only show is listed to an admin or a tester and
    # nobody else -- its own office, scribes and gate stewards included. To let
    # a company's staff work a demo, an admin makes them testers.
    if not await sees_testing_shows(db, x_api_key, x_user_id, x_user_role):
        query = without_testing_shows(query)

    result = await db.execute(query)
    shows = result.scalars().all()
    if is_admin:
        # The flag is a GaitDesk admin's alone to read: on nobody else's payload.
        return [{**sent, "is_testing": bool(s.is_testing)} for s, sent in zip(shows, await _payloads(db, shows))]
    if office:
        # Whose show each is, for My Shows to pick by: the office's alone to read.
        names = await _company_names(db, {s.company_id for s in shows if s.company_id})
        return [
            {**sent, "company_id": s.company_id, "company_name": names.get(s.company_id)}
            for s, sent in zip(shows, await _payloads(db, shows))
        ]
    return await _payloads(db, shows)


@router.post("/", response_model=ShowOut, status_code=201)
async def create_show(
    body: ShowCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    if x_user_role not in ("ADMIN", "SHOW_SECRETARY", "SHOW_MANAGER"):
        raise HTTPException(403, "Admin, Show Secretary, or Show Manager access required")

    creator = safe_uuid(x_user_id)
    # The creator's company runs it, and its staff work it from here on
    # (migration 156). Somebody in several companies is asked on Step 1. A
    # company on GaitDesk Free sets up no show (migration 169): this refuses
    # a caller with no company on Basic, Pro or Pro+.
    company_id = await show_setup_company_for(db, creator, x_user_role, body.company_id)
    # As many breed associations as were picked, or none for an Open show
    # (migration 256), and the clubs that sanction it.
    breeds = await _breeds_asked_for(db, body)
    clubs = await require_clubs(db, body.club_ids)
    show = Show(
        **body.model_dump(
            exclude={
                "company_id",
                "back_number_per",
                "breed_associations",
                "breed_association_id",
                "club_ids",
                "online_payments",
            }
        ),
        online_payments=online_payments_answer(body.online_payments),
        created_by_user_id=creator,
        company_id=company_id,
        made_on_pro=await on_pro(db, company_id),
        # None yet, said here because reading a new show's would ask the database.
        sanctioning=[],
    )
    if breeds:
        set_breeds(show, breeds)
    # Migration 217: the company's defaults for a new show -- its health
    # papers, desk checks and stalling -- and the back numbers it uses unless
    # the caller chose.
    apply_to_new_show(show, await load_defaults(db, company_id), back_number_per=body.back_number_per)
    db.add(show)
    await db.flush()
    if clubs:
        await set_clubs(db, show, clubs)
    # Migration 204: a show at a venue starts with the venue's rings.
    if show.venue_id is not None:
        await adopt_venue_rings(show.id, show.venue_id, db)
    # Migration 223: and puts the venue on its company's own list.
    await keep_venue(db, company_id, show.venue_id)
    # Migration 225: the company's own divisions and events, and its Show Rules
    # for them (`company_show_rules.py`).
    await copy_lists_to_new_show(db, show)
    # Migration 248: and its standard classes, which have no day of their own. A
    # longer show is offered them on its Classes tab, to be given one each.
    if has_one_day(show):
        await copy_classes_to_new_show(db, show)
    await db.commit()

    # The creator reaches the show through the company when it has one; a
    # per-show row as well would keep them on it after they left the company.
    if company_id is None:
        if x_user_role == "SHOW_SECRETARY":
            db.add(ShowSecretary(show_id=show.id, user_id=creator))
            await db.commit()
        elif x_user_role == "SHOW_MANAGER":
            db.add(ShowManager(show_id=show.id, user_id=creator))
            await db.commit()

    show = await _get_show_with_type(db, show.id)
    return _serialize(show)


@router.get("/{show_id}", response_model=ShowOut)
async def get_show(show_id: UUID, db: AsyncSession = Depends(get_db)):
    show = await _get_show_with_type(db, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    return (await _payloads(db, [show]))[0]


@router.get("/{show_id}/results-index")
async def get_results_index(show_id: UUID, db: AsyncSession = Depends(get_db)):
    """Lightweight per-class participant index that powers the public Results
    search. For every placed result in a non-DRAFT, **posted** class, returns
    the placing plus the exhibitor/horse names and back number, grouped by
    class id, so the Results page can filter classes by horse, exhibitor, back
    number, place, or class number/name without one round trip per class.

    Public, mirroring the other read endpoints backing the Results page — which
    is why it filters on `results_published_at`: a class the scribe is still
    entering is a draft, and this endpoint has no authenticated caller to make
    an exception for.
    """
    if not await db.get(Show, show_id):
        raise HTTPException(404, "Show not found")

    # One row per placing per judge (migration 095). A class judged by a panel
    # legitimately lists the same horse once per card, so each row carries the
    # judge's name — collapsing to one row would have to pick a winner between
    # cards that disagree, which is not this app's job.
    rows = await db.execute(
        select(
            Class.id,
            Result.place,
            Result.is_tie,
            Result.outcome,
            Result.outcome_note,
            Entry.id,
            Entry.back_number,
            Entry.exhibitor_id,
            Entry.horse_id,
            Exhibitor.full_name,
            Horse.name,
            Judge.first_name,
            Judge.last_name,
        )
        .join(Result, Result.class_id == Class.id)
        .join(Entry, Entry.id == Result.entry_id)
        .join(Exhibitor, Exhibitor.id == Entry.exhibitor_id)
        .outerjoin(Horse, Horse.id == Entry.horse_id)
        .outerjoin(ShowJudge, ShowJudge.id == Result.judge_id)
        .outerjoin(Judge, Judge.id == ShowJudge.judge_id)
        .where(
            Class.show_id == show_id,
            Class.status != "DRAFT",
            Class.results_published_at.isnot(None),
        )
        # Result.place sorts NULLs last by default, which is where an entry that
        # was not placed belongs — behind everyone who was.
        .order_by(ShowJudge.sort_order.nulls_first(), Result.place)
    )

    # The exhibitor's number, or the horse's where the show numbers horses.
    numbers = await back_numbers_for_show(show_id, db)
    rows = rows.all()
    # A team entry is read out as its riders, "Bella Drevlow / Jennifer
    # Peterson" (migration 192), so a teammate is found by name here too.
    teams = await load_teammates(db, (row[5] for row in rows))
    by_class: dict[str, list[dict]] = {}
    for (
        class_id,
        place,
        is_tie,
        outcome,
        outcome_note,
        entry_id,
        entry_bn,
        exhibitor_id,
        horse_id,
        exhibitor_name,
        horse_name,
        judge_first,
        judge_last,
    ) in rows:
        team = teams.get(entry_id, [])
        if team:
            exhibitor_name = rider_label(exhibitor_name, team)
            horse_name = horse_label(horse_name, team)
        by_class.setdefault(str(class_id), []).append(
            {
                "place": place,
                "is_tie": bool(is_tie),
                # Migration 121. A row with no place is not an empty row — it is a
                # disqualification, an elimination, or a no score, and the sheet
                # has to say which.
                "outcome": outcome or "placed",
                "outcome_note": outcome_note,
                # Already public on the class results payload. The Results
                # page's *My classes* filter matches it against the reader's own
                # entries — how it picks their placing out of a class without
                # guessing from a name.
                "entry_id": str(entry_id),
                "back_number": numbers.resolve(exhibitor_id, horse_id, entry_bn),
                "exhibitor_name": exhibitor_name,
                "horse_name": horse_name,
                "judge_name": f"{judge_first} {judge_last}" if judge_first else None,
                # The surname on its own, because the results board's marquee
                # has one line to name a judge in and "Judge Smith" is how a
                # show announces one. Splitting the full name in the browser
                # turns "Mary Jo Van Dyke" into "Dyke"; the column is already
                # selected here, so send it.
                "judge_last_name": judge_last or None,
            }
        )
    return by_class


@router.get("/{show_id}/program-index")
async def get_program_index(show_id: UUID, db: AsyncSession = Depends(get_db)):
    """Per-class program listing for the whole show, grouped by class id — the
    columns a printed show program carries (back number, horse, owner, sire,
    dam, exhibitor).

    This backs both halves of the public schedule: expanding a class, and
    searching the show by horse, exhibitor, owner, or pedigree. Fetching it once
    beats one round trip per class, matching the results-index that powers the
    Results page.

    Owner display follows the horse record's own precedence — a linked owner
    exhibitor wins over the free-text owner_name fallback. Withdrawn entries and
    DRAFT classes are excluded. Public, like the other read endpoints behind the
    spectator pages.
    """
    if not await db.get(Show, show_id):
        raise HTTPException(404, "Show not found")

    owner = aliased(Exhibitor)
    rows = await db.execute(
        select(
            Class.id,
            Entry.id,
            Entry.back_number,
            Entry.exhibitor_id,
            Entry.horse_id,
            Entry.is_disqualified,
            Entry.gate_order,
            Exhibitor.full_name,
            Horse.name,
            Horse.owner_name,
            Horse.sire_name,
            Horse.dam_name,
            owner.full_name,
        )
        .join(Entry, Entry.class_id == Class.id)
        .join(Exhibitor, Exhibitor.id == Entry.exhibitor_id)
        .outerjoin(Horse, Horse.id == Entry.horse_id)
        .outerjoin(owner, owner.id == Horse.owner_exhibitor_id)
        .where(
            Class.show_id == show_id,
            Class.status != "DRAFT",
            Entry.status != "WITHDRAWN",
        )
        .order_by(Entry.gate_order.nullslast(), Entry.back_number.nullslast())
    )

    numbers = await back_numbers_for_show(show_id, db)
    rows = rows.all()
    # A team is listed as its riders and the horses they ride (migration 192);
    # the owner and pedigree stay the team's own horse's.
    teams = await load_teammates(db, (row[1] for row in rows))
    by_class: dict[str, list[dict]] = {}
    for (
        class_id,
        entry_id,
        entry_bn,
        exhibitor_id,
        horse_id,
        is_disqualified,
        gate_order,
        exhibitor_name,
        horse_name,
        horse_owner_name,
        sire_name,
        dam_name,
        owner_full_name,
    ) in rows:
        team = teams.get(entry_id, [])
        if team:
            exhibitor_name = rider_label(exhibitor_name, team)
            horse_name = horse_label(horse_name, team)
        by_class.setdefault(str(class_id), []).append(
            {
                "id": str(entry_id),
                "back_number": numbers.resolve(exhibitor_id, horse_id, entry_bn),
                "exhibitor_name": exhibitor_name,
                "horse_name": horse_name,
                "owner_name": owner_full_name or horse_owner_name,
                "sire_name": sire_name,
                "dam_name": dam_name,
                "is_disqualified": bool(is_disqualified),
                "gate_order": gate_order,
            }
        )
    return by_class


async def _assert_show_access(
    show_id: UUID,
    x_api_key: str,
    x_user_id: str,
    x_user_role: str,
    db: AsyncSession,
    allow_frozen: bool = False,
):
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    # A per-show row or the show's company (migration 156): `show_access.py`.
    if not await works_show(db, show_id, safe_uuid(x_user_id) if x_user_id else None, x_user_role):
        raise HTTPException(403, "Not authorized for this show")
    # Migration 175: an unpaid Pro+ renewal freezes the company's unfinished
    # shows -- every office screen at once, since every one asks here. Only
    # the show's plan, which says so, reads a frozen show.
    if not allow_frozen and x_user_role not in ALL_FEATURE_ROLES:
        message = await show_freeze(db, show_id)
        if message:
            raise HTTPException(403, message)


async def _count_show_classes(db: AsyncSession, show_id: UUID) -> int:
    result = await db.execute(
        select(func.count()).select_from(Class).where(Class.show_id == show_id)
    )
    return result.scalar_one()


async def _refuse_locking_itself(db: AsyncSession, show: Show, status: str, start_date: date) -> None:
    """Refuses (409) what would lock a show made on Pro that is running on without it: back
    in draft, or put off until after Pro ended (`plan_moves.py`)."""
    if not show.made_on_pro or show.is_testing or show.company_id is None:
        return
    company = (await plans_as_read(db, [show.company_id]))[show.company_id]
    if not locked_without_pro(company, status, start_date, utc_today()):
        return
    if status == "DRAFT":
        said, instead = "a draft set up on Pro can't be kept without it", "leave it published"
    else:
        said, instead = "a show set up on Pro can't start after Pro has ended", "keep its first day"
    raise HTTPException(
        409,
        f"{show.name} was set up on GaitDesk Pro, and {said}. "
        f"Choose GaitDesk Pro or Pro+ on My Organizations first, or {instead}.",
    )


@router.patch("/{show_id}", response_model=ShowOut)
async def update_show(
    show_id: UUID,
    body: ShowUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")

    updates = body.model_dump(exclude_unset=True)
    new_status = updates.get("status")
    effective_status = new_status or show.status
    if {"status", "start_date"} & updates.keys() and x_user_role not in ALL_FEATURE_ROLES:
        await _refuse_locking_itself(db, show, effective_status, updates.get("start_date") or show.start_date)

    breeds = await _breeds_asked_for(db, body, show)
    clubs = None if body.club_ids is None else await require_clubs(db, body.club_ids, current=club_ids(show))
    for key in ("breed_associations", "breed_association_id", "club_ids"):
        updates.pop(key, None)

    # The last day to sign up online, against the show's last day. Checked only
    # when one of the two moves, so a show carrying an older bad pair can still
    # save its paperwork or its lodging without being asked about it.
    if {"entry_deadline", "end_date"} & updates.keys():
        effective_deadline = updates.get("entry_deadline", show.entry_deadline)
        effective_end = updates.get("end_date", show.end_date)
        if effective_deadline and effective_end and effective_deadline > effective_end:
            raise HTTPException(422, SIGNUP_DEADLINE_AFTER_END)

    # How late exhibitors change their own classes (migration 206): an `on_date`
    # answer carries its day, no later than the show's last; any other answer
    # keeps none. Checked when the answer, its day or the last day moves.
    if {"self_entry_closes", "self_entry_closes_on", "end_date"} & updates.keys():
        effective_closes = updates.get("self_entry_closes", show.self_entry_closes)
        if effective_closes == ON_DATE:
            effective_on = updates.get("self_entry_closes_on", show.self_entry_closes_on)
            effective_end = updates.get("end_date", show.end_date)
            if effective_on is None:
                raise HTTPException(422, CLASS_CHANGES_DATE_MISSING)
            if effective_end and effective_on > effective_end:
                raise HTTPException(422, CLASS_CHANGES_DATE_AFTER_END)
        elif "self_entry_closes" in updates or "self_entry_closes_on" in updates:
            updates["self_entry_closes_on"] = None

    if {"stalls_open_date", "stalls_open_time"} & updates.keys():
        _settle_stalls_open(updates, show)

    # The two registration questions (migration 159) are the show office's to
    # answer for every show, and they start to mean something the moment
    # exhibitors can see it -- so publishing asks for both, and so does opening
    # a draft straight to In Progress, which skips publishing. A show already
    # taking entries is not refused anything on the day: an unanswered one keeps
    # behaving as before, and Step 1 asks.
    answers_needed = new_status == "PUBLISHED" or (
        new_status == "ACTIVE" and show.status == "DRAFT"
    )
    if answers_needed:
        missing = [
            label
            for key, label in (
                ("entry_deadline", "the last day to sign up online"),
                ("self_entry_closes", "how late exhibitors can enter and scratch their own classes"),
            )
            if not updates.get(key, getattr(show, key))
        ]
        if missing:
            action = "publish" if new_status == "PUBLISHED" else "set to In Progress"
            raise HTTPException(
                400,
                f"Cannot {action}: answer "
                + " and ".join(missing)
                + ", under Exhibitor registration in Step 1 (Basics & Staff).",
            )
    # And once answered, a show exhibitors can see keeps its answers: blanking
    # one would quietly put the show back on the defaults under people who read
    # the rule on the show bill.
    elif effective_status in ("PUBLISHED", "ACTIVE"):
        for key in ("entry_deadline", "self_entry_closes"):
            if key in updates and updates[key] is None and getattr(show, key) is not None:
                raise HTTPException(
                    400,
                    "A published show keeps its answers under Exhibitor registration: "
                    "change them, but they cannot be left blank.",
                )

    # Publishing gates (data integrity)
    if new_status == "PUBLISHED":
        effective_venue_id = updates.get("venue_id", show.venue_id)
        if not effective_venue_id:
            raise HTTPException(400, "Cannot publish: a venue must be selected before publishing.")
        class_count = await _count_show_classes(db, show_id)
        if class_count == 0:
            raise HTTPException(400, "Cannot publish: the show must have at least one class before publishing.")

    # In Progress gate: current date must fall within the show's date range
    if new_status == "ACTIVE":
        today = date.today()
        effective_start = updates.get("start_date", show.start_date)
        effective_end = updates.get("end_date", show.end_date)
        if not (effective_start <= today <= effective_end):
            raise HTTPException(
                400,
                "Cannot set status to In Progress: the current date is outside the show's date range.",
            )

    # Switching who a back number belongs to (migrations 161, 178) hands out
    # the new kind straight away, so the desk opens on numbered horses, pairs
    # or exhibitors rather than a column of dashes. The old kind is left where
    # it is, unread, so switching back restores every number as it was.
    renumber = (
        "back_number_per" in updates
        and updates["back_number_per"] is not None
        and updates["back_number_per"] != (show.back_number_per or "exhibitor")
    )
    if "back_number_per" in updates and updates["back_number_per"] is None:
        del updates["back_number_per"]
    # A yes/no column: a null sent for it means nothing to change. The fee
    # beside it takes null, which is no fee (migration 209).
    if "stall_inspection_required" in updates and updates["stall_inspection_required"] is None:
        del updates["stall_inspection_required"]
    # Stalling groups (migration 216): the tick is a yes/no like the one above;
    # the close date takes null (until the show starts), and can be no later
    # than the show's last day -- after that there is nothing left to change.
    if "stall_groups_enabled" in updates and updates["stall_groups_enabled"] is None:
        del updates["stall_groups_enabled"]
    close_on = updates.get("stall_groups_close_on")
    last_day = updates.get("end_date") or show.end_date
    if close_on is not None and last_day is not None and close_on > last_day:
        raise HTTPException(
            422,
            "The last day to change stalling groups can be no later than the show's last day.",
        )

    venue_changed = "venue_id" in updates and updates["venue_id"] != show.venue_id
    for k, v in updates.items():
        setattr(show, k, v)
    if breeds is not None or {"show_number", "region"} & updates.keys():
        # A number or region sent by itself is the first one's.
        set_breeds(show, show_breeds(show) if breeds is None else breeds)
    if clubs is not None:
        await set_clubs(db, show, clubs)
    if renumber:
        await db.flush()
        await _hand_out_back_numbers(show_id, db)
    # Migration 204: a show at a venue runs the venue's rings. Nothing is moved
    # or deleted -- each ring is matched to the new venue by name, and a show
    # with none yet takes the venue's list (`venue_rings.apply_venue_change`).
    if venue_changed:
        await db.flush()
        await apply_venue_change(show_id, show.venue_id, db)
        await keep_venue(db, show.company_id, show.venue_id)
    await db.commit()
    show = await _get_show_with_type(db, show_id)
    return (await _payloads(db, [show]))[0]


@router.get("/{show_id}/testing", response_model=ShowTestingFlag, dependencies=[Depends(require_admin)])
async def get_show_testing(show_id: UUID, db: AsyncSession = Depends(get_db)):
    """Whether the show is testing-only (migration 221). Admin only, as is the
    flag: the show's own office does not see it."""
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    return {"is_testing": bool(show.is_testing)}


@router.put("/{show_id}/testing", response_model=ShowTestingFlag, dependencies=[Depends(require_admin)])
async def set_show_testing(show_id: UUID, body: ShowTestingFlag, db: AsyncSession = Depends(get_db)):
    """Mark a show testing-only, or put it back in every list (migration 221).
    Its own route rather than a field on PATCH /shows/{id}, which the show's
    office may call."""
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    show.is_testing = body.is_testing
    await db.commit()
    return {"is_testing": bool(show.is_testing)}


@router.get("/{show_id}/office-notes", response_model=ShowOfficeNotesOut)
async def get_office_notes(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The show office's own notes (migration 184), for the people who work the
    show. Its own route because the show payload is public; written through
    PATCH /shows/{id} with everything else on Step 1."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    result = await db.execute(select(Show.office_notes).where(Show.id == show_id))
    row = result.first()
    if row is None:
        raise HTTPException(404, "Show not found")
    return {"office_notes": row[0]}


async def _hand_out_back_numbers(show_id: UUID, db: AsyncSession) -> None:
    """Give everyone a number of the kind the show now issues, where they hold
    none: each entered horse or exhibitor-and-horse pair, or each exhibitor on
    the roster."""
    if await show_number_kind(show_id, db) != PER_EXHIBITOR:
        await assign_missing_horse_numbers(show_id, db)
        return
    rows = await db.execute(
        select(ShowEntry)
        .where(ShowEntry.show_id == show_id, ShowEntry.back_number.is_(None))
        .order_by(ShowEntry.registered_at.nullslast(), ShowEntry.created_at)
    )
    for show_entry in rows.scalars().all():
        if is_on_roster(show_entry):
            await assign_back_number_if_missing(show_entry, db)


@router.delete("/{show_id}", status_code=204)
async def delete_show(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    # A frozen draft can still be deleted: that is one of the two ways out of a draft
    # made on Pro (`plan_moves.py`).
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db, allow_frozen=True)
    show = await load_to_delete(db, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    if show.status != "DRAFT":
        raise HTTPException(
            400,
            "Only shows in DRAFT status can be deleted. Transition the show back to DRAFT first.",
        )
    await db.delete(show)
    await db.commit()


@router.get("/{show_id}/plan", response_model=ShowPlanOut)
async def get_show_plan(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The plan a show is on, and the Pro features its office may use there
    (migration 168). What a show's page reads to decide whether to offer a Pro
    screen; each gated endpoint checks for itself (`require_show_feature`).

    An ADMIN is told the show's real plan but has every feature, so GaitDesk
    staff can see what the customer sees without being locked out of it.

    A SCRIBE reads it too (migration 177): the scribe screen offers the
    judge's-card photo only at a Pro show. A scribe is let in by role, as the
    results routes let them in, and is never offered the upgrade.
    """
    if x_user_role == "SCRIBE":
        if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
            raise HTTPException(401, "Unauthorized")
        if await db.get(Show, show_id) is None:
            raise HTTPException(404, "Show not found")
    else:
        await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db, allow_frozen=True)
    company_ids = await show_company_ids(db, show_id)
    companies = (
        (await db.execute(select(ShowCompany).where(ShowCompany.id.in_(company_ids)))).scalars().all()
        if company_ids
        else []
    )
    features = await show_features(db, show_id)
    # A show on several companies' plans (no company of its own, managers in
    # more than one) is on the best of them -- the features are their union.
    # Pro+ while a paid year covers today (migration 169); Free while a Pro+
    # renewal is unpaid (migration 175), labelled as that.
    states = list((await plan_states(db, company_ids)).values())
    best, lapse = max(
        states,
        key=lambda state: PLANS[state[0]].rank,
        default=("free", None),
    )
    plan = PLANS[best]
    own = companies[0] if len(companies) == 1 else None
    can_request = False
    if own is not None and x_user_role not in ALL_FEATURE_ROLES:
        mine = {c.id for c in await companies_for_user(db, safe_uuid(x_user_id))}
        can_request = own.id in mine
    return ShowPlanOut(
        plan=plan.key,
        plan_label=effective_label(best, lapse),
        frozen_message=await show_freeze(db, show_id),
        needs_pro=await show_needs_pro(db, show_id) is not None,
        features=sorted(set(PLANS["pro"].features) if x_user_role in ALL_FEATURE_ROLES else features),
        company_id=own.id if own else None,
        company_name=own.name if own else None,
        can_request_upgrade=can_request,
    )


@router.get("/{show_id}/association-export", dependencies=[Depends(require_show_feature(ASSOCIATION_EXPORT))])
async def association_export(
    show_id: UUID,
    association: Optional[str] = None,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The show's entries as one association asks for them: one row per entry
    with the show's number, the horse's registration number and the exhibitor's
    membership number with that body, and the class's code from that body's
    catalog.

    `association` is the body's code, one of the bodies the show runs under --
    a breed body it is approved by or a club sanctioning it
    (`show_associations.py`). Left out, the show's only one. Nothing here is
    any one association's: the columns are the ones results files ask for, read
    from the generic columns (migration 225).
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_with_type(db, show_id)
    if not show:
        raise HTTPException(404, "Show not found")

    bodies = await show_associations(show, db)
    if not bodies:
        raise HTTPException(400, "This show runs under no association, so there is nothing to export for one.")
    wanted = (association or "").strip().upper()
    if wanted:
        match = [(aid, code) for aid, code in bodies if (code or "").upper() == wanted]
        if not match:
            raise HTTPException(400, f"This show does not run under {association}.")
        association_id, code = match[0]
    elif len(bodies) == 1:
        association_id, code = bodies[0]
    else:
        raise HTTPException(
            400, "This show runs under more than one association. Say which one to export for."
        )

    entries_result = await db.execute(
        select(Entry)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id)
        .options(
            selectinload(Entry.class_).selectinload(Class.associations),
            selectinload(Entry.exhibitor).selectinload(Exhibitor.registrations),
            selectinload(Entry.horse).selectinload(Horse.registrations),
        )
        .order_by(Entry.exhibitor_id, Class.class_number)
    )
    entries = entries_result.scalars().all()

    # A breed association's file is its own classes. A club's is its own and the ones it
    # approves, or the whole show where the office has said neither. An open class is in
    # no breed association's (`whose.py`).
    breeds = {breed.association.id: breed for breed in show_breeds(show)}
    classes = (await db.execute(select(Class).where(Class.show_id == show_id))).scalars().all()
    its = {
        cls.id for cls in classes
        if cls.division_association_id == association_id
        or (association_id not in breeds and class_carries_sanction(cls, association_id))
    }
    if its or association_id in breeds:
        entries = [entry for entry in entries if entry.class_id in its]
    show_number = breeds[association_id].show_number if association_id in breeds else show.show_number

    def class_code(cls) -> str:
        """The class's code in this body's catalog (migration 236: keyed on the
        association itself). A club's export finds none, as before."""
        for assoc in cls.associations or []:
            if assoc.breed_association_id == association_id:
                return assoc.association_class_code or ""
        return ""

    def registration_number(horse) -> str:
        if horse is None:
            return ""
        for reg in horse.registrations:
            if reg.association_id == association_id:
                return reg.registration_number or ""
        return ""

    def member_number(exhibitor) -> str:
        if exhibitor is None:
            return ""
        for reg in exhibitor.registrations:
            if reg.association_id == association_id:
                return reg.member_number or ""
        return ""

    numbers = await back_numbers_for_show(show_id, db)
    views = exhibitor_views(
        (entry.exhibitor for entry in entries),
        await load_copies_for_show(show_id, db),
        await hidden_at_show(db, show_id, x_user_role),
    )

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "SHOW NBR", "SHOW YR", "BACK#", "REG NUMBER",
        "HORSE'S NAME", "CLASS CODE", "CLASS DESCRIPTION",
        "EXHIBITOR ID", "EXHIBITOR'S NAME",
    ])
    show_yr = show.start_date.year if show.start_date else ""
    for entry in entries:
        writer.writerow([
            show_number or "",
            show_yr,
            numbers.resolve(entry.exhibitor_id, entry.horse_id) or "",
            registration_number(entry.horse),
            entry.horse.name if entry.horse else "",
            class_code(entry.class_),
            entry.class_.class_name,
            member_number(views.get(entry.exhibitor_id) or entry.exhibitor),
            entry.exhibitor.full_name,
        ])

    # Named for what it holds: entries, not placings -- there is no place, judge
    # or score column in it, and a file called "results" that contains none is
    # how an office submits the wrong thing.
    filename = f"{(code or 'association').lower()}_entries_{show_id}.csv"
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
