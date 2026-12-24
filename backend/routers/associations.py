from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload
from uuid import UUID, uuid4
from typing import Optional

from association_lists import (
    appended,
    check_ends,
    check_name_free,
    check_rider_status,
    clean_eligibility_name,
    clean_name,
    held_counts,
    in_order,
    move_statements,
    move_target,
    reordered,
)
from class_levels import level_names
from database import get_db
from dependencies import require_admin, require_authenticated
from extraction.certificates import has_reader, reads_now
from membership_cards import KIND_CARD, KIND_MEMBERSHIP, eligibility_name
from membership_terms import numbers_members
from models import Association, AssociationCard
from schemas import (
    AssociationAdminOut,
    AssociationCardOut,
    AssociationCreate,
    AssociationListOrder,
    AssociationListOut,
    AssociationOut,
    AssociationRowCreate,
    AssociationRowOut,
    AssociationRowUpdate,
    AssociationUpdate,
)

router = APIRouter(prefix="/associations", tags=["Associations"])


def _offered(rows, kind: str) -> list[AssociationCardOut]:
    """An association's own list, one kind of it: its membership types, or its
    rider cards. Retired ones are left off."""
    return [AssociationCardOut.model_validate(row) for row in rows if row.is_active and row.kind == kind]


@router.get("/", response_model=list[AssociationListOut], dependencies=[Depends(require_authenticated)])
async def list_associations(
    association_type: Optional[str] = Query(
        None, alias="type", pattern="^(breed|club|saddle_club)$",
        description="Filter to breed registries or club bodies; omit for both.",
    ),
    include_inactive: bool = False,
    db: AsyncSession = Depends(get_db),
):
    """The registry of bodies a horse or person can be affiliated with.

    A show runs under one of its breed associations, or under none, which is
    an Open show (migration 236). Each carries the types of base membership it sells and the rider cards it issues
    (migrations 230, 233), which the membership form offers apart; a retired one
    is left off, though a membership holding it still names it. Each card says
    when it runs out, and the body how its memberships do, which is where the
    form starts each date. `issues_member_numbers` false makes the membership ID
    optional. `eligibility_name` is its own name for the cards (migration 245),
    and `class_levels` the levels its classes ask instead of the membership.
    """
    query = (
        select(Association)
        .options(selectinload(Association.cards))
        .order_by(Association.association_type, Association.name)
    )
    if association_type:
        query = query.where(Association.association_type == association_type)
    if not include_inactive:
        query = query.where(Association.is_active.is_(True))
    return [
        AssociationListOut(
            **AssociationOut.model_validate(row).model_dump(),
            membership_types=_offered(row.cards, KIND_MEMBERSHIP),
            cards=_offered(row.cards, KIND_CARD),
            membership_term=getattr(row, "membership_term", None),
            issues_member_numbers=numbers_members(row),
            eligibility_name=eligibility_name(row),
            class_levels=level_names(row.code),
            reads_certificates=reads_now(row),
        )
        for row in (await db.execute(query)).scalars().all()
    ]


# ── The admin's Breed Associations and Clubs pages (2026-12-22) ──────────────
#
# Every route below answers with the association as the page shows it, so the
# page puts back what was saved. `association_lists` has the rules.


async def _rows(db: AsyncSession, association_ids) -> list[AssociationCard]:
    query = select(AssociationCard).where(AssociationCard.association_id.in_(list(association_ids)))
    return list((await db.execute(query)).scalars().all())


def _admin_view(association: Association, rows, held: dict) -> AssociationAdminOut:
    def out(row):
        return AssociationRowOut(
            id=row.id, name=row.name, kind=row.kind, rider_status=row.rider_status, ends=row.ends,
            is_active=row.is_active, held=held.get(row.id, 0),
        )
    mine = in_order(r for r in rows if r.association_id == association.id)
    return AssociationAdminOut(
        id=association.id,
        code=association.code,
        name=association.name,
        association_type=association.association_type,
        is_active=association.is_active,
        created_at=association.created_at,
        membership_term=association.membership_term,
        issues_member_numbers=numbers_members(association),
        # As given, so the page's box is blank where nobody has named it.
        eligibility_name=association.eligibility_name,
        class_levels=level_names(association.code),
        reads_certificates=bool(association.reads_certificates),
        has_certificate_reader=has_reader(association.code),
        membership_types=[out(r) for r in mine if r.kind == KIND_MEMBERSHIP],
        cards=[out(r) for r in mine if r.kind == KIND_CARD],
    )


async def _view(db: AsyncSession, association: Association) -> AssociationAdminOut:
    rows = await _rows(db, [association.id])
    return _admin_view(association, rows, await held_counts(db, [r.id for r in rows]))


async def _association(db: AsyncSession, association_id: UUID) -> Association:
    association = await db.get(Association, association_id)
    if association is None or association.association_type == "saddle_club":
        raise HTTPException(404, "Association not found")
    return association


async def _row(db: AsyncSession, association: Association, row_id: UUID) -> tuple[AssociationCard, list]:
    rows = await _rows(db, [association.id])
    row = next((r for r in rows if r.id == row_id), None)
    if row is None:
        raise HTTPException(404, f"{association.code} lists no such row")
    return row, rows


@router.get("/admin", response_model=list[AssociationAdminOut], dependencies=[Depends(require_admin)])
async def list_associations_for_admin(
    association_type: str = Query(..., alias="type", pattern="^(breed|club)$"),
    db: AsyncSession = Depends(get_db),
):
    """Every breed registry, or every club body, offered or not, with its
    whole list and how many riders hold each row. Saddle clubs are the show
    offices' (193), not here."""
    query = (
        select(Association)
        .where(Association.association_type == association_type)
        .order_by(Association.code)
    )
    associations = list((await db.execute(query)).scalars().all())
    rows = await _rows(db, [a.id for a in associations])
    held = await held_counts(db, [r.id for r in rows])
    return [_admin_view(a, rows, held) for a in associations]


@router.post("/", response_model=AssociationAdminOut, status_code=201, dependencies=[Depends(require_admin)])
async def create_association(body: AssociationCreate, db: AsyncSession = Depends(get_db)):
    code = body.code.strip().upper()
    existing = await db.execute(select(Association).where(func.lower(Association.code) == code.lower()))
    if existing.scalar_one_or_none():
        raise HTTPException(409, "An association with that code already exists")
    row = Association(
        code=code,
        name=" ".join(body.name.split()),
        association_type=body.association_type,
        is_active=body.is_active,
        issues_member_numbers=True,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _admin_view(row, [], {})


@router.patch("/{association_id}", response_model=AssociationAdminOut, dependencies=[Depends(require_admin)])
async def update_association(
    association_id: UUID,
    body: AssociationUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Its name, whether it is offered, how its memberships run (null: it
    does not say), whether it numbers its members, its own name for what its
    riders hold (blank or null: Rider Card), and whether its certificates are
    read, which takes a reader built for it."""
    row = await db.get(Association, association_id)
    if not row:
        raise HTTPException(404, "Association not found")
    if body.reads_certificates and not has_reader(row.code):
        raise HTTPException(409, f"No reader for {row.code} certificates yet.")
    changes = body.model_dump(exclude_unset=True)
    if "eligibility_name" in changes:
        row.eligibility_name = clean_eligibility_name(changes.pop("eligibility_name"))
    for key, value in changes.items():
        if value is None and key != "membership_term":
            continue  # never null: left as it is
        setattr(row, key, " ".join(value.split()) if key == "name" else value)
    await db.commit()
    await db.refresh(row)
    return await _view(db, row)


@router.post(
    "/{association_id}/list", response_model=AssociationAdminOut, status_code=201,
    dependencies=[Depends(require_admin)],
)
async def add_list_row(association_id: UUID, body: AssociationRowCreate, db: AsyncSession = Depends(get_db)):
    """A type of base membership or a rider card, last of its kind. Only a
    card has a rider status."""
    association = await _association(db, association_id)
    rows = await _rows(db, [association.id])
    name = clean_name(body.name)
    check_name_free(rows, name, body.kind, association)
    new = AssociationCard(
        id=uuid4(), association_id=association.id, name=name, kind=body.kind,
        rider_status=check_rider_status(body.kind, body.rider_status), ends=check_ends(body.kind, body.ends),
        sort_order=0, is_active=True,
    )
    appended(rows, new)
    db.add(new)
    await db.commit()
    return await _view(db, association)


@router.patch(
    "/{association_id}/list/{row_id}", response_model=AssociationAdminOut,
    dependencies=[Depends(require_admin)],
)
async def update_list_row(
    association_id: UUID, row_id: UUID, body: AssociationRowUpdate, db: AsyncSession = Depends(get_db),
):
    """Its name, and a card's rider status and end. Its kind stays."""
    association = await _association(db, association_id)
    row, rows = await _row(db, association, row_id)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("name") is not None:
        name = clean_name(changes["name"])
        check_name_free(rows, name, row.kind, association, other_than=row.id)
        row.name = name
    if "rider_status" in changes:
        row.rider_status = check_rider_status(row.kind, changes["rider_status"])
    if "ends" in changes:
        row.ends = check_ends(row.kind, changes["ends"])
    await db.commit()
    return await _view(db, association)


@router.put(
    "/{association_id}/list/order", response_model=AssociationAdminOut,
    dependencies=[Depends(require_admin)],
)
async def order_list(association_id: UUID, body: AssociationListOrder, db: AsyncSession = Depends(get_db)):
    """One kind's rows in the order the admin dragged them to."""
    association = await _association(db, association_id)
    reordered(await _rows(db, [association.id]), body.kind, body.row_ids)
    await db.commit()
    return await _view(db, association)


@router.delete(
    "/{association_id}/list/{row_id}", response_model=AssociationAdminOut,
    dependencies=[Depends(require_admin)],
)
async def remove_list_row(
    association_id: UUID,
    row_id: UUID,
    move_to: Optional[str] = Query(None, description="Another row of the same kind, or 'none'."),
    db: AsyncSession = Depends(get_db),
):
    """Removes a row. Riders holding it move first, to `move_to`, which must
    be given when anyone does."""
    association = await _association(db, association_id)
    row, rows = await _row(db, association, row_id)
    held = (await held_counts(db, [row.id])).get(row.id, 0)
    moving, target = move_target(rows, row, move_to, held, association)
    if moving:
        for statement in move_statements(row, target):
            await db.execute(statement)
    await db.delete(row)
    await db.commit()
    return await _view(db, association)
