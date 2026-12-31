"""What a show's organization has set, for its setup steps to mark each field that is
different (the owner, 2026-12-30: "the step by step show setup should highlight each field
that was overridden/different from their defaults").

A show starts with its organization's settings (`company_show_defaults.py`), lists and
rules (`company_show_rules.py`), with the word of its show bill over them, and the office
changes any of them on the setup steps. Nothing records which it changed. Each step
compares what its fields hold, as they are edited, with what this answers
(`frontend/lib/organization-settings.ts`), so there is nothing to accept or dismiss, and a
field set back to the organization's answer is marked no longer.

* **The organization's settings are read as they are now.** One changed after the show was
  made marks the show, which still has the old one.
* **One the organization leaves to each show has nothing to differ from**: a sign-up
  deadline it is asked for every time, show notes it has none of.
* **What the bill said is sent with them** (`bill`), so that a step can say a field is the
  bill's while it still holds what the bill had.
* **The rules are the ones a show made today would start with**: they come of
  `apply_company_rules`, which is what copies them, in this show's own divisions and events.
"""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Iterable, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from company_associations import association_ids_of
from company_list_sources import on_the_show, whose_on_show
from company_show_defaults import BILL_READS, load_defaults, settings_of
from company_show_rules import apply_company_rules, company_lists
from database import get_db
from dependencies import require_admin_or_show_admin
from models import (
    ClassConflictRule,
    CompanyClassConflictRule,
    CompanyHorseRiderLimit,
    CompanyHorseRiderRules,
    Discipline,
    Division,
    HorseRiderLimit,
    HorseRiderRules,
    Show,
    ShowBillImport,
    ShowCompany,
)
from routers.company_show_rules import age_rule_out
from routers.horse_rider_rules import answers_out
from routers.shows import _assert_show_access
from whose import is_unassigned, names_on

router = APIRouter(tags=["Show Rules"])


def rules_for(show_id: UUID, divisions: list[Any], division_of: dict, event_of: dict, **company: Any) -> dict:
    """The organization's rules as this show would have them of a copy made now: the
    Horses & Riders answers, and by its id each division's ages and what an entry in it
    needs. `division_of` and `event_of` are the show's own for each of the organization's
    (`on_the_show`); one that is on no list has no rules to differ from."""
    copies = {
        row.id: SimpleNamespace(id=row.id, association_id=row.association_id, age_min=None, age_max=None)
        for row in division_of.values()
    }
    rows = apply_company_rules(
        show_id=show_id,
        company_divisions=divisions,
        division_map={record_id: copies[row.id] for record_id, row in division_of.items()},
        discipline_map=event_of,
        show_has_rules=False,
        existing_limits=(),
        new_division_ids=copies,
        new_discipline_ids=[row.id for row in event_of.values()],
        rules_too=True,
        **company,
    )

    def made(model: type) -> list[Any]:
        return [row for row in rows if isinstance(row, model)]

    return {
        "horses_riders": answers_out(
            next(iter(made(HorseRiderRules)), None), made(HorseRiderLimit), made(ClassConflictRule)
        ),
        "divisions": {
            str(division.id): {
                "age_min": division.age_min,
                "age_max": division.age_max,
                **age_rule_out(division),
                "requires_relationship_to_owner": bool(division.requires_relationship_to_owner),
                "attestation_text": division.attestation_text,
            }
            for division in copies.values()
        },
    }


def not_listed(rows: Iterable[Any], on_lists: Iterable[Any]) -> list[str]:
    """The show's own divisions or events that the organization's list has not got."""
    listed = {row.id for row in on_lists}
    return [str(row.id) for row in rows if row.id not in listed and not is_unassigned(row.name)]


def said_on_bill(read: Optional[dict], accepted: Optional[dict], clubs: Optional[list]) -> dict[str, Any]:
    """What the bill said of the settings an organization has too, as the show took it:
    `read` is what the reader found, which has nothing where the bill is silent, and
    `accepted` what the show was made with."""
    read, accepted = read or {}, accepted or {}
    said = {
        name: accepted[name]
        for name in (*BILL_READS, "entry_deadline")
        if read.get(name) not in (None, "") and accepted.get(name) not in (None, "")
    }
    if accepted.get("public_notes"):
        said["public_notes"] = accepted["public_notes"]
    # A show made from its bill before 2026-12-30 kept its one breed association otherwise.
    if "breed_associations" in accepted:
        said["association_ids"] = [
            row["association_id"] for row in [*(accepted["breed_associations"] or []), *(clubs or [])]
        ]
    return said


async def _bill(db: AsyncSession, show: Show, divisions: list[Division]) -> Optional[dict]:
    """What the show's bill said, or None for a show set up by hand."""
    made_from = (
        await db.execute(
            select(
                ShowBillImport.extracted["show"].label("read"),
                ShowBillImport.accepted["show"].label("show"),
                ShowBillImport.accepted["clubs"].label("clubs"),
                ShowBillImport.accepted["divisions"].label("divisions"),
            )
            .where(ShowBillImport.show_id == show.id)
            .order_by(ShowBillImport.applied_at.desc().nullslast())
            .limit(1)
        )
    ).one_or_none()
    if made_from is None:
        return None
    names = await names_on(db, show, divisions)
    ages: dict[str, dict] = {}
    for stated in made_from.divisions or []:
        for association_id in {division.association_id for division in divisions}:
            division = names.row(association_id, stated["name"])
            if division is not None:
                ages[str(division.id)] = {"age_min": stated.get("age_min"), "age_max": stated.get("age_max")}
    return {**said_on_bill(made_from.read, made_from.show, made_from.clubs), "division_ages": ages}


@router.get("/shows/{show_id}/organization-settings", dependencies=[Depends(require_admin_or_show_admin)])
async def get_organization_settings(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The show's organization's settings, and what its show bill said over them. Null for
    a show of no organization's, which has nothing to be different from."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    show = await db.get(Show, show_id)
    if show is None:
        raise HTTPException(404, "Show not found")
    company_id = show.company_id
    if company_id is None:
        return None

    async def of_company(model: type, *order: Any) -> list[Any]:
        rows = await db.execute(select(model).where(model.company_id == company_id).order_by(*order))
        return list(rows.scalars().all())

    async def of_show(model: type) -> list[Any]:
        return list((await db.execute(select(model).where(model.show_id == show_id))).scalars().all())

    company = await db.get(ShowCompany, company_id)
    lists = await company_lists(db, company_id)
    own = await of_show(Division), await of_show(Discipline)
    whose = whose_on_show(show, *lists)
    division_of, event_of = [on_the_show(show, records, rows, whose) for records, rows in zip(lists, own)]
    return {
        "organization": company.name,
        "settings": {
            **settings_of(await load_defaults(db, company_id)),
            # Empty where it has not said what shows it puts on.
            "association_ids": [str(i) for i in (await association_ids_of(db, [company_id])).get(company_id, [])],
        },
        **rules_for(
            show_id,
            lists[0],
            division_of,
            event_of,
            company_rules=await db.get(CompanyHorseRiderRules, company_id),
            company_limits=await of_company(CompanyHorseRiderLimit),
            company_conflicts=await of_company(
                CompanyClassConflictRule, CompanyClassConflictRule.sort_order, CompanyClassConflictRule.created_at
            ),
        ),
        # Null where the organization keeps no list, so that no name is off one.
        "not_listed": {
            axis: not_listed(rows, found.values()) if records else None
            for axis, records, rows, found in zip(("divisions", "disciplines"), lists, own, (division_of, event_of))
        },
        "bill": await _bill(db, show, own[0]),
    }
