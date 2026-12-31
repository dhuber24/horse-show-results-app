"""One association's class list, read whole: what the show bill import's
confirm page picks a class's code from (2026-12-23).

A show's own Classes tab reads the lists through
`GET /shows/{id}/classes/catalog`, which knows which bodies the show runs
under. The confirm page has no show yet, and the breed association it will run
under is one of its own choices, so it reads the list by association. Office
roles only: the lists are the associations' published data, but the page that
needs them is an office page.

Also the divisions and events a list names, by the association's code: what an
organization's Divisions & Events page offers to add (2026-12-27,
`association_names.py`).
"""
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from association_names import OFFERED, division_choices, event_choices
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


class NameWithAgesOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    name: str
    age_min: Optional[int] = None
    age_max: Optional[int] = None
    # How a rider's age is counted, where not on January 1.
    age_as_of: Optional[str] = None


class DivisionChoiceOut(NameWithAgesOut):
    splits: list[NameWithAgesOut] = []
    # Its splits by name, for each way its ages divide it, where there are several.
    ways: list[list[str]] = []


class EventChoiceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    name: str
    default_score_type: str
    note: Optional[str] = None


class AssociationNamesOut(BaseModel):
    association_code: str
    source_year: Optional[int] = None
    divisions: list[DivisionChoiceOut]
    events: list[EventChoiceOut]


@router.get("/by-code/{code}/names", response_model=AssociationNamesOut)
async def get_association_names(code: str, db: AsyncSession = Depends(get_db)):
    """The divisions, with the age splits each can take, and the events on one
    association's class list. Both empty where no list has been loaded."""
    if code not in OFFERED:
        raise HTTPException(404, f"GaitDesk has no divisions or events to offer for {code}.")
    # Not `breed_association_id_for`: NSBA and NRHA are clubs.
    association_id = (await db.execute(select(Association.id).where(Association.code == code))).scalar_one_or_none()
    rows = await standard_classes.list_classes(db, association_id) if association_id else []
    return AssociationNamesOut(
        association_code=code,
        source_year=max((row.source_year for row in rows if row.source_year), default=None),
        divisions=[DivisionChoiceOut.model_validate(d) for d in division_choices(code, rows)],
        events=[EventChoiceOut.model_validate(e) for e in event_choices(code, rows)],
    )
