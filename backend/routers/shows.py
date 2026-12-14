import csv
import io
from fastapi import APIRouter, Depends, HTTPException, Header, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, delete
from sqlalchemy.orm import aliased, selectinload
from uuid import UUID
from datetime import date
from typing import Optional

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
from dependencies import require_admin, require_admin_or_show_admin, INTERNAL_API_KEY, safe_uuid
from models import (
    Association,
    ClassAssociation,
    Show,
    ShowAffiliation,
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
    ShowType,
    User,
)
from schemas import (
    CLASS_CHANGES_DATE_AFTER_END,
    CLASS_CHANGES_DATE_MISSING,
    SIGNUP_DEADLINE_AFTER_END,
    APHAValidationOut,
    AssociationValidationOut,
    ShowCreate,
    ShowUpdate,
    ShowOut,
    ShowAffiliationUpdate,
    ShowOfficeNotesOut,
    ShowPlanOut,
    ShowTestingFlag,
)
from apha_context import apha_entry_context
from exhibitor_reach import hidden_at_show
from registration_profile import exhibitor_views, load_copies_for_show
from rules import get_rules
from rules.apha import (
    RESULTS_RETENTION_REQUIREMENTS,
    RESULTS_SUBMISSION_REQUIREMENTS,
    category_requirements,
    results_window,
    show_minimums,
)
import standard_classes
from horse_rider_rules import rules_summary
from venue_rings import adopt_venue_rings, apply_venue_change
from self_entry import ON_DATE, class_entry_open, signup_open
from show_access import SHOW_OFFICE_TABLES, show_office_users, worked_show_ids, works_show
from testing_visibility import sees_testing_shows, without_testing_shows
from company_show_defaults import apply_to_new_show, load_defaults
from company_venues import keep_venue
from show_companies import (
    ALL_FEATURE_ROLES,
    ASSOCIATION_EXPORT,
    PLANS,
    companies_for_user,
    effective_label,
    plan_states,
    require_show_feature,
    show_company_ids,
    show_features,
    show_freeze,
    show_setup_company_for,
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


def _serialize(show: Show) -> dict:
    return {
        "id": show.id,
        "name": show.name,
        "venue": show.venue_rel.name if show.venue_rel else None,
        "venue_id": show.venue_id,
        "venue_address": _venue_address(show.venue_rel),
        "show_type_id": show.show_type_id,
        "show_type_code": show.show_type.code if show.show_type else None,
        "show_type_name": show.show_type.name if show.show_type else None,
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
        "signup_open": signup_open(show.status, show.entry_deadline),
        "status": show.status,
        "apha_show_number": show.apha_show_number,
        # Serialized here because this function builds the payload by hand and
        # ShowOut would otherwise fill the gap with its own default. Left out, it
        # meant every show reported `apha_zone: null` whatever was stored -- and
        # the edit form, loading that null and posting it back, wiped the zone on
        # the next save. The migration-097 note below warned about this exact
        # shape; the zone arrived in migration 119, after it.
        "apha_zone": show.apha_zone,
        # Which kind of show (migration 124).
        # `Show.show_category` is lazy="selectin" so this costs one extra SELECT
        # for the whole list rather than one per show.
        "show_category_id": show.show_category_id,
        "show_category": (
            {
                "id": str(show.show_category.id),
                "show_type_id": (
                    str(show.show_category.show_type_id)
                    if show.show_category.show_type_id else None
                ),
                "code": show.show_category.code,
                "name": show.show_category.name,
                "min_judges": show.show_category.min_judges,
                "max_judges": show.show_category.max_judges,
                "judge_limit_basis": show.show_category.judge_limit_basis,
                "min_days": show.show_category.min_days,
                "rule_reference": show.show_category.rule_reference,
            }
            if show.show_category else None
        ),
        "aqha_show_number": show.aqha_show_number,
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
        # -- the `apha_zone` note above is what happens when a column is in only
        # one of the two.
        "showbill_source": show.showbill_source,
        # Migration 191: whether the class numbers are the bill's, kept as
        # printed, so the Class Builder knows to leave them alone on a move.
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
        "affiliations": [
            {
                "show_type_id": str(a.show_type_id),
                "show_type_code": a.show_type.code,
                "show_type_name": a.show_type.name,
            }
            for a in (show.affiliations or [])
        ],
        # Club sanctioning (NSBA, WSCA, ...). Program information — it is on the
        # front of every show bill, and an exhibitor deciding whether to enter
        # needs it to know which of their memberships earn points here. Distinct
        # from `affiliations`, which is breed show types; see the note in
        # Claude.md on why clubs are not `show_types`. Both relationships are
        # lazy="selectin" on the model, so this adds no options to any caller.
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


async def _get_show_with_type(db: AsyncSession, show_id: UUID) -> Show | None:
    result = await db.execute(
        select(Show).options(selectinload(Show.show_type), selectinload(Show.venue_rel)).where(Show.id == show_id)
    )
    return result.scalar_one_or_none()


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

    if is_admin and not public:
        # Admins see all shows including DRAFTs
        query = select(Show).options(selectinload(Show.show_type), selectinload(Show.venue_rel)).order_by(Show.start_date)
    elif not public and is_authenticated and x_user_role in SHOW_OFFICE_TABLES and x_user_id:
        # Show managers and secretaries see the shows they work, DRAFTs
        # included: their company's, and any they are assigned to by hand.
        query = (
            select(Show)
            .options(selectinload(Show.show_type), selectinload(Show.venue_rel))
            .where(Show.id.in_(worked_show_ids(safe_uuid(x_user_id), x_user_role)))
            .order_by(Show.start_date)
        )
    elif not public and is_authenticated and x_user_role == "SCRIBE" and x_user_id:
        # Scribes see their assigned shows, but not DRAFTs
        query = (
            select(Show)
            .options(selectinload(Show.show_type), selectinload(Show.venue_rel))
            .join(ShowScribe, ShowScribe.show_id == Show.id)
            .where(ShowScribe.user_id == safe_uuid(x_user_id), Show.status != "DRAFT")
            .order_by(Show.start_date)
        )
    elif not public and is_authenticated and x_user_role == "GATE_STEWARD" and x_user_id:
        # Gate stewards see their assigned shows, but not DRAFTs
        query = (
            select(Show)
            .options(selectinload(Show.show_type), selectinload(Show.venue_rel))
            .join(ShowGateSteward, ShowGateSteward.show_id == Show.id)
            .where(ShowGateSteward.user_id == safe_uuid(x_user_id), Show.status != "DRAFT")
            .order_by(Show.start_date)
        )
    else:
        # Public / exhibitors — no DRAFTs
        query = (
            select(Show)
            .options(selectinload(Show.show_type), selectinload(Show.venue_rel))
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
    if not is_admin:
        return [_serialize(s) for s in shows]
    # The flag is a GaitDesk admin's alone to read: on nobody else's payload.
    return [{**_serialize(s), "is_testing": bool(s.is_testing)} for s in shows]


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
    show = Show(
        **body.model_dump(exclude={"company_id", "back_number_per"}),
        created_by_user_id=creator,
        company_id=company_id,
    )
    # Migration 217: the company's defaults for a new show -- its health
    # papers, desk checks and stalling -- and the back numbers it uses unless
    # the caller chose.
    apply_to_new_show(show, await load_defaults(db, company_id), back_number_per=body.back_number_per)
    db.add(show)
    await db.flush()
    # Migration 204: a show at a venue starts with the venue's rings.
    if show.venue_id is not None:
        await adopt_venue_rings(show.id, show.venue_id, db)
    # Migration 223: and puts the venue on its company's own list.
    await keep_venue(db, company_id, show.venue_id)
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
    return _serialize(show)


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


async def association_id_by_code(db: AsyncSession, code: str) -> Optional[UUID]:
    """A body's row in the `associations` registry, by code.

    Horse and exhibitor registration numbers key on `associations`, not on
    `show_types` (migration 080). Anything reading a registration or membership
    number needs this id, and reaching for `show.show_type_id` instead is the
    mistake that left the APHA export raising AttributeError on every show whose
    entered horses held a registration row.
    """
    result = await db.execute(select(Association.id).where(Association.code == code))
    return result.scalar_one_or_none()


async def get_aqha_association_id(db: AsyncSession) -> Optional[UUID]:
    """AQHA's row in the `associations` registry. Shared by every caller that
    builds an AQHA validation context."""
    return await association_id_by_code(db, "AQHA")


async def _count_show_classes(db: AsyncSession, show_id: UUID) -> int:
    result = await db.execute(
        select(func.count()).select_from(Class).where(Class.show_id == show_id)
    )
    return result.scalar_one()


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
    return _serialize(show)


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
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    result = await db.execute(
        select(Show)
        .options(
            selectinload(Show.classes),
            selectinload(Show.rings),
            selectinload(Show.divisions),
            selectinload(Show.show_secretaries),
            selectinload(Show.show_scribes),
            selectinload(Show.show_entries),
        )
        .where(Show.id == show_id)
    )
    show = result.scalar_one_or_none()
    if not show:
        raise HTTPException(404, "Show not found")
    if show.status != "DRAFT":
        raise HTTPException(
            400,
            "Only shows in DRAFT status can be deleted. Transition the show back to DRAFT first.",
        )
    await db.delete(show)
    await db.commit()


@router.put("/{show_id}/affiliations", status_code=200, dependencies=[Depends(require_admin_or_show_admin)])
async def set_show_affiliations(
    show_id: UUID,
    body: ShowAffiliationUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    await db.execute(delete(ShowAffiliation).where(ShowAffiliation.show_id == show_id))
    for show_type_id in body.show_type_ids:
        db.add(ShowAffiliation(show_id=show_id, show_type_id=show_type_id))
    await db.commit()
    return {"ok": True}


def _class_association_code(class_: Class, show_type_id: UUID) -> str | None:
    for assoc in class_.associations or []:
        if assoc.show_type_id == show_type_id or (assoc.show_type and assoc.show_type.code == "AQHA"):
            return assoc.association_class_code
    return None


def _aqha_workshop_cutoff(show_date: date) -> date:
    try:
        return show_date.replace(year=show_date.year - 3)
    except ValueError:
        # Feb. 29 shows use Feb. 28 as the 3-year lookback boundary.
        return show_date.replace(year=show_date.year - 3, day=28)


async def _qualified_aqha_management_workshop_staff(db: AsyncSession, show: Show) -> list[User]:
    # The show's office is its company's staff as well as anybody assigned by
    # hand (migration 156), and any one of them may be the qualified person.
    cutoff = _aqha_workshop_cutoff(show.start_date)
    return [
        user
        for user in await show_office_users(db, show)
        if user.aqha_management_workshop_completed_at is not None
        and user.aqha_management_workshop_completed_at >= cutoff
    ]


@router.get("/{show_id}/aqha-validation", response_model=AssociationValidationOut)
async def aqha_validation(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_with_type(db, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    if not show.show_type or show.show_type.code != "AQHA":
        raise HTTPException(400, "This show is not an AQHA sanctioned show")

    classes_result = await db.execute(
        select(Class)
        .options(selectinload(Class.associations).selectinload(ClassAssociation.show_type))
        .where(Class.show_id == show_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    classes = classes_result.scalars().all()
    codes = sorted(
        {
            code
            for cls in classes
            for code in [_class_association_code(cls, show.show_type_id)]
            if code
        }
    )
    standard_by_code = await standard_classes.lookup_many(db, "AQHA", list(codes))

    aqha_association_id = await get_aqha_association_id(db)

    rules = get_rules("AQHA")
    issues = rules.validate_show_schedule(
        show,
        classes,
        {
            "aqha_show_type_id": show.show_type_id,
            "aqha_association_id": aqha_association_id,
            "standard_classes_by_code": standard_by_code,
            "qualified_management_workshop_staff": await _qualified_aqha_management_workshop_staff(db, show),
        },
    )

    entries_result = await db.execute(
        select(Entry)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id)
        .options(
            selectinload(Entry.class_).selectinload(Class.associations).selectinload(ClassAssociation.show_type),
            selectinload(Entry.horse).selectinload(Horse.registrations),
            selectinload(Entry.exhibitor).selectinload(Exhibitor.registrations),
        )
        .order_by(Class.sort_order.nullslast(), Class.class_number, Entry.back_number)
    )
    entries = entries_result.scalars().all()
    # Membership numbers and dates of birth as each exhibitor gave them to this
    # show, where they changed either on their registration (migration 145).
    views = exhibitor_views(
        (entry.exhibitor for entry in entries),
        await load_copies_for_show(show_id, db),
        await hidden_at_show(db, show_id, x_user_role),
    )
    for entry in entries:
        class_ = entry.class_
        aqha_code = _class_association_code(class_, show.show_type_id)
        entry_issues = rules.validate_entry(
            entry,
            show,
            class_,
            {
                "aqha_show_type_id": show.show_type_id,
                "aqha_association_id": aqha_association_id,
                "aqha_class_code": aqha_code,
                "aqha_class": standard_by_code.get(aqha_code),
                "exhibitor_views": views,
            },
        )
        for issue in entry_issues:
            issue.setdefault("entry_id", str(entry.id))
        issues.extend(entry_issues)

    return {
        "show_id": show_id,
        "association": "AQHA",
        "error_count": sum(1 for issue in issues if issue.get("severity") == "error"),
        "warning_count": sum(1 for issue in issues if issue.get("severity") == "warning"),
        "issues": issues,
    }


@router.get("/{show_id}/apha-validation", response_model=APHAValidationOut)
async def apha_validation(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """SC-090 approval readiness plus the per-entry APHA rules, in one read.

    The entry rules already run at both entry doors and block there, so the
    schedule half is most of what comes back. They are re-run anyway because an
    entry that passed can stop passing without anybody touching it: a horse's
    foaling date corrected after it was entered, a division corrected at the
    desk, a fifth horse added under SC-185.F.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)

    result = await db.execute(
        select(Show)
        .options(
            selectinload(Show.show_type),
            selectinload(Show.venue_rel),
            # SC-090.B reads each assigned judge's carding. `Judge.associations`
            # is lazy="selectin" on the model, so loading the judge brings it.
            selectinload(Show.judges).selectinload(ShowJudge.judge),
        )
        .where(Show.id == show_id)
    )
    show = result.scalar_one_or_none()
    if not show:
        raise HTTPException(404, "Show not found")
    if not show.show_type or show.show_type.code != "APHA":
        raise HTTPException(400, "This show is not an APHA approved show")

    classes_result = await db.execute(
        select(Class)
        # SC-095.A reads the discipline the classifier assigned and the bracket,
        # because "Open halter, 2 and under" is not a column and has to be read
        # off both. The rules module is pure and never touches a session, so an
        # unloaded relationship here is a MissingGreenlet inside the check.
        .options(selectinload(Class.discipline), selectinload(Class.division))
        .where(Class.show_id == show_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    classes = classes_result.scalars().all()

    rules = get_rules("APHA")
    today = date.today()
    # Computed once and passed in, so the checklist on the payload and the
    # findings in the list cannot disagree about the same schedule.
    minimums = show_minimums(show, classes)
    issues = rules.validate_show_schedule(
        show, classes, {"as_of": today, "minimums": minimums}
    )

    # The same context both entry doors build. One pair of queries for the whole
    # show, rather than one per entry per rule.
    entry_context = await apha_entry_context(show_id, db)
    entries_result = await db.execute(
        select(Entry)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id)
        # The exhibitor too: YP-075's youth age check reads their date of birth,
        # and left unloaded that read is lazy IO in an async request -- a 500 on
        # every APHA show with a single youth-division entry.
        .options(
            selectinload(Entry.class_),
            selectinload(Entry.horse),
            selectinload(Entry.exhibitor),
        )
        .order_by(Class.sort_order.nullslast(), Class.class_number)
    )
    entries = entries_result.scalars().all()
    # Dates of birth as each exhibitor gave them to this show, where they
    # corrected one on their registration (migration 145).
    entry_context["exhibitor_views"] = exhibitor_views(
        (entry.exhibitor for entry in entries),
        await load_copies_for_show(show_id, db),
        await hidden_at_show(db, show_id, x_user_role),
    )
    for entry in entries:
        entry_issues = rules.validate_entry(entry, show, entry.class_, entry_context)
        for issue in entry_issues:
            issue.setdefault("entry_id", str(entry.id))
        issues.extend(entry_issues)

    return {
        "show_id": show_id,
        "association": "APHA",
        "error_count": sum(1 for issue in issues if issue.get("severity") == "error"),
        "warning_count": sum(1 for issue in issues if issue.get("severity") == "warning"),
        "issues": issues,
        "minimums": minimums,
        "category_requirements": category_requirements(show),
        "results_window": results_window(show, today),
        "results_requirements": (
            RESULTS_SUBMISSION_REQUIREMENTS + RESULTS_RETENTION_REQUIREMENTS
        ),
    }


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
        features=sorted(set(PLANS["pro"].features) if x_user_role in ALL_FEATURE_ROLES else features),
        company_id=own.id if own else None,
        company_name=own.name if own else None,
        can_request_upgrade=can_request,
    )


@router.get("/{show_id}/apha-export", dependencies=[Depends(require_show_feature(ASSOCIATION_EXPORT))])
async def apha_export(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_with_type(db, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    if not show.show_type or show.show_type.code != "APHA":
        raise HTTPException(400, "This show is not an APHA sanctioned show")
    if not show.apha_show_number:
        raise HTTPException(400, "Set the APHA Show Number on the show before exporting")

    # Two different APHA ids, doing two different jobs. A class *code* is the
    # breed body's catalog identifier and keys on `show_types`; a registration or
    # membership *number* is an affiliation and keys on `associations` (migration
    # 080). Reading `show_type_id` off a registration row is what broke this
    # endpoint — the column has not existed since 080.
    apha_type_result = await db.execute(
        select(ShowType).where(ShowType.code == "APHA")
    )
    apha_show_type = apha_type_result.scalar_one_or_none()
    apha_association_id = await association_id_by_code(db, "APHA")

    # Fetch all entries for this show with related data
    entries_result = await db.execute(
        select(Entry)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id)
        .options(
            selectinload(Entry.class_),
            selectinload(Entry.exhibitor).selectinload(Exhibitor.registrations),
            selectinload(Entry.horse).selectinload(Horse.registrations),
        )
        .order_by(Entry.exhibitor_id, Class.class_number)
    )
    entries = entries_result.scalars().all()

    # Look up the APHA class code per class via the class_associations table.
    apha_code_by_class: dict = {}
    if apha_show_type:
        for entry in entries:
            cls = entry.class_
            if cls.id in apha_code_by_class:
                continue
            code = ""
            for assoc in cls.associations:
                if assoc.show_type_id == apha_show_type.id:
                    code = assoc.association_class_code or ""
                    break
            apha_code_by_class[cls.id] = code

    # The number worn on each entry: the exhibitor's, or the horse's where the
    # show numbers horses -- which is what APHA SC-160.D asks for.
    numbers = await back_numbers_for_show(show_id, db)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "SHOW NBR", "SHOW YR", "BACK#", "REG NUMBER",
        "HORSE'S NAME", "CLASS CODE", "CLASS DESCRIPTION",
        "EXHIBITOR ID", "EXHIBITOR'S NAME",
    ])

    show_yr = show.start_date.year if show.start_date else ""

    def apha_registration_number(horse) -> str:
        """The horse's APHA number, off the `associations`-keyed registry."""
        if horse is None or not apha_association_id:
            return ""
        for reg in horse.registrations:
            if reg.association_id == apha_association_id:
                return reg.registration_number or ""
        return ""

    def apha_member_number(exhibitor) -> str:
        """The exhibitor's APHA membership number.

        `exhibitor_registrations` is the registry every other affiliation reads
        from, so it wins. `exhibitors.apha_member_number` is the pre-080 column
        and is still the only place some records carry a number, so it stays as a
        fallback rather than silently exporting a blank.
        """
        if exhibitor is None:
            return ""
        if apha_association_id:
            for reg in exhibitor.registrations:
                if reg.association_id == apha_association_id:
                    return reg.member_number or ""
        return exhibitor.apha_member_number or ""

    # The membership number each exhibitor gave this show, where they changed
    # it on their registration (migration 145).
    views = exhibitor_views(
        (entry.exhibitor for entry in entries),
        await load_copies_for_show(show_id, db),
        await hidden_at_show(db, show_id, x_user_role),
    )

    for entry in entries:
        writer.writerow([
            show.apha_show_number,
            show_yr,
            numbers.resolve(entry.exhibitor_id, entry.horse_id) or "",
            apha_registration_number(entry.horse),
            entry.horse.name if entry.horse else "",
            apha_code_by_class.get(entry.class_.id, ""),
            entry.class_.class_name,
            apha_member_number(views.get(entry.exhibitor_id) or entry.exhibitor),
            entry.exhibitor.full_name,
        ])

    csv_content = output.getvalue()
    # Named for what it holds. This export carries entries, not placings — there
    # is no place, judge or score column in it — and a file called "results" that
    # contains none is how an office submits the wrong thing to APHA.
    filename = f"apha_entries_{show_id}.csv"

    return StreamingResponse(
        iter([csv_content]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
