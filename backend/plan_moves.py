"""An organization moving down from GaitDesk Pro (the owner, 2026-12-30: "Once a show is
created with a Pro license, the organization cannot downgrade and keep that show.
Downgrading the license from Pro to Basic would delete the show require them to set up a
new one. Once the show is published and/or in progress, a license cannot be downgraded").

So choosing Basic, or being put on it or on Free by GaitDesk:

- **is refused while a show of theirs is published or in progress**, whatever plan it was
  made on;
- **deletes the drafts that were made on Pro** (`Show.made_on_pro`), once they have been
  named and confirmed. A draft made on Basic stays;
- **leaves a finished show alone**: its results and its bill are records.

A show counts by the plan it would have on the day it starts. During a Pro+ year, or while
GaitDesk is giving them Pro, that is one that starts after it ends: the choice is about
what follows.

**Pro running out on its own keeps no show that hasn't started** (a trial, an upgrade, a
year followed by Basic): "They have to either renew at Pro (or Pro+) or lose the show", and
of the published ones, "lock them". But no date deletes a show. A draft made on Pro, and a
published show whose first day is after Pro's last, are locked
(`show_companies.show_needs_pro`), and listed on My Organizations before and after they are
(`pro_shows`), until the organization is on Pro again. A draft can be deleted instead, by
itself or by choosing Basic; a published one has exhibitors' entries. One that has started
by then runs on.

A testing-only show is GaitDesk's, and is not counted or named.
"""
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from models import Show, ShowCompany, ShowEntry
from show_companies import (
    PRO_PLUS,
    effective_plan,
    effective_plans,
    includes_pro,
    loaded_effective_plan,
    plan_label,
    pro_ended_on,
    pro_ends_on,
    shows_waiting_for_pro,
    utc_today,
)
from show_deletion import load_to_delete

RUNNING = ("PUBLISHED", "ACTIVE")


class MovedShowOut(BaseModel):
    id: UUID
    name: str
    start_date: date
    end_date: date
    status: str = "DRAFT"
    # Exhibitors signed up to it.
    exhibitors: int = 0


class PlanMoveOut(BaseModel):
    """What moving to a plan would do to an organization's shows."""
    # Published or in progress: the move waits for them.
    held_by: list[MovedShowOut] = []
    # Drafts made on Pro, which it deletes.
    deletes: list[MovedShowOut] = []


@dataclass(frozen=True)
class PlanMove:
    held_by: list
    deletes: list


async def on_pro(db: AsyncSession, company_id: UUID | None) -> bool:
    """Whether a show made for this organization now is made on Pro."""
    if company_id is None:
        return False
    return includes_pro((await effective_plans(db, [company_id])).get(company_id, "free"))


def plan_move(company, plan: str, shows: Iterable, today: date) -> PlanMove:
    """`company` needs its subscriptions and grants; `shows` are all of its own."""
    # The plan it is on already is no move, unless it renews Pro+ now.
    if plan == company.plan and not company.renews_pro_plus:
        return PlanMove([], [])

    def on_pro_then(chosen: str, show) -> bool:
        day = max(today, show.start_date)
        return includes_pro(effective_plan(chosen, company.subscriptions, day, grants=company.grants))

    without = [
        s
        for s in sorted(shows, key=lambda s: (s.start_date, s.name))
        if not s.is_testing and not on_pro_then(plan, s)
    ]
    return PlanMove(
        # Only one that would run on Pro as things are. One that renews Pro+ is on it, its
        # renewal unpaid or not.
        held_by=[
            s
            for s in without
            if s.status in RUNNING
            and s.end_date >= today
            and (company.renews_pro_plus or on_pro_then(company.plan, s))
        ],
        deletes=[s for s in without if s.status == "DRAFT" and s.made_on_pro],
    )


async def moving_to(db: AsyncSession, company: ShowCompany, plan: str) -> PlanMove:
    shows = (await db.execute(select(Show).where(Show.company_id == company.id))).scalars().all()
    return plan_move(company, plan, shows, utc_today())


async def _named_out(db: AsyncSession, shows: Iterable) -> list[MovedShowOut]:
    shows = list(shows)
    if not shows:
        return []
    ids = [s.id for s in shows]
    counted = select(ShowEntry.show_id, func.count()).where(ShowEntry.show_id.in_(ids)).group_by(ShowEntry.show_id)
    signed_up = dict((await db.execute(counted)).all())
    return [
        MovedShowOut(
            id=s.id,
            name=s.name,
            start_date=s.start_date,
            end_date=s.end_date,
            status=s.status,
            exhibitors=signed_up.get(s.id, 0),
        )
        for s in shows
    ]


async def plan_move_out(db: AsyncSession, company: ShowCompany, plan: str) -> PlanMoveOut:
    move = await moving_to(db, company, plan)
    return PlanMoveOut(held_by=await _named_out(db, move.held_by), deletes=await _named_out(db, move.deletes))


class ProShowsOut(BaseModel):
    """The shows made on Pro that the organization can't go on with without it."""
    shows: list[MovedShowOut] = []
    # The last day of its Pro, which they are locked after; None once they are.
    locked_after: date | None = None


async def pro_shows(db: AsyncSession, company: ShowCompany) -> ProShowsOut | None:
    """What My Organizations says of the shows Pro's own end locks, before it and after.
    None where there are none, or where Pro is not about to end on its own."""
    today = utc_today()
    ends = pro_ends_on(company, today)
    if ends is None and (company.renews_pro_plus or includes_pro(loaded_effective_plan(company, today))):
        return None
    shows = await shows_waiting_for_pro(db, company.id, ends or pro_ended_on(company, today))
    return ProShowsOut(shows=await _named_out(db, shows), locked_after=ends) if shows else None


def _named(shows: list) -> str:
    names = [s.name for s in shows]
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def refuse_move(name: str, plan: str, move: PlanMove, confirmed: Iterable[UUID]) -> None:
    """Refuses (409) one that has to wait, and one whose deletions are not the ones that
    were confirmed: a show may have been made or published since they were named."""
    label = plan_label(plan)
    if move.held_by:
        one = len(move.held_by) == 1
        raise HTTPException(
            409,
            f"{name} can't move to {label} while {_named(move.held_by)} "
            f"{'is' if one else 'are'} published or in progress. It can once "
            f"{'that show is' if one else 'those shows are'} over.",
        )
    if {s.id for s in move.deletes} != set(confirmed):
        if not move.deletes:
            raise HTTPException(409, "The shows this would delete have changed. Look at them again, then confirm.")
        one = len(move.deletes) == 1
        raise HTTPException(
            409,
            f"Moving to {label} deletes {_named(move.deletes)}, {'a draft show' if one else 'draft shows'} set up "
            f"on GaitDesk Pro. Look at {'it' if one else 'them'} again, then confirm.",
        )


async def move_down(db: AsyncSession, company: ShowCompany, plan: str, confirmed: Iterable[UUID]) -> list[str]:
    """Called before the organization is put on `plan`, in the caller's transaction:
    refuses the move, or deletes the drafts it takes and returns their names."""
    move = await moving_to(db, company, plan)
    refuse_move(company.name, plan, move, confirmed)
    names = [s.name for s in move.deletes]
    for show in move.deletes:
        await db.delete(await load_to_delete(db, show.id))
    return names
