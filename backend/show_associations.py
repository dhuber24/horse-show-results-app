"""The bodies a show runs under, in one place.

The breed bodies the show is approved by and every club sanctioning it. Three
screens ask this question and they must not answer it differently:

  * **The exhibitor's registration screen** decides whether to prompt for a
    membership (`exhibitor_profile.profile_checklist`).
  * **The horse picker** decides whether to flag a horse's missing papers
    (`horse_eligibility.horse_registration_flags`).
  * **The registration desk** decides which memberships and which registration
    papers the office is asked to inspect (`routers/show_office`).

The horse picker leaves out the bodies that number nothing (WSCA, MNSPHC:
`registration_associations`), whose shows have no papers to be missing.

The first two were built against this list from the start. The desk was not: it
listed every membership on the exhibitor's profile and every registration on the
horse's, so an **Open show with no club sanctioning** put APHA, WSCA and MNSPHC
sign-offs in front of the office and counted them in the outstanding total. A
show cannot ask somebody to produce a card for a body it does not run under, and
a check nobody can ever clear is one staff learn to scroll past -- which spends
the credibility of the checks that do matter.

The breed bodies are the show's own (`breed_associations.show_breeds`), and an
Open show has none, so **an Open show with no clubs returns an empty list**,
and every caller treats that as "nothing to ask about" rather than as "ask
about everything".

**Every one of them is asked for** (`not_held`; the owner, 2026-12-30: "Horses and
Riders both need papers and memberships for ALL breeds/clubs, not just one"). At a
show under APHA and AQHA that NSBA sanctions, a rider is asked for a membership
with each of the three and a horse is flagged without each one's papers, whichever
classes they enter. None stands in for another.
"""
from __future__ import annotations

from typing import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from breed_associations import show_breeds
from membership_terms import numbers_members
from models import Association


async def _bodies(show, db: AsyncSession) -> list[Association]:
    """The breed bodies and every sanctioning club, each once.

    `show` needs its breed associations and `sanctioning` loaded; all are
    `lazy="selectin"` on the model, so an ordinary read of the Show row carries
    them. An Open show has no breed association.
    """
    rows: list[Association] = [breed.association for breed in show_breeds(show)]
    club_ids = [row.association_id for row in (show.sanctioning or [])]
    if club_ids:
        clubs = await db.execute(select(Association).where(Association.id.in_(club_ids)))
        rows.extend(clubs.scalars().all())
    seen: set = set()
    return [row for row in rows if not (row.id in seen or seen.add(row.id))]


async def show_bodies(show, db: AsyncSession) -> list[Association]:
    """The `associations` rows themselves, the breed bodies first: whose class
    lists its Classes tab offers (`standard_classes.lists_for_show`)."""
    return await _bodies(show, db)


async def show_associations(show, db: AsyncSession) -> list[tuple]:
    """`(association_id, code)` for the breed bodies and every sanctioning club."""
    return [(body.id, body.code) for body in await _bodies(show, db)]


def not_held(associations: Iterable[tuple], held: set) -> list[str]:
    """Whose card or number somebody is short of: the code of each of the
    `(association_id, code)` pairs a show asks for that is not among `held`."""
    return [code for association_id, code in associations if association_id not in held]


def asked_of(records: Iterable, association_ids: set) -> list:
    """The `(exhibitor|horse)_registrations` rows this show may ask about.

    `records` is everything on file -- every card the person holds, every body
    the horse is papered with. `association_ids` is what `show_associations`
    returned. An empty set returns nothing at all, which is the Open show with
    no clubs: it has no standing to ask for anybody's card.

    A function rather than a comprehension at each call site because the desk
    asks it twice, of two different tables, and the two must not diverge -- the
    person's card and the horse's papers are the same question about the same
    show.
    """
    return [r for r in records if r.association_id in association_ids]


async def membership_associations(show, db: AsyncSession) -> list[tuple]:
    """The bodies whose membership the show asks exhibitors for: every body it
    runs under, while its Show Rules check memberships
    (`shows.requires_membership_card_check`), and none once the office has
    turned that off -- it is then managed outside GaitDesk. WSCA and MNSPHC
    included, though their members have no number: the membership is asked for."""
    if not getattr(show, "requires_membership_card_check", True):
        return []
    return await show_associations(show, db)


async def registration_associations(show, db: AsyncSession) -> list[tuple]:
    """The bodies whose registration numbers a horse is flagged without: every
    body the show runs under, while its Show Rules check registration papers
    (`shows.requires_registration_papers_check`), and none once it is off.

    Not WSCA or MNSPHC, which give numbers to nobody (`numbers_members`): every
    horse at their shows would be flagged for a number that does not exist."""
    if not getattr(show, "requires_registration_papers_check", True):
        return []
    return [(body.id, body.code) for body in await _bodies(show, db) if numbers_members(body)]
