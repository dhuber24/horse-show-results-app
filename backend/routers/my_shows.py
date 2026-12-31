"""Every show an exhibitor has been part of, with what it costs them.

Backs three surfaces from one query so they cannot drift:

  * **My Shows** — the current bill per show: class fees, NSBA sanction fees,
    the office charge, and the stalls/shavings/camping reserved at sign-up.
  * **My Show Entries** — the same shows, read for their classes and placings.
  * **Show History** on the profile — the past ones, linked back to the show.

A show appears here if the exhibitor signed up for it *or* has an entry in it.
Those are usually the same set, but a secretary adding a late entry by hand
creates the second without the first, and that show is still one the exhibitor
competed in. A registration they cancelled does not appear at all (`withdrawn`).

Money is computed by `billing.build_bill`, shared with the registration screens,
so the total quoted at sign-up is the total shown here. The app never collects
payment — this is the show office's bill, reported back.
"""
from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backnumbers import back_numbers_for_show
from billing import build_bill, offers_lodging
from side_pot_membership import billed_pots, load_show_pots
from cancellations import (
    cancellation_window,
    is_cancelled,
    is_on_roster,
    self_cancel_days_before,
)
from database import get_db
from dependencies import require_admin, require_authenticated, safe_uuid
from models import (
    Class,
    Entry,
    Exhibitor,
    Futurity,
    FuturityEntry,
    Result,
    Show,
    ShowEntry,
    ShowEntryReservation,
    ShowRegistrationDraft,
    ShowWaiver,
    ShowWaiverSignature,
)
from exhibitor_profile import missing_blocking, profile_checklist
from placings import is_placed, place_key
from self_entry import SELF_ENTRY_STATUSES, signup_open
from routers.futurities import load_billable_futurities
from registration_profile import (
    ShowExhibitorView,
    horse_links,
    load_copies_for_exhibitor,
    profile_horse_links,
)
from show_associations import membership_associations
from show_companies import signup_paused

router = APIRouter(prefix="/my-shows", tags=["My Shows"])



#: Where an unfinished registration picks up again, and what that step is
#: called on screen. The memberships step is deliberately absent: it never
#: blocks anything (`exhibitor_profile.py` marks it advisory), so naming it as
#: the step somebody must resume at would be telling them to do something
#: optional before they may carry on. It matches `initialStep` in
#: `RegisterShowForm`, which opens on the same three for the same reason.
_RESUME_LABELS = {
    "details": "Your details",
    "horses": "Your horses",
    "stalls": "Stalls, shavings & camping",
    # A show selling no stalls, shavings or camping has no stalls step: the
    # horses step's own button is the sign-up, so that press is what is left.
    "signup": "Signing up",
}


def withdrawn(signup, entries) -> bool:
    """A registration the exhibitor called off, with nothing left entered.

    Left off every list this router serves -- My Shows, My Show Entries and
    Show History. Cancelling is somebody saying they are not going, and a card
    for the show kept reading as a registration they had to scroll past (with a
    $0.00 bill, since the cancellation drops every booking). The row itself
    stays, cancelled, for the desk and for any refund.

    Only while nothing is entered: a cancellation drops every class entry, so
    an entry here was put back afterwards by the show office -- somebody who is
    competing, whose show has to stay on the list. Signing up again clears the
    cancellation and brings the show back.
    """
    return is_cancelled(signup) and not entries


def venue_location(venue) -> str | None:
    """Where the show is, as a town -- "Rochester, MN" -- or None.

    Beside the venue's name rather than instead of it: My Shows lists each show
    as one button carrying its name, dates and location, and a fairground's
    name says which barns to drive to but not which state they are in. Either
    half may be missing on a venue typed in by hand, and a lone half still
    reads.
    """
    if venue is None:
        return None
    parts = [p.strip() for p in (venue.city, venue.state) if p and p.strip()]
    return ", ".join(parts) or None


def resume_step(checklist, horse_count: int, lodging: bool = True) -> str:
    """Which step an unfinished registration picks up at.

    Mirrors `initialStep` in `RegisterShowForm` deliberately, and the mirror is
    the reason this is a function with a test rather than a ternary inline: a
    My Shows card that says "next up: your horses" over a wizard that opens on
    the details is worse than a card that says nothing.

    Memberships is **not** in the chain even when it is outstanding. The
    membership row is advisory -- `PUT /signup` does not refuse over it, since a
    number typed in is a claim the desk verifies against a card -- and naming an
    optional step as the one to resume at tells somebody it is required.

    Only ever these, because this is only called for a draft, and a draft by
    definition has no `show_entries` row: sign-up is the furthest anybody with
    one of these has got. `lodging` False is a show with no stalls step, where
    what is left once the horses are in is the sign-up itself.
    """
    if missing_blocking(checklist, step="details"):
        return "details"
    if horse_count == 0:
        return "horses"
    return "stalls" if lodging else "signup"


async def _started_registrations(exhibitor: Exhibitor, db: AsyncSession) -> list[dict]:
    """Shows this exhibitor started registering for and never signed up to.

    Migration 136. Registration's first three steps leave nothing against the
    show until something in them is changed -- they read the exhibitor's own
    profile -- so until `PUT /signup` there is no `show_entries` row, and the list above,
    which finds a show through that row or a class entry, could not mention it.
    Somebody who opened a form, found they needed the horse's Coggins and
    closed the tab had nothing anywhere telling them which show it was.

    Two filters, and both are about the bookmark still pointing at something.
    **Sign-up still open**, which is on or before the show's last day to sign up
    online (migration 159), a running show included -- a draft on a show whose sign-up has
    closed points at a screen that turns them away, and the exhibitor's route in
    is the show office now. **No `show_entries` row**,
    because any such row already puts the show in the list above with a record
    of its own; a bookmark beside it would be the same show listed twice. The
    sign-up path deletes the draft, so this second filter is the belt to that
    braces -- a draft that outlived its deletion is not a reason to show
    somebody a duplicate.

    How far they got is derived here rather than stored. `profile_checklist` is
    the same function the registration screen renders and `PUT /signup` refuses
    on, so the card cannot claim they are further along than the endpoint
    thinks; a `step` column on the draft would have gone stale the first time
    somebody completed their profile from `/profile` instead.
    """
    rows = await db.execute(
        select(ShowRegistrationDraft)
        .options(
            selectinload(ShowRegistrationDraft.show).selectinload(Show.venue_rel),
            # Whether the show has a stalls step, which decides where the draft
            # picks up once the horses are in.
            selectinload(ShowRegistrationDraft.show).selectinload(Show.fees),
        )
        .join(Show, Show.id == ShowRegistrationDraft.show_id)
        .where(
            ShowRegistrationDraft.exhibitor_id == exhibitor.id,
            Show.status.in_(SELF_ENTRY_STATUSES),
            ~exists().where(
                ShowEntry.show_id == ShowRegistrationDraft.show_id,
                ShowEntry.exhibitor_id == exhibitor.id,
            ),
        )
        .order_by(ShowRegistrationDraft.last_opened_at.desc())
    )
    drafts = list(rows.scalars().all())
    if not drafts:
        return []

    # Judged on what each show's registration holds (migration 145): the
    # profile's answers until a step was changed there, that show's own after.
    # The profile's horses are read once; each show's copy in one query.
    profile_links = await profile_horse_links(exhibitor.id, db)
    copies = await load_copies_for_exhibitor(
        exhibitor.id, [draft.show_id for draft in drafts], db
    )

    paused = await signup_paused(db, [draft.show for draft in drafts if draft.show])

    out = []
    for draft in drafts:
        show = draft.show
        # Past the show's last day to sign up online (migration 159) the form
        # turns them away, so the bookmark points at nothing -- the same reason
        # the query leaves out a finished show. In Python rather than the query
        # because the deadline counts the day itself, and `signup_open` is the one
        # place that is written down. A locked show turns them away too, until it opens.
        if show is None or show.id in paused or not signup_open(show.status, show.entry_deadline):
            continue
        copy = copies.get(show.id)
        view = ShowExhibitorView(exhibitor, copy)
        horse_count = len(horse_links(copy, profile_links))
        held = {r.association_id for r in (view.registrations or [])}
        checklist = profile_checklist(
            view,
            horse_count=horse_count,
            # Per show: which bodies a membership is wanted for depends on what
            # this show runs under, which is the whole reason the row is
            # omitted at a show with no affiliation at all.
            # Only while the show's rules check membership numbers.
            associations=await membership_associations(show, db),
            registered_association_ids=held,
            as_of=show.start_date,
        )
        next_step = resume_step(checklist, horse_count, offers_lodging(show.fees or []))
        out.append(
            {
                "show_id": str(show.id),
                "show_name": show.name,
                "show_status": show.status,
                "start_date": show.start_date,
                "end_date": show.end_date,
                "venue": show.venue_rel.name if show.venue_rel else None,
                "location": venue_location(show.venue_rel),
                "started_at": draft.started_at,
                "last_opened_at": draft.last_opened_at,
                "next_step": next_step,
                "next_step_label": _RESUME_LABELS[next_step],
                # The blocking rows still outstanding, whole profile. Named
                # rather than counted: "still needs your date of birth" is a
                # thing somebody can act on from the card, and "2 items
                # outstanding" is a thing they have to open the form to find.
                "still_needed": missing_blocking(checklist),
            }
        )
    return out



@router.get("/")
async def list_my_shows(
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    return await _list_shows_for_user(safe_uuid(user_id), db)


@router.get("/for-user/{target_user_id}", dependencies=[Depends(require_admin)])
async def list_shows_for_user(
    target_user_id: UUID,
    db: AsyncSession = Depends(get_db),
):
    """The same list, for a GaitDesk admin looking at somebody's account: the
    admin user page shows the Show History tab that person sees on /profile."""
    return await _list_shows_for_user(target_user_id, db)


async def _list_shows_for_user(user_uuid, db: AsyncSession):
    exhibitor_result = await db.execute(
        select(Exhibitor)
        # `_started_registrations` reads these to work out which of this show's
        # associations the exhibitor still owes a membership number for. A lazy
        # relationship in an async request is a MissingGreenlet, not a slow query.
        .options(selectinload(Exhibitor.registrations))
        .where(Exhibitor.user_id == user_uuid)
    )
    exhibitor = exhibitor_result.scalar_one_or_none()
    if not exhibitor:
        # Not an exhibitor account — an empty list is the honest answer, and
        # keeps the page from 403-ing for staff who click through to it.
        return {"exhibitor": None, "shows": [], "started": []}

    entries_result = await db.execute(
        select(Entry)
        .options(
            # venue_rel and sanctioning are both read below; a show reachable
            # only through an entry (staff-added, never signed up for) would
            # otherwise lazy-load them mid-serialization.
            selectinload(Entry.class_).selectinload(Class.show).selectinload(Show.sanctioning),
            selectinload(Entry.class_).selectinload(Class.show).selectinload(Show.venue_rel),
            # `build_bill` reads the show's own automatic charges and its judge
            # panel off the Show row, so both travel with every show reachable
            # from this query.
            selectinload(Entry.class_).selectinload(Class.show).selectinload(Show.fees),
            selectinload(Entry.class_).selectinload(Class.show).selectinload(Show.judges),
            selectinload(Entry.horse),
        )
        .join(Class, Entry.class_id == Class.id)
        .where(Entry.exhibitor_id == exhibitor.id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    entries = list(entries_result.scalars().all())

    signups_result = await db.execute(
        select(ShowEntry)
        .options(
            selectinload(ShowEntry.show).selectinload(Show.sanctioning),
            selectinload(ShowEntry.show).selectinload(Show.venue_rel),
            selectinload(ShowEntry.show).selectinload(Show.fees),
            selectinload(ShowEntry.show).selectinload(Show.judges),
            selectinload(ShowEntry.reservations).selectinload(ShowEntryReservation.show_fee),
            # The office's changes to what they owe (migration 197), on the bill.
            selectinload(ShowEntry.adjustments),
        )
        .where(ShowEntry.exhibitor_id == exhibitor.id)
    )
    signups = list(signups_result.scalars().all())

    # Placings, keyed by entry, so the history view can say how it went.
    entry_ids = [e.id for e in entries]
    results_by_entry: dict[UUID, Result] = {}
    if entry_ids:
        results_result = await db.execute(
            select(Result).where(Result.entry_id.in_(entry_ids))
        )
        # One row per judge who placed the class (migration 095). This view
        # shows a single placing per entry, so keep the best of them — on the
        # single-judge shows it was written for, that is the only one. A card
        # that did not place the entry is not a candidate for "best": a judge
        # who disqualified it did not rank it last.
        for row in results_result.scalars().all():
            if not is_placed(row):
                continue
            best = results_by_entry.get(row.entry_id)
            if best is None or place_key(row) < place_key(best):
                results_by_entry[row.entry_id] = row

    shows_by_id: dict[UUID, Show] = {}
    entries_by_show: dict[UUID, list[Entry]] = {}
    for entry in entries:
        cls = entry.class_
        if cls is None or cls.show is None:
            continue
        shows_by_id[cls.show_id] = cls.show
        entries_by_show.setdefault(cls.show_id, []).append(entry)

    signup_by_show: dict[UUID, ShowEntry] = {}
    for signup in signups:
        if signup.show is None:
            continue
        shows_by_id[signup.show_id] = signup.show
        signup_by_show[signup.show_id] = signup

    payload = []
    for show_id, show in shows_by_id.items():
        show_entries = entries_by_show.get(show_id, [])
        signup = signup_by_show.get(show_id)
        if withdrawn(signup, show_entries):
            continue
        reservations = list(signup.reservations) if signup else []
        futurities = await load_billable_futurities(
            show_id, [signup.id] if signup else [], db
        )
        # Side pot buy-ins. The exhibitor did not press a button to owe these —
        # entering a class an open pot bundles is what buys them in — so this is
        # the one screen where the charge has to be spelled out to the person
        # paying it.
        pots = billed_pots(
            await load_show_pots(show_id, db), signup.id if signup else None
        )
        bill = build_bill(
            show,
            show_entries,
            reservations,
            futurities,
            pots,
            list(signup.adjustments) if signup else [],
        )
        # One number, or one per horse at a show that numbers horses (161).
        numbers = await back_numbers_for_show(show_id, db)

        placed = [
            results_by_entry[e.id]
            for e in show_entries
            if e.id in results_by_entry and results_by_entry[e.id].place is not None
        ]
        payload.append(
            {
                "show_id": str(show.id),
                "show_name": show.name,
                "show_status": show.status,
                "start_date": show.start_date,
                "end_date": show.end_date,
                "venue": show.venue_rel.name if show.venue_rel else None,
                "location": venue_location(show.venue_rel),
                "back_number": numbers.first_for_exhibitor(exhibitor.id),
                "back_numbers": numbers.for_exhibitor(exhibitor.id),
                "back_number_per": show.back_number_per or "exhibitor",
                "registered_at": signup.registered_at if signup else None,
                "cancelled_at": signup.cancelled_at if signup else None,
                "arrival_date": signup.arrival_date if signup else None,
                "departure_date": signup.departure_date if signup else None,
                "notes": signup.registration_notes if signup else None,
                # Whether there is anything to book on the stalls screen. A show
                # that sells no stalls, shavings or camping gets no button for
                # them on the card.
                "offers_lodging": offers_lodging(show.fees or []),
                "entry_count": len(show_entries),
                "placed_count": len(placed),
                "best_place": min((r.place for r in placed), default=None),
                "bill": bill,
            }
        )

    payload.sort(key=lambda s: (s["start_date"] or ""), reverse=True)
    return {
        "exhibitor": {"id": str(exhibitor.id), "full_name": exhibitor.full_name},
        "shows": payload,
        # Shows they began registering for and never signed up to (migration
        # 136). A separate list rather than entries in `shows` above: a draft has
        # no bill, no back number and no entries, so folding it in would mean a
        # row of zeroes that reads as a $0.00 registration -- and `shows` is what
        # the profile's Show History tab renders as shows they competed in.
        "started": await _started_registrations(exhibitor, db),
    }


async def _enrolled_futurity_ids(
    show_id: UUID, exhibitor_id: UUID, db: AsyncSession
) -> set[UUID]:
    """Which of the show's futurities this exhibitor has a horse in.

    Its own query rather than a correlated EXISTS inside the waiver count: the
    predicate would have to correlate `futurity_entries` and `show_entries`
    against a column of the outer table, which reads far worse than two obvious
    statements.
    """
    rows = await db.execute(
        select(FuturityEntry.futurity_id)
        .join(Futurity, Futurity.id == FuturityEntry.futurity_id)
        .join(ShowEntry, ShowEntry.id == FuturityEntry.show_entry_id)
        .where(Futurity.show_id == show_id, ShowEntry.exhibitor_id == exhibitor_id)
        .distinct()
    )
    return {row[0] for row in rows}


async def _unsigned_waiver_count(show_id: UUID, exhibitor_id: UUID, db: AsyncSession) -> int:
    """Required waivers this exhibitor has not signed, by either route.

    Optional ones are excluded on purpose: the show wants them read, not
    chased, and a permanent nag about something nobody has to sign teaches
    people to ignore the banner.

    A futurity-scoped release (migration 109) is only counted against somebody
    enrolled in that futurity, for the same reason: an exhibitor who never
    entered it would otherwise carry an outstanding item they cannot clear and
    should never have been asked for.
    """
    enrolled = await _enrolled_futurity_ids(show_id, exhibitor_id, db)
    applies = (
        ShowWaiver.futurity_id.is_(None)
        if not enrolled
        else or_(
            ShowWaiver.futurity_id.is_(None),
            ShowWaiver.futurity_id.in_(enrolled),
        )
    )
    result = await db.execute(
        select(func.count())
        .select_from(ShowWaiver)
        .where(
            ShowWaiver.show_id == show_id,
            ShowWaiver.is_required.is_(True),
            applies,
            ~exists().where(
                ShowWaiverSignature.waiver_id == ShowWaiver.id,
                ShowWaiverSignature.exhibitor_id == exhibitor_id,
            ),
        )
    )
    return result.scalar_one()


@router.get("/{show_id}")
async def my_standing_at_show(
    show_id: UUID,
    user_id: str = Depends(require_authenticated),
    db: AsyncSession = Depends(get_db),
):
    """Where the caller stands at one show: signed up, back number, classes in.

    What the show page needs to stop telling someone who has already signed up
    to sign up. Deliberately **not** status-scoped, unlike everything under
    `/shows/{id}/register`: those endpoints 403 once the show's registration has
    closed because they are about *changing* a registration, and this is about
    reporting one. "You are entered in 6 classes" is still the right thing to
    say on a show that has finished.

    Always answers with a shape rather than 404-ing. A staff member or a
    signed-in visitor opening a show page is not an error, they simply have no
    standing at it — and the caller renders the same "not signed up" branch
    either way.
    """
    none_out = {
        "show_id": str(show_id),
        "signed_up": False,
        "registered_at": None,
        "cancelled_at": None,
        "cancellation": None,
        "back_number": None,
        "back_numbers": [],
        "back_number_per": "exhibitor",
        "entry_count": 0,
        "arrival_date": None,
        "departure_date": None,
        "waivers_outstanding": 0,
        # Unknown: this answer is given before the show is read.
        "offers_lodging": None,
    }

    exhibitor_result = await db.execute(
        select(Exhibitor).where(Exhibitor.user_id == safe_uuid(user_id))
    )
    exhibitor = exhibitor_result.scalar_one_or_none()
    if not exhibitor:
        return none_out

    show_entry_result = await db.execute(
        select(ShowEntry).where(
            ShowEntry.show_id == show_id, ShowEntry.exhibitor_id == exhibitor.id
        )
    )
    show_entry = show_entry_result.scalar_one_or_none()

    # Just the dates: the cancellation window is counted back from the show's
    # first day, and a banner that cannot name the deadline can only say
    # "contact the office", which is the message this feature exists to stop
    # being the only one available.
    # And the fees, for whether the show sells stalls, shavings or camping at
    # all -- the banner offers to change them only where there is something to
    # change.
    show_result = await db.execute(
        select(Show).options(selectinload(Show.fees)).where(Show.id == show_id)
    )
    show = show_result.scalar_one_or_none()

    count_result = await db.execute(
        select(func.count())
        .select_from(Entry)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id, Entry.exhibitor_id == exhibitor.id)
    )
    numbers = await back_numbers_for_show(show_id, db)

    return {
        "show_id": str(show_id),
        # A `show_entries` row with a NULL `registered_at` is the shell a
        # secretary creates while adding a late entry by hand — the office has
        # no stall or shavings numbers for this person, so they have not signed
        # up and the screen should still ask them to. A row with `cancelled_at`
        # set is a registration that was called off, which is equally not a
        # sign-up; `is_on_roster` holds both halves of that rule.
        "signed_up": is_on_roster(show_entry),
        "registered_at": show_entry.registered_at if show_entry else None,
        "cancelled_at": show_entry.cancelled_at if show_entry else None,
        # So the status banner can name the deadline rather than only saying
        # "contact the office" once it has passed.
        "cancellation": (
            cancellation_window(
                show.status, show.start_date, await self_cancel_days_before(show, db)
            )
            if show
            else None
        ),
        # Every number they wear here -- one per horse entered, at a show that
        # numbers horses (migration 161) -- and which kind the show issues, so
        # the banner does not offer to request an exhibitor number there.
        "back_number": numbers.first_for_exhibitor(exhibitor.id),
        "back_numbers": numbers.for_exhibitor(exhibitor.id),
        "back_number_per": (show.back_number_per if show else None) or "exhibitor",
        "entry_count": count_result.scalar_one(),
        # Required waivers with no signature by either route. Counted here
        # rather than fetched separately by the show page: it is one more thing
        # the banner has to say, and it would be a second round trip to say it.
        "waivers_outstanding": await _unsigned_waiver_count(show_id, exhibitor.id, db),
        "arrival_date": show_entry.arrival_date if show_entry else None,
        "departure_date": show_entry.departure_date if show_entry else None,
        "offers_lodging": offers_lodging(show.fees or []) if show else None,
    }
