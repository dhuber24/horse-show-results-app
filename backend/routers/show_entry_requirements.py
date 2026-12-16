"""A show's Entry Requirements, the tab of its Show Rules step (migration 225):
what an entry in each division needs, and the membership and
registration-papers checks. Starts as the organization's copy
(`company_show_rules.py`); this edits the show's own.

What each requirement does at entry time is `division_requirements.py`'s: it
flags, never refuses ("fill in, don't gate"). The one that refuses is a
division's ages, counted as `age_as_of` says -- `division_ages.py`.

Also the names on the show's organization's own division and event lists,
which the show's Divisions & Events step offers to add (`organization-lists`)."""
from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from company_show_rules import company_lists
from database import get_db
from dependencies import require_admin_or_show_admin
from division_names import division_label
from horse_rider_rules import UNASSIGNED
from models import Division, Show
from routers.company_show_rules import MAX_LIST, DivisionRequirementsIn, age_rule_out, set_age_rule
from routers.shows import _assert_show_access

router = APIRouter(tags=["Show Rules"])


class ShowEntryRequirementsIn(BaseModel):
    requires_membership_card_check: bool = True
    requires_registration_papers_check: bool = True
    # Every division whose requirements change; one not named keeps its own.
    divisions: list[DivisionRequirementsIn] = Field(default_factory=list, max_length=MAX_LIST)


async def _out(db: AsyncSession, show_id: UUID) -> dict:
    show = await db.get(Show, show_id, populate_existing=True)
    if show is None:
        raise HTTPException(404, "Show not found")
    divisions = (
        await db.execute(
            select(Division)
            .where(Division.show_id == show_id, Division.name != UNASSIGNED)
            .order_by(Division.sort_order.nullslast(), Division.name)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    return {
        # The show's year is the one its age dates are read in (`division_ages`).
        "show_start_date": show.start_date.isoformat() if show.start_date else None,
        "requires_membership_card_check": bool(show.requires_membership_card_check),
        "requires_registration_papers_check": bool(show.requires_registration_papers_check),
        "divisions": [
            {
                "id": str(d.id),
                "name": d.name,
                "label": division_label(d.name, d.age_min, d.age_max),
                "age_min": d.age_min,
                "age_max": d.age_max,
                **age_rule_out(d),
                "requires_relationship_to_owner": bool(d.requires_relationship_to_owner),
                "attestation_text": d.attestation_text,
                "required_card": d.required_card,
            }
            for d in divisions
        ],
    }


@router.get("/shows/{show_id}/entry-requirements", dependencies=[Depends(require_admin_or_show_admin)])
async def get_entry_requirements(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    return await _out(db, show_id)


@router.put("/shows/{show_id}/entry-requirements", dependencies=[Depends(require_admin_or_show_admin)])
async def put_entry_requirements(
    show_id: UUID,
    body: ShowEntryRequirementsIn,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Set what an entry in each of the show's divisions needs. Applies to
    entries made from now on; one already made keeps the flags it was given."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if show is None:
        raise HTTPException(404, "Show not found")
    by_id = {
        d.id: d
        for d in (await db.execute(select(Division).where(Division.show_id == show_id))).scalars().all()
    }
    for item in body.divisions:
        division = by_id.get(item.id)
        if division is None:
            raise HTTPException(
                422, {"code": "UNKNOWN_ROW", "message": "That division is not on this show. Reload the page."}
            )
        set_age_rule(division, item)
        division.requires_relationship_to_owner = item.requires_relationship_to_owner
        division.attestation_text = item.attestation_text
        division.required_card = item.required_card
    show.requires_membership_card_check = body.requires_membership_card_check
    show.requires_registration_papers_check = body.requires_registration_papers_check
    await db.commit()
    return await _out(db, show_id)


@router.get("/shows/{show_id}/organization-lists", dependencies=[Depends(require_admin_or_show_admin)])
async def get_organization_lists(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The names on the show's organization's own division and event lists, in
    the organization's order, for the show's Divisions & Events step to offer.
    GaitDesk offers no ready-made names (2026-12-15): these are the
    organization's, set on its Divisions & Events page. Empty for a show with
    no organization.

    Names only. A division added from them picks up the organization's ages and
    rules by its name, as any division added there does (`adopt_for_show_id`)."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if show is None:
        raise HTTPException(404, "Show not found")
    if show.company_id is None:
        return {"divisions": [], "disciplines": []}
    divisions, disciplines = await company_lists(db, show.company_id)
    return {
        "divisions": [d.name for d in divisions],
        "disciplines": [d.name for d in disciplines],
    }
