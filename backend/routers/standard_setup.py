"""Read-only lookup endpoints for the show setup picker.

Exposes curated lists of standard ring names, disciplines (overarching riding
styles), and divisions (age/skill brackets). Rows with breed_association_id
NULL are the generic fallback used when no curated list exists for a given breed
association (migration 236, in place of the show type).

The /catalog endpoint is the primary entry point for the matrix setup UI —
it returns disciplines, divisions, and (discipline × division) cells with
their standard classes in a single response.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_
from uuid import UUID
from collections import defaultdict

from database import get_db
from models import (
    StandardRing, StandardDiscipline, StandardDivision, StandardClass,
    Association, standard_discipline_divisions,
)
from schemas import (
    StandardRingOut, StandardDisciplineOut, StandardDivisionOut, StandardClassOut,
    StandardCatalogOut, StandardCatalogDiscipline, StandardCatalogDivision,
    StandardCatalogCell,
)

router = APIRouter(prefix="/standard-setup", tags=["Standard Setup"])


@router.get("/rings", response_model=list[StandardRingOut])
async def list_standard_rings(db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(StandardRing).order_by(StandardRing.sort_order, StandardRing.name)
    )
    return result.scalars().all()


@router.get("/disciplines", response_model=list[StandardDisciplineOut])
async def list_standard_disciplines(
    breed_association_id: UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Return disciplines for the given breed association, plus the generic fallback set."""
    stmt = select(StandardDiscipline)
    if breed_association_id is not None:
        stmt = stmt.where(
            or_(
                StandardDiscipline.breed_association_id == breed_association_id,
                StandardDiscipline.breed_association_id.is_(None),
            )
        )
    stmt = stmt.order_by(StandardDiscipline.sort_order, StandardDiscipline.name)
    result = await db.execute(stmt)
    return result.scalars().all()


@router.get("/divisions", response_model=list[StandardDivisionOut])
async def list_standard_divisions(
    breed_association_id: UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Return divisions for the given breed association, plus the generic fallback set."""
    stmt = select(StandardDivision)
    if breed_association_id is not None:
        stmt = stmt.where(
            or_(
                StandardDivision.breed_association_id == breed_association_id,
                StandardDivision.breed_association_id.is_(None),
            )
        )
    stmt = stmt.order_by(StandardDivision.sort_order, StandardDivision.name)
    result = await db.execute(stmt)
    return result.scalars().all()


class StandardPairOut(BaseModel):
    discipline_name: str
    division_name: str
    score_type: str


@router.get("/pairs", response_model=list[StandardPairOut])
async def list_standard_pairs(
    breed_association_id: UUID | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Return valid (discipline, division) pairs from standard_discipline_divisions.

    Only pairs whose discipline and division both match the requested breed
    association (or are the generic NULL fallback) are returned. The Standard Library
    picker uses this instead of computing a full cartesian product, so
    invalid combos like Walk-Trot Halter never appear.
    """
    sdd = standard_discipline_divisions
    stmt = (
        select(
            StandardDiscipline.name.label("discipline_name"),
            StandardDiscipline.default_score_type.label("score_type"),
            StandardDivision.name.label("division_name"),
            StandardDivision.sort_order.label("division_sort"),
        )
        .join(sdd, StandardDiscipline.id == sdd.c.standard_discipline_id)
        .join(StandardDivision, StandardDivision.id == sdd.c.standard_division_id)
    )
    if breed_association_id is not None:
        stmt = stmt.where(
            or_(
                StandardDiscipline.breed_association_id == breed_association_id,
                StandardDiscipline.breed_association_id.is_(None),
            )
        ).where(
            or_(
                StandardDivision.breed_association_id == breed_association_id,
                StandardDivision.breed_association_id.is_(None),
            )
        )
    stmt = stmt.order_by(
        StandardDiscipline.sort_order,
        StandardDiscipline.name,
        StandardDivision.sort_order,
        StandardDivision.name,
    )
    result = await db.execute(stmt)
    return [
        StandardPairOut(
            discipline_name=row.discipline_name,
            division_name=row.division_name,
            score_type=row.score_type,
        )
        for row in result.all()
    ]


@router.get("/catalog", response_model=StandardCatalogOut)
async def get_standard_catalog(
    breed_association_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Single payload for the Matrix setup UI: disciplines, divisions, and
    (disc × div) cells with their standard classes — scoped to one breed
    association.

    Generic NULL-breed_association_id rows are intentionally excluded;
    per-association seeding is the contract. If an association has no standard
    library yet, the response will be empty and the UI should fall back to "add
    custom" panels.
    """
    association = await db.get(Association, breed_association_id)
    if association is None or association.association_type != "breed":
        raise HTTPException(status_code=404, detail="breed association not found")

    disc_rows = (await db.execute(
        select(StandardDiscipline)
        .where(StandardDiscipline.breed_association_id == breed_association_id)
        .order_by(StandardDiscipline.sort_order, StandardDiscipline.name)
    )).scalars().all()
    div_rows = (await db.execute(
        select(StandardDivision)
        .where(StandardDivision.breed_association_id == breed_association_id)
        .order_by(StandardDivision.sort_order, StandardDivision.name)
    )).scalars().all()
    class_rows = (await db.execute(
        select(StandardClass)
        .where(StandardClass.breed_association_id == breed_association_id)
        .order_by(StandardClass.sort_order, StandardClass.class_name)
    )).scalars().all()

    cells_map: dict[tuple[UUID, UUID], list[StandardClassOut]] = defaultdict(list)
    for c in class_rows:
        cells_map[(c.standard_discipline_id, c.standard_division_id)].append(
            StandardClassOut.model_validate(c)
        )

    return StandardCatalogOut(
        breed_association_id=breed_association_id,
        breed_association_code=association.code,
        disciplines=[
            StandardCatalogDiscipline(
                id=d.id, name=d.name, sort_order=d.sort_order,
                default_score_type=d.default_score_type,
            ) for d in disc_rows
        ],
        divisions=[
            StandardCatalogDivision(id=d.id, name=d.name, sort_order=d.sort_order)
            for d in div_rows
        ],
        cells=[
            StandardCatalogCell(
                standard_discipline_id=disc_id,
                standard_division_id=div_id,
                classes=classes,
            )
            for (disc_id, div_id), classes in cells_map.items()
        ],
    )
