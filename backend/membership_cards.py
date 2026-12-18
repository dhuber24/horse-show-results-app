"""The card an exhibitor holds with an association (migration 230).

Adding a membership offers the card, so one that is given is the exact card
-- an APHA Amateur Walk-Trot, not just an APHA member. A body with a list
(`association_cards`: AQHA, APHA, PtHA, ApHC and NRHA, each as its own pages
give it) is picked from; any other body (NSBA, WSCA, a saddle club) takes the
card's name as typed text. A membership holds one or the other, never both, and
neither is "not given" -- which is an ordinary answer: **the card is always
optional** (2026-12-18, the owner's call), since plenty of shows ask for none
(an open show, grade horses). Nothing here refuses a membership without one.

The card replaced the Competition Cards box (migration 134). **No rule reads a
card yet** (2026-12-17, the owner's call): it counts toward no division, and the
rider status each listed card is filed under (`association_cards.rider_status`)
only groups the picker. The owner will bring cards into Show Rules later, for
organizers to choose what to enforce; until then a division's required card is
retired (`division_requirements`).
"""
from __future__ import annotations

from typing import Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select

from models import Association, AssociationCard

#: The longest card name anyone may type. Mirrors the CHECK (migration 230).
MAX_CARD_NAME_LENGTH = 60


def card_label(membership) -> Optional[str]:
    """The card a membership holds, as it reads on screen, or None.

    `membership` is a profile row (`ExhibitorRegistration`) or a show's copy of
    one (`ShowRegistrationMembership`); both load `card` with the row.
    """
    card = getattr(membership, "card", None)
    if card is not None:
        return card.name
    name = (getattr(membership, "card_name", None) or "").strip()
    return name or None


def card_fields(membership) -> dict:
    """What a membership payload says about its card: the listed card's id, if
    it is one, and its name either way."""
    return {
        "card_id": getattr(membership, "card_id", None),
        "card_name": card_label(membership),
    }


def set_card(membership, card, card_name: Optional[str]) -> None:
    """Give a membership this card -- an `AssociationCard`, or None -- or this
    typed name. The relationship is set with the column, so the row reads its
    new card before the next load."""
    membership.card = card
    membership.card_id = card.id if card is not None else None
    membership.card_name = None if card is not None else card_name


def copy_card(target, source) -> None:
    """Put `source`'s card on `target`, as a show's copy takes the profile's."""
    card = getattr(source, "card", None)
    card_id = getattr(source, "card_id", None)
    if card is None and card_id is not None:
        # A card not loaded with the source goes across by its id alone. Setting
        # the relationship to None as well would undo it: the flush syncs the
        # column from a changed relationship, and None clears it.
        target.card_id = card_id
        target.card_name = None
        return
    set_card(target, card, getattr(source, "card_name", None))


async def resolve_card(
    db,
    association_id: UUID,
    card_id: Optional[UUID],
    card_name: Optional[str],
) -> tuple[Optional[AssociationCard], Optional[str]]:
    """The card to store on a membership -- `(card, None)`, `(None, name)` or
    `(None, None)` for "not given" -- refused where wrong.

    Where the association has a list, one of its own cards: a typed name is
    refused there, because the office needs the exact card, and a card of
    another association would say something false. Where it has none, the name
    as typed.
    """
    name = (card_name or "").strip() or None
    if card_id is None and name is None:
        return None, None
    if card_id is not None and name is not None:
        raise HTTPException(422, "Pick the card from the list or type its name, not both.")
    cards = (
        await db.execute(
            select(AssociationCard).where(AssociationCard.association_id == association_id)
        )
    ).scalars().all()
    if card_id is not None:
        card = next((card for card in cards if card.id == card_id), None)
        if card is None:
            raise HTTPException(422, "That card is not one this association issues.")
        return card, None
    if any(card.is_active for card in cards):
        association = await db.get(Association, association_id)
        code = association.code if association is not None else "this association"
        raise HTTPException(422, f"Pick the card from {code}'s list.")
    if len(name) > MAX_CARD_NAME_LENGTH:
        raise HTTPException(422, f"A card's name is at most {MAX_CARD_NAME_LENGTH} characters.")
    return None, name
