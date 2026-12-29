"""A company's own list of venues (migration 223).

`venues` is one directory every company shares. A company picks the ones it
uses onto a list of its own, which is what its Venues page shows and what its
show setup offers first. A venue gets on the list by being picked there, by the
company creating it, or by a show of the company's being held at it.

The list is only a list: it says nothing about who may edit a venue, and no
show reads it, so taking one off changes no show.
"""
from __future__ import annotations

import re
from typing import Optional
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from models import ShowCompanyMember, ShowCompanyVenue, Venue


async def keep_venue(db: AsyncSession, company_id: Optional[UUID], venue_id: Optional[UUID]) -> None:
    """Put a venue on a company's list, if it is not there. Does not commit."""
    if company_id is None or venue_id is None:
        return
    await db.execute(
        insert(ShowCompanyVenue)
        .values(company_id=company_id, venue_id=venue_id)
        .on_conflict_do_nothing()
    )


async def venues_of(db: AsyncSession, company_id: UUID) -> list[Venue]:
    rows = await db.execute(
        select(Venue)
        .join(ShowCompanyVenue, ShowCompanyVenue.venue_id == Venue.id)
        .where(ShowCompanyVenue.company_id == company_id)
        .order_by(func.lower(Venue.name), Venue.id)
    )
    return list(rows.scalars().all())


async def venue_ids_of(db: AsyncSession, company_ids: list[UUID]) -> dict[UUID, list[UUID]]:
    """The ids on several companies' lists, by company id."""
    lists: dict[UUID, list[UUID]] = {}
    if company_ids:
        rows = await db.execute(
            select(ShowCompanyVenue.company_id, ShowCompanyVenue.venue_id).where(
                ShowCompanyVenue.company_id.in_(company_ids)
            )
        )
        for company_id, venue_id in rows:
            lists.setdefault(company_id, []).append(venue_id)
    return lists


# The ways one street address gets typed: "1015 West Airline Highway" is
# "1015 W Airline Hwy", and "Saint Paul" is "St. Paul".
_SHORT = {
    "north": "n", "south": "s", "east": "e", "west": "w",
    "northeast": "ne", "northwest": "nw", "southeast": "se", "southwest": "sw",
    "street": "st", "saint": "st", "avenue": "ave", "av": "ave", "road": "rd",
    "highway": "hwy", "boulevard": "blvd", "drive": "dr", "lane": "ln", "court": "ct",
    "place": "pl", "parkway": "pkwy", "circle": "cir", "trail": "trl", "county": "co",
    "fort": "ft", "mount": "mt",
}


def _key(value: Optional[str]) -> str:
    words = re.sub(r"[^a-z0-9]+", " ", re.sub(r"[.'’]", "", (value or "").lower())).split()
    return " ".join(_SHORT.get(word, word) for word in words)


def same_address(a, b) -> bool:
    """Whether two venues are at one address: the same street, in the same ZIP
    or the same city and state. An address with no street, or nothing to say
    which town it is in, matches none."""
    if not _key(a.address) or _key(a.address) != _key(b.address):
        return False
    zips = [_key(v.zip)[:5] for v in (a, b)]
    if zips[0] and zips[0] == zips[1]:
        return True
    if not _key(a.city) or _key(a.city) != _key(b.city):
        return False
    states = {_key(v.state) for v in (a, b)} - {""}
    return len(states) < 2


async def refuse_same_address(db: AsyncSession, new, venue_id: Optional[UUID] = None) -> Optional[str]:
    """Why a venue can't be created at this address, or `venue_id` moved to it,
    or None: the directory has another one there already (the owner's call,
    2026-12-14). It names that one, which is the venue to select. The name does
    not come into it -- many towns have a County Fairgrounds, and one place goes
    by two names."""
    directory = (await db.execute(select(Venue).where(Venue.address.is_not(None)))).scalars().all()
    already = next((v for v in directory if v.id != venue_id and same_address(new, v)), None)
    if already is None:
        return None
    where = ", ".join(part.strip() for part in (already.address, already.city) if (part or "").strip())
    return (
        f"This address is already in GaitDesk as “{already.name.strip()}” ({where}). "
        "Please select that venue instead."
    )


async def kept_by_others(db: AsyncSession, venue_id: UUID, user_id: UUID) -> bool:
    """Whether a company this person is not in has the venue on its list."""
    mine = select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == user_id)
    found = await db.execute(
        select(ShowCompanyVenue.company_id)
        .where(ShowCompanyVenue.venue_id == venue_id, ShowCompanyVenue.company_id.not_in(mine))
        .limit(1)
    )
    return found.first() is not None
