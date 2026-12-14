"""A company's own list of venues: read, add, create, take off (migration 223).

The directory itself is `routers/venues.py`, shared by every company. Anybody
in the company's office may change its list; creating a venue is a show
manager's, as it is in the directory. See `company_venues.py`.
"""
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from company_venues import keep_venue, refuse_same_address, venues_of
from database import get_db
from dependencies import require_admin_or_show_admin
from models import ShowCompanyVenue, Venue
from routers.my_company import _caller, _my_company
from schemas import FullVenueCreate, VenueOut

router = APIRouter(
    prefix="/my-company",
    tags=["My Organizations Venues"],
    dependencies=[Depends(require_admin_or_show_admin)],
)


@router.get("/{company_id}/venues", response_model=list[VenueOut])
async def list_company_venues(
    company_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _my_company(company_id, _caller(x_user_id, x_user_role), db)
    return await venues_of(db, company_id)


@router.post("/{company_id}/venues", response_model=VenueOut, status_code=201)
async def create_company_venue(
    company_id: UUID,
    body: FullVenueCreate,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """A venue the directory does not have: created there, for every company,
    and put on this company's list. Its full address is required, since the
    address is how a venue already there is known."""
    caller = _caller(x_user_id, x_user_role)
    await _my_company(company_id, caller, db)
    if x_user_role != "SHOW_MANAGER":
        raise HTTPException(403, "Only a show manager can create a venue.")
    refusal = await refuse_same_address(db, body)
    if refusal:
        raise HTTPException(409, refusal)
    venue = Venue(**body.model_dump(), created_by_user_id=caller)
    db.add(venue)
    await db.flush()
    await keep_venue(db, company_id, venue.id)
    await db.commit()
    await db.refresh(venue)
    return venue


@router.put("/{company_id}/venues/{venue_id}", response_model=VenueOut)
async def add_company_venue(
    company_id: UUID,
    venue_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _my_company(company_id, _caller(x_user_id, x_user_role), db)
    venue = await db.get(Venue, venue_id)
    if venue is None:
        raise HTTPException(404, "That venue is no longer in GaitDesk.")
    await keep_venue(db, company_id, venue_id)
    await db.commit()
    await db.refresh(venue)
    return venue


@router.delete("/{company_id}/venues/{venue_id}", status_code=204)
async def remove_company_venue(
    company_id: UUID,
    venue_id: UUID,
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Off this company's list only: the venue stays in the directory, and a
    show held there stays held there."""
    await _my_company(company_id, _caller(x_user_id, x_user_role), db)
    await db.execute(
        delete(ShowCompanyVenue).where(
            ShowCompanyVenue.company_id == company_id,
            ShowCompanyVenue.venue_id == venue_id,
        )
    )
    await db.commit()
