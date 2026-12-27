"""Each association's own list, kept by GaitDesk's admins (the owner's request,
2026-12-22): the types of base membership it sells and the rider cards it
issues (`association_cards`, migrations 230, 233), edited on the admin's Breed
Associations and Clubs pages rather than by a migration each time a body
changes what it sells. Each page has two tabs (the owner, 2026-12-25): the types
are on Memberships, the cards on Exhibitor Eligibility, under the association's
own name for them -- AQHA's Skill Level, APHA's Rider Card
(`membership_cards.eligibility_name`), which the admin gives there and every
message below uses.

* **A row is a type or a card, and stays one.** Its name, and a card's rider
  status and when it runs out, may change; its kind may not -- remove it and
  add it as the other.
* **A membership type has no rider status** (the owner, 2026-12-22: the
  Individual membership needs no Open, Amateur/Non-Pro, Youth or none, and
  GaitDesk validates nothing with a Youth one). Only a card counts as one.
  `ck_association_cards_type_status` (migration 233) holds the table to it.
* **Names are the association's own**, each once among its kind, told apart as
  a person reads them: case and spacing aside ("Non Pro" is "non  pro"). A type
  and a card may share one (the owner, 2026-12-22: a base membership of Amateur
  as well as a rider card of Amateur), since every picker offers one kind; two
  cards of one name could not be told apart, so they may not.
* **Order is the association's**: types first, then cards, each as the admin
  drags them. The pickers list them so.
* **Removing a row nobody holds just removes it. One that riders hold moves
  them first**, to another of the association's types or cards, or to none (the
  owner's call, 2026-12-22): the profile's membership and every show's copy of
  it, as migration 233 moved ApHC's novice levels. A card moved keeps its date;
  a card taken off takes its date with it. Never hidden instead: a row that is
  not the association's any more is removed ("I don't want to hide them").
  **Nothing shows how many riders hold a row** (the owner, 2026-12-22): the
  count only says whether anyone does.
"""
from __future__ import annotations

from typing import Iterable, Optional, Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, union_all, update

from membership_cards import (
    KIND_CARD,
    KIND_MEMBERSHIP,
    MAX_CARD_NAME_LENGTH,
    MAX_ELIGIBILITY_NAME_LENGTH,
    eligibility_name,
)
from models import (
    AssociationCard,
    ExhibitorRegistration,
    ShowRegistrationMembership,
    ShowRegistrationProfile,
)

#: What `move_to` says to leave the riders with no type, or no card.
MOVE_TO_NONE = "none"

#: The gap between rows' `sort_order`, so one could be put between two by hand.
ORDER_STEP = 10


def what(association, kind: str) -> str:
    """A row's kind as the admin reads it: a rider card goes by the
    association's own name for one."""
    return "membership type" if kind == KIND_MEMBERSHIP else eligibility_name(association)


def clean_eligibility_name(name: Optional[str]) -> Optional[str]:
    """What an association calls a rider card, as stored: its spaces tidied, and
    None where it is left blank, which reads "Rider Card"."""
    cleaned = " ".join((name or "").split())
    if len(cleaned) > MAX_ELIGIBILITY_NAME_LENGTH:
        raise HTTPException(422, f"The name can be at most {MAX_ELIGIBILITY_NAME_LENGTH} characters.")
    return cleaned or None


def clean_name(name: str) -> str:
    """The name as stored: its spaces tidied, never empty, never too long."""
    cleaned = " ".join((name or "").split())
    if not cleaned:
        raise HTTPException(422, "Give it a name.")
    if len(cleaned) > MAX_CARD_NAME_LENGTH:
        raise HTTPException(422, f"A name can be at most {MAX_CARD_NAME_LENGTH} characters.")
    return cleaned


def check_name_free(
    rows: Iterable[AssociationCard], name: str, kind: str, association, *, other_than=None,
) -> None:
    """Refuse a name the association already gives a row of this kind, case
    aside. The other kind's names don't count."""
    key = name.casefold()
    for row in rows:
        if row.id != other_than and row.kind == kind and " ".join(row.name.split()).casefold() == key:
            if kind == KIND_MEMBERSHIP:
                raise HTTPException(409, f"{row.name} is already one of {association.code}'s membership types.")
            raise HTTPException(409, f"{row.name} is already on {association.code}'s {eligibility_name(association)} list.")


def check_ends(kind: str, ends: Optional[str]) -> Optional[str]:
    """When a row runs out: a card's own; a type has none, since its date is the
    membership's."""
    if kind == KIND_MEMBERSHIP and ends is not None:
        raise HTTPException(422, "A membership type runs out with the membership, so it takes no end date of its own.")
    return ends


def check_rider_status(kind: str, status: Optional[str]) -> Optional[str]:
    """The rider status a row is filed under: any of the three on a card, none
    on a type."""
    if kind == KIND_MEMBERSHIP and status is not None:
        raise HTTPException(
            422,
            "A membership type has no category: only what a rider holds on top of it counts as Open, "
            "Amateur/Non-Pro or Youth.",
        )
    return status


def in_order(rows: Iterable[AssociationCard]) -> list[AssociationCard]:
    """Types first, then cards, each in the association's order."""
    return sorted(rows, key=lambda r: (r.kind != KIND_MEMBERSHIP, r.sort_order, r.name.casefold()))


def renumber(rows: Sequence[AssociationCard]) -> None:
    """Number rows in the order given, types first."""
    for index, row in enumerate(in_order_kept(rows)):
        row.sort_order = (index + 1) * ORDER_STEP


def in_order_kept(rows: Sequence[AssociationCard]) -> list[AssociationCard]:
    """`rows` as given, but with every type ahead of every card."""
    return [r for r in rows if r.kind == KIND_MEMBERSHIP] + [r for r in rows if r.kind != KIND_MEMBERSHIP]


def reordered(rows: Iterable[AssociationCard], kind: str, row_ids: Sequence[UUID]) -> list[AssociationCard]:
    """The list with one kind's rows in the order the admin dragged them to,
    renumbered, the other kind's left as they were. `row_ids` is every row of
    that kind, each once: a list that changed since the page was drawn (a row
    added or removed elsewhere) is refused rather than guessed at."""
    ordered = in_order(rows)
    same = {r.id: r for r in ordered if r.kind == kind}
    if len(row_ids) != len(same) or set(row_ids) != set(same):
        raise HTTPException(409, "This list has changed since the page was opened. Reload it and drag again.")
    others = [r for r in ordered if r.kind != kind]
    mine = [same[row_id] for row_id in row_ids]
    result = mine + others if kind == KIND_MEMBERSHIP else others + mine
    renumber(result)
    return result


def appended(rows: Iterable[AssociationCard], new: AssociationCard) -> list[AssociationCard]:
    """The list with `new` last among its kind, renumbered."""
    result = in_order(rows) + [new]
    renumber(result)
    return result


def move_target(
    rows: Iterable[AssociationCard], row: AssociationCard, move_to: Optional[str], held: int, association,
) -> tuple[bool, Optional[AssociationCard]]:
    """Where riders holding `row` go when it is removed: (move them, to what).
    Nobody holds it: nothing to move. Held: `move_to` must say, naming another
    of the association's rows of the same kind, or `none`. The refusal says
    that riders hold it, not how many."""
    if not move_to:
        if held:
            raise HTTPException(
                409, f"Riders hold {row.name}. Say which {what(association, row.kind)} they move to, or none.",
            )
        return False, None
    if move_to == MOVE_TO_NONE:
        return True, None
    try:
        target_id = UUID(move_to)
    except ValueError:
        raise HTTPException(422, "Say which row they move to.")
    target = next((r for r in rows if r.id == target_id), None)
    if target is None or target.id == row.id or target.kind != row.kind:
        raise HTTPException(
            422, f"Move them to another {what(association, row.kind)} of {association.code}'s, or to none.",
        )
    return True, target


def _holders(column, model):
    """(row, rider) for every membership of `model` holding a row in `column`."""
    if model is ExhibitorRegistration:
        return select(column.label("row_id"), ExhibitorRegistration.exhibitor_id.label("exhibitor_id"))
    return select(column.label("row_id"), ShowRegistrationProfile.exhibitor_id.label("exhibitor_id")).join(
        ShowRegistrationProfile, ShowRegistrationProfile.id == ShowRegistrationMembership.registration_id
    )


async def held_counts(db, row_ids: Sequence[UUID]) -> dict[UUID, int]:
    """How many riders hold each row: on their profile, or on a show's copy of
    it. Each rider once. Read only as whether anyone does: no page shows the
    count."""
    if not row_ids:
        return {}
    parts = []
    for model in (ExhibitorRegistration, ShowRegistrationMembership):
        for column in (model.card_id, model.membership_type_id):
            parts.append(_holders(column, model).where(column.in_(row_ids)))
    holders = union_all(*parts).subquery()
    query = select(holders.c.row_id, func.count(holders.c.exhibitor_id.distinct())).group_by(holders.c.row_id)
    return {row_id: count for row_id, count in (await db.execute(query)).all()}


def move_statements(row: AssociationCard, target: Optional[AssociationCard]) -> list:
    """The updates that move every membership holding `row` -- the profile's and
    every show's copy -- to `target`, or to none. A card moved keeps its date;
    a card taken off takes its date too."""
    statements = []
    for model in (ExhibitorRegistration, ShowRegistrationMembership):
        if row.kind == KIND_CARD:
            values = {"card_id": target.id} if target else {"card_id": None, "card_expires_at": None}
            where = model.card_id == row.id
        else:
            values = {"membership_type_id": target.id if target else None}
            where = model.membership_type_id == row.id
        statements.append(
            update(model).where(where).values(**values).execution_options(synchronize_session=False)
        )
    return statements
