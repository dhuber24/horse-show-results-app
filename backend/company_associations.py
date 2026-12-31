"""The breed associations and clubs whose shows an organization puts on
(migration 251, the owner's request, 2026-12-28): its answers to *What type of
Breed/Club shows does your organization put on?*, on My Organizations.

**They decide whose lists GaitDesk offers it, and this is the one place to
ask.** An organization that picks APHA is offered APHA's divisions, events and
classes on its Divisions & Events page, and no other association's
(`company_classes.catalogs_of`). The owner is to build show rules and
points systems for each association, and those are offered by the same answers:

* **What GaitDesk supplies names the association it is for**, and is offered to
  an organization only where that association is one of `associations_of`.
* **What an organization made itself is always its own to use**, whatever it has
  picked, and stays when a pick is taken back.

A pick offers and adds nothing: every name and class is the organizer's to add.
One that picks none is offered nobody's.
"""
from __future__ import annotations

from typing import Iterable
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from models import Association, ShowCompanyAssociation

#: The kinds the question lists. A saddle club is one an exhibitor rides for.
ASKED = ("breed", "club")


async def associations_of(db: AsyncSession, company_id: UUID) -> list[Association]:
    """The ones an organization has picked: breed associations, then clubs, each
    by name."""
    rows = await db.execute(
        select(Association)
        .join(ShowCompanyAssociation, ShowCompanyAssociation.association_id == Association.id)
        .where(ShowCompanyAssociation.company_id == company_id)
        .order_by(Association.association_type, Association.name)
    )
    return list(rows.scalars().all())


async def association_ids_of(db: AsyncSession, company_ids: Iterable[UUID]) -> dict[UUID, list[UUID]]:
    """What each of these organizations' new shows start with on Step 1: every one it
    has picked that is still listed."""
    rows = await db.execute(
        select(ShowCompanyAssociation.company_id, ShowCompanyAssociation.association_id)
        .join(Association, Association.id == ShowCompanyAssociation.association_id)
        .where(ShowCompanyAssociation.company_id.in_(list(company_ids)), Association.is_active.is_(True))
        .order_by(Association.association_type, Association.name)
    )
    out: dict[UUID, list[UUID]] = {}
    for company_id, association_id in rows.all():
        out.setdefault(company_id, []).append(association_id)
    return out


async def set_associations(db: AsyncSession, company_id: UUID, wanted: Iterable[UUID]) -> None:
    """Make these the organization's, and no others. Refuses one the question
    does not list; a retired one it has already may stay. The caller commits."""
    wanted = set(wanted)
    held = {association.id for association in await associations_of(db, company_id)}
    new = wanted - held
    if new:
        listed = await db.execute(
            select(Association.id).where(
                Association.id.in_(new), Association.association_type.in_(ASKED), Association.is_active.is_(True)
            )
        )
        if new - set(listed.scalars().all()):
            raise HTTPException(
                422, "One of those breed associations or clubs is no longer listed. Reload the page and pick again."
            )
        await db.execute(
            insert(ShowCompanyAssociation)
            .values([{"company_id": company_id, "association_id": i} for i in new])
            .on_conflict_do_nothing()
        )
    if held - wanted:
        await db.execute(
            delete(ShowCompanyAssociation).where(
                ShowCompanyAssociation.company_id == company_id,
                ShowCompanyAssociation.association_id.in_(held - wanted),
            )
        )


__all__ = ["ASKED", "association_ids_of", "associations_of", "set_associations"]
