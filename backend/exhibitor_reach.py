"""Whose details a show office may see: at each show, the people who are at that show.

The owner's rule, 2026-12-13, and section 5 of the Terms: **an exhibitor registers
for a published show before its office sees their information, and only at that show.**
Registering for one of an organization's shows opens nothing at its others. Anybody
can sign up as a Show Secretary or Manager, be approved at once and set up a show, so
nothing an office does on its own may open somebody's phone, home address, emergency
contact or guardian. Only the exhibitor's own registration does, and they can only
make one while the show is published or under way, through the last day its office
takes sign-ups (`show_registration.save_signup`, the one writer of
`show_entries.registered_at`).

It replaced verified organizations (migration 180), where GaitDesk vouched for a
company and its office could then add, and so read, anybody. It holds for every
organization alike; only a GaitDesk admin reaches everybody.

So at a show an office reaches:

- people who registered themselves for that show, cancelled since or not -- their
  bill and their refund are still the office's; and
- people with no account whom its office typed in: anybody on that show's roster or
  in its classes. **A typed-in record stays at the show it was typed in at.** The same
  organization's other shows don't see it, as they don't see who registered here;

and their horses. Two things follow, and both ask here:

- **Who it may bring to a show.** Every door that puts somebody on a roster asks
  first, and `tests/test_exhibitor_reach.py` fails on one that doesn't. An account is
  never brought: it is there already, because it registered, or it isn't coming in
  this way.
- **What it reads about somebody already there** (`hidden_at_show`). An account put
  on a roster by the office, from before this rule or by an admin, keeps its place,
  number, classes and bill, and its details read as hidden until that person
  registers. `ShowExhibitorView(hidden=True)` is how every office screen, report
  and export gets that answer.

**Only GaitDesk merges records** (the owner's call, 2026-12-14). With nobody carried
between shows, a walk-up at two of an organization's shows is two records, and so is a
walk-up who later registers with an account. Joining them would look past a show's own
people, and folding somebody's account into a typed-in record would put them on its
roster, so no office is offered a match or may merge one, here or at the desk
(`exhibitor_merge.py`).

**At a show** what counts is that show, whoever is asking. **Away from a show** (a
person's horse list, a horse's documents) it is the caller: every show they work, each
of which they could open.

A judge is not an exhibitor: the judge registry is every office's to read, details
and all, as the Trainer Registry is everybody's (`routers/judges.py`).
"""
from typing import Iterable
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select, union
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies import safe_uuid
from models import (
    Class,
    Entry,
    Exhibitor,
    ExhibitorHorse,
    Horse,
    ShowCompanyMember,
    ShowEntry,
    ShowRegistrationHorse,
    ShowRegistrationProfile,
)
from show_access import SHOW_OFFICE_TABLES, worked_show_ids

NOT_REGISTERED_CODE = "EXHIBITOR_NOT_REGISTERED"


def not_registered() -> HTTPException:
    return HTTPException(
        403,
        {
            "code": NOT_REGISTERED_CODE,
            "message": (
                "They haven't registered for this show, so your office can't add them or see their "
                "details. Ask them to register for it online, or type them in."
            ),
        },
    )


def horse_not_registered() -> HTTPException:
    return HTTPException(
        403,
        {
            "code": NOT_REGISTERED_CODE,
            "message": (
                "Nobody registered for this show has that horse on their profile, so your office "
                "can't enter it. Ask the exhibitor to add it to their registration, or type it in "
                "as a new horse."
            ),
        },
    )


def details_hidden() -> HTTPException:
    """Reading or changing the details of somebody already at this show."""
    return HTTPException(
        403,
        {
            "code": NOT_REGISTERED_CODE,
            "message": (
                "Their details are hidden until they register for this show themselves."
            ),
        },
    )


def reaches_everybody(role: str) -> bool:
    """A GaitDesk admin. No organization does, whatever plan it is on."""
    return role == "ADMIN"


def _registered(shows: list[UUID]):
    """A SELECT of who registered themselves for any of these shows."""
    return select(ShowEntry.exhibitor_id.label("id")).where(
        ShowEntry.show_id.in_(shows), ShowEntry.registered_at.is_not(None)
    )


def _at(shows: list[UUID]):
    """A SELECT of everybody on these shows' rosters or entered in their classes."""
    here = union(
        select(ShowEntry.exhibitor_id.label("id")).where(ShowEntry.show_id.in_(shows)),
        select(Entry.exhibitor_id.label("id"))
        .join(Class, Class.id == Entry.class_id)
        .where(Class.show_id.in_(shows)),
    ).subquery()
    return select(here.c.id)


def _people(shows: list[UUID]):
    """A SELECT of the exhibitors within reach at these shows."""
    within = union(
        _registered(shows),
        # No account: typed in here, or left behind by somebody who closed theirs.
        select(Exhibitor.id.label("id")).where(Exhibitor.user_id.is_(None), Exhibitor.id.in_(_at(shows))),
    ).subquery()
    return select(within.c.id)


def _horses(shows: list[UUID], *, documents: bool = False):
    """A SELECT of those people's horses: on their profiles, and the ones they
    registered or entered at these shows, which they may have taken off it since.

    `documents` is for reading a horse's paperwork, and is narrower. Anybody can
    link a horse nobody owns to their own profile
    (`people.link_existing_horse_to_self`), so that link says nothing about whether
    its Coggins is theirs to read. A link to a horse with an owner took the owner's
    consent, so it counts either way.
    """
    # One copy, shared by the five places below: the desk asks this for every entry.
    people = select(_people(shows).cte("within_reach").c.id)
    used = union(
        select(ExhibitorHorse.horse_id.label("id")).where(ExhibitorHorse.exhibitor_id.in_(people)),
        select(ShowRegistrationHorse.horse_id.label("id"))
        .join(ShowRegistrationProfile, ShowRegistrationProfile.id == ShowRegistrationHorse.registration_id)
        .where(
            ShowRegistrationProfile.show_id.in_(shows),
            ShowRegistrationProfile.exhibitor_id.in_(people),
        ),
        select(Entry.horse_id.label("id"))
        .join(Class, Class.id == Entry.class_id)
        .where(Class.show_id.in_(shows), Entry.exhibitor_id.in_(people)),
    ).subquery()
    theirs = select(used.c.id)
    if documents:
        theirs = theirs.join(Horse, Horse.id == used.c.id).where(Horse.owner_exhibitor_id.is_not(None))
    within = union(
        select(Horse.id.label("id")).where(
            or_(Horse.owner_exhibitor_id.in_(people), Horse.created_by_exhibitor_id.in_(people))
        ),
        theirs,
    ).subquery()
    return select(within.c.id)


# ── At a show ──────────────────────────────────────────────────────────────


def people_at_show(show_id: UUID):
    """A SELECT of everybody on this show's roster or in its classes, hidden or not:
    whom its desk has in front of it, and so whom a typed name may find."""
    return _at([show_id])


async def hidden_at_show(db: AsyncSession, show_id: UUID, role: str) -> frozenset[UUID]:
    """Who at this show the office may not read: an account that never registered for
    it. Their name, number, classes and bill are the show's own record and stay;
    their details are not, even where they registered for the organization's other
    shows."""
    if reaches_everybody(role):
        return frozenset()
    rows = await db.execute(
        select(Exhibitor.id).where(
            Exhibitor.id.in_(_at([show_id])),
            Exhibitor.user_id.is_not(None),
            Exhibitor.id.not_in(_registered([show_id])),
        )
    )
    return frozenset(rows.scalars().all())


async def assert_details_shared(db: AsyncSession, show_id: UUID, exhibitor_id: UUID, role: str) -> None:
    if exhibitor_id in await hidden_at_show(db, show_id, role):
        raise details_hidden()


async def _among(db: AsyncSession, exhibitor_ids: set[UUID], people) -> set[UUID]:
    """Which of these people that SELECT holds."""
    rows = await db.execute(
        select(Exhibitor.id).where(Exhibitor.id.in_(exhibitor_ids), Exhibitor.id.in_(people))
    )
    return set(rows.scalars().all())


async def exhibitors_out_of_reach(
    db: AsyncSession, show_id: UUID, exhibitor_ids: Iterable[UUID], role: str
) -> set[UUID]:
    """Which of these people this show's office may not read."""
    wanted = set(exhibitor_ids)
    if not wanted or reaches_everybody(role):
        return set()
    return wanted - await _among(db, wanted, _people([show_id]))


async def assert_may_bring_exhibitors(
    db: AsyncSession, show_id: UUID, exhibitor_ids: Iterable[UUID], role: str
) -> None:
    """For a door that puts people on this show's roster. Somebody already on it is
    nobody new, whoever put them there, so a page of back numbers still saves."""
    outside = await exhibitors_out_of_reach(db, show_id, exhibitor_ids, role)
    if outside and outside - await _among(db, outside, people_at_show(show_id)):
        raise not_registered()


async def assert_may_reach_horse(db: AsyncSession, show_id: UUID, horse_id: UUID, role: str) -> None:
    """A horse brought to this show has to be one of somebody's the office may reach,
    so that a typed-in name cannot be used to reach any horse."""
    if reaches_everybody(role):
        return
    within = await db.scalar(
        select(Horse.id).where(Horse.id == horse_id, Horse.id.in_(_horses([show_id])))
    )
    if within is None:
        raise horse_not_registered()


async def assert_may_enter(
    db: AsyncSession, show_id: UUID, exhibitor_id: UUID, horse_id: UUID, role: str
) -> None:
    """The office entering somebody on a horse."""
    if await exhibitors_out_of_reach(db, show_id, [exhibitor_id], role):
        raise not_registered()
    await assert_may_reach_horse(db, show_id, horse_id, role)


# ── Away from a show: the caller ────────────────────────────────────────────


async def _worked_shows(db: AsyncSession, caller: UUID, role: str) -> list[UUID]:
    return list((await db.execute(worked_show_ids(caller, role))).scalars().all())


async def caller_may_reach_exhibitor(db: AsyncSession, user_id: str, role: str, exhibitor_id: UUID) -> bool:
    if reaches_everybody(role):
        return True
    if role not in SHOW_OFFICE_TABLES:
        return False
    shows = await _worked_shows(db, safe_uuid(user_id), role)
    return bool(await _among(db, {exhibitor_id}, _people(shows)))


async def caller_may_read_horse_documents(db: AsyncSession, user_id: str, role: str, horse_id: UUID) -> bool:
    if reaches_everybody(role):
        return True
    if role not in SHOW_OFFICE_TABLES:
        return False
    shows = await _worked_shows(db, safe_uuid(user_id), role)
    within = await db.scalar(
        select(Horse.id).where(Horse.id == horse_id, Horse.id.in_(_horses(shows, documents=True)))
    )
    return within is not None


async def colleagues_of(db: AsyncSession, user_id: str) -> list[UUID]:
    """Everybody in the caller's companies, the caller among them."""
    caller = safe_uuid(user_id)
    theirs = select(ShowCompanyMember.company_id).where(ShowCompanyMember.user_id == caller)
    rows = await db.execute(
        select(ShowCompanyMember.user_id).where(ShowCompanyMember.company_id.in_(theirs))
    )
    return [caller, *rows.scalars().all()]
