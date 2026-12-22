"""The breed association a show runs under, and Open, which is none.

A show points at one `associations` row of type 'breed' (migration 236), in
place of the show types it used to carry. Every type but OPEN was the
association of the same code, so this is the same fact without the text match
between two tables that used to find it. Open is no row at all: nobody holds a
membership with Open, so there is no association for it to be.

What it decides, and where: the cards and papers the desk asks about
(`show_associations`), the judges a per-judge fee counts
(`billing.breed_judge_count`), whose catalog a class code is in
(`ClassAssociation`), the registration numbers in the reports
(`routers/show_reports`), and the judge's-card sheets a show is offered
(`routers/judging`). Every new show starts Open.
"""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from models import Association

#: How the payload and the screens name a show with no breed association.
OPEN_CODE = "OPEN"


def breed_code(show) -> Optional[str]:
    """The show's breed association's code; None at an Open show.

    `show.breed_association` is `lazy="selectin"`, so an ordinary read of the
    row carries it.
    """
    association = getattr(show, "breed_association", None)
    return association.code if association is not None else None


def show_type_code(show) -> str:
    """The code the show type used to answer with: the breed association's, or
    OPEN. Only for the `show_type_code` payload key the release shipping 236
    keeps for pages built before it."""
    return breed_code(show) or OPEN_CODE


async def require_breed(
    db: AsyncSession, association_id: Optional[UUID], *, current: Optional[UUID] = None
) -> Optional[Association]:
    """The breed association a show may be set to run under, or None for Open.

    Refuses an id that is not an association, one that is a club or a saddle
    club (those sanction a show, through `show_sanctioning`; they are not what
    it runs under), and a retired one, unless the show already has it.
    """
    if association_id is None:
        return None
    association = await db.get(Association, association_id)
    if association is None:
        raise HTTPException(422, "That breed association does not exist.")
    if association.association_type != "breed":
        raise HTTPException(
            422,
            f"{association.name} is a club, not a breed association. A club sanctions a "
            "show from its sanctioning step.",
        )
    if not association.is_active and association.id != current:
        raise HTTPException(422, f"{association.name} is retired.")
    return association
