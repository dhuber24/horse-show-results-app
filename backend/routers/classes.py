from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, delete
from sqlalchemy.orm import selectinload
from sqlalchemy.exc import IntegrityError
from uuid import UUID, uuid4

from database import get_db
from dependencies import require_admin, require_admin_or_show_admin
from models import (
    Class,
    Association,
    Show,
    Entry,
    EntryTeamMember,
    Result,
    Ring,
    ClassAssociation,
    ClassSanctioning,
    ShowSanctioning,
    Discipline,
    Division,
    FuturityClass,
    JudgingSystem,
    ShowFeeClass,
    ShowPattern,
    ShowPatternClass,
    discipline_divisions,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from association_names import OFFERED, division_choices, division_on_show
from class_names.disciplines import classify_class_name, entered_by_qualification, team_size as team_size_for_name
from class_numbers import (
    class_label, hash_label, holder_of, next_number, number_in_order, taken_message,
)
from division_names import division_key, division_label
from card_types import (
    CARD_TYPES,
    SCORE_TYPE_FOR,
    SHEET_CARD_TYPES,
    effective_card_type,
    sheet_fits,
)
from schemas import (
    ClassCreate, ClassUpdate, ClassOut, ClassReorder, ClassNumbering, ClassBulkDelete, ClassScoringApply,
    ClassBulkAssociation,
    ClassBulkEntryFee,
    ClassBulkDay,
    ClassBulkRepeat,
    ClassesRepeatedOut,
    CustomClassCreate,
    ClassBulkRing,
    ClassBulkTeamSize,
    ClassAssociationCreate, ClassAssociationOut,
    ClassSanctioningReplace, ClassSanctioningOut,
    BulkClassCreate,
    ClassesFromLibraryCreate,
    ClassCatalogOut,
    ClassCatalogRowOut,
    ClassesFromCatalogCreate,
    ShowStandardClassOut,
    ShowStandardClassesOut,
    StandardClassesOnDay,
)
from routers.shows import _assert_show_access
from class_association import LOOK_UP, ClassLists, give_to
from company_show_rules import adopt_company_rules
from company_classes_on_show import scheduled, standard_classes_for
import standard_classes
from breed_associations import breed_ids, show_breeds
from venue_rings import adopt_venue_rings
from whose import (
    UNASSIGNED, NamesOnShow, associations_on, is_unassigned, names_on, plain_name, require_on_show,
    require_one_association, taken_to_be,
)

router = APIRouter(prefix="/shows/{show_id}/classes", tags=["Classes"])


async def _get_show_or_404(show_id: UUID, db: AsyncSession):
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    return show


DEFAULT_RING_NAME = "Ring 1"


async def _get_or_create_default_ring(show_id: UUID, db: AsyncSession) -> UUID:
    """Every class needs a ring. When the caller doesn't pick one, fall back
    to the show's first ring. A show with none yet takes its venue's rings
    (migration 204, `venue_rings.py`), and one at a venue with none gets a
    default "Ring 1". Caller is responsible for db.commit()."""
    result = await db.execute(
        select(Ring)
        .where(Ring.show_id == show_id)
        .order_by(Ring.sort_order.nulls_last(), Ring.name)
    )
    ring = result.scalars().first()
    if ring is None:
        show = await db.get(Show, show_id)
        if show is not None and show.venue_id is not None:
            adopted = await adopt_venue_rings(show_id, show.venue_id, db)
            if adopted:
                return adopted[0].id
        ring = Ring(show_id=show_id, name=DEFAULT_RING_NAME, sort_order=1)
        db.add(ring)
        await db.flush()
    return ring.id


async def _create_classes_auto_routed(
    show_id: UUID,
    items: list[dict],
    class_date,
    db: AsyncSession,
    ring_id: UUID | None = None,
) -> list[Class]:
    """Create per-show classes auto-routed into disciplines and divisions.

    items: each dict has ``name`` (required), ``bracket`` (optional string;
    None / empty → "Unassigned" division), ``association_id`` (whose class it is:
    a breed association's or a club's the show runs under, or None for an open
    class; left out, `whose.taken_to_be`), and ``class_code`` (its code on a breed
    association's list, or None for none; left out, the one that list has for it).
    A show bill's also have ``class_date``, a day of their own in place of the one
    given for all, and ``approved_by``, the clubs the bill marks them for.

    A class goes in its own association's division and event, never another's of
    the same name (`whose.py`), and one a club's is approved by that club. Discipline
    comes from :func:`classify_class_name` against the class name, UNLESS the caller
    passes ``explicit_discipline`` on the item — used by the standard-library picker,
    which already knows the discipline and score type for each pick and doesn't need
    name-keyword inference. Division (bracket) always comes from ``item['bracket']``.
    Missing disciplines / divisions are created on the fly; the (discipline,
    division) membership is registered in ``discipline_divisions``.

    Caller is responsible for ``db.commit()`` and follow-up renumbering.
    """
    if ring_id is None:
        ring_id = await _get_or_create_default_ring(show_id, db)

    max_order_result = await db.execute(
        select(func.coalesce(func.max(Class.sort_order), 0)).where(Class.show_id == show_id)
    )
    last_sort_order = max_order_result.scalar_one()

    # A show numbered as its bill printed it is never renumbered, so a class
    # added to it is given its number here: the next whole number after the
    # highest on the show. Otherwise the caller's renumber sets it.
    show = await _get_show_or_404(show_id, db)
    as_printed = bool(show.class_numbers_as_printed)
    printed_next = 0
    if as_printed:
        existing = await db.execute(select(Class.class_number).where(Class.show_id == show_id))
        printed_next = int(next_number(existing.scalars().all()))

    # What each class asks for: whose it is, its event and how that is scored, its
    # division.
    unsaid = taken_to_be(show)
    wanted: list[tuple[UUID | None, str, str, str]] = []
    for item in items:
        classified = classify_class_name(item["name"]) or (UNASSIGNED, "placement")
        if item.get("explicit_discipline"):
            classified = item["explicit_discipline"], item.get("explicit_score_type") or "placement"
        wanted.append((
            item.get("association_id", unsaid), *classified, (item.get("bracket") or "").strip() or UNASSIGNED
        ))

    # Matched on `division_key`, so a bill that prints "Jr." on one page and "Jr"
    # on the next files both under one division -- whichever spelling the show
    # already has, or the first one read.
    rows = [
        (await db.execute(select(model).where(model.show_id == show_id))).scalars().all()
        for model in (Discipline, Division)
    ]
    events = NamesOnShow(show, rows[0], [(whose, event) for whose, event, _, _ in wanted])
    divisions = NamesOnShow(show, rows[1], [(whose, bracket) for whose, _, _, bracket in wanted])

    def get_or_make(model, names: NamesOnShow, association_id: UUID | None, name: str, **rest):
        row = names.row(association_id, name)
        if row is None:
            row = model(
                id=uuid4(),
                show_id=show_id,
                name=names(association_id, name),
                association_id=association_id,
                sort_order=9000,
                **rest,
            )
            db.add(row)
            names.add(row)
        return row

    # Where each class goes, before any class is written: a class's row points at
    # its (event, division) pair, so every pair has to be on file first.
    places: list[tuple[Discipline, Division, str]] = [
        (
            get_or_make(Discipline, events, whose, event, default_score_type=score_type),
            get_or_make(Division, divisions, whose, bracket),
            score_type,
        )
        for whose, event, score_type, bracket in wanted
    ]
    await db.flush()

    pairs = {(discipline.id, division.id) for discipline, division, _ in places}
    if pairs:
        await db.execute(
            pg_insert(discipline_divisions)
            .values([{"discipline_id": d, "division_id": v} for d, v in pairs])
            .on_conflict_do_nothing()
        )

    # Then the classes and their codes, all in one flush: a flush for each class
    # took 44 seconds for an organization's list of 394 (2026-12-27). A class has
    # its id from the start so that its code can be written with it.
    lists = ClassLists(db, show)
    created: list[Class] = []
    for place, (item, (discipline, division, score_type)) in enumerate(zip(items, places)):
        name = item["name"]
        whose = division.association_id
        sort_order = last_sort_order + place + 1
        cls = Class(
            id=uuid4(),
            show_id=show_id,
            class_number=str(printed_next + place if as_printed else sort_order),
            class_name=name,
            class_date=item.get("class_date", class_date),
            status="OPEN",
            sort_order=sort_order,
            discipline_id=discipline.id,
            division_id=division.id,
            score_type=score_type,
            ring_id=ring_id,
            # Same derivation as the single-class create: an imported "Grand &
            # Reserve" class is a call-back, not something to offer an exhibitor.
            entered_by_qualification=entered_by_qualification(name),
            # And a "Tandem Bareback" off a show bill is ridden by two (migration
            # 192), the office's to correct on its row.
            team_size=team_size_for_name(name),
        )
        db.add(cls)
        code = item["class_code"] if "class_code" in item else await lists.code_of(whose, name, division.name)
        db.add_all(lists.new_rows(cls.id, whose, code, item.get("approved_by", ())))
        created.append(cls)
    await db.flush()

    return created


def normalized_class_name(name: str) -> str:
    """The key the same-day duplicate rule compares on.

    Matches SQL's ``lower(btrim(class_name))`` exactly — the comparison happens
    in the database, and a normalisation that disagreed with it would refuse
    nothing while looking as though it refused everything.
    """
    return name.strip().lower()


def bulk_delete_blocker(classes: list) -> Optional[str]:
    """Why this sweep cannot go ahead, or None.

    A class cascades to its entries and its placings, so a bulk delete over a
    ticked list is the one place "delete" can quietly cost somebody their
    entry. Refused all-or-nothing and by name, because the answer is to untick
    those rows — a partial delete would leave the secretary working out which
    of forty went.
    """
    blocked = sorted(
        (cls for cls in classes if cls.entries or cls.results),
        key=lambda cls: (cls.class_date, cls.sort_order or 0),
    )
    if not blocked:
        return None
    named = ", ".join(hash_label(cls) for cls in blocked[:3])
    more = len(blocked) - 3
    return (
        "Nothing was deleted. These classes have entries or placings on them: "
        f"{named}{f', and {more} more' if more > 0 else ''}. Untick them and try "
        "again, or delete one on its own if you do mean to lose its entries."
    )


def scoring_blocker(classes: list, new_score_type: str) -> Optional[str]:
    """Why a card type cannot be applied to these classes, or None.

    Moving a class between placing, scoring and timing changes what a placing
    *is* -- a rank the scribe typed, or one derived from a score or a time --
    so a class with placings already filed keeps its score type: the filed rows
    would be read the other way. Scored and equitation are both scored, so
    moving between those two is always allowed. All or nothing and by name, the
    same as a bulk delete, because the answer is to untick those rows.
    """
    blocked = sorted(
        (cls for cls in classes if cls.results and cls.score_type != new_score_type),
        key=lambda cls: (cls.class_date, cls.sort_order or 0),
    )
    if not blocked:
        return None
    named = ", ".join(hash_label(cls) for cls in blocked[:3])
    more = len(blocked) - 3
    return (
        "Nothing was changed. These classes already have placings filed the other way: "
        f"{named}{f', and {more} more' if more > 0 else ''}. Untick them, or clear "
        "their placings first."
    )


async def _assert_name_free(
    show_id: UUID, class_date, class_name: str, db: AsyncSession, *, but: UUID | None = None
) -> None:
    """Refuse a second class of the same name on the same day.

    Two classes sharing a name on one day is never a schedule anybody meant:
    the show bill cannot tell them apart, the gate cannot call one of them, and
    an exhibitor picking from the list is choosing at random. It is, though,
    exactly what a second press of an Add button produces, which is how a
    schedule ends up carrying one.

    Keyed on the **name**, not on the class's division and event: a show
    legitimately runs "Grand & Reserve Amateur Mares" and "Grand & Reserve
    Amateur Geldings" on the same day in the same division and event, and a
    rule keyed on those would refuse the second one.

    The day is part of the key because the same class run on the Saturday and
    again on the Sunday is two classes, judged and numbered separately.

    `but` is a class being given a new name or day, which is not in its own way.
    """
    others = select(Class.class_number).where(
        Class.show_id == show_id,
        Class.class_date == class_date,
        func.lower(func.btrim(Class.class_name)) == normalized_class_name(class_name),
    )
    if but is not None:
        others = others.where(Class.id != but)
    number = (await db.execute(others.limit(1))).scalar_one_or_none()
    if number is not None:
        raise HTTPException(
            409,
            f'"{class_name.strip()}" is already on the schedule on {_day(class_date)}'
            + (f", as class #{number}." if number else "."),
        )


async def _renumber_classes(show_id: UUID, db: AsyncSession) -> None:
    """Close the running order up after an add or a delete, and renumber to
    match -- unless the numbers are the bill's, which stay as printed. A class
    entered by qualifying gets no number. See `class_numbers.py`."""
    show = await db.get(Show, show_id)
    result = await db.execute(
        select(Class)
        .where(Class.show_id == show_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    number_in_order(
        result.scalars().all(),
        as_printed=bool(show and show.class_numbers_as_printed),
    )
    await db.commit()


# ── Club sanctioning ──────────────────────────────────────────────────────────
#
# Declared above the "/{class_id}" routes on purpose: FastAPI matches in
# declaration order, and "sanctioning" arriving at a UUID path parameter is a
# 422 rather than a miss.


async def _show_sanctioning_or_404(
    show_id: UUID, association_id: UUID, db: AsyncSession
) -> ShowSanctioning:
    """The club must already be one this show carries.

    Designating a class for a club the show has not enrolled would create a row
    `sanction_rates` can never price, so the class would read as sanctioned on
    every screen and bill nothing.
    """
    row = await db.get(ShowSanctioning, (show_id, association_id))
    if row is None:
        raise HTTPException(
            404,
            "That club does not sanction this show. Pick it under Clubs on Step 1, "
            "Basics & Staff, first.",
        )
    return row


@router.get("/sanctioning", response_model=list[ClassSanctioningOut])
async def list_class_sanctioning(show_id: UUID, db: AsyncSession = Depends(get_db)):
    """Every club this show carries, and which classes it sanctions."""
    clubs = (
        (
            await db.execute(
                select(ShowSanctioning)
                .options(selectinload(ShowSanctioning.association))
                .where(ShowSanctioning.show_id == show_id)
            )
        )
        .scalars()
        .all()
    )
    if not clubs:
        return []

    rows = (
        await db.execute(
            select(ClassSanctioning.association_id, ClassSanctioning.class_id)
            .join(Class, Class.id == ClassSanctioning.class_id)
            .where(Class.show_id == show_id)
        )
    ).all()
    by_association: dict = {}
    for association_id, class_id in rows:
        by_association.setdefault(association_id, []).append(class_id)

    return [
        ClassSanctioningOut(
            association_id=club.association_id,
            code=club.association.code if club.association else "",
            name=club.association.name if club.association else "",
            fee_amount_cents=club.fee_amount_cents,
            fee_unit=club.fee_unit,
            class_ids=by_association.get(club.association_id, []),
        )
        for club in clubs
    ]


@router.put(
    "/sanctioning/{association_id}",
    response_model=ClassSanctioningOut,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def replace_class_sanctioning(
    show_id: UUID,
    association_id: UUID,
    body: ClassSanctioningReplace,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Set which classes this club sanctions — the whole list, replacing what is
    there — and what it charges on them, where that is sent.

    Every id must be a class in this show. A stray one is rejected rather than
    skipped: the caller sent a set of ticked boxes, and quietly dropping one
    would leave the screen showing a designation that was never saved.
    """
    club = await _show_sanctioning_or_404(show_id, association_id, db)

    wanted = set(body.class_ids)
    if wanted:
        found = set(
            (
                await db.execute(
                    select(Class.id)
                    .where(Class.show_id == show_id)
                    .where(Class.id.in_(wanted))
                )
            )
            .scalars()
            .all()
        )
        missing = wanted - found
        if missing:
            raise HTTPException(
                422,
                f"{len(missing)} of those classes are not in this show.",
            )

    existing = set(
        (
            await db.execute(
                select(ClassSanctioning.class_id)
                .join(Class, Class.id == ClassSanctioning.class_id)
                .where(Class.show_id == show_id)
                .where(ClassSanctioning.association_id == association_id)
            )
        )
        .scalars()
        .all()
    )

    # Only the difference is written. Deleting the lot and re-inserting would
    # reset `created_at` on classes nobody touched, and this runs over a
    # 170-class show every time somebody ticks one box.
    to_remove = existing - wanted
    if to_remove:
        await db.execute(
            delete(ClassSanctioning)
            .where(ClassSanctioning.association_id == association_id)
            .where(ClassSanctioning.class_id.in_(to_remove))
        )
    for class_id in wanted - existing:
        db.add(ClassSanctioning(class_id=class_id, association_id=association_id))
    if body.fee_amount_cents is not None:
        club.fee_amount_cents = body.fee_amount_cents
    if body.fee_unit is not None:
        club.fee_unit = body.fee_unit

    await db.commit()

    return ClassSanctioningOut(
        association_id=association_id,
        code=club.association.code if club.association else "",
        name=club.association.name if club.association else "",
        fee_amount_cents=club.fee_amount_cents,
        fee_unit=club.fee_unit,
        class_ids=sorted(wanted, key=str),
    )


# ── The class lists of the bodies the show runs under (2026-12-23) ────────────
#
# Declared above the "/{class_id}" routes for the same reason as sanctioning.


@router.get("/catalog", response_model=list[ClassCatalogOut])
async def list_show_class_catalogs(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The class lists this show is offered: its breed associations', then each
    sanctioning club's that keeps one. Empty for an Open show with no such club, and
    for a body with no list -- the office types its classes in, or reads them off the
    bill, as before.

    Each class says the division and the event it would go in, and which of the show's
    those are: one the show has not got comes with the class."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    out = []
    lists = await standard_classes.lists_for_show(db, show)
    names = standard_classes.names_on_schedule(show, lists, await scheduled(db, show_id))
    divisions, events = [
        NamesOnShow(show, (await db.execute(select(model).where(model.show_id == show_id))).scalars().all())
        for model in (Division, Discipline)
    ]
    for body, rows in lists:
        has_codes = any(row.code for row in rows)
        choices = division_choices(body.code, rows) if body.code in OFFERED else ()
        held = divisions.names_of(body.id)

        def place(row) -> dict:
            division = division_on_show(body.code, row, choices, held)
            event = (classify_class_name(row.name) or (None,))[0]
            its = divisions.row(body.id, division), event and events.row(body.id, event)
            return {
                "goes_in": division,
                "event": event,
                "division_id": its[0].id if its[0] else None,
                "discipline_id": its[1].id if its[1] else None,
            }

        out.append(
            ClassCatalogOut(
                association_id=body.id,
                association_code=body.code,
                association_name=body.name,
                association_type=body.association_type,
                gives_codes=has_codes and standard_classes.gives_codes(show, body.id),
                source_year=max((row.source_year for row in rows if row.source_year), default=None),
                classes=[
                    ClassCatalogRowOut(
                        id=row.id,
                        code=row.code,
                        name=row.name,
                        division=row.division,
                        sort_order=row.sort_order or 0,
                        notes=row.notes,
                        class_name=names[row.id],
                        **place(row),
                    )
                    for row in rows
                ],
            )
        )
    return out


@router.post(
    "/from-catalog",
    response_model=list[ClassOut],
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def create_classes_from_catalog(
    show_id: UUID,
    body: ClassesFromCatalogCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Create the classes the office ticked on a list, on one day.

    Each class is that association's. It takes the name `names_on_schedule` gives
    it, files under the association's division of the list's name -- or the age split
    the show has for it (`association_names.division_on_show`) -- and its event the
    name reads as (`_create_classes_auto_routed`, which adds either to Divisions &
    Events where the show has not got it), and carries its code where the list is a
    breed association's and gives one. All or nothing: a class whose name the show
    already runs that day refuses the lot, naming it, as the single create refuses
    one."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )
    if body.ring_id is not None:
        await _assert_show_ring(show_id, body.ring_id, db)

    wanted = list(dict.fromkeys(body.catalog_ids))
    wanted_set = set(wanted)
    picked: dict = {}
    choices: dict = {}
    lists = await standard_classes.lists_for_show(db, show)
    names = standard_classes.names_on_schedule(show, lists, await scheduled(db, show_id))
    for association, rows in lists:
        if association.code in OFFERED:
            choices[association.id] = division_choices(association.code, rows)
        for row in rows:
            if row.id in wanted_set:
                picked[row.id] = (association, row, names[row.id])
    if any(i not in picked for i in wanted):
        raise HTTPException(
            400,
            "Some of those classes are not on a list this show is offered any more. "
            "Reload the page and pick again.",
        )

    new_names = [picked[i][2] for i in wanted]
    keys = [_spaced_key(n) for n in new_names]
    twice = sorted({n for n, k in zip(new_names, keys) if keys.count(k) > 1})
    if twice:
        # "; " between names: PtHA's own names have commas in them.
        raise HTTPException(409, f"Picked twice for the same day: {'; '.join(twice)}.")

    divisions = NamesOnShow(
        show, (await db.execute(select(Division).where(Division.show_id == show_id))).scalars().all()
    )
    items = []
    for i in wanted:
        association, row, name = picked[i]
        items.append(
            {
                "name": name,
                "association_id": association.id,
                "bracket": division_on_show(
                    association.code,
                    row,
                    choices.get(association.id, ()),
                    divisions.names_of(association.id),
                ),
                "class_code": row.code if standard_classes.gives_codes(show, association.id) else None,
            }
        )
    return await _add_on_day(show, items, body.class_date, db, ring_id=body.ring_id)


# ── The organization's standard classes (2026-12-27) ──────────────────────────


@router.get(
    "/standard",
    response_model=ShowStandardClassesOut,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def list_standard_classes(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The organization's standard classes, as this show is offered them. They have no
    day until the office gives them one (`company_classes_on_show`). Classes already on
    the schedule are in it too: the page leaves them out."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    offered, left_out = await standard_classes_for(db, show)
    codes = associations_on(show)
    return ShowStandardClassesOut(
        classes=[
            ShowStandardClassOut(
                id=c.id,
                name=c.item["name"],
                division=c.item["bracket"],
                event=c.item["explicit_discipline"],
                division_id=c.division.id if c.division else None,
                discipline_id=c.event.id if c.event else None,
                association_id=c.item["association_id"],
                association_code=codes.get(c.item["association_id"]),
                class_code=c.item.get("class_code"),
            )
            for c in offered
        ],
        left_out=left_out,
    )


@router.post(
    "/standard",
    response_model=list[ClassOut],
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def add_standard_classes(
    show_id: UUID,
    body: StandardClassesOnDay,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Put some of the organization's standard classes on one of the show's days,
    at the end of it, in the list's order."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )
    wanted = set(body.class_ids)
    offered, *_ = await standard_classes_for(db, show)
    picked = [c.item for c in offered if c.id in wanted]
    if len(picked) != len(wanted):
        raise HTTPException(
            400,
            "Some of those classes are not on your organization's list any more. Reload the page and pick again.",
        )
    return await _add_on_day(show, picked, body.class_date, db)


def _spaced_key(name: str) -> str:
    return " ".join(name.lower().split())


def _day(day) -> str:
    return f"{day:%A, %B} {day.day}"


async def _add_on_day(
    show, items: list[dict], class_date, db: AsyncSession, ring_id: UUID | None = None
) -> list[Class]:
    """Create classes picked off a list on one day, at the end of it, and
    renumber the show. All or nothing: one whose name the show already runs that
    day refuses the lot, naming it, as the single create refuses one."""
    await _assert_names_free(show.id, [i["name"] for i in items], class_date, db)
    return await _saved(show, await _add_new(show, items, class_date, db, ring_id), db)


async def _assert_names_free(show_id: UUID, names: list[str], class_date, db: AsyncSession) -> None:
    """`_assert_name_free` for several classes at once, naming every one there."""
    taken = (
        await db.execute(
            select(Class.class_name)
            .where(Class.show_id == show_id)
            .where(Class.class_date == class_date)
            .where(func.lower(func.btrim(Class.class_name)).in_([_spaced_key(n) for n in names]))
        )
    ).scalars().all()
    if taken:
        raise HTTPException(
            409,
            f"Already on the schedule on {_day(class_date)}: "
            f"{'; '.join(sorted(taken))}. "
            f"Leave {'it' if len(taken) == 1 else 'them'} out, or pick another day.",
        )


async def _add_new(
    show, items: list[dict], class_date, db: AsyncSession, ring_id: UUID | None = None
) -> list[Class]:
    """`_create_classes_auto_routed`, and the organization's rules for each division
    and event it put on the show, which any other way of adding one brings too.
    Flushes; the caller commits."""
    was = [
        set((await db.execute(select(model.id).where(model.show_id == show.id))).scalars())
        for model in (Division, Discipline)
    ]
    created = await _create_classes_auto_routed(
        show_id=show.id, items=items, class_date=class_date, db=db, ring_id=ring_id
    )
    await adopt_company_rules(
        db,
        show,
        division_ids={c.division_id for c in created} - was[0],
        discipline_ids={c.discipline_id for c in created} - was[1],
    )
    return created


async def _saved(show, created: list[Class], db: AsyncSession) -> list[Class]:
    """Commit new classes, renumber the show, and read them back in its order."""
    ids = [c.id for c in created]
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "One or more class numbers already exist in this show")
    await _renumber_classes(show.id, db)
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.associations).selectinload(ClassAssociation.association))
        .where(Class.id.in_(ids))
        .order_by(Class.sort_order)
    )
    return result.scalars().all()


# ── A class of the office's own, and one run again on another day (2026-12-30) ──


@router.post(
    "/custom",
    response_model=list[ClassOut],
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def add_custom_class(
    show_id: UUID,
    body: CustomClassCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """*Add your own class*: a division, an event and a class name the office types, on
    one or more of the show's days.

    A division or an event of the name the show already has, for the same
    association, is that one; any other is added to the show's. A class
    exhibitors must qualify for runs right after the last class that day in the same
    division and event, which is where a Grand & Reserve class is called back from,
    and otherwise each is at the end of its day. All or nothing: a day that already
    runs a class of the name refuses them all."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    whose = require_on_show(show, body.association_id)
    for typed, noun in ((body.division, "division"), (body.event, "event")):
        if is_unassigned(typed):
            raise HTTPException(
                422, f"“{typed}” is kept for classes a show bill gave no {noun}. Type another {noun}."
            )
    days = sorted(set(body.class_dates))
    for day in days:
        if day < show.start_date or day > show.end_date:
            raise HTTPException(400, f"Class date must be between {show.start_date} and {show.end_date}")
        await _assert_names_free(show_id, [body.class_name], day, db)

    events = (await db.execute(select(Discipline).where(Discipline.show_id == show_id))).scalars().all()
    event = (await names_on(db, show, events)).row(whose, body.event)
    guess = classify_class_name(body.event) or classify_class_name(body.class_name)
    item = {
        "name": body.class_name,
        "bracket": body.division,
        "explicit_discipline": body.event,
        "explicit_score_type": event.default_score_type if event else guess and guess[1],
        "association_id": whose,
    }
    created = await _add_new(show, [{**item, "class_date": day} for day in days], None, db)
    for cls in created:
        cls.entered_by_qualification = body.entered_by_qualification
    if body.entered_by_qualification:
        await _after_its_classes(show, created, db)
    return await _saved(show, created, db)


async def _after_its_classes(show, called_back: list[Class], db: AsyncSession) -> None:
    """Move each of these classes to right after the last other one that day in a
    division and an event of the same names, its own association's first. One with
    none stays at the end of the day."""
    codes = associations_on(show)
    rows = [
        (await db.execute(select(model).where(model.show_id == show.id))).scalars().all()
        for model in (Division, Discipline)
    ]
    whose = {row.id: row.association_id for row in rows[0]}
    named = {
        row.id: division_key(plain_name(row.name, codes.get(row.association_id)))
        for row in (*rows[0], *rows[1])
    }
    ordered = list(
        (
            await db.execute(
                select(Class)
                .where(Class.show_id == show.id)
                .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
            )
        ).scalars()
    )
    moving = {c.id for c in called_back}
    for cls in called_back:
        cell = (named[cls.division_id], named[cls.discipline_id])
        same = [
            c
            for c in ordered
            if c.id not in moving
            and c.class_date == cls.class_date
            and (named[c.division_id], named[c.discipline_id]) == cell
        ]
        own = [c for c in same if whose[c.division_id] == whose[cls.division_id]]
        if not same:
            continue
        ordered.remove(cls)
        ordered.insert(ordered.index((own or same)[-1]) + 1, cls)
    number_in_order(ordered, as_printed=bool(show.class_numbers_as_printed))


#: What a class run again on another day takes from the one it repeats. Not what
#: happened in it: its entries, placings, gate and posted pattern are its own day's.
REPEATED = (
    "ring_id", "discipline_id", "division_id", "class_name", "score_type", "card_type", "judging_system_id",
    "entry_fee_cents", "entry_fee_unit", "is_free", "entered_by_qualification", "high_point_eligible", "horse_more_than_once",
    "team_size",
)


@router.post(
    "/repeat",
    response_model=ClassesRepeatedOut,
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def repeat_classes(
    show_id: UUID,
    body: ClassBulkRepeat,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Run the ticked classes again on another of the show's days, at the end of it,
    in the order they run now (the owner, 2026-12-30: "sometimes shows put on a class
    to show on Thursday, and then again on Saturday").

    Each is a new class with its own number, entries and placings. It is set up as the
    one it repeats (`REPEATED`), with its code, its clubs' approvals, and any of the
    show's own charges limited to it. A futurity's or a side pot's class is not in it
    twice, and its pattern is assigned for each day. One class of a name runs a day, so
    one whose name that day has already is left out, and named in what comes back."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(400, f"Class date must be between {show.start_date} and {show.end_date}")
    ids = set(body.class_ids)
    everything = (
        await db.execute(
            select(Class)
            .where(Class.show_id == show_id)
            .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
        )
    ).scalars().all()
    ticked = [c for c in everything if c.id in ids]
    if len(ticked) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")

    there = {normalized_class_name(c.class_name) for c in everything if c.class_date == body.class_date}
    again, already = [], []
    for cls in ticked:
        key = normalized_class_name(cls.class_name)
        (already if key in there else again).append(cls)
        there.add(key)

    last = max((c.sort_order or 0 for c in everything), default=0)
    number = int(next_number(c.class_number for c in everything))
    made: dict[UUID, Class] = {}
    for place, cls in enumerate(again, start=1):
        copy = Class(
            id=uuid4(),
            show_id=show_id,
            class_date=body.class_date,
            status="OPEN",
            sort_order=last + place,
            # One with no number on a show numbered by hand has none again.
            class_number=str(number) if (cls.class_number or "").strip() else "",
            **{column: getattr(cls, column) for column in REPEATED},
        )
        number += bool(copy.class_number)
        copy.associations = [
            ClassAssociation(
                breed_association_id=code.breed_association_id, association_class_code=code.association_class_code
            )
            for code in cls.associations
        ]
        copy.sanctioning = [ClassSanctioning(association_id=club.association_id) for club in cls.sanctioning]
        db.add(copy)
        made[cls.id] = copy
    await db.flush()
    if made:
        charges = await db.execute(select(ShowFeeClass).where(ShowFeeClass.class_id.in_(made)))
        db.add_all(
            [
                ShowFeeClass(show_fee_id=charge.show_fee_id, class_id=made[charge.class_id].id)
                for charge in charges.scalars().all()
            ]
        )
    await db.commit()
    await _renumber_classes(show_id, db)
    return ClassesRepeatedOut(
        class_date=body.class_date,
        class_ids=[copy.id for copy in made.values()],
        already=[cls.class_name for cls in already],
    )


@router.get("/")
async def list_classes(show_id: UUID, db: AsyncSession = Depends(get_db)):
    show = await _get_show_or_404(show_id, db)
    # Distinct entries, not result rows: a class judged by a panel holds one
    # row per entry *per judge* (migration 095), so counting rows would report
    # "24 placed" in an eight-horse class with three judges.
    placed_subq = (
        select(func.count(func.distinct(Result.entry_id)))
        .where(Result.class_id == Class.id)
        .correlate(Class)
        .scalar_subquery()
    )
    entry_subq = (
        select(func.count(Entry.id))
        .where(Entry.class_id == Class.id, Entry.status != "WITHDRAWN")
        .correlate(Class)
        .scalar_subquery()
    )
    # Whether this class belongs to a futurity programme. A futurity class
    # carries `entry_fee_cents = 0` by design -- the futurity's own fee tier
    # supplies the rate, which depends on the entrant's category and cannot
    # live on the class row -- so anything that offers to price classes in
    # bulk (the Fees step's Class Fees) has to be able to leave
    # these alone, the same way it already leaves club-sanctioned ones alone.
    futurity_subq = (
        select(func.count(FuturityClass.futurity_id))
        .where(FuturityClass.class_id == Class.id)
        .correlate(Class)
        .scalar_subquery()
    )
    result = await db.execute(
        select(
            Class,
            placed_subq.label("placed_count"),
            entry_subq.label("entry_count"),
            futurity_subq.label("futurity_class_count"),
            Ring.name.label("ring_name"),
            Ring.sort_order.label("ring_sort_order"),
            Discipline.name.label("discipline_name"),
            Division.name.label("division_name"),
            Division.age_min.label("division_age_min"),
            Division.age_max.label("division_age_max"),
            Division.association_id.label("association_id"),
            Association.code.label("association_code"),
            # The pattern this class runs, if the office has put one on file
            # (migration 146). Names only -- joining the pattern's row would
            # otherwise be the one place its bytes rode along on a class read.
            ShowPattern.id.label("pattern_id"),
            ShowPattern.name.label("pattern_name"),
            # Which card type the class's sheet belongs to, so a class nobody
            # has set a card type on can still be derived from it.
            JudgingSystem.card_type.label("sheet_card_type"),
        )
        .outerjoin(Ring, Ring.id == Class.ring_id)
        .outerjoin(JudgingSystem, JudgingSystem.id == Class.judging_system_id)
        .outerjoin(Discipline, Discipline.id == Class.discipline_id)
        .outerjoin(Division, Division.id == Class.division_id)
        .outerjoin(Association, Association.id == Division.association_id)
        # Keyed on the class, so this can never turn one class into two rows.
        .outerjoin(ShowPatternClass, ShowPatternClass.class_id == Class.id)
        .outerjoin(ShowPattern, ShowPattern.id == ShowPatternClass.pattern_id)
        .where(Class.show_id == show_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )
    return [
        {
            **ClassOut.model_validate(cls).model_dump(),
            "placed_count": placed_count,
            "entry_count": entry_count,
            "ring_name": ring_name,
            "ring_sort_order": ring_sort_order,
            "discipline_name": discipline_name,
            "division_name": division_name,
            # Whose class it is (`whose.py`): a breed association's or a club's, by its
            # code, and None for an open class. Its code on that association's list is
            # in `associations`.
            "association_id": association_id,
            "association_code": association_code,
            # Its event without what tells it apart: AQHA's "Trail (AQHA)" and the open
            # "Trail" run under one heading on the bill.
            "event_name": plain_name(discipline_name, association_code) if discipline_name else None,
            # The division with its riders' ages (migration 212), for anywhere
            # the division is printed on its own -- the show bill's class rows,
            # the schedule. `division_name` stays the name, for matching.
            "division_label": (
                division_label(division_name, division_age_min, division_age_max) if division_name else None
            ),
            # Which clubs sanction this class. On the payload rather than left
            # to a second request because the show bill prints it against the
            # class row — a per-class sanction fee that the bill cannot say
            # which classes carry is the thing migration 113 exists to fix.
            "sanctioning_codes": [
                row.association.code
                for row in (cls.sanctioning or [])
                if row.association is not None
            ],
            "is_futurity_class": futurity_class_count > 0,
            # On the class payload so the schedule, the gate and the class page
            # can each link straight to it without a second request.
            "pattern_id": pattern_id,
            "pattern_name": pattern_name,
            # How the class is placed (migration 155): the office's choice
            # where it still agrees with score_type, derived otherwise. Every
            # screen that names a class's card type reads this, never card_type.
            "effective_card_type": effective_card_type(
                cls.card_type, cls.score_type, discipline_name, cls.class_name, sheet_card_type
            ),
        }
        for (
            cls,
            placed_count,
            entry_count,
            futurity_class_count,
            ring_name,
            ring_sort_order,
            discipline_name,
            division_name,
            division_age_min,
            division_age_max,
            association_id,
            association_code,
            pattern_id,
            pattern_name,
            sheet_card_type,
        ) in result.all()
    ]


@router.post("/", response_model=ClassOut, status_code=201, dependencies=[Depends(require_admin_or_show_admin)])
async def create_class(
    show_id: UUID,
    body: ClassCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )

    discipline = await db.get(Discipline, body.discipline_id)
    if not discipline or discipline.show_id != show_id:
        raise HTTPException(400, "Discipline does not belong to this show")

    division = await db.get(Division, body.division_id)
    if not division or division.show_id != show_id:
        raise HTTPException(400, "Division does not belong to this show")
    require_one_association(show, discipline, division)

    # One class of a given name per show day. Checked here rather than only on a
    # screen: the rule has to hold for anything that reaches the API.
    await _assert_name_free(show_id, body.class_date, body.class_name, db)

    # Register the (discipline, division) membership on demand. Creating a
    # class is itself the statement that this division is offered under this
    # discipline, so we upsert the pair instead of rejecting it — the matrix
    # builder intentionally offers every combination, and a pair may not yet
    # have a membership row if either side was added outside the Step-2 flow.
    # The composite FK on classes(discipline_id, division_id) requires the row
    # to exist before the insert.
    await db.execute(
        pg_insert(discipline_divisions)
        .values(discipline_id=body.discipline_id, division_id=body.division_id)
        .on_conflict_do_nothing()
    )

    score_type = body.score_type or discipline.default_score_type

    # Derived from the name unless the caller said otherwise, the same shape as
    # score_type above: a class named "Grand & Reserve Geldings" is reached by
    # placing first or second in a qualifying class, so it has nothing to offer
    # an exhibitor filling in an entry form. Stored rather than re-derived on
    # read, so the class list screen can correct a guess and have it stick.
    by_qualification = (
        body.entered_by_qualification
        if body.entered_by_qualification is not None
        else entered_by_qualification(body.class_name)
    )
    # The same shape for a team (migration 192): "Tandem Bareback" is ridden by
    # two unless the caller said otherwise -- and an explicit null says one.
    team_size = (
        body.team_size
        if "team_size" in body.model_fields_set
        else team_size_for_name(body.class_name)
    )

    max_order_result = await db.execute(
        select(func.coalesce(func.max(Class.sort_order), 0)).where(Class.show_id == show_id)
    )
    next_sort_order = max_order_result.scalar_one() + 1
    if body.ring_id is not None:
        await _assert_show_ring(show_id, body.ring_id, db)
    ring_id = body.ring_id or await _get_or_create_default_ring(show_id, db)
    if show.class_numbers_as_printed:
        taken = await db.execute(select(Class.class_number).where(Class.show_id == show_id))
        new_number = next_number(taken.scalars().all())
    else:
        new_number = str(next_sort_order)  # the renumber below puts it in place
    class_ = Class(
        id=uuid4(),
        show_id=show_id,
        sort_order=next_sort_order,
        class_number=new_number,
        ring_id=ring_id,
        discipline_id=body.discipline_id,
        division_id=body.division_id,
        class_name=body.class_name,
        class_date=body.class_date,
        status=body.status,
        score_type=score_type,
        entry_fee_cents=body.entry_fee_cents,
        entered_by_qualification=by_qualification,
        team_size=team_size,
    )
    db.add(class_)
    # Its association's code, where that list has the class, or its club's approval.
    lists = ClassLists(db, show)
    whose = division.association_id
    db.add_all(lists.new_rows(class_.id, whose, await lists.code_of(whose, body.class_name, division.name)))
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "A class with this number already exists in this show")
    await _renumber_classes(show_id, db)
    await db.refresh(class_)
    return class_


@router.post(
    "/from-library",
    response_model=list[ClassOut],
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def bulk_create_classes_from_library(
    show_id: UUID,
    body: ClassesFromLibraryCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Bulk-create classes from explicit (discipline, division) picks.

    The standard-library picker generates one pick per checked cell in the
    discipline × division matrix and submits them here. Each pick carries the
    discipline's `default_score_type` from `standard_disciplines`, so we skip
    name-keyword classification entirely. Missing per-show disciplines /
    divisions / memberships are created on the fly.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )

    # Dedup picks on (discipline, division) so the same checkbox toggled twice
    # in the UI doesn't try to create the same class twice.
    seen: set[tuple[str, str]] = set()
    items: list[dict] = []
    for pick in body.picks:
        disc_name = pick.discipline_name.strip()
        div_name = pick.division_name.strip()
        if not disc_name or not div_name:
            continue
        key = (disc_name.casefold(), div_name.casefold())
        if key in seen:
            continue
        seen.add(key)
        # Class name pattern: "{Division} {Discipline}" (e.g. "Youth 14-18 Western Pleasure")
        items.append({
            "name": f"{div_name} {disc_name}",
            "bracket": div_name,
            "explicit_discipline": disc_name,
            "explicit_score_type": pick.default_score_type,
        })
    if not items:
        raise HTTPException(422, "At least one pick is required")
    if body.ring_id is not None:
        await _assert_show_ring(show_id, body.ring_id, db)

    created = await _create_classes_auto_routed(
        show_id=show_id,
        items=items,
        class_date=body.class_date,
        db=db,
        ring_id=body.ring_id,
    )
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "One or more class numbers already exist in this show")

    await _renumber_classes(show_id, db)
    created_ids = [cls.id for cls in created]
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.associations).selectinload(ClassAssociation.association))
        .where(Class.id.in_(created_ids))
        .order_by(Class.sort_order)
    )
    return result.scalars().all()


@router.get("/{class_id}", response_model=ClassOut)
async def get_class(show_id: UUID, class_id: UUID, db: AsyncSession = Depends(get_db)):
    class_ = await db.get(Class, class_id)
    if not class_ or class_.show_id != show_id:
        raise HTTPException(404, "Class not found")
    return class_


def _apply_free(class_: Class, update_fields: dict) -> None:
    """A free class (migration 166) costs nothing to enter, so its price is held
    at 0 -- the CHECK on `classes` says the same.

    Ticking Free zeroes the price in the same write. A price sent for a class
    that is, or is becoming, free is refused rather than taken as un-freeing
    it: the office ticked Free on purpose, and the default fill or a stray
    keystroke in the fee table must not be what quietly undoes it. A futurity
    class is refused outright -- the futurity's categories price it (Step 6),
    and a free tick here could not waive what the futurity charges.
    """
    if "is_free" in update_fields and update_fields["is_free"] is None:
        update_fields.pop("is_free")
    if not update_fields.get("is_free", class_.is_free):
        return
    label = class_label(class_)
    if update_fields.get("is_free") and class_.is_futurity_class:
        raise HTTPException(
            409,
            {
                "code": "FUTURITY_CLASS_PRICED",
                "message": (
                    f"{label} is priced by its futurity, so it cannot be made free "
                    "here. Its futurity's categories set what it costs."
                ),
            },
        )
    if (update_fields.get("entry_fee_cents") or 0) > 0:
        raise HTTPException(
            422,
            f"{label} is free. Untick Free before giving it a price.",
        )
    update_fields["entry_fee_cents"] = 0


async def _assert_teams_fit(class_: Class, new_size: Optional[int], db: AsyncSession) -> None:
    """Refuse a team size smaller than a team already named in this class.

    Shrinking under a named team would leave riders on it that the class no
    longer has seats for -- and making the class a one-rider class would leave
    them on an entry nothing reads as a team. Which teammate to drop is the
    office's call, made at the desk, so the class change waits for it rather
    than choosing for them. Growing a class, or naming one a team class, never
    strands anybody.
    """
    seats = (new_size - 1) if new_size else 0
    counts = await db.execute(
        select(func.count(EntryTeamMember.id))
        .join(Entry, Entry.id == EntryTeamMember.entry_id)
        .where(Entry.class_id == class_.id)
        .group_by(EntryTeamMember.entry_id)
    )
    over = [count for (count,) in counts.all() if count > seats]
    if over:
        largest = max(over) + 1
        teams = "1 team" if len(over) == 1 else f"{len(over)} teams"
        raise HTTPException(
            409,
            {
                "code": "TEAMS_TOO_LARGE",
                "message": (
                    f"{class_label(class_)} has {teams} of up to {largest} riders "
                    "named already. Take riders off those teams at the desk first."
                ),
            },
        )


@router.patch("/{class_id}", response_model=ClassOut, dependencies=[Depends(require_admin_or_show_admin)])
async def update_class(
    show_id: UUID,
    class_id: UUID,
    body: ClassUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    class_ = await db.get(Class, class_id)
    if not class_ or class_.show_id != show_id:
        raise HTTPException(404, "Class not found")
    if body.class_date is not None and (body.class_date < show.start_date or body.class_date > show.end_date):
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )
    update_fields = body.model_dump(exclude_unset=True)
    # Reject explicit nulls — both FK fields are NOT NULL at the DB level.
    if update_fields.get("division_id", "unset") is None:
        raise HTTPException(422, "division_id is required")
    if update_fields.get("discipline_id", "unset") is None:
        raise HTTPException(422, "discipline_id is required")
    division = await db.get(Division, update_fields.get("division_id", class_.division_id))
    if not division or division.show_id != show_id:
        raise HTTPException(400, "Division does not belong to this show")
    discipline = await db.get(Discipline, update_fields.get("discipline_id", class_.discipline_id))
    if not discipline or discipline.show_id != show_id:
        raise HTTPException(400, "Discipline does not belong to this show")
    if {"division_id", "discipline_id"} & update_fields.keys():
        require_one_association(show, discipline, division)
    # Validate the resulting (discipline_id, division_id) pair is a registered
    # membership — defends in depth on top of the composite FK so we return
    # a clean 422 instead of an IntegrityError.
    new_disc_id = update_fields.get("discipline_id", class_.discipline_id)
    new_div_id = update_fields.get("division_id", class_.division_id)
    pair_res = await db.execute(
        select(discipline_divisions.c.discipline_id).where(
            discipline_divisions.c.discipline_id == new_disc_id,
            discipline_divisions.c.division_id == new_div_id,
        )
    )
    if pair_res.scalar_one_or_none() is None:
        raise HTTPException(
            422,
            "This show doesn't run that division in that event.",
        )
    if "ring_id" in update_fields:
        await _assert_show_ring(show_id, update_fields["ring_id"], db)
    if "class_name" in update_fields:
        update_fields["class_name"] = (update_fields["class_name"] or "").strip()
        if not update_fields["class_name"]:
            raise HTTPException(422, "A class needs a name.")
    name = update_fields.get("class_name", class_.class_name)
    day = update_fields.get("class_date") or class_.class_date
    if (normalized_class_name(name), day) != (normalized_class_name(class_.class_name), class_.class_date):
        await _assert_name_free(show_id, day, name, db, but=class_id)
    if "class_number" in update_fields:
        # A number typed in only sticks where nothing renumbers: on a show
        # numbered down the running order, the next move would overwrite it.
        if not show.class_numbers_as_printed:
            raise HTTPException(
                422,
                "This show uses system-generated class numbers. Drag a class to a "
                "new place to change its number, or choose Assign class numbers "
                "manually over the schedule.",
            )
        number = (update_fields["class_number"] or "").strip()
        update_fields["class_number"] = number
        # No two classes share a number; a blank can repeat (`class_numbers.py`).
        others = await db.execute(
            select(Class.class_number, Class.class_name, Class.class_date).where(
                Class.show_id == show_id, Class.id != class_id
            )
        )
        holder = holder_of(number, others.all())
        if holder is not None:
            raise HTTPException(409, taken_message(number, holder))
    _apply_free(class_, update_fields)
    if "team_size" in update_fields:
        await _assert_teams_fit(class_, update_fields["team_size"], db)
    was, whose = class_.division_association_id, division.association_id
    for k, v in update_fields.items():
        setattr(class_, k, v)
    # Moved to another association's division and event, it is that one's class and
    # carries that one's code. One with no code yet takes it from the name it is given.
    if was != whose or ("class_name" in update_fields and not class_.associations):
        lists = ClassLists(db, show)
        lists.set_code(class_, whose, await lists.code_of(whose, class_.class_name or "", division.name))
        lists.set_club(class_, was, whose)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Failed to update class")
    # A class entered by qualifying has no number and does not use one up, so
    # turning that on or off moves every number after it.
    if "entered_by_qualification" in update_fields and not show.class_numbers_as_printed:
        await _renumber_classes(show_id, db)
    await db.refresh(class_)
    return class_


@router.delete("/{class_id}", status_code=204, dependencies=[Depends(require_admin_or_show_admin)])
async def delete_class(
    show_id: UUID,
    class_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.entries), selectinload(Class.results))
        .where(Class.id == class_id)
    )
    class_ = result.scalar_one_or_none()
    if not class_ or class_.show_id != show_id:
        raise HTTPException(404, "Class not found")
    await db.delete(class_)
    await db.commit()
    await _renumber_classes(show_id, db)


async def _assert_show_ring(show_id: UUID, ring_id: UUID | None, db: AsyncSession) -> Ring:
    """A class runs in one of its own show's rings, always. The column is
    nullable only for history (migration 078): a class with no ring falls out
    of the gate's lanes, and another show's ring would put it on that show's
    gate board."""
    if ring_id is None:
        raise HTTPException(422, "A class runs in a ring. Pick one of the show's rings.")
    ring = await db.get(Ring, ring_id)
    if ring is None or ring.show_id != show_id:
        raise HTTPException(400, "That ring is not one of this show's. Add it on Basics first.")
    return ring


@router.post("/ring", dependencies=[Depends(require_admin_or_show_admin)])
async def set_classes_ring(
    show_id: UUID,
    body: ClassBulkRing,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Run every ticked class in one ring (migration 204).

    A ring is where a class is called, not part of what it is: no number, fee,
    entry or placing changes, so a class anybody has entered moves like any
    other. All or nothing, so a stale tick on a class since deleted refuses the
    lot rather than moving most of them.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    ring = await _assert_show_ring(show_id, body.ring_id, db)
    ids = list(dict.fromkeys(body.class_ids))
    rows = (
        await db.execute(select(Class).where(Class.show_id == show_id, Class.id.in_(ids)))
    ).scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")
    for cls in rows:
        cls.ring_id = ring.id
    await db.commit()
    return {"ring_id": str(ring.id), "class_ids": [str(c.id) for c in rows]}


def day_move_conflicts(moving: list, others: list, day) -> list[str]:
    """The names that would run twice on `day` once `moving` is there: one class
    of a name a day (`_assert_name_free`), read for every class at once."""
    there = {normalized_class_name(c.class_name) for c in others if c.class_date == day}
    clashes: set[str] = set()
    for cls in moving:
        key = normalized_class_name(cls.class_name)
        if key in there:
            clashes.add(cls.class_name)
        there.add(key)
    return sorted(clashes)


@router.post("/day", dependencies=[Depends(require_admin_or_show_admin)])
async def set_classes_day(
    show_id: UUID,
    body: ClassBulkDay,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Run every ticked class on one of the show's days, at the end of it.

    All or nothing, like the ring move. A class whose name already runs that day
    refuses the lot, naming it. The schedule is renumbered after, unless its
    numbers are the office's own.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )
    ids = set(body.class_ids)
    everything = (
        await db.execute(
            select(Class)
            .where(Class.show_id == show_id)
            .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
        )
    ).scalars().all()
    ticked = [c for c in everything if c.id in ids]
    if len(ticked) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")
    # One already there stays where it is in the day.
    moving = [c for c in ticked if c.class_date != body.class_date]
    clashes = day_move_conflicts(moving, [c for c in everything if c not in moving], body.class_date)
    if clashes:
        raise HTTPException(
            409,
            f"One class of a name runs a day, and {body.class_date:%A, %B} {body.class_date.day} "
            f"would have two of: {'; '.join(clashes)}. Leave {'it' if len(clashes) == 1 else 'them'} out, "
            "or pick another day.",
        )
    last = max((c.sort_order or 0 for c in everything), default=0)
    for place, cls in enumerate(moving, start=1):
        cls.class_date = body.class_date
        cls.sort_order = last + place
    await db.commit()
    await _renumber_classes(show_id, db)
    return {"class_date": body.class_date.isoformat(), "class_ids": [str(c.id) for c in ticked]}


@router.post("/association", dependencies=[Depends(require_admin_or_show_admin)])
async def set_classes_association(
    show_id: UUID,
    body: ClassBulkAssociation,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Say whose the ticked classes are: a breed association's, a club's, or open ones
    (`class_association.give_to`). It also sets one class's code, where one is sent.

    A class's division and event change with it, and one of them may be made or
    renamed, so the page reads the show's classes, divisions and events again."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    require_on_show(show, body.association_id)
    code = LOOK_UP
    if "association_class_code" in body.model_fields_set:
        if len(body.class_ids) != 1:
            raise HTTPException(422, "A code is for one class.")
        code = (body.association_class_code or "").strip() or None
        if code is not None:
            typed, code = code, await ClassLists(db, show).as_listed(body.association_id, code)
            if code is None:
                whose = associations_on(show).get(body.association_id)
                raise HTTPException(
                    422,
                    f"{whose} has no class {typed} on its list." if whose else "An open class has no code.",
                )
    ids = list(dict.fromkeys(body.class_ids))
    rows = (
        await db.execute(
            select(Class)
            .where(Class.show_id == show_id, Class.id.in_(ids))
            .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
        )
    ).scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")
    await give_to(db, show, rows, body.association_id, code)
    await db.commit()
    return {"association_id": body.association_id, "class_ids": [str(c.id) for c in rows]}


@router.post("/team-size", dependencies=[Depends(require_admin_or_show_admin)])
async def set_classes_team_size(
    show_id: UUID,
    body: ClassBulkTeamSize,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Ride every ticked class with one number of riders -- the Class
    Builder's bulk Riders, beside its bulk ring move.

    All or nothing, like the ring move. The rule is `_assert_teams_fit`'s, read
    for every class in one query rather than one per class: a class with a team
    already named larger than the new size refuses the lot, naming it, because
    which teammate comes off is the desk's call.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    ids = list(dict.fromkeys(body.class_ids))
    rows = (
        await db.execute(select(Class).where(Class.show_id == show_id, Class.id.in_(ids)))
    ).scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")
    seats = (body.team_size - 1) if body.team_size else 0
    counts = await db.execute(
        select(Entry.class_id, func.count(EntryTeamMember.id))
        .join(Entry, Entry.id == EntryTeamMember.entry_id)
        .where(Entry.class_id.in_(ids))
        .group_by(EntryTeamMember.entry_id, Entry.class_id)
    )
    too_large = {class_id for class_id, count in counts.all() if count > seats}
    if too_large:
        named = [c for c in rows if c.id in too_large]
        first = class_label(named[0])
        more = f" and {len(named) - 1} more" if len(named) > 1 else ""
        raise HTTPException(
            409,
            {
                "code": "TEAMS_TOO_LARGE",
                "message": (
                    f"{first}{more} already have teams named with more riders than that. "
                    "Take riders off those teams at the desk first."
                ),
            },
        )
    for cls in rows:
        cls.team_size = body.team_size
    await db.commit()
    return {"team_size": body.team_size, "class_ids": [str(c.id) for c in rows]}


@router.post("/entry-fee", dependencies=[Depends(require_admin_or_show_admin)])
async def set_classes_entry_fee(
    show_id: UUID,
    body: ClassBulkEntryFee,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Price a group of classes at one amount: the Fees step's Class Fees.

    A show bill prices classes in a handful of rates ("Single class $20",
    "Jackpot $50"), and the step shows them that way, so changing a rate, or what
    it is charged per, is one write rather than ninety. The same refusals as one class's PATCH: a free
    class is not priced here (untick Free first) and a futurity class never is
    (its categories price it), though a price one still has can be taken off. All or nothing, so a stale class or one of those
    refuses the lot rather than repricing most of the group.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    ids = list(dict.fromkeys(body.class_ids))
    rows = (
        await db.execute(select(Class).where(Class.show_id == show_id, Class.id.in_(ids)))
    ).scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")
    futurity = [c for c in rows if c.is_futurity_class]
    if futurity and body.entry_fee_cents > 0:
        raise HTTPException(
            409,
            {
                "code": "FUTURITY_CLASS_PRICED",
                "message": (
                    f"{class_label(futurity[0])} is priced by its futurity's categories, "
                    "so it is not priced here."
                ),
            },
        )
    if body.entry_fee_cents > 0:
        free = [c for c in rows if c.is_free]
        if free:
            raise HTTPException(
                422,
                f"{class_label(free[0])} is free. Untick Free before giving it a price.",
            )
    for cls in rows:
        cls.entry_fee_cents = body.entry_fee_cents
        if body.entry_fee_unit is not None:
            cls.entry_fee_unit = body.entry_fee_unit
    await db.commit()
    return {"entry_fee_cents": body.entry_fee_cents, "class_ids": [str(c.id) for c in rows]}


@router.post("/bulk-delete", dependencies=[Depends(require_admin_or_show_admin)])
async def bulk_delete_classes(
    show_id: UUID,
    body: ClassBulkDelete,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Take several classes off the schedule at once, and renumber once.

    Deleting them one at a time works and is what the class list did before
    this, but each delete renumbers the whole show — so clearing forty classes
    off a mis-built schedule was forty round trips, each rewriting every class
    number, with the list shuffling under the secretary between them.

    **All or nothing, and it refuses a class anybody has entered.** A class
    cascades to its entries and its placings, so a sweep over a ticked list is
    the one place where "delete" can quietly cost somebody their entry — and
    forty ticks is not the deliberate act that one Delete button is. The single
    delete above is unchanged: deleting one class, named on its own row, is
    still the office's to make.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)

    ids = list(dict.fromkeys(body.class_ids))
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.entries), selectinload(Class.results))
        .where(Class.show_id == show_id, Class.id.in_(ids))
    )
    rows = result.scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")

    refusal = bulk_delete_blocker(list(rows))
    if refusal:
        raise HTTPException(409, refusal)

    for cls in rows:
        await db.delete(cls)
    await db.commit()
    await _renumber_classes(show_id, db)
    return {"deleted": len(rows)}


@router.post("/scoring", dependencies=[Depends(require_admin_or_show_admin)])
async def apply_class_scoring(
    show_id: UUID,
    body: ClassScoringApply,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Apply one card type -- placing, scored, equitation or timed -- to every
    class sent, and optionally one judge's-card sheet (migration 155).

    One class or a whole ticked list, the same call: the Scoring step sets them
    in bulk because a schedule is 150 classes and most of them share an answer.
    Writes `score_type` in the same breath as `card_type`, so the two cannot
    disagree -- the ranking and the scribe screens read `score_type`.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)

    card_type = body.card_type
    if card_type not in CARD_TYPES:
        raise HTTPException(422, f"'{card_type}' is not a card type. Choose one of: {', '.join(CARD_TYPES)}.")
    new_score_type = SCORE_TYPE_FOR[card_type]

    sheet = None
    sheet_sent = "judging_system_id" in body.model_fields_set
    if sheet_sent and body.judging_system_id is not None:
        if card_type not in SHEET_CARD_TYPES:
            raise HTTPException(422, "Only scored and equitation cards are marked on a sheet.")
        sheet = await db.get(JudgingSystem, body.judging_system_id)
        if sheet is None or not sheet.is_active:
            raise HTTPException(422, "That judge's-card sheet does not exist.")
        if sheet.breed_association_id is not None and sheet.breed_association_id not in breed_ids(show):
            raise HTTPException(422, f"{sheet.name} is another association's sheet.")
        if not sheet_fits(card_type, sheet.card_type):
            raise HTTPException(422, f"{sheet.name} is not a {card_type} card.")

    ids = list(dict.fromkeys(body.class_ids))
    rows = (
        await db.execute(
            select(Class)
            .options(selectinload(Class.results))
            .where(Class.show_id == show_id, Class.id.in_(ids))
        )
    ).scalars().all()
    if len(rows) != len(ids):
        raise HTTPException(404, "One or more of those classes are not in this show")

    refusal = scoring_blocker(list(rows), new_score_type)
    if refusal:
        raise HTTPException(409, {"code": "SCORE_TYPE_LOCKED", "message": refusal})

    # A sheet a class already carries survives a change of card type only where
    # it still fits; the categories of those sheets, read once for the lot.
    kept_sheet_types: dict = {}
    if not sheet_sent:
        current = {cls.judging_system_id for cls in rows if cls.judging_system_id}
        if current:
            kept_sheet_types = dict(
                (
                    await db.execute(
                        select(JudgingSystem.id, JudgingSystem.card_type).where(JudgingSystem.id.in_(current))
                    )
                ).all()
            )

    for cls in rows:
        cls.card_type = card_type
        cls.score_type = new_score_type
        if sheet_sent:
            cls.judging_system_id = sheet.id if sheet else None
        elif cls.judging_system_id and not sheet_fits(card_type, kept_sheet_types.get(cls.judging_system_id)):
            cls.judging_system_id = None
    await db.commit()
    return {"updated": len(rows)}


# ── Bulk Class Import from APHA Standard Classes ────────────────────────────────

@router.post(
    "/bulk",
    response_model=list[ClassOut],
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def bulk_create_classes(
    show_id: UUID,
    body: BulkClassCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)

    if body.class_date < show.start_date or body.class_date > show.end_date:
        raise HTTPException(
            400,
            f"Class date must be between {show.start_date} and {show.end_date}",
        )

    # Codes are looked up in the catalogs of the breed associations the show runs
    # under, the first that has each; an Open show has none.
    breeds = [breed.association for breed in show_breeds(show)]
    if not breeds:
        raise HTTPException(
            400, "Adding classes by their code needs a show run under a breed association. This is an Open show."
        )

    codes = [item.code for item in body.classes]
    listed: dict = {}
    for association in breeds:
        for code, row in (await standard_classes.lookup_many(db, association.id, codes)).items():
            listed.setdefault(code, (association, row))

    missing = [c for c in codes if c not in listed]
    if missing:
        raise HTTPException(400, f"Unknown {' or '.join(a.code for a in breeds)} class codes: {', '.join(missing)}")

    # Reject codes already present in this show's class_associations
    existing_result = await db.execute(
        select(ClassAssociation.association_class_code)
        .join(Class, Class.id == ClassAssociation.class_id)
        .where(Class.show_id == show_id)
        .where(ClassAssociation.breed_association_id.in_([a.id for a in breeds]))
        .where(ClassAssociation.association_class_code.in_(codes))
    )
    already_used = existing_result.scalars().all()
    if already_used:
        raise HTTPException(409, f"Already in this show: {', '.join(sorted(already_used))}")

    routed_items = []
    for item in body.classes:
        association, row = listed[item.code]
        routed_items.append({
            "name": row.name,
            "association_id": association.id,
            "bracket": row.division,
            "class_code": row.code,
        })
    created = await _create_classes_auto_routed(
        show_id=show_id,
        items=routed_items,
        class_date=body.class_date,
        db=db,
    )

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "One or more class numbers already exist in this show")

    await _renumber_classes(show_id, db)
    created_ids = [cls.id for cls in created]
    result = await db.execute(
        select(Class)
        .options(selectinload(Class.associations).selectinload(ClassAssociation.association))
        .where(Class.id.in_(created_ids))
        .order_by(Class.sort_order)
    )
    return result.scalars().all()


# ── Manual Schedule Ordering ────────────────────────────────────────────────────

@router.post(
    "/reorder",
    status_code=204,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def reorder_classes(
    show_id: UUID,
    body: ClassReorder,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    result = await db.execute(
        select(Class).where(Class.show_id == show_id, Class.id.in_(body.class_ids))
    )
    classes = {cls.id: cls for cls in result.scalars().all()}
    if len(classes) != len(body.class_ids):
        raise HTTPException(400, "One or more class IDs not found in this show")
    number_in_order(
        [classes[class_id] for class_id in body.class_ids],
        as_printed=show.class_numbers_as_printed,
    )
    await db.commit()



@router.put(
    "/numbering",
    status_code=204,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def set_class_numbering(
    show_id: UUID,
    body: ClassNumbering,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The office's choice on the Classes tab: numbers typed by hand
    (`class_numbers_as_printed`) or system-generated, 1..N down the running
    order. Choosing system-generated renumbers the whole show in the same
    commit -- every typed number, "5N" included, is replaced. Choosing typed
    numbers changes none: the numbers the show has are where typing starts."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    show.class_numbers_as_printed = body.class_numbers_as_printed
    if show.class_numbers_as_printed:
        await db.commit()
    else:
        await _renumber_classes(show_id, db)  # commits the flag with the numbers

# ── Class Associations (per-association class codes for dual-sanction shows) ──

async def _get_class_or_404(show_id: UUID, class_id: UUID, db: AsyncSession) -> Class:
    class_ = await db.get(Class, class_id)
    if not class_ or class_.show_id != show_id:
        raise HTTPException(404, "Class not found")
    return class_


@router.get("/{class_id}/associations", response_model=list[ClassAssociationOut])
async def list_class_associations(
    show_id: UUID,
    class_id: UUID,
    db: AsyncSession = Depends(get_db),
):
    await _get_class_or_404(show_id, class_id, db)
    result = await db.execute(
        select(ClassAssociation)
        .where(ClassAssociation.class_id == class_id)
        .order_by(ClassAssociation.created_at)
    )
    return result.scalars().all()


@router.post(
    "/{class_id}/associations",
    response_model=ClassAssociationOut,
    status_code=201,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def create_class_association(
    show_id: UUID,
    class_id: UUID,
    body: ClassAssociationCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    class_ = await _get_class_or_404(show_id, class_id, db)
    if body.breed_association_id != class_.division_association_id:
        raise HTTPException(422, "A class has its own association's code, and this one is not that association's.")
    assoc = ClassAssociation(class_id=class_id, **body.model_dump())
    db.add(assoc)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "This class already has a code for that association")
    await db.refresh(assoc)
    return assoc


@router.delete(
    "/{class_id}/associations/{assoc_id}",
    status_code=204,
    dependencies=[Depends(require_admin_or_show_admin)],
)
async def delete_class_association(
    show_id: UUID,
    class_id: UUID,
    assoc_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    await _get_class_or_404(show_id, class_id, db)
    assoc = await db.get(ClassAssociation, assoc_id)
    if not assoc or assoc.class_id != class_id:
        raise HTTPException(404, "Association not found")
    await db.delete(assoc)
    await db.commit()
