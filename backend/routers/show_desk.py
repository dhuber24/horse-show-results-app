"""The registration desk: one exhibitor, everything the office does to them.

Entries, back numbers, and paperwork check-in used to be three screens, and the
work they describe is one conversation. Someone walks up to the desk; the
secretary finds them, gives them a number, writes down the classes they are
riding and on what, and looks at their papers. Splitting that across three pages
meant navigating away and searching for the same person again at each step, and
nothing on any one page could tell you what was still missing from the other
two.

The jackpot used to be part of that conversation and is not any more: entering a
class an open side pot bundles is what buys somebody in (`side_pot_membership`),
so the panel's per-pot toggle has gone. The payload still carries `side_pots`
and each exhibitor's `side_pot_ids` — the entry form reads both to know which
classes oblige a buy-in and which pots they are already in — and the panel still
states the count. Buying in or out on its own is the pot's own Entries screen.

This module assembles the whole desk in one read. It is deliberately thin on
logic of its own: everything here is already computed somewhere, and the point
is that the desk quotes those answers rather than growing a second opinion.

  * **Money comes from `_load_financials`.** Not a `SUM` over `entry_fee_cents`.
    The running total the desk reads out to an exhibitor has to be the same
    number they will see on My Shows, and the only way to guarantee that is to
    call the same builder — see the sharp edge in `Claude.md` about
    `build_bill`.

  * **Paperwork comes from `build_verification_checklist`.** "Verified",
    "changed since sign-off", and "nothing on file" are one definition, in
    `show_office.py`, with the health lines it derives from the documents on
    file. The desk embeds that per-exhibitor block whole.

  * **Nothing here mutates.** Every button on the desk screen posts to the
    endpoint that already owned that job — `POST .../classes/{id}/entries`,
    `PATCH .../back-numbers`, `POST .../verifications` — so association
    validation, back number uniqueness, the side pot requirement and the
    settled-pot lock all still apply. The one exception is below, and it only
    creates the roster row those endpoints assume.

Access is the show-office tier — ADMIN, or the SHOW_SECRETARY / SHOW_MANAGER
assigned to *this* show. `SCRIBE` and `GATE_STEWARD` are show staff too and are
excluded, as they are on Financials: the desk carries every exhibitor's balance.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backnumbers import assign_back_number_if_missing
from cancellations import (
    CancellationBlocked,
    cancel_registration,
    is_on_roster,
    remove_registration,
)
from company_verification import (
    assert_may_reach_exhibitors,
    exhibitors_out_of_reach,
    people_within_reach_of_show,
    show_reaches_everybody,
)
from database import get_db
from dependencies import require_admin_or_show_admin, safe_uuid
from models import (
    Class,
    Entry,
    Exhibitor,
    Futurity,
    Horse,
    Show,
    ShowAccountAdjustment,
    ShowEntry,
    ShowFee,
    SidePot,
    User,
)
from routers.people import ExhibitorBasic, _exhibitor_basic, picker_exhibitors
from routers.show_financials import _account_row, _load_financials
from routers.show_office import build_verification_checklist
from routers.shows import _assert_show_access
from exhibitor_merge import (
    merge_candidates,
    merge_conflicts,
    merge_exhibitors,
    merge_summary,
    records_with_email,
    unanswered,
)
from horse_rider_rules import show_rules
from rules.apha import division_for_class
from teams import is_team_class, team_out, teammates_of
from stabling import (
    STALL_UNIT,
    booked_by_exhibitor,
    horse_days_by_exhibitor,
    load_stall_periods,
    stall_checks,
)
from stall_groups import groups_by_exhibitor, labelled, pool_for
from club_points import club_names, declared_clubs, held_clubs, load_settings, seat_clubs_for, settings_out
from schemas import (
    ExhibitorMergeCandidate,
    ExhibitorMergeConflict,
    ExhibitorMergeRequest,
    ExhibitorMergeResult,
    ShowDeskExhibitorAdd,
    ShowDeskExhibitorCreate,
    ShowDeskOut,
    ShowDeskRosterRow,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/shows/{show_id}/desk",
    tags=["Show Desk"],
    dependencies=[Depends(require_admin_or_show_admin)],
)


async def _get_show_or_404(show_id: UUID, db: AsyncSession) -> Show:
    """`select().populate_existing()` rather than `db.get(..., options=[...])`.

    `_load_financials` loads the same Show row in this request, and loader
    options are silently dropped when the instance is already in the session's
    identity map — whichever of the two ran second would get an unloaded
    relationship, a lazy load inside an async request, and a `MissingGreenlet`
    500 with an empty body. Forcing the options on makes the order irrelevant.
    """
    result = await db.execute(
        select(Show)
        .where(Show.id == show_id)
        .options(selectinload(Show.show_type))
        .execution_options(populate_existing=True)
    )
    show = result.scalar_one_or_none()
    if not show:
        raise HTTPException(404, "Show not found")
    return show


@router.get("", response_model=ShowDeskOut)
async def get_desk(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Everyone at this show, with everything the desk does to them.

    One read rather than one per panel: the desk is used at a counter with a
    queue behind it, and a screen that fetches five things per exhibitor as you
    click down the roster is a screen that feels broken on venue wifi.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)

    financials = await _load_financials(show_id, db)
    checklist = await build_verification_checklist(show_id, db)
    paperwork_by_exhibitor = {
        row["exhibitor_id"]: row for row in checklist["exhibitors"]
    }

    class_result = await db.execute(
        select(Class)
        .options(selectinload(Class.discipline), selectinload(Class.division))
        .where(Class.show_id == show_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    classes = list(class_result.scalars().all())
    # An exhibitor's classes read in the order the show runs them, which is the
    # order the query above already put the schedule in. Sorting the entries by
    # `class_number` instead would be a string sort — class 10 ahead of class 3.
    class_order = {cls.id: index for index, cls in enumerate(classes)}

    # Owner/sire/dam ride along because the desk's by-class view is the program
    # listing, and fetching them per class is what made the old Entries page
    # issue a request per class plus the whole horse and exhibitor tables.
    entry_result = await db.execute(
        select(Entry)
        .options(
            selectinload(Entry.class_),
            selectinload(Entry.horse).selectinload(Horse.owner_exhibitor),
        )
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id)
    )
    entry_rows = list(entry_result.scalars().all())
    # The club each team seat rides for, where not the rider's primary (193).
    seat_clubs = await seat_clubs_for(db, [e.id for e in entry_rows])
    entries_by_exhibitor: dict[UUID, list[dict]] = {}
    entry_count_by_class: dict[UUID, int] = {}
    # Teams somebody else entered with this exhibitor on them (migration 192),
    # keyed by the teammate, so their own row says they ride in the class.
    team_rides_by_exhibitor: dict[UUID, list[dict]] = {}
    # Who rides on which team in each team class, so a rider on two teams of one
    # class is shown on both (`team_overlaps`). A rail class refuses that at the
    # door (`teams.rides_together`); a timed one allows it, and the office looks.
    riders_by_class: dict[UUID, dict[UUID, list[UUID]]] = {}
    entrant_by_entry: dict[UUID, UUID] = {}
    for entry in entry_rows:
        entry_count_by_class[entry.class_id] = entry_count_by_class.get(entry.class_id, 0) + 1
        horse = entry.horse
        teammates = teammates_of(entry)
        if is_team_class(entry.class_) and entry.status != "WITHDRAWN":
            entrant_by_entry[entry.id] = entry.exhibitor_id
            seats = riders_by_class.setdefault(entry.class_id, {})
            for rider in [entry.exhibitor_id, *(t.exhibitor_id for t in teammates)]:
                seats.setdefault(rider, []).append(entry.id)
        for teammate in teammates:
            team_rides_by_exhibitor.setdefault(teammate.exhibitor_id, []).append({
                "entry_id": entry.id,
                "class_id": entry.class_id,
                "class_number": entry.class_.class_number if entry.class_ else None,
                "class_name": entry.class_.class_name if entry.class_ else None,
                "class_date": entry.class_.class_date if entry.class_ else None,
                "entrant_id": entry.exhibitor_id,
                "entrant_name": "",  # filled from the roster below
                "horse_name": teammate.horse_name,
                "team_horse_name": horse.name if horse else None,
            })
        entries_by_exhibitor.setdefault(entry.exhibitor_id, []).append({
            "entry_id": entry.id,
            "class_id": entry.class_id,
            "class_number": entry.class_.class_number if entry.class_ else None,
            "class_name": entry.class_.class_name if entry.class_ else None,
            "class_date": entry.class_.class_date if entry.class_ else None,
            # Deleting a horse nulls entries.horse_id to preserve history, so an
            # entry with no horse is expected rather than a broken row.
            "horse_id": entry.horse_id,
            "horse_name": horse.name if horse else None,
            "barn_name": horse.barn_name if horse else None,
            # A linked owner wins over the free-text fallback, the same
            # precedence the public program listing uses.
            "owner_name": (
                (horse.owner_exhibitor.full_name if horse.owner_exhibitor else horse.owner_name)
                if horse
                else None
            ),
            "sire_name": horse.sire_name if horse else None,
            "dam_name": horse.dam_name if horse else None,
            "apha_division": entry.apha_division,
            "is_disqualified": entry.is_disqualified,
            # The rest of the team and who is still to be named on it -- a
            # flag the desk shows, never a refusal (`backend/teams.py`).
            **(team_out(entry.class_, teammates, seat_clubs, entry) if is_team_class(entry.class_) else {}),
        })
    for rows in entries_by_exhibitor.values():
        rows.sort(key=lambda e: class_order.get(e["class_id"], len(class_order)))
    for rows in team_rides_by_exhibitor.values():
        rows.sort(key=lambda e: class_order.get(e["class_id"], len(class_order)))

    pot_result = await db.execute(
        select(SidePot)
        .options(selectinload(SidePot.pot_entries))
        .where(SidePot.show_id == show_id)
        .order_by(SidePot.created_at)
    )
    pots = list(pot_result.scalars().all())
    # The runs bought into a pot paid on time (migration 205), on each entry:
    # scratching the run takes its buy-in with it, and the Remove link says so.
    run_pot_ids: dict[UUID, list[UUID]] = {}
    for pot in pots:
        for pe in pot.pot_entries:
            if pe.entry_id:
                run_pot_ids.setdefault(pe.entry_id, []).append(pot.id)
    for rows in entries_by_exhibitor.values():
        for row in rows:
            row["run_side_pot_ids"] = run_pot_ids.get(row["entry_id"], [])

    futurity_result = await db.execute(
        select(Futurity)
        .options(
            selectinload(Futurity.futurity_classes),
            selectinload(Futurity.fee_tiers),
            selectinload(Futurity.membership_options),
        )
        .where(Futurity.show_id == show_id)
        .order_by(Futurity.created_at)
    )
    futurities = list(futurity_result.scalars().all())

    # Keyed by show_entry_id because that is what a pot entry points at — an
    # exhibitor with no roster row cannot be in a pot, which is why the desk
    # creates that row before offering the toggles.
    pot_ids_by_show_entry: dict[UUID, list[UUID]] = {}
    for pot in pots:
        for pot_entry in pot.pot_entries:
            pot_ids_by_show_entry.setdefault(pot_entry.show_entry_id, []).append(pot.id)

    # Saddle-club high point (migration 193): the clubs each rider holds among
    # those competing, and the one(s) they ride for here.
    club_settings = await load_settings(db, show_id)
    competing = {c.association_id for c in club_settings.clubs} if club_settings else set()
    roster_ids = [a["exhibitor_id"] for a in financials["accounts"]]
    held_by = await held_clubs(db, show_id, roster_ids, competing) if competing else {}
    declared_by = await declared_clubs(db, show_id) if club_settings else {}
    names_by_club = await club_names(db, competing)

    def clubs_for(exhibitor_id) -> Optional[dict]:
        if club_settings is None:
            return None
        declared = declared_by.get(exhibitor_id)
        return {
            "held": [{"id": cid, "name": names_by_club.get(cid, "")} for cid in held_by.get(exhibitor_id, [])],
            "club_ids": list(declared.clubs) if declared else [],
            "primary_id": declared.primary if declared else None,
            "derived": bool(declared and declared.derived),
        }

    # Stall checks (migration 194): everybody's at once, from three queries for
    # the show rather than three per exhibitor. Only for somebody on the roster
    # -- a cancelled registration has no stalls to cover anything.
    stall_fees = list(
        (
            await db.execute(
                select(ShowFee).where(ShowFee.show_id == show_id, ShowFee.unit == STALL_UNIT)
            )
        ).scalars().all()
    )
    stall_periods = await load_stall_periods(db, show_id) if stall_fees else []
    stall_booked = await booked_by_exhibitor(db, show_id) if stall_fees else {}
    stall_horse_days = await horse_days_by_exhibitor(db, show_id) if stall_fees else {}
    # A stalling group is one booking for these checks (migration 216): each
    # member sees the group's, naming it.
    stall_groups = await groups_by_exhibitor(db, show) if stall_fees else {}

    def stall_checks_for(exhibitor_id, account) -> list[dict]:
        if not stall_fees or not account["signed_up"] or account["cancelled_at"]:
            return []
        group = stall_groups.get(exhibitor_id)
        booked, horse_days = pool_for(group, exhibitor_id, stall_booked, stall_horse_days)
        return labelled(
            stall_checks(
                show=show,
                fees=stall_fees,
                periods=stall_periods,
                booked=booked,
                horse_days=horse_days,
            ),
            group,
        )

    exhibitors_out = []
    for account in financials["accounts"]:
        exhibitor_id = account["exhibitor_id"]
        paperwork = paperwork_by_exhibitor.get(exhibitor_id)
        exhibitors_out.append({
            "exhibitor_id": exhibitor_id,
            "exhibitor_name": account["exhibitor_name"],
            "show_entry_id": account["show_entry_id"],
            "back_number": account["back_number"],
            "back_numbers": account["back_numbers"],
            # What they asked for at registration. The desk shows it only when
            # it differs from what they hold, so a granted request is silent
            # and an overridden one is visible.
            "preferred_back_number": account["preferred_back_number"],
            "signed_up": account["signed_up"],
            # Set means this registration was called off. Kept on the roster
            # rather than filtered out of it: the office still has their
            # payments to settle, and a cancelled exhibitor who vanishes from
            # the desk is one nobody can refund.
            "cancelled_at": account["cancelled_at"],
            # Checked out at the desk (migration 200).
            "checked_out_at": account["checked_out_at"],
            "checked_out_by_name": account["checked_out_by_name"],
            # Stabling requests, so whoever draws the stall chart can read them
            # off the roster instead of opening each registration. Kept apart
            # from the general notes because the two are read at different
            # moments -- see migration 128.
            "stall_request": account["stall_request"],
            "arrival_date": account["arrival_date"],
            "departure_date": account["departure_date"],
            "stall_checks": stall_checks_for(exhibitor_id, account),
            "entries": entries_by_exhibitor.get(exhibitor_id, []),
            "team_rides": team_rides_by_exhibitor.get(exhibitor_id, []),
            "clubs": clubs_for(exhibitor_id),
            "side_pot_ids": pot_ids_by_show_entry.get(account["show_entry_id"], []),
            "memberships": paperwork["memberships"] if paperwork else [],
            "horses": paperwork["horses"] if paperwork else [],
            "waivers": paperwork["waivers"] if paperwork else [],
            "emergency_contact": (
                paperwork["emergency_contact"] if paperwork else {"status": "missing"}
            ),
            # Quoted from the checklist like everything else on this row: the
            # desk does not read `exhibitors` a second time to answer a question
            # `show_office` already answered off the same row.
            "contact": paperwork["contact"] if paperwork else {"has_any": False},
            "paperwork_outstanding": paperwork["outstanding"] if paperwork else 0,
            "billed_cents": account["bill"]["total_cents"],
            "net_paid_cents": account["net_paid_cents"],
            "balance_cents": account["balance_cents"],
            "bill": account["bill"],
            "payment_count": len(account["payments"]),
        })

    # Alphabetical, because the desk's question is "where is Susan Miller", not
    # "who owes the most" — that is what the Financials screen sorts for.
    exhibitors_out.sort(key=lambda e: (e["exhibitor_name"] or "").lower())
    # Who entered each team a teammate rides on, by the name the desk shows them
    # under rather than a second read of `exhibitors`.
    name_by_exhibitor = {e["exhibitor_id"]: e["exhibitor_name"] for e in exhibitors_out}
    for rides in team_rides_by_exhibitor.values():
        for ride in rides:
            ride["entrant_name"] = name_by_exhibitor.get(ride["entrant_id"]) or "(unnamed)"
    for exhibitor_row in exhibitors_out:
        for row in exhibitor_row["entries"]:
            seats = riders_by_class.get(row["class_id"])
            if not seats or row["entry_id"] not in entrant_by_entry:
                continue
            riders = [(exhibitor_row["exhibitor_id"], exhibitor_row["exhibitor_name"])] + [
                (m["exhibitor_id"], m["exhibitor_name"]) for m in row.get("team_members", [])
            ]
            row["team_overlaps"] = [
                {
                    "exhibitor_id": rider_id,
                    "exhibitor_name": rider_name,
                    "entry_id": other,
                    "entrant_name": name_by_exhibitor.get(entrant_by_entry[other]) or "(unnamed)",
                    "own_entry": entrant_by_entry[other] == rider_id,
                }
                for rider_id, rider_name in riders
                for other in seats.get(rider_id, [])
                if other != row["entry_id"]
            ]

    # Counts the paperwork problem, not the sign-off: a lapsed Coggins is what
    # the office chases, and whether anyone has looked at it yet is a different
    # number (it is already inside paperwork_outstanding).
    health_alerts = sum(
        1
        for e in exhibitors_out
        for horse in e["horses"]
        for check in horse.get("health") or []
        if check["status"] != "valid"
    )

    show_type_code = show.show_type.code if show.show_type else None
    horse_rules = show_rules(show)
    return {
        "show_id": show.id,
        "show_name": show.name,
        "show_status": show.status,
        "show_type_code": show_type_code,
        "club_points": await settings_out(db, club_settings),
        "back_number_per": show.back_number_per or "exhibitor",
        # Quoted from the checklist rather than read off the show again, so the
        # desk cannot disagree with the tally it is drawing (migration 138).
        "requires_physical_document_check": checklist["requires_physical_document_check"],
        # Which card and papers sign-offs were built (migration 160), quoted for
        # the same reason.
        "requires_membership_card_check": checklist["requires_membership_card_check"],
        "requires_horse_age_check": checklist["requires_horse_age_check"],
        "requires_registration_papers_check": checklist["requires_registration_papers_check"],
        # A stall inspection before checkout, and the fee the checkout box
        # charges for it (migration 209).
        "stall_inspection_required": bool(show.stall_inspection_required),
        "stall_inspection_fee_cents": show.stall_inspection_fee_cents,
        # Quoted from the checklist for the same reason — the day it judged
        # every health row against. The inspection form needs it to tell staff
        # that the date they are typing stops before the show does.
        "paperwork_deadline": checklist["paperwork_deadline"],
        "classes": [
            {
                "id": cls.id,
                "class_number": cls.class_number,
                "class_name": cls.class_name,
                "class_date": cls.class_date,
                "status": cls.status,
                "score_type": cls.score_type,
                "entry_fee_cents": cls.entry_fee_cents,
                "is_free": cls.is_free,
                "discipline_name": cls.discipline.name if cls.discipline else None,
                "division_name": cls.division.name if cls.division else None,
                # The APHA division an entry in this class is filed under — the
                # same answer `POST .../entries` fills in, from the same
                # function. The desk states it rather than asking, and its Novice
                # check reads it. Only at an APHA show.
                "apha_division": (
                    division_for_class(
                        cls.division.name if cls.division else None, cls.class_name
                    )
                    if show_type_code == "APHA"
                    else None
                ),
                "entry_count": entry_count_by_class.get(cls.id, 0),
                "team_size": cls.team_size if is_team_class(cls) else None,
                # The show lets a horse into this class more than once
                # (migration 213), so the picker keeps offering a horse that is
                # already in it -- to another rider.
                "horse_more_than_once": horse_rules.horse_more_than_once and cls.horse_more_than_once,
            }
            for cls in classes
        ],
        "side_pots": [
            {
                "id": pot.id,
                "name": pot.name,
                "entry_fee_cents": pot.entry_fee_cents,
                "status": pot.status,
                "entry_count": len(pot.pot_entries),
                # The classes this pot bundles, so the entry form can ask for
                # the buy-in on the classes that oblige it rather than leaving
                # `POST .../entries` to refuse them.
                "class_ids": [pc.class_id for pc in pot.pot_classes],
                # A pot paid on time obliges nobody: it is bought into run by
                # run on its own screen (migration 205).
                "per_run": pot.scoring_method == "fastest_time",
            }
            for pot in pots
        ],
        # Which classes a futurity prices, and what enrolling a horse in it
        # asks. The enrollments themselves ride on each exhibitor's bill as
        # `futurity_lines`, so there is one record of who is in and what it
        # costs rather than a second list here to disagree with it.
        "futurities": [
            {
                "id": futurity.id,
                "name": futurity.name,
                "class_ids": [fc.class_id for fc in futurity.futurity_classes],
                "fee_tiers": [
                    {"id": t.id, "name": t.name, "amount_cents": t.amount_cents}
                    for t in sorted(futurity.fee_tiers, key=lambda t: (t.sort_order, t.name))
                ],
                "membership_options": [
                    {"id": m.id, "name": m.name, "amount_cents": m.amount_cents}
                    for m in sorted(
                        futurity.membership_options, key=lambda m: (m.sort_order, m.name)
                    )
                ],
                "office_fee_member_cents": futurity.office_fee_member_cents,
                "office_fee_nonmember_cents": futurity.office_fee_nonmember_cents,
                "late_fee_cents": futurity.late_fee_cents,
                "entry_deadline": futurity.entry_deadline,
            }
            for futurity in futurities
        ],
        "exhibitors": exhibitors_out,
        "totals": {
            "exhibitors": len(exhibitors_out),
            "entries": financials["registrations"]["entries"],
            "classes": financials["registrations"]["classes"],
            # Exhibitors somebody still has to give a number: no number of their
            # own, or -- where the show numbers horses or pairs -- a horse
            # without one.
            "no_back_number": sum(
                1
                for e in exhibitors_out
                if (
                    any(h["back_number"] is None for h in e["horses"])
                    if (show.back_number_per or "exhibitor") != "exhibitor"
                    else e["back_number"] is None
                )
            ),
            "no_entries": sum(1 for e in exhibitors_out if not e["entries"]),
            "paperwork_outstanding": checklist["totals"]["stale"] + checklist["totals"]["unverified"],
            "health_alerts": health_alerts,
            "waivers_outstanding": checklist["totals"]["waivers_outstanding"],
            "contacts_missing": checklist["totals"]["contacts_missing"],
            # No show-wide money figure here on purpose. What one exhibitor owes
            # belongs at the desk — they are standing there and may be paying —
            # but "the show is owed $6,049" is a Financials question and is not
            # part of registering anybody.
        },
    }


class ShowDeskAddable(BaseModel):
    # False at a show whose company GaitDesk hasn't verified, where the list is
    # only who it can reach (`company_verification.py`), so the form can say why.
    reaches_everybody: bool
    exhibitors: list[ExhibitorBasic]


@router.get("/addable-exhibitors", response_model=ShowDeskAddable)
async def list_addable_exhibitors(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Who the desk can offer to add, one row per record: a desk looking at somebody
    who is on the app twice has to see both. Anybody a picker may offer, or until
    GaitDesk has verified the company, only who it can reach."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    reaches_everybody = await show_reaches_everybody(db, show_id, x_user_role)
    query = picker_exhibitors()
    if not reaches_everybody:
        query = query.where(Exhibitor.id.in_(await people_within_reach_of_show(db, show_id, x_user_id)))
    rows = (await db.execute(query)).scalars().all()
    return ShowDeskAddable(
        reaches_everybody=reaches_everybody,
        exhibitors=[_exhibitor_basic(row) for row in rows],
    )


@router.post("/exhibitors", response_model=ShowDeskRosterRow, status_code=201)
async def add_exhibitor_to_roster(
    show_id: UUID,
    body: ShowDeskExhibitorAdd,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Put an exhibitor on this show's roster before they have entered anything.

    A `show_entries` row is what a back number lives on and what a side pot
    buy-in points at, and until now the only things that created one were the
    exhibitor signing up themselves and the bulk back-number save. So the desk
    could not give a walk-up a number until it had first invented a class entry
    for them — nor, back when the panel had a pot toggle, put them in one.

    `registered_at` stays NULL: this is the shell row the schema already
    describes as "a secretary added them by hand", not a sign-up. The exhibitor
    still has to complete sign-up before they can self-register for classes —
    staff entering classes for them here is a separate path and always was.

    Idempotent. Two staff members adding the same walk-up at once is a normal
    Saturday, not an error worth showing anyone.

    Until GaitDesk has verified the company, only somebody it can already reach
    (`company_verification.py`): being on a roster is what lets the office read
    someone's phone, address and emergency contact, and anybody can sign up as a
    show secretary.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    await _get_show_or_404(show_id, db)

    exhibitor = await db.get(Exhibitor, body.exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    await assert_may_reach_exhibitors(db, show_id, [exhibitor.id], x_user_id, x_user_role)

    existing_result = await db.execute(
        select(ShowEntry).where(
            ShowEntry.show_id == show_id,
            ShowEntry.exhibitor_id == body.exhibitor_id,
        )
    )
    show_entry = existing_result.scalar_one_or_none()
    if show_entry is None:
        show_entry = ShowEntry(show_id=show_id, exhibitor_id=body.exhibitor_id)
        db.add(show_entry)
        try:
            await db.commit()
        except IntegrityError:
            # The (show_id, exhibitor_id) unique constraint — someone else got
            # there first, which is the outcome we wanted anyway.
            await db.rollback()
            existing_result = await db.execute(
                select(ShowEntry).where(
                    ShowEntry.show_id == show_id,
                    ShowEntry.exhibitor_id == body.exhibitor_id,
                )
            )
            show_entry = existing_result.scalar_one()
        else:
            await db.refresh(show_entry)

    # A walk-up leaves the counter with a number, the same as somebody who
    # signed themselves up. Staff overwrite it on the panel if the exhibitor
    # rides a number of their own; an existing roster row keeps what it holds.
    await assign_back_number_if_missing(show_entry, db)
    await db.commit()

    return {
        "show_entry_id": show_entry.id,
        "exhibitor_id": show_entry.exhibitor_id,
        "exhibitor_name": exhibitor.full_name,
        "back_number": show_entry.back_number,
        "signed_up": is_on_roster(show_entry),
    }


@router.post("/exhibitors/new", response_model=ShowDeskRosterRow, status_code=201)
async def create_exhibitor_at_desk(
    show_id: UUID,
    body: ShowDeskExhibitorCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Type somebody in who has never used this app, and put them on the roster.

    Until now the desk could only add a person who already had an account, and
    said so: "Exhibitors need an account before they can be entered — an admin
    creates one from Users." That is not a thing a secretary can do for somebody
    standing at the counter with a paper entry blank, and it is not a thing the
    person wants to do at the counter either. The office's job is to get them
    entered; the account is their business, later or never.

    So this creates the `exhibitors` row itself, with a name and whatever else
    the office was given. **No `users` row and no login** — an account belongs to
    the person who will sign in to it, and inventing one here would mean
    inventing an email address and a password for somebody who has not asked for
    either. `created_by_user_id` records the staff member who typed it in, which
    is what tells this record apart from the accountless seed data the name
    pickers exclude (see migration 140).

    The horse is a separate press, because it is a separate form and most
    walk-ups already have theirs on file. `POST /shows/{id}/exhibitors/{id}/horses`
    is the one that takes it, and this person is on the roster, which is what
    that endpoint checks.

    Not idempotent, unlike adding an existing exhibitor: two staff members
    typing the same name in twice is two records, because two people at one show
    really can be called Sarah Johnson and the app must never decide otherwise.
    The desk groups them under one roster entry and offers to merge them.

    **An email is different, so it is asked about first.** A name is no evidence
    that two records are one person; an address is the person, and an office
    typing in danjhuber@hotmail.com is almost always looking for the Dan Huber
    whose account signs in with it. So an address already on file is a
    `409 EMAIL_ON_FILE` naming each record it is on and whether that record is
    already on this show, and the form offers to add or open that record
    instead. Asked rather than refused, because a youth is entered under a
    parent's address all the time: `acknowledge_email_on_file` creates the new
    record anyway once staff have said this is somebody else.

    Until GaitDesk has verified the company, the question leaves out a record it
    cannot reach: naming it would tell a stranger who an address belongs to. They
    get a new record of their own, holding only what they typed.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    await _get_show_or_404(show_id, db)

    first = body.first_name.strip()
    last = body.last_name.strip()
    if not first or not last:
        raise HTTPException(422, "A first and last name are both needed.")

    email = (body.email or "").strip() or None
    if email and not body.acknowledge_email_on_file:
        on_file = await records_with_email(email, db)
        hidden = await exhibitors_out_of_reach(
            db, show_id, [row.id for row, _ in on_file], x_user_id, x_user_role
        )
        on_file = [pair for pair in on_file if pair[0].id not in hidden]
        if on_file:
            roster = await db.execute(
                select(ShowEntry).where(
                    ShowEntry.show_id == show_id,
                    ShowEntry.exhibitor_id.in_([row.id for row, _ in on_file]),
                )
            )
            here = {entry.exhibitor_id: entry for entry in roster.scalars()}
            names = " and ".join(sorted({row.full_name for row, _ in on_file}))
            raise HTTPException(
                409,
                {
                    "code": "EMAIL_ON_FILE",
                    "message": (
                        f"{email} is already on file for {names}. Add that record "
                        "instead, or say this is somebody else."
                    ),
                    "matches": [
                        {
                            # Strings, not UUIDs: an HTTPException's detail is
                            # serialised as it stands, without the response model.
                            "exhibitor_id": str(row.id),
                            "full_name": row.full_name,
                            "has_account": row.user_id is not None,
                            "office_record": row.user_id is None
                            and row.created_by_user_id is not None,
                            "on_this_show": row.id in here,
                            "back_number": here[row.id].back_number if row.id in here else None,
                        }
                        for row, _ in on_file
                    ],
                },
            )

    exhibitor = Exhibitor(
        full_name=f"{first} {last}",
        email=email,
        phone=(body.phone or "").strip() or None,
        created_by_user_id=safe_uuid(x_user_id),
    )
    db.add(exhibitor)
    await db.flush()

    show_entry = ShowEntry(show_id=show_id, exhibitor_id=exhibitor.id)
    db.add(show_entry)
    await db.commit()
    await db.refresh(show_entry)

    # Same as a walk-up added from the existing-exhibitor picker: they leave the
    # counter with a number. After the commit, so a collision on the number can
    # never be what costs somebody their place on the roster.
    await assign_back_number_if_missing(show_entry, db)
    await db.commit()

    return {
        "show_entry_id": show_entry.id,
        "exhibitor_id": exhibitor.id,
        "exhibitor_name": exhibitor.full_name,
        "back_number": show_entry.back_number,
        "signed_up": is_on_roster(show_entry),
    }


@router.get(
    "/exhibitors/{exhibitor_id}/merge-candidates",
    response_model=list[ExhibitorMergeCandidate],
)
async def list_merge_candidates_at_desk(
    show_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Records that might be this same person, with what each is carrying.

    Read when staff open the merge control, not on every desk load: it is two
    queries per candidate and the desk is one read by design.

    Not scoped to this show. The whole point of the office record is that it
    outlives the weekend it was made at, so the account somebody opens in
    November has to be findable against the record the office typed in at the
    August show — which is not on this roster and never will be. Until GaitDesk has
    verified the company, only the ones it can reach: a candidate carries an email
    and a summary, and typing in a name would otherwise be enough to read them.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    exhibitor = await db.get(Exhibitor, exhibitor_id)
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    await assert_may_reach_exhibitors(db, show_id, [exhibitor.id], x_user_id, x_user_role)

    candidates = await merge_candidates(exhibitor, db)
    hidden = await exhibitors_out_of_reach(
        db, show_id, [candidate["exhibitor_id"] for candidate in candidates], x_user_id, x_user_role
    )
    candidates = [candidate for candidate in candidates if candidate["exhibitor_id"] not in hidden]
    for candidate in candidates:
        candidate["summary"] = await merge_summary(candidate["exhibitor_id"], db)
    return candidates


async def _merge_pair(
    show_id: UUID,
    keep_id: UUID,
    remove_id: UUID,
    x_user_id: str,
    x_user_role: str,
    db: AsyncSession,
) -> tuple[Exhibitor, Exhibitor]:
    """The two records of a desk merge, once the desk may merge them: both
    exist and differ, both are within reach, at least one is on this show,
    and they do not both hold a login. Shared by the merge and its preview, so
    the preview refuses what the merge would."""
    keep = await db.get(Exhibitor, keep_id)
    remove = await db.get(Exhibitor, remove_id)
    if not keep or not remove:
        raise HTTPException(404, "Exhibitor not found")
    if keep.id == remove.id:
        raise HTTPException(422, "Pick two different records to merge.")
    await assert_may_reach_exhibitors(db, show_id, [keep.id, remove.id], x_user_id, x_user_role)

    on_roster = await db.execute(
        select(ShowEntry.exhibitor_id).where(
            ShowEntry.show_id == show_id,
            ShowEntry.exhibitor_id.in_([keep.id, remove.id]),
        )
    )
    if not on_roster.scalars().all():
        raise HTTPException(
            403,
            "Neither of those records is on this show. The desk merges records it "
            "is working with; an admin merges any two from the exhibitor registry.",
        )

    if keep.user_id is not None and remove.user_id is not None:
        raise HTTPException(
            409,
            {
                "code": "TWO_ACCOUNTS",
                "message": (
                    f"{keep.full_name} and {remove.full_name} each have their own login. "
                    "Merging would leave one of the two accounts with no entries, so an "
                    "admin does this one — they can close the account that is not wanted."
                ),
            },
        )

    return keep, remove


@router.get(
    "/exhibitors/{exhibitor_id}/merge-conflicts",
    response_model=list[ExhibitorMergeConflict],
)
async def preview_merge_at_desk(
    show_id: UUID,
    exhibitor_id: UUID,
    other: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Where `other` and this record give different answers, before merging
    `other` into this one -- each for the office to pick the right one. Empty
    when nothing disagrees. Refuses what the merge itself would refuse."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    keep, remove = await _merge_pair(show_id, exhibitor_id, other, x_user_id, x_user_role, db)
    return await merge_conflicts(keep, remove, db)


@router.post("/exhibitors/{exhibitor_id}/merge", response_model=ExhibitorMergeResult)
async def merge_exhibitor_at_desk(
    show_id: UUID,
    exhibitor_id: UUID,
    body: ExhibitorMergeRequest,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Fold one exhibitor record into another. The one in the path stays.

    The desk is where duplicates are *seen* — it has grouped same-name records
    under one roster entry since it was built, and its note has said "remove the
    one that should not be here" because removing was all it could offer.

    At least one of the two has to be on this show's roster, and that is the
    whole scope rule. It is deliberately not "both": the case this exists for is
    an office record made at a show last spring meeting the account its owner
    opened afterwards, and the old record is not on this roster. Show staff get
    this reach for the same reason they may edit a horse or take an emergency
    contact — the person is standing in front of them at their show.

    Until GaitDesk has verified the company, both have to be people it can reach:
    folding somebody's account into a record on this roster would otherwise put them
    on it, past every other check.

    Refuses to merge somebody into themselves, and refuses two records that both
    hold accounts: that is two logins, and deciding which of somebody's two
    accounts is the real one is not a question to answer from a registration
    desk. An admin does that from the exhibitor registry.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    keep, remove = await _merge_pair(show_id, exhibitor_id, body.remove_exhibitor_id, x_user_id, x_user_role, db)

    # Two different answers to one question are the office's to settle, never
    # the merge's: refused until each has a choice, and the refusal carries the
    # list so the screen can ask.
    conflicts = await merge_conflicts(keep, remove, db)
    if unanswered(conflicts, body.choices):
        raise HTTPException(
            409,
            {
                "code": "MERGE_CONFLICTS",
                "message": "Both records answer some of the same questions differently. Pick the right answer for each.",
                "conflicts": jsonable_encoder(conflicts),
            },
        )

    result = await merge_exhibitors(keep, remove, db, body.choices)
    await db.commit()
    return result


class ShowDeskCancelRegistration(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


@router.post("/exhibitors/{exhibitor_id}/cancel")
async def cancel_registration_from_desk(
    show_id: UUID,
    exhibitor_id: UUID,
    body: ShowDeskCancelRegistration = ShowDeskCancelRegistration(),
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take an exhibitor out of the show when they cannot do it themselves.

    The other half of `DELETE /shows/{id}/register/signup`. An exhibitor may
    cancel their own registration while registration is open; once the show
    is running the office does it here, and the office is not on a clock —
    someone whose truck breaks down on the Friday still has to come off the
    stall chart.

    Runs the same `cancel_registration` the exhibitor's own door runs, so the
    two cannot disagree about what a cancellation leaves behind. Distinct from
    `DELETE /exhibitors/{id}` below, which is the undo for adding the wrong
    person and refuses the moment anything hangs off the row: this one is for a
    registration that was real.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)

    result = await db.execute(
        select(ShowEntry)
        .options(
            selectinload(ShowEntry.reservations),
            selectinload(ShowEntry.side_pot_entries),
        )
        .where(ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id)
    )
    show_entry = result.scalar_one_or_none()
    if not show_entry:
        raise HTTPException(404, "That exhibitor is not on this show's roster")
    if show_entry.cancelled_at is not None:
        raise HTTPException(409, "This registration has already been cancelled.")

    try:
        await cancel_registration(
            show_entry, show_id, safe_uuid(x_user_id), body.reason, db
        )
    except CancellationBlocked as blocked:
        raise HTTPException(409, {"code": blocked.code, "message": blocked.message}) from None

    return {
        "cancelled": True,
        "exhibitor_id": str(exhibitor_id),
        # The registration is off but the account is not: whatever they paid is
        # still sitting against a bill that is now nothing, and the desk needs
        # to be told to go and refund it.
        "note": (
            "Classes, stalls, side pots and futurity entries have been removed. "
            "Any payments recorded stay on their account — refund them with a "
            "negative payment on the Financials screen."
        ),
    }


@router.delete("/exhibitors/{exhibitor_id}", status_code=204)
async def remove_exhibitor_from_roster(
    show_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Remove an exhibitor's registration from the show, however they got on it.

    A self-registration and a desk-added walk-up are removed the same way, and
    whatever the registration booked goes with it — class entries, stalls,
    futurity enrollments, side pot buy-ins — in the one press the screen
    confirms. This used to be only an undo for adding the wrong person, refusing
    anybody who had signed themselves up and anybody with an entry, which left
    the office no way to take a self-registration off the show at all.

    Still refused while payments are recorded against the row: `show_entries`
    cascades to `show_payments`, and a refund is a negative payment rather than
    a deletion. The answer there is `POST .../cancel`, which keeps the money on
    their account. Refused on a placing or a settled pot for the same reason a
    cancellation is. See `cancellations.remove_registration`.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)

    result = await db.execute(
        select(ShowEntry)
        .options(
            selectinload(ShowEntry.reservations),
            selectinload(ShowEntry.payments),
            selectinload(ShowEntry.side_pot_entries),
        )
        .where(ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id)
    )
    show_entry = result.scalar_one_or_none()
    if not show_entry:
        raise HTTPException(404, "That exhibitor is not on this show's roster")

    try:
        await remove_registration(show_entry, show_id, db)
    except CancellationBlocked as blocked:
        raise HTTPException(409, {"code": blocked.code, "message": blocked.message}) from None


# -- Checkout (migration 200) ---------------------------------------------------

@router.post("/exhibitors/{exhibitor_id}/checkout", status_code=204)
async def check_out_exhibitor(
    show_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Mark an exhibitor checked out: when, and by whom.

    The desk's last step with somebody leaving -- the stalls looked over, any
    charge still owed added (an office charge, `POST /shows/{id}/adjustments`)
    and the balance settled. A record, never a gate: a balance still owing is
    the office's to chase, and nothing here refuses over it. Checking out again
    moves the time to now.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show_entry = await _account_row(show_id, exhibitor_id, db)
    actor = await db.get(User, safe_uuid(x_user_id))
    show_entry.checked_out_at = datetime.now(timezone.utc)
    show_entry.checked_out_by = actor.id if actor else None
    show_entry.checked_out_by_name = actor.full_name if actor else None
    await db.commit()
    logger.info(
        "Checked out: show=%s exhibitor=%s by=%s",
        show_id,
        exhibitor_id,
        show_entry.checked_out_by_name or "unknown",
    )


@router.delete("/exhibitors/{exhibitor_id}/checkout", status_code=204)
async def undo_check_out(
    show_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Undo a checkout made by mistake, or for somebody who has come back."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show_entry = (
        await db.execute(
            select(ShowEntry).where(ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id)
        )
    ).scalar_one_or_none()
    if show_entry is None or show_entry.checked_out_at is None:
        return
    show_entry.checked_out_at = None
    show_entry.checked_out_by = None
    show_entry.checked_out_by_name = None
    await db.commit()
    logger.info("Checkout undone: show=%s exhibitor=%s", show_id, exhibitor_id)


# -- Stall inspection fee (migration 209) ------------------------------------

STALL_INSPECTION = "stall_inspection"
STALL_INSPECTION_REASON = "Stall inspection fee"


async def _stall_inspection_charge(show_entry_id: UUID, db: AsyncSession) -> Optional[ShowAccountAdjustment]:
    return (
        await db.execute(
            select(ShowAccountAdjustment).where(
                ShowAccountAdjustment.show_entry_id == show_entry_id,
                ShowAccountAdjustment.kind == STALL_INSPECTION,
            )
        )
    ).scalar_one_or_none()


@router.put("/exhibitors/{exhibitor_id}/stall-inspection-fee", status_code=204)
async def charge_stall_inspection_fee(
    show_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The checkout box ticked: put the show's stall inspection fee on their
    bill, as an office charge tagged `stall_inspection`.

    At the fee as it stands now, and once: ticking it again changes nothing.
    Refused only when the show has no fee to charge (set on the Lodging step).
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if show is None:
        raise HTTPException(404, "Show not found")
    fee = show.stall_inspection_fee_cents
    if not show.stall_inspection_required or not fee:
        raise HTTPException(
            409,
            "This show has no stall inspection fee. Set one under Stalls & move-in on the Lodging step.",
        )
    show_entry = await _account_row(show_id, exhibitor_id, db)
    if await _stall_inspection_charge(show_entry.id, db) is not None:
        return
    actor = await db.get(User, safe_uuid(x_user_id))
    db.add(
        ShowAccountAdjustment(
            show_entry_id=show_entry.id,
            amount_cents=fee,
            reason=STALL_INSPECTION_REASON,
            kind=STALL_INSPECTION,
            recorded_by=actor.id if actor else None,
            recorded_by_name=actor.full_name if actor else None,
        )
    )
    try:
        await db.commit()
    except IntegrityError:
        # Two clicks at once: the first one's charge stands
        # (`uq_show_account_adjustments_stall_inspection`).
        await db.rollback()
        return
    logger.info(
        "Stall inspection fee charged: show=%s exhibitor=%s amount_cents=%d",
        show_id,
        exhibitor_id,
        fee,
    )


@router.delete("/exhibitors/{exhibitor_id}/stall-inspection-fee", status_code=204)
async def remove_stall_inspection_fee(
    show_id: UUID,
    exhibitor_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The checkout box unticked: take the stall inspection fee off their bill.
    Nothing to take off is not an error."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show_entry = (
        await db.execute(
            select(ShowEntry).where(ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id)
        )
    ).scalar_one_or_none()
    if show_entry is None:
        return
    charge = await _stall_inspection_charge(show_entry.id, db)
    if charge is None:
        return
    await db.delete(charge)
    await db.commit()
    logger.info("Stall inspection fee removed: show=%s exhibitor=%s", show_id, exhibitor_id)
