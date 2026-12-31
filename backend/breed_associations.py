"""The breed associations a show runs under, and Open, which is none.

**A show has as many as its office picks on Step 1** (migration 256, the owner's
request, 2026-12-29): an APHA and AQHA show is one show under both. They are rows of
`show_breed_associations`, in the order they came to the show, each with the number
and region that association gave it. Open is no row at all: nobody holds a
membership with Open, so there is no association for it to be. The clubs that
sanction a show are another question, and `show_clubs`'.

**Ask `show_breeds`, never `show.breed_association` by itself.** That column
(migration 236) still holds the first one, for pages and code from before there
could be two.

What they decide, and where: the cards and papers the desk asks about
(`show_associations`), whose the show's divisions, events and classes can be
(`whose`) and which ones it starts with (`company_list_sources`), and with that the
judges a per-judge fee counts, the code a class carries and the numbers the reports
print, and the judge's-card sheets a show is offered (`routers/judging`). A new show
starts with its organization's answers on My Organizations, which the office can
change for the show.
"""
from __future__ import annotations

from typing import Iterable, NamedTuple, Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import Association, ShowBreedAssociation

#: How the payload and the screens name a show with no breed association.
OPEN_CODE = "OPEN"


class ShowBreed(NamedTuple):
    """One of the breed associations a show runs under."""
    association: Association
    #: The number and the region or zone it gave the show, as it writes them.
    show_number: Optional[str]
    region: Optional[str]


def show_breeds(show) -> list[ShowBreed]:
    """The show's breed associations, in the order they came to it; none at an
    Open show.

    `show.breed_associations` is `lazy="selectin"`, so an ordinary read of the
    row carries it. The first is also on the show's own row, and that is
    believed where the two differ: only the release before migration 256 writes
    one and not the other.
    """
    first = getattr(show, "breed_association", None)
    if first is None:
        return []
    rows = list(getattr(show, "breed_associations", None) or [])
    if not rows or rows[0].association_id != first.id:
        rows = [None]
    return [
        ShowBreed(first, getattr(show, "show_number", None), getattr(show, "region", None)),
        *(ShowBreed(row.association, row.show_number, row.region) for row in rows[1:]),
    ]


def breed_codes(show) -> list[str]:
    """The codes of the show's breed associations, in order."""
    return [breed.association.code for breed in show_breeds(show)]


def breed_ids(show) -> list[UUID]:
    return [breed.association.id for breed in show_breeds(show)]


def breeds_out(show) -> list[dict]:
    """The show's breed associations as its payloads carry them."""
    return [
        {
            "association_id": breed.association.id,
            "code": breed.association.code,
            "name": breed.association.name,
            "show_number": breed.show_number,
            "region": breed.region,
        }
        for breed in show_breeds(show)
    ]


def breed_code(show) -> Optional[str]:
    """The first one's code, for the payload keys from before a show could have
    several (`breed_association_code`); None at an Open show."""
    return next(iter(breed_codes(show)), None)


def show_type_code(show) -> str:
    """The code the show type used to answer with: the breed association's, or
    OPEN. Only for the `show_type_code` payload key the release shipping 236
    keeps for pages built before it."""
    return breed_code(show) or OPEN_CODE


async def require_breeds(
    db: AsyncSession, association_ids: Iterable[UUID], *, current: Iterable[UUID] = ()
) -> list[Association]:
    """These breed associations, each once, for a show to run under.

    Refuses an id that is not an association, one that is a club or a saddle
    club (those sanction a show, `show_clubs`; they are not what it runs under),
    and a retired one, unless the show already has it.
    """
    wanted = list(dict.fromkeys(association_ids))
    if not wanted:
        return []
    found = {
        association.id: association
        for association in (await db.execute(select(Association).where(Association.id.in_(wanted)))).scalars()
    }
    for association_id in wanted:
        association = found.get(association_id)
        if association is None:
            raise HTTPException(422, "That breed association does not exist.")
        if association.association_type != "breed":
            raise HTTPException(422, f"{association.name} is a club, not a breed association. Pick it under Clubs.")
        if not association.is_active and association.id not in set(current):
            raise HTTPException(422, f"{association.name} is retired.")
    return [found[i] for i in wanted]


async def breeds_asked_for(db: AsyncSession, rows: Iterable, *, current: Iterable[UUID] = ()) -> list[ShowBreed]:
    """What `set_breeds` takes, from the rows a payload gives (`ShowBreedIn`)."""
    given = {row.association_id: row for row in rows}
    return [
        ShowBreed(association, given[association.id].show_number, given[association.id].region)
        for association in await require_breeds(db, given, current=current)
    ]


def set_breeds(show, breeds: Iterable[ShowBreed]) -> None:
    """Make these the breed associations the show runs under, and no others.

    One the show has keeps its place and those new to it go after, whatever order
    they are given in: the first is whose divisions have the plain names on a show
    that ran under it alone (`company_list_sources.named_on_show`). Nothing else on
    the show moves: its classes, their codes and its lists stay as they are.

    The first is written on the show's own row as well. With none, the show keeps
    the number and region it has. The caller flushes.
    """
    held = {breed_id: place for place, breed_id in enumerate(breed_ids(show))}
    ordered = sorted(breeds, key=lambda b: held.get(b.association.id, len(held)))
    rows = {row.association_id: row for row in show.breed_associations or []}
    kept = []
    for place, breed in enumerate(ordered):
        row = rows.get(breed.association.id) or ShowBreedAssociation(association_id=breed.association.id)
        row.association = breed.association
        row.sort_order, row.show_number, row.region = place, breed.show_number, breed.region
        kept.append(row)
    show.breed_associations = kept
    first = ordered[0] if ordered else None
    show.breed_association_id = first.association.id if first else None
    # The relationship too, not only its id: a show read again in the same session
    # is handed back as it is, and would name the association it left.
    show.breed_association = first.association if first else None
    if first:
        show.show_number, show.region = first.show_number, first.region


__all__ = [
    "OPEN_CODE",
    "ShowBreed",
    "breed_code",
    "breed_codes",
    "breed_ids",
    "breeds_asked_for",
    "breeds_out",
    "require_breeds",
    "set_breeds",
    "show_breeds",
    "show_type_code",
]
