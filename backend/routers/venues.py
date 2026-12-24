from types import SimpleNamespace
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select

from company_venues import kept_by_others, refuse_same_address, same_address
from database import get_db
from dependencies import INTERNAL_API_KEY, require_admin, safe_uuid
from models import Show, Venue
from registry_search import has_word, registry_db, search_words, spellings_on_file
from schemas import VenueCreate, VenueOut, VenueSearchOptions, VenueSearchOut, VenueUpdate

router = APIRouter(prefix="/venues", tags=["Venues"])


@router.get("/", response_model=list[VenueOut])
async def list_venues(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Venue).order_by(Venue.name))
    return result.scalars().all()


def _search_conditions(q: str = "", state: str = "") -> list:
    """What each filter that was set asks of a venue."""
    conditions = [
        has_word(word, Venue.name, Venue.address, Venue.city, Venue.state, Venue.zip) for word in search_words(q)
    ]
    if state.strip():
        conditions.append(func.lower(Venue.state) == state.strip().lower())
    return conditions


@router.get("/search", response_model=VenueSearchOut, dependencies=[Depends(require_admin)])
async def search_venues(
    q: str = Query("", max_length=200),
    state: str = Query("", max_length=100),
    limit: int = Query(50, ge=1, le=1000),
    db: AsyncSession = Depends(registry_db),
):
    """The admin's Venues page. With nothing asked for it is the top of the whole
    list, never all of it. The pickers read `GET /venues/`."""
    conditions = _search_conditions(q, state)
    total = (await db.execute(select(func.count()).select_from(Venue).where(*conditions))).scalar_one()
    found = await db.execute(
        select(Venue).where(*conditions).order_by(func.lower(Venue.name), Venue.id).limit(limit)
    )
    return {"total": total, "venues": found.scalars().all()}


@router.get("/search/options", response_model=VenueSearchOptions, dependencies=[Depends(require_admin)])
async def venue_search_options(db: AsyncSession = Depends(get_db)):
    """The states on file, and how many venues."""
    return {
        "total": (await db.execute(select(func.count()).select_from(Venue))).scalar_one(),
        "states": await spellings_on_file(Venue.state, db),
    }


@router.post("/", response_model=VenueOut, status_code=201)
async def create_venue(
    body: VenueCreate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    if x_user_role not in ("ADMIN", "SHOW_MANAGER"):
        raise HTTPException(403, "Admin or Show Manager access required")
    refusal = await refuse_same_address(db, body)
    if refusal:
        raise HTTPException(409, refusal)
    venue = Venue(**body.model_dump(), created_by_user_id=safe_uuid(x_user_id))
    db.add(venue)
    await db.commit()
    await db.refresh(venue)
    return venue


@router.get("/{venue_id}", response_model=VenueOut)
async def get_venue(venue_id: UUID, db: AsyncSession = Depends(get_db)):
    venue = await db.get(Venue, venue_id)
    if not venue:
        raise HTTPException(404, "Venue not found")
    return venue


@router.patch("/{venue_id}", response_model=VenueOut)
async def update_venue(
    venue_id: UUID,
    body: VenueUpdate,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    venue = await db.get(Venue, venue_id)
    if not venue:
        raise HTTPException(404, "Venue not found")
    if x_user_role == "ADMIN":
        pass
    elif x_user_role == "SHOW_MANAGER" and venue.created_by_user_id == safe_uuid(x_user_id):
        pass
    else:
        raise HTTPException(403, "Not authorized to edit this venue")
    updates = body.model_dump(exclude_unset=True)
    # Moving it to an address another venue has is refused, as creating one there
    # is. The same address typed better is not a move, so it always saves.
    moved = SimpleNamespace(**{k: updates.get(k, getattr(venue, k)) for k in ("address", "city", "state", "zip")})
    if not same_address(venue, moved):
        refusal = await refuse_same_address(db, moved, venue_id)
        if refusal:
            raise HTTPException(409, refusal)
    for k, v in updates.items():
        setattr(venue, k, v)
    await db.commit()
    await db.refresh(venue)
    return venue


@router.delete("/{venue_id}", status_code=204)
async def delete_venue(
    venue_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    if not INTERNAL_API_KEY or x_api_key != INTERNAL_API_KEY:
        raise HTTPException(401, "Unauthorized")
    venue = await db.get(Venue, venue_id)
    if not venue:
        raise HTTPException(404, "Venue not found")
    if x_user_role == "ADMIN":
        pass
    elif x_user_role == "SHOW_MANAGER" and venue.created_by_user_id == safe_uuid(x_user_id):
        pass
    else:
        raise HTTPException(403, "Not authorized to delete this venue")
    if (await db.execute(select(Show.id).where(Show.venue_id == venue_id).limit(1))).first():
        raise HTTPException(409, "A show is held at this venue, so it can't be deleted.")
    # Migration 223: the directory is shared, so deleting a venue would take it
    # off every other company's list too.
    if x_user_role != "ADMIN" and await kept_by_others(db, venue_id, safe_uuid(x_user_id)):
        raise HTTPException(
            409,
            "Another organization has this venue on its list, so it can't be deleted. "
            "You can still remove it from your own list.",
        )
    await db.delete(venue)
    await db.commit()
