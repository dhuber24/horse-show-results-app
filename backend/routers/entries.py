from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.exc import IntegrityError
from uuid import UUID

from backnumbers import (
    assign_horse_number_if_missing,
    back_numbers_for_show,
    resolve_back_number,
    sort_key,
)
from exhibitor_reach import assert_may_enter
from database import get_db
from dependencies import require_admin_or_show_admin
from models import (
    Class,
    ClassAssociation,
    CogginsOverrideAudit,
    Entry,
    Exhibitor,
    Horse,
    Show,
    ShowEntry,
)
from horse_eligibility import effective_relationship
from horse_rider_rules import EntryRules, discipline_names, rides_several_horses
from horse_rider_rules import refusal as horse_rider_refusal
from registration_profile import relationship_for
from class_numbers import class_label
from futurity_enrollment import release_scratched_enrollments
from side_pot_membership import (
    assert_pots_joinable,
    join_pots,
    load_show_pots,
    release_scratched_pots,
    settled_run_refusal,
    requirement_detail,
    unmet_pots,
)
from schemas import CogginsOverrideAuditOut, EntryCreate, EntryUpdate, EntryOut, TeamReplace
from club_points import save_team_clubs
from teams import (
    TeammateRequest,
    already_riding,
    is_team_class,
    reload_entry,
    replace_team,
    riders_in_class,
    rides_together,
)
from routers.shows import _assert_show_access
from attestations import build_attestations
from division_requirements import entry_issues, load_cards, wants_statement
from division_ages import desk_age_breach
from rider_status import desk_status_breach

router = APIRouter(prefix="/shows/{show_id}/classes/{class_id}/entries", tags=["Entries"])


async def _get_class_or_404(show_id: UUID, class_id: UUID, db: AsyncSession):
    result = await db.execute(
        select(Class)
        .options(
            selectinload(Class.associations).selectinload(ClassAssociation.show_type),
            # The division, whose Show Rules say what an entry in it needs
            # (`division_requirements`). Eager-loaded because a lazy
            # relationship in an async request is a MissingGreenlet rather than
            # a slow query.
            selectinload(Class.division),
        )
        .where(Class.id == class_id)
    )
    class_ = result.scalar_one_or_none()
    if not class_ or class_.show_id != show_id:
        raise HTTPException(404, "Class not found")
    return class_


async def _get_show_or_404(show_id: UUID, db: AsyncSession):
    result = await db.execute(
        select(Show)
        .options(selectinload(Show.show_type))
        .where(Show.id == show_id)
    )
    show = result.scalar_one_or_none()
    if not show:
        raise HTTPException(404, "Show not found")
    return show


async def _get_horse_or_404(horse_id: UUID, db: AsyncSession):
    result = await db.execute(
        select(Horse)
        .options(selectinload(Horse.registrations))
        .where(Horse.id == horse_id)
    )
    horse = result.scalar_one_or_none()
    if not horse:
        raise HTTPException(404, "Horse not found")
    return horse


async def _get_exhibitor_or_404(exhibitor_id: UUID, db: AsyncSession):
    result = await db.execute(
        select(Exhibitor)
        .options(selectinload(Exhibitor.registrations))
        .where(Exhibitor.id == exhibitor_id)
    )
    exhibitor = result.scalar_one_or_none()
    if not exhibitor:
        raise HTTPException(404, "Exhibitor not found")
    return exhibitor


async def _division_issues(show: Show, class_: Class, entry: Entry, signed: bool, db: AsyncSession) -> list[dict]:
    """What the class's division asks of this entry that it has not given --
    flags for whoever entered it, never a refusal (`division_requirements`)."""
    division = class_.division
    if division is None:
        return []
    cards = await load_cards(db, show.id, entry.exhibitor_id) if division.required_card else []
    return entry_issues(
        division,
        relationship=entry.relationship_to_owner,
        signed_statement=signed,
        cards=cards,
        show_last_day=show.end_date,
        class_id=class_.id,
        class_text=class_label(class_),
    )


@router.get("/", response_model=list[EntryOut])
async def list_entries(show_id: UUID, class_id: UUID, db: AsyncSession = Depends(get_db)):
    """Entries in a class, with the back number actually worn on each one --
    the exhibitor's, or the horse's at a show that numbers horses.

    The number lives on `show_entries`, not on the entry row — see
    `backend/backnumbers.py`. Returning the raw `Entry.back_number` here left
    every consumer of this endpoint (the public class page, the scribe
    form, the admin entry list) showing a dash for exhibitors who very much had
    a back number.
    """
    await _get_class_or_404(show_id, class_id, db)
    result = await db.execute(select(Entry).where(Entry.class_id == class_id))
    entries = list(result.scalars().all())

    numbers = await back_numbers_for_show(show_id, db)
    out = [
        EntryOut.model_validate(entry, from_attributes=True).model_copy(
            update={"back_number": resolve_back_number(entry, numbers)}
        )
        for entry in entries
    ]
    # Ordering moved out of SQL for the same reason: sorting by a column that
    # is always NULL is not an ordering.
    out.sort(key=lambda e: sort_key(e.back_number))
    return out


@router.post("/", response_model=EntryOut, status_code=201, dependencies=[Depends(require_admin_or_show_admin)])
async def create_entry(
    show_id: UUID,
    class_id: UUID,
    body: EntryCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Add an entry on behalf of an exhibitor.

    Health paperwork is **not** checked here. A horse with a missing, undated,
    or lapsed Coggins is entered like any other and turns up on this show's
    health flags (`GET /shows/{show_id}/health-flags`) for the office to chase
    before the show. Refusing the entry never made the horse compliant; it only
    meant the office found out at the desk instead of in advance.

    A class an open side pot covers **is** checked: the buy-in is part of
    entering it, so `side_pot_ids` on the request buys in alongside the entry
    and a class whose pot nobody has joined is refused with `SIDE_POT_REQUIRED`
    naming the pot and its price. Unlike the health flags this is a condition
    the person at the counter can meet on the spot, which is the line between
    the two.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    class_ = await _get_class_or_404(show_id, class_id, db)
    if class_.status == "CLOSED":
        raise HTTPException(400, "This class is closed and is not accepting entries")
    horse = await _get_horse_or_404(body.horse_id, db)
    exhibitor = await _get_exhibitor_or_404(body.exhibitor_id, db)
    # Not a flag, unlike the rest of an entry's checks: an office enters somebody
    # who registered for this show, or whom it typed in here (`exhibitor_reach.py`).
    await assert_may_enter(db, show_id, body.exhibitor_id, body.horse_id, x_user_role)

    # An individually worked class -- a pattern or timed class -- can have the
    # same exhibitor entered on several horses; a rail class cannot. See
    # `horse_rider_rules`.
    discipline_name = (await discipline_names(db, [class_.discipline_id])).get(class_.discipline_id)
    if not rides_several_horses(class_, discipline_name):
        existing_exhibitor_entry = await db.execute(
            select(Entry.id).where(
                Entry.class_id == class_id,
                Entry.exhibitor_id == body.exhibitor_id,
            ).limit(1)
        )
        if existing_exhibitor_entry.scalar_one_or_none():
            raise HTTPException(409, "This exhibitor is already entered in this class.")

    # The show's own Horses & Riders rules (migration 210): horses per rider
    # and riders per horse -- and the ages of the class's division, where the
    # organizer typed any (`division_ages.py`), and the rider statuses it lets
    # in (`rider_status.py`). They refuse -- but this is the
    # office, which may make an exception to its own rule: the refusal says
    # whether it may, and the desk sends `override_horse_rules` to enter anyway.
    horse_rules = await EntryRules.load(db, show, [class_])
    breaches = horse_rules.check(
        horse_rules.new_entry(
            class_id,
            body.exhibitor_id,
            body.horse_id,
            rider_name=exhibitor.full_name or "",
            horse_name=horse.name or "",
        ),
        you=False,
    )
    age = await desk_age_breach(db, show, class_, exhibitor, x_user_role)
    if age is not None:
        breaches.append(age)
    status = await desk_status_breach(db, show, class_, exhibitor, x_user_role)
    if status is not None:
        breaches.append(status)
    if body.override_horse_rules:
        breaches = [b for b in breaches if not b.overridable]
    if breaches:
        raise horse_rider_refusal(class_id, breaches, desk=True)

    # The same rule for a rail team class (migration 192): every team is in the
    # ring at once, so somebody already seated on another team cannot enter one.
    if is_team_class(class_) and rides_together(class_):
        riding = await riders_in_class(db, class_id)
        if riding.get(body.exhibitor_id):
            raise already_riding(class_, exhibitor.full_name or "This exhibitor", riding[body.exhibitor_id])

    # The pot buy-in that goes with this class, if the show has bundled it into
    # one. Written in the same transaction as the entry below: a buy-in
    # committed against an entry that then failed validation would be money owed
    # for a class nobody is in.
    pots = await load_show_pots(show_id, db)
    show_entry_result = await db.execute(
        select(ShowEntry).where(
            ShowEntry.show_id == show_id,
            ShowEntry.exhibitor_id == body.exhibitor_id,
        )
    )
    show_entry = show_entry_result.scalar_one_or_none()
    joining: list = []
    if body.side_pot_ids:
        if show_entry is None:
            raise HTTPException(
                409,
                {
                    "code": "SHOW_ENTRY_REQUIRED",
                    "message": (
                        "Add this exhibitor to the show roster before buying them "
                        "into a side pot — the buy-in hangs off their roster row."
                    ),
                },
            )
        try:
            joining = assert_pots_joinable(pots, set(body.side_pot_ids), {class_id})
        except ValueError as exc:
            raise HTTPException(422, str(exc))
    unmet = unmet_pots(
        pots, class_id, show_entry.id if show_entry else None, set(body.side_pot_ids)
    )
    if unmet:
        raise HTTPException(409, requirement_detail(class_, unmet))

    payload = body.model_dump()
    payload.pop("side_pot_ids", None)
    payload.pop("override_horse_rules", None)
    attestation_kinds = payload.pop("attestations", [])

    # How the exhibitor is entitled to show this horse, filled in rather than
    # asked for again. Derived from ownership where it can
    # be and read from what the exhibitor told this show where it cannot -- the
    # same two sources the exhibitor's own registration uses, because a
    # relationship that only one of the two doors fills in is a compliance sheet
    # that disagrees with itself depending on who keyed the entry. The desk no
    # longer asks; a value on the request still wins over both.
    if not payload.get("relationship_to_owner"):
        payload["relationship_to_owner"] = effective_relationship(
            horse,
            body.exhibitor_id,
            await relationship_for(show_id, body.exhibitor_id, body.horse_id, db),
        )
    entry = Entry(class_id=class_id, **payload)
    # A class the show lets a horse into more than once (migration 213): the
    # entry carries that answer, which keeps it out of `entries_class_horse_uniq`.
    entry.horse_more_than_once = horse_rules.allows_horse_again(class_id)
    entry.class_ = class_
    entry.horse = horse
    entry.exhibitor = exhibitor
    # Before commit, so the cascade writes them. The statement text is the
    # division's own, never the request's -- a caller able to compose it could
    # attest to anything it liked.
    statement = class_.division.attestation_text if class_.division else None
    entry.attestations = await build_attestations(attestation_kinds, statement, x_user_id, db)
    issues = await _division_issues(show, class_, entry, wants_statement(attestation_kinds), db)

    db.add(entry)
    # After validation, so a refused entry never leaves a buy-in behind, and in
    # the same commit, so the pair cannot half-land.
    if joining and show_entry is not None:
        join_pots(show_entry.id, joining, db)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        msg = str(exc.orig) if exc.orig is not None else ""
        if "entries_class_horse_rider_uniq" in msg:
            raise HTTPException(409, "This exhibitor already shows this horse in this class.")
        if "entries_class_horse_uniq" in msg:
            raise HTTPException(409, "This horse is already entered in this class.")
        raise HTTPException(409, "Entry conflicts with an existing entry in this class.")
    # The horse's number, at a show that numbers horses (migration 161) or the
    # exhibitor's on it at one that numbers pairs (migration 178). After the
    # entry commits, so a number can never cost anybody the entry.
    await assign_horse_number_if_missing(show_id, entry.exhibitor_id, entry.horse_id, db)
    await db.commit()
    await db.refresh(entry)
    entry.association_warnings = issues
    return entry


@router.patch("/{entry_id}", response_model=EntryOut, dependencies=[Depends(require_admin_or_show_admin)])
async def update_entry(
    show_id: UUID, class_id: UUID, entry_id: UUID,
    body: EntryUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    result = await db.execute(
        select(Entry)
        .options(
            selectinload(Entry.class_).selectinload(Class.associations).selectinload(ClassAssociation.show_type),
            selectinload(Entry.class_).selectinload(Class.division),
            selectinload(Entry.horse).selectinload(Horse.registrations),
            selectinload(Entry.exhibitor).selectinload(Exhibitor.registrations),
            selectinload(Entry.attestations),
        )
        .where(Entry.id == entry_id)
    )
    entry = result.scalar_one_or_none()
    if not entry or entry.class_id != class_id:
        raise HTTPException(404, "Entry not found")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(entry, k, v)
    class_ = entry.class_
    issues = await _division_issues(show, class_, entry, bool(entry.attestations), db)
    await db.commit()
    await db.refresh(entry)
    entry.association_warnings = issues
    return entry


@router.put("/{entry_id}/team", response_model=EntryOut, dependencies=[Depends(require_admin_or_show_admin)])
async def replace_entry_team(
    show_id: UUID, class_id: UUID, entry_id: UUID,
    body: TeamReplace,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Name the rest of a team entry -- the show office's door (migration 192).

    The whole team but the rider who entered it, in order, every time. Open
    whatever the class's state: the office corrects a team after the ring as it
    corrects anything else. Every teammate must already be on the show's roster,
    so this reaches nobody new and asks `exhibitor_reach` nothing -- see
    `backend/teams.py` for that and the other rules, which the exhibitor's door
    shares.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    class_ = await _get_class_or_404(show_id, class_id, db)
    entry = await db.get(Entry, entry_id)
    if not entry or entry.class_id != class_id:
        raise HTTPException(404, "Entry not found")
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
                "message": "This team was changed somewhere else while it saved. Reload and try again.",
            },
        )
    entry = await reload_entry(db, entry_id)
    numbers = await back_numbers_for_show(show_id, db)
    return EntryOut.model_validate(entry, from_attributes=True).model_copy(
        update={"back_number": resolve_back_number(entry, numbers)}
    )


@router.delete("/{entry_id}", status_code=204, dependencies=[Depends(require_admin_or_show_admin)])
async def delete_entry(
    show_id: UUID, class_id: UUID, entry_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    entry = await db.get(Entry, entry_id)
    if not entry or entry.class_id != class_id:
        raise HTTPException(404, "Entry not found")
    exhibitor_id = entry.exhibitor_id
    horse_id = entry.horse_id
    # A run in a settled time pot funded its payouts (migration 205).
    refusal = await settled_run_refusal([entry.id], db)
    if refusal:
        raise HTTPException(409, refusal)
    await db.delete(entry)
    # Flushed before the pots are read: the release decides on what entries are
    # left, and an unflushed delete still counts the scratched class as one.
    await db.flush()
    # Entering a pot's class is what bought them in, so scratching the last one
    # takes them back out. Nothing is paid until the show settles, so there is
    # no collected money to strand -- and leaving the row would bill a jackpot
    # to somebody no longer in it.
    await release_scratched_pots(show_id, exhibitor_id, class_id, db)
    # The same rule for a futurity entry, which is the other thing a class
    # entry now carries with it. Per horse rather than per exhibitor -- two
    # horses in one futurity are two futurity entries.
    await release_scratched_enrollments(
        show_id, exhibitor_id, horse_id, class_id, db
    )
    await db.commit()


# Historical, and read-only for good. Nothing writes `coggins_override_audit`
# any more: an override only means something while there is a block to override,
# and entry no longer checks health paperwork. The rows already written describe
# real bypasses of the old gate, so they stay readable rather than being dropped
# — an audit trail that disappears when the rule changes was never an audit
# trail. Kept in this module because create_entry is what used to write them.
coggins_audit_router = APIRouter(prefix="/shows/{show_id}", tags=["Entries"])


@coggins_audit_router.get(
    "/coggins-overrides",
    response_model=list[CogginsOverrideAuditOut],
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def list_coggins_overrides(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Every effective Coggins bypass recorded for this show, newest first.

    Only ever returns rows from before the entry gate became a flag; the list is
    empty for any show run since.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    result = await db.execute(
        select(CogginsOverrideAudit)
        .where(CogginsOverrideAudit.show_id == show_id)
        .order_by(CogginsOverrideAudit.created_at.desc())
    )
    return result.scalars().all()
