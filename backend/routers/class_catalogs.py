"""One association's class list, read whole: what the show bill import's
confirm page picks a class's code from (2026-12-23).

A show's own Class Builder reads the lists through
`GET /shows/{id}/classes/catalog`, which knows which bodies the show runs
under. The confirm page has no show yet, and the breed association it will run
under is one of its own choices, so it reads the list by association. Office
roles only: the lists are the associations' published data, but the page that
needs them is an office page.
"""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import require_admin_or_show_admin
from models import Association
from schemas import ClassCatalogOut, ClassCatalogRowOut
import standard_classes

router = APIRouter(
    prefix="/class-catalogs",
    tags=["Class Catalogs"],
    dependencies=[Depends(require_admin_or_show_admin)],
)


@router.get("/{association_id}", response_model=ClassCatalogOut)
async def get_class_catalog(association_id: UUID, db: AsyncSession = Depends(get_db)):
    association = await db.get(Association, association_id)
    if association is None:
        raise HTTPException(404, "Association not found")
    rows = await standard_classes.list_classes(db, association_id)
    names = standard_classes.show_class_names(rows)
    return ClassCatalogOut(
        association_id=association.id,
        association_code=association.code,
        association_name=association.name,
        association_type=association.association_type,
        # A breed association's codes go onto a show's classes; a club's never do.
        gives_codes=association.association_type == "breed" and any(row.code for row in rows),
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
            )
            for row in rows
        ],
    )
