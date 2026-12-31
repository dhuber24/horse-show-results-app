from datetime import date
from types import SimpleNamespace

from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select
from uuid import UUID

from billing import (
    ALL_DAY_FEE_UNITS,
    AUTOMATIC_FEE_UNITS,
    EARLY_RATE_FEE_UNITS,
    PER_CLASS_FEE_UNITS,
    RESERVABLE_FEE_UNITS,
)
from breed_associations import show_breeds
from reservations import REQUIRABLE_FEE_UNITS
from database import get_db
from dependencies import require_admin_or_show_admin
from models import Class, Show, ShowEntryReservation, ShowFee, ShowFeeClass, ShowStallPeriod
from routers.shows import _assert_show_access
from stabling import ADD_ON, STALL_UNIT, TACK, stall_kind_of
from schemas import ShowFeeCreate, ShowFeeOut, ShowFeeUpdate

router = APIRouter(prefix="/shows/{show_id}/fees", tags=["Show Fees"])

# A show has to be publicly visible before its price list is. Matches
# `show_contact.PUBLIC_SHOW_STATUSES` — same question, same answer.
PUBLIC_SHOW_STATUSES = ("PUBLISHED", "ACTIVE", "COMPLETED")


# Default starter fee items seeded when a secretary clicks "Seed common fees".
# Amounts are zero — the secretary fills in the real numbers. Labels and units
# match what we saw across AQHA / APHA / NSBA / WSCA show bills.
DEFAULT_FEE_TEMPLATES = [
    {"code": "stall",            "label": "Stall (box)",            "unit": "per_stall"},
    {"code": "stall_tie",        "label": "Stall (tie)",            "unit": "per_stall"},
    {"code": "tack_stall",       "label": "Tack stall",             "unit": "per_stall"},
    {"code": "bedding",          "label": "Shavings",               "unit": "per_bag"},
    {"code": "campsite_electric","label": "RV / electric hookup",   "unit": "per_night"},
    {"code": "campsite_dry",     "label": "Dry camping",            "unit": "per_night"},
    # `flat`, not `per_entry`: a late or cross-entry fee applies to *some*
    # entries, which nothing stored says, and `per_entry` bills every class
    # entered now that a per-class fee charges.
    {"code": "late_entry",       "label": "Late entry fee",         "unit": "flat"},
    {"code": "post_entry",       "label": "Post-entry fee",         "unit": "per_horse"},
    {"code": "cross_entry",      "label": "Cross-entry fee",        "unit": "flat"},
    {"code": "stall_cleanout",   "label": "Stall cleanout penalty", "unit": "flat"},
    {"code": "drug_test",        "label": "Drug test fee",          "unit": "per_horse"},
    # The levy a breed body requires show management to collect per entry per
    # judge and forward with the results -- APHA SC-125.B is one (migration 125).
    # Named generically because every association has a version of it, and the
    # show prices its own.
    {"code": "association_assessment", "label": "Association assessment", "unit": "per_judge_per_entry"},
]


async def _get_show_or_404(show_id: UUID, db: AsyncSession) -> Show:
    show = await db.get(Show, show_id)
    if not show:
        raise HTTPException(404, "Show not found")
    return show


def _assert_deadline_time_valid(early_deadline: date | None, early_deadline_time) -> None:
    """An hour on the early-rate deadline needs the day it is on (migration 190)."""
    if early_deadline_time is not None and early_deadline is None:
        raise HTTPException(422, "A reserve-by time needs a reserve-by date.")


def _assert_early_rate_valid(
    *,
    unit: str,
    amount_cents: int,
    early_amount_cents: int | None,
    early_deadline: date | None,
) -> None:
    """Check the early-bird pair against the values the row will end up with.

    Takes the merged values rather than the ORM object because PATCH is
    partial and must be checked before anything is mutated: lowering
    `amount_cents` below an early rate already on the row has to fail the same
    way as setting a too-high early rate in the first place.

    A half-set pair is rejected outright instead of quietly ignored — a
    secretary who filled in a discount and no deadline believes the discount is
    live, and the exhibitor screen would say otherwise.
    """
    has_amount = early_amount_cents is not None
    has_deadline = early_deadline is not None
    if has_amount != has_deadline:
        raise HTTPException(
            422,
            "An early rate needs both a discounted amount and a deadline. "
            "Clear both to remove it.",
        )
    if not has_amount:
        return
    if early_amount_cents > amount_cents:
        raise HTTPException(
            422,
            "The early rate must be no more than the standard rate — it is a "
            "discount for reserving early.",
        )
    if unit not in RESERVABLE_FEE_UNITS:
        raise HTTPException(
            422,
            "An early rate only applies to fees exhibitors reserve a quantity "
            "of at sign-up (per stall, per bag, per night, per day, per show).",
        )
    if unit not in EARLY_RATE_FEE_UNITS:
        raise HTTPException(
            422,
            "An early rate does not apply to shavings — there is no "
            "reserve-early convention for a bag count the way there is for a "
            "stall or a camping spot.",
        )


def _assert_min_quantity_valid(*, unit: str, min_quantity: int | None) -> None:
    """A floor only means something on a line the show can require of everybody.

    Narrower than the early-rate guard above it, which takes any reservable
    unit but bedding. A minimum is a *policy* about the grounds -- "every
    stall gets bedded this deep" -- and nothing else on a show's booking form
    is like that. Not stalls: an exhibitor books however many stalls they
    need, and there is no venue policy shaped like "every rig takes a stall"
    the way "every stall gets bedded" is a real one. Not camping either: no
    show requires everyone who enters to also book a spot. Setting one on
    either would refuse a sign-up for not camping, or for booking one stall
    instead of two. See `REQUIRABLE_FEE_UNITS`.
    """
    if not min_quantity:
        return
    if unit not in REQUIRABLE_FEE_UNITS:
        raise HTTPException(
            422,
            "A minimum quantity only applies to bedding — the one line a "
            "show states a real venue policy about. Stalls and camping are "
            "booked by whoever wants them.",
        )


async def _resolve_scope_classes(
    *, show_id: UUID, unit: str, class_ids: list[UUID] | None, db: AsyncSession
) -> list[UUID] | None:
    """Validate a fee's class scope, or None when the caller did not send one.

    Two guards, and both are the same rule the early rate and the minimum
    quantity already follow.

    **Only an automatic or a per-class unit takes a class list.** An automatic
    charge has a count to narrow; a per-class price-list row may narrow the
    classes its price is quoted on, which the show bill prints. Empty is every
    class on both. A reserved fee bills
    from a quantity somebody booked and a flat price bills nobody, so a scope on
    either is a control with no reader -- and one stored anyway would sit in the
    data looking like it did something.

    **Every class must belong to this show.** The ids arrive from a client, and
    a fee scoped to another show's class would bill nobody here while reading
    on screen as though it were narrowing something.
    """
    if class_ids is None:
        return None
    if (
        class_ids
        and unit not in AUTOMATIC_FEE_UNITS
        and unit not in PER_CLASS_FEE_UNITS
        and unit not in ALL_DAY_FEE_UNITS
    ):
        raise HTTPException(
            422,
            "Only a fee charged per class, per horse, exhibitor or judge, or an "
            "All Day fee can be limited to particular classes. A reserved fee is billed "
            "from the quantity somebody books, and a flat price is not billed "
            "at all, so neither has a class list to narrow.",
        )
    wanted = list(dict.fromkeys(class_ids))
    if not wanted:
        return []
    found = await db.execute(
        select(Class.id).where(Class.id.in_(wanted), Class.show_id == show_id)
    )
    known = {row[0] for row in found.all()}
    missing = [c for c in wanted if c not in known]
    if missing:
        raise HTTPException(
            422,
            f"{len(missing)} of those classes are not on this show. A fee can "
            "only be limited to classes in its own schedule.",
        )
    return wanted


def _check_association(show: Show, *, unit: str, association_id: UUID | None, current: UUID | None = None) -> None:
    """Whose classes a fee counts (migration 261), checked against the row as it will be
    stored.

    Only a charge that counts classes can count one association's. It is a breed
    association's: a club's classes have the club's own fee, and none of these reaches
    them (`fee_counts_class`). One the show has since stopped running under may stay.
    """
    if association_id is None:
        return
    if unit not in AUTOMATIC_FEE_UNITS:
        raise HTTPException(
            422,
            "Only a fee charged for each exhibitor, horse, judge or class can be for one association's classes.",
        )
    if association_id != current and association_id not in {breed.association.id for breed in show_breeds(show)}:
        raise HTTPException(422, "A fee can only be for a breed association this show runs under. Reload the page.")


STALL_FIELDS = ("stall_kind", "stall_period_id", "horses_per_tack_stall")
# The Early Move-In Pass's window (migrations 195 and 203).
MOVE_IN_FIELDS = ("move_in_date", "move_in_time", "move_in_end_date", "move_in_end_time")


async def _check_stall_fields(
    *,
    show_id: UUID,
    unit: str,
    code: str,
    label: str,
    stall_kind: str | None,
    stall_period_id: UUID | None,
    horses_per_tack_stall: int | None,
    db: AsyncSession,
) -> None:
    """The three stall facts (migration 194), checked against the row as it
    will be stored.

    Only a per_stall line carries them: a kind, a period or a tack minimum on a
    camping night is a control with no reader. A period must be one of this
    show's, since the id arrives from a client. A tack minimum only on a line
    that sells a tack stall, read the way every screen reads it
    (`stabling.stall_kind_of`), so an imported "Tack stall" with no kind stated
    may take one.
    """
    if unit != STALL_UNIT:
        if stall_kind or stall_period_id or horses_per_tack_stall:
            raise HTTPException(
                422,
                "Only a fee charged per stall says what kind of stall it is, which "
                "stall period it is for, or how many horses a tack stall needs.",
            )
        return
    if stall_period_id is not None:
        found = await db.execute(
            select(ShowStallPeriod.id).where(
                ShowStallPeriod.id == stall_period_id, ShowStallPeriod.show_id == show_id
            )
        )
        if found.scalar_one_or_none() is None:
            raise HTTPException(422, "That stall period is not on this show.")
    if horses_per_tack_stall:
        kind = stall_kind_of(
            SimpleNamespace(unit=unit, code=code, label=label, stall_kind=stall_kind)
        )
        if kind != TACK:
            raise HTTPException(
                422,
                "Only a tack stall needs a number of horses. Set this line's kind "
                "to a tack stall first, or clear the number.",
            )


def _check_move_in(
    *,
    unit: str,
    move_in_date: date | None,
    move_in_time,
    move_in_end_date: date | None = None,
    move_in_end_time=None,
) -> None:
    """When holders of a line may move in (migration 195) and until when
    (migration 203) -- the Early Move-In Pass's own window. Only a per-stall
    line moves anybody in, an hour needs its day, as on `stalls_open_*` and the
    early-rate deadline, and a window ends after it starts."""
    if unit != STALL_UNIT and (move_in_date or move_in_time or move_in_end_date or move_in_end_time):
        raise HTTPException(
            422, "Only a fee charged per stall, such as the Early Move-In Pass, has a move-in day."
        )
    if move_in_time is not None and move_in_date is None:
        raise HTTPException(422, "A move-in time needs a move-in day.")
    if move_in_end_time is not None and move_in_end_date is None:
        raise HTTPException(422, "An end time needs an end day.")
    if move_in_end_date is not None:
        if move_in_date is None:
            raise HTTPException(422, "Set when pass holders move in from before when they move in until.")
        same_day = move_in_end_date == move_in_date
        if move_in_end_date < move_in_date or (
            same_day and move_in_time is not None and move_in_end_time is not None and move_in_end_time <= move_in_time
        ):
            raise HTTPException(422, "The early move-in has to end after it starts.")


def _check_one_per_exhibitor(*, unit: str, code: str, label: str, stall_kind, one_per_exhibitor) -> None:
    """Priced and booked once per exhibitor (migration 196) is a way to sell an
    add-on such as the Early Move-In Pass. On a stall itself it would mean one
    stall per exhibitor, which is a booking rule nobody asked for."""
    if not one_per_exhibitor:
        return
    kind = stall_kind_of(SimpleNamespace(unit=unit, code=code, label=label, stall_kind=stall_kind))
    if kind != ADD_ON:
        raise HTTPException(
            422,
            "Only an add-on such as the Early Move-In Pass can be priced per exhibitor.",
        )


def _apply_scope(fee: ShowFee, class_ids: list[UUID] | None) -> None:
    """Replace a fee's class scope in place, leaving it alone when None.

    Whole-list replacement rather than a diff: the editor sends the ticked set,
    which is what the scope *is*, and `delete-orphan` on the relationship turns
    the removals into DELETEs in the same transaction as the fee's other edits.
    """
    if class_ids is None:
        return
    fee.scoped_classes = [ShowFeeClass(class_id=cid) for cid in class_ids]


async def _reserved_counts(fee_ids: list[UUID], db: AsyncSession) -> dict[UUID, int]:
    """How many exhibitors have booked a quantity against each of these fees.

    One grouped query for the whole catalog rather than a count per row — the
    fee list is small, but this is read on every load of two editing screens.
    """
    if not fee_ids:
        return {}
    result = await db.execute(
        select(ShowEntryReservation.show_fee_id, func.count())
        .where(ShowEntryReservation.show_fee_id.in_(fee_ids))
        .group_by(ShowEntryReservation.show_fee_id)
    )
    return {fee_id: count for fee_id, count in result.all()}


@router.get("/", response_model=list[ShowFeeOut])
async def list_show_fees(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    await _get_show_or_404(show_id, db)
    result = await db.execute(
        select(ShowFee)
        .where(ShowFee.show_id == show_id)
        .order_by(ShowFee.sort_order, ShowFee.created_at)
    )
    fees = result.scalars().all()
    # `reserved_count` is what the fee editors need to know before offering to
    # change a row's unit — see `update_show_fee`.
    counts = await _reserved_counts([fee.id for fee in fees], db)
    return [
        ShowFeeOut.model_validate(fee).model_copy(
            update={"reserved_count": counts.get(fee.id, 0)}
        )
        for fee in fees
    ]


@router.get("/public", response_model=list[ShowFeeOut])
async def list_show_fees_public(show_id: UUID, db: AsyncSession = Depends(get_db)):
    """The show's fee schedule, no auth — what the show bill prints.

    Stalls, shavings, camping, late fees and their early-bird rates are the
    published price list: an exhibitor reads them to decide whether to enter,
    and a show bill that quotes a number the app is keeping behind a login is
    two sources of truth waiting to disagree. The staff endpoint above stays
    for editing; this is the read.

    Gated on the show being publicly visible for the same reason as the contact
    form — a DRAFT show is not offering anything to anyone yet. Declared above
    `/{fee_id}` so "public" is never parsed as one.
    """
    show = await _get_show_or_404(show_id, db)
    if show.status not in PUBLIC_SHOW_STATUSES:
        # Same answer as a missing show: a stranger probing ids should not
        # learn which drafts exist.
        raise HTTPException(404, "Show not found")
    result = await db.execute(
        select(ShowFee)
        .where(ShowFee.show_id == show_id)
        .order_by(ShowFee.sort_order, ShowFee.created_at)
    )
    return result.scalars().all()


@router.post("/", response_model=ShowFeeOut, status_code=201, dependencies=[Depends(require_admin_or_show_admin)])
async def create_show_fee(
    show_id: UUID,
    body: ShowFeeCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await _get_show_or_404(show_id, db)
    _check_association(show, unit=body.unit, association_id=body.association_id)
    _assert_early_rate_valid(
        unit=body.unit,
        amount_cents=body.amount_cents,
        early_amount_cents=body.early_amount_cents,
        early_deadline=body.early_deadline,
    )
    _assert_min_quantity_valid(unit=body.unit, min_quantity=body.min_quantity)
    _assert_deadline_time_valid(body.early_deadline, body.early_deadline_time)
    _check_move_in(
        unit=body.unit,
        move_in_date=body.move_in_date,
        move_in_time=body.move_in_time,
        move_in_end_date=body.move_in_end_date,
        move_in_end_time=body.move_in_end_time,
    )
    _check_one_per_exhibitor(
        unit=body.unit,
        code=body.code,
        label=body.label,
        stall_kind=body.stall_kind,
        one_per_exhibitor=body.one_per_exhibitor,
    )
    await _check_stall_fields(
        show_id=show_id,
        unit=body.unit,
        code=body.code,
        label=body.label,
        stall_kind=body.stall_kind,
        stall_period_id=body.stall_period_id,
        horses_per_tack_stall=body.horses_per_tack_stall,
        db=db,
    )
    scope = await _resolve_scope_classes(
        show_id=show_id, unit=body.unit, class_ids=body.class_ids, db=db
    )
    fee = ShowFee(show_id=show_id, **body.model_dump(exclude={"class_ids"}))
    _apply_scope(fee, scope)
    db.add(fee)
    await db.commit()
    await db.refresh(fee)
    return fee


@router.post("/seed", response_model=list[ShowFeeOut], status_code=201, dependencies=[Depends(require_admin_or_show_admin)])
async def seed_default_fees(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Add any default fee templates that aren't already present on this show."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    await _get_show_or_404(show_id, db)

    existing_result = await db.execute(
        select(ShowFee.code).where(ShowFee.show_id == show_id)
    )
    existing_codes = {code for (code,) in existing_result.all()}

    created: list[ShowFee] = []
    for sort_index, template in enumerate(DEFAULT_FEE_TEMPLATES):
        if template["code"] in existing_codes:
            continue
        fee = ShowFee(
            show_id=show_id,
            code=template["code"],
            label=template["label"],
            unit=template["unit"],
            amount_cents=0,
            sort_order=sort_index,
        )
        db.add(fee)
        created.append(fee)
    await db.commit()
    for fee in created:
        await db.refresh(fee)
    return created


@router.patch("/{fee_id}", response_model=ShowFeeOut, dependencies=[Depends(require_admin_or_show_admin)])
async def update_show_fee(
    show_id: UUID,
    fee_id: UUID,
    body: ShowFeeUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    fee = await db.get(ShowFee, fee_id)
    if not fee or fee.show_id != show_id:
        raise HTTPException(404, "Fee not found")
    updates = body.model_dump(exclude_unset=True)
    # Clearing the deadline clears its hour with it: an hour on no day is
    # meaningless, and the CHECK (migration 190) would refuse the row.
    if "early_deadline" in updates and updates["early_deadline"] is None:
        updates["early_deadline_time"] = None
    _assert_deadline_time_valid(
        updates.get("early_deadline", fee.early_deadline),
        updates.get("early_deadline_time", fee.early_deadline_time),
    )
    _assert_early_rate_valid(
        unit=updates.get("unit", fee.unit),
        amount_cents=updates.get("amount_cents", fee.amount_cents),
        early_amount_cents=updates.get("early_amount_cents", fee.early_amount_cents),
        early_deadline=updates.get("early_deadline", fee.early_deadline),
    )
    _assert_min_quantity_valid(
        unit=updates.get("unit", fee.unit),
        min_quantity=updates.get("min_quantity", fee.min_quantity),
    )
    # A booked quantity has no meaning apart from the unit it was booked under.
    # `build_bill` multiplies rate x quantity and never reads the unit, so
    # flipping camping from per_night to per_show turns "3 nights" into "3
    # spots" and reprices every exhibitor holding one — with nothing on the
    # screen or in the data to say it happened. The price may change freely;
    # what the number counts may not.
    new_unit = updates.get("unit", fee.unit)
    if new_unit != fee.unit:
        reserved = (await _reserved_counts([fee.id], db)).get(fee.id, 0)
        if reserved:
            raise HTTPException(
                409,
                f"{reserved} exhibitor(s) have already reserved this fee as "
                f"\"{fee.unit.replace('_', ' ')}\". Changing the unit would "
                "silently reprice their bookings. Remove this fee and add it "
                "again to start over, or leave the unit as it is.",
            )
    # The period is what a booked stall *is*, the way the unit is what a booked
    # quantity counts: moving a full-show stall that people hold to the
    # pleasure days changes what they bought. Same answer as the unit.
    if (
        "stall_period_id" in updates
        and updates["stall_period_id"] != fee.stall_period_id
        and new_unit == STALL_UNIT
    ):
        reserved = (await _reserved_counts([fee.id], db)).get(fee.id, 0)
        if reserved:
            raise HTTPException(
                409,
                f"{reserved} exhibitor(s) have already booked this stall for its "
                "current period. Moving it would change what they bought. Add a "
                "new stall type for the other period instead.",
            )
    # A fee that stops being charged by what is entered stops being for one
    # association's classes (migration 261).
    if new_unit not in AUTOMATIC_FEE_UNITS:
        updates.setdefault("association_id", None)
    if "association_id" in updates:
        show = await _get_show_or_404(show_id, db)
        _check_association(show, unit=new_unit, association_id=updates["association_id"], current=fee.association_id)
    # The stall facts follow the line (migration 194). A line that stops being
    # priced per stall drops all three, and one that stops selling a tack stall
    # drops its tack minimum -- unless the request itself sent them, which is a
    # contradiction to refuse rather than tidy away.
    if new_unit != STALL_UNIT:
        for key in (*STALL_FIELDS, *MOVE_IN_FIELDS):
            updates.setdefault(key, None)
    # Clearing a day clears its hour, as the early-rate deadline does, and
    # clearing the start clears the end.
    if "move_in_date" in updates and updates["move_in_date"] is None:
        updates["move_in_time"] = None
        updates["move_in_end_date"] = None
    if "move_in_end_date" in updates and updates["move_in_end_date"] is None:
        updates["move_in_end_time"] = None
    _check_move_in(
        unit=new_unit,
        **{key: updates.get(key, getattr(fee, key)) for key in MOVE_IN_FIELDS},
    )
    merged = {key: updates.get(key, getattr(fee, key)) for key in STALL_FIELDS}
    merged_kind = stall_kind_of(
        SimpleNamespace(
            unit=new_unit,
            code=updates.get("code", fee.code),
            label=updates.get("label", fee.label),
            stall_kind=merged["stall_kind"],
        )
    )
    if merged_kind != TACK and "horses_per_tack_stall" not in updates:
        merged["horses_per_tack_stall"] = updates["horses_per_tack_stall"] = None
    # Once per exhibitor goes with the add-on: a line that stops being one stops
    # being priced that way, unless this request said so, which is refused.
    if merged_kind != ADD_ON and "one_per_exhibitor" not in updates and fee.one_per_exhibitor:
        updates["one_per_exhibitor"] = False
    if updates.get("one_per_exhibitor") is None:
        updates.pop("one_per_exhibitor", None)
    _check_one_per_exhibitor(
        unit=new_unit,
        code=updates.get("code", fee.code),
        label=updates.get("label", fee.label),
        stall_kind=merged["stall_kind"],
        one_per_exhibitor=updates.get("one_per_exhibitor", fee.one_per_exhibitor),
    )
    await _check_stall_fields(
        show_id=show_id,
        unit=new_unit,
        code=updates.get("code", fee.code),
        label=updates.get("label", fee.label),
        db=db,
        **merged,
    )
    scope = await _resolve_scope_classes(
        show_id=show_id, unit=new_unit, class_ids=updates.pop("class_ids", None), db=db
    )
    _apply_scope(fee, scope)
    for k, v in updates.items():
        setattr(fee, k, v)
    await db.commit()
    await db.refresh(fee)
    return fee


@router.delete("/{fee_id}", status_code=204, dependencies=[Depends(require_admin_or_show_admin)])
async def delete_show_fee(
    show_id: UUID,
    fee_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    fee = await db.get(ShowFee, fee_id)
    if not fee or fee.show_id != show_id:
        raise HTTPException(404, "Fee not found")
    await db.delete(fee)
    await db.commit()
