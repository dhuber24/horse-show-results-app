"""The base membership's type and the rider card on it (migrations 230, 233).

An association sells two different things, and each runs out on a day of its own
(the owner's request, 2026-12-21; only WSCA and MNSPHC sell no rider card):

* **The base membership**: its number, its type (Individual, General, Youth)
  and its own date or Life -- `membership_terms`.
* **A rider card** on top of it, for a division: an APHA Amateur, a PtHA Youth
  Walk-Trot. **A rider holds one with an association at a time** (the owner's
  call), so a new card takes the old one's place: an AQHA Level 1 rider's card
  is their Level 1 one. It has a date of its own.

Both are picked from the association's own list where it has one
(`association_cards`, told apart by `kind`: AQHA, APHA, PtHA, ApHC, NRHA, NSBA
and FQHR). Any other body (WSCA, MNSPHC) takes a card's name as typed text. A
type and a card are **always optional** (2026-12-18, the owner's call): plenty
of shows ask for neither (an open show, grade horses).

**"Rider card" is this code's word, not every association's** (the owner,
2026-12-25: "AQHA doesn't call them Rider Cards, they call them Skill Level.
Each association has its own naming"). What people read is the association's own
name for it, `eligibility_name` below: every message, label and heading that
speaks of one asks there. GaitDesk's admin keeps the names, with the lists, on
the Exhibitor Eligibility tab (`association_lists`).

**When a listed card runs out is its association's rule** (`association_cards.ends`):

* `december_31` -- of the year it is for, whatever the membership's date: APHA's,
  PtHA's and ApHC's, and AQHA's Level 1.
* `with_membership` -- as long as the membership, for life on a life one: NRHA's
  Non Pro, declared once.
* `with_dated_membership` -- with the membership too, but sold for a set time,
  so on a life membership it has its own date: AQHA's Amateur (GEN116.1),
  NRHA's Professional.
* `own_date` -- the date on the card: FQHR's, one year from the day issued.
* None -- the association does not say (NSBA's): the date on the card, as for a
  typed one.

A card that goes with the membership may still be given a date of its own
(NRHA's Professional is also a one-year upgrade on a three-year membership).

**Display only.** Nothing refuses or flags a card for its date, and no rule
reads a card yet: the owner will bring cards into Show Rules later
(`docs/design/show-rules.md`, Rider Card Rules). GaitDesk never verifies one.
"""
from __future__ import annotations

from datetime import date
from typing import NamedTuple, Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select

from membership_terms import lapsed
from models import Association, AssociationCard

#: The longest card name anyone may type. Mirrors the CHECK (migration 230).
MAX_CARD_NAME_LENGTH = 60

#: An association's name for a rider card where nobody has given one, and the
#: longest it may be given. Mirrors the CHECK (migration 245).
DEFAULT_ELIGIBILITY_NAME = "Rider Card"
MAX_ELIGIBILITY_NAME_LENGTH = 40

#: What a row of an association's list is (`association_cards.kind`).
KIND_MEMBERSHIP = "membership"
KIND_CARD = "card"

#: When a listed rider card runs out (`association_cards.ends`).
ENDS_DECEMBER_31 = "december_31"
ENDS_WITH_MEMBERSHIP = "with_membership"
ENDS_WITH_DATED_MEMBERSHIP = "with_dated_membership"
ENDS_OWN_DATE = "own_date"
_WITH_MEMBERSHIP = {ENDS_WITH_MEMBERSHIP, ENDS_WITH_DATED_MEMBERSHIP}

#: The years a December 31 card may be for: any from the first, so an older one
#: saves again as it stands, to next year's, bought in December.
FIRST_CARD_YEAR = 1990
CARD_YEARS_AHEAD = 1


class CardPick(NamedTuple):
    """A rider card as it is to be stored: a listed one, or a typed name."""

    card: Optional[AssociationCard]
    name: Optional[str]
    expires_at: Optional[date]


class CardEnd(NamedTuple):
    """The day a rider card runs out: a date, or for life, or neither where
    nobody has said. `with_membership` where that is the membership's answer
    rather than a date the card was given."""

    ends_on: Optional[date]
    is_life: bool = False
    with_membership: bool = False


def eligibility_name(association) -> str:
    """The association's own name for what a rider holds with it that says which
    classes they may show in: "Skill Level" (AQHA), "Rider Card" (APHA, and
    wherever nobody has given one). Takes the association, or None."""
    return (getattr(association, "eligibility_name", None) or "").strip() or DEFAULT_ELIGIBILITY_NAME


# ── Reading ───────────────────────────────────────────────────────────────────
#
# `membership` is a profile row (`ExhibitorRegistration`) or a show's copy of
# one (`ShowRegistrationMembership`); both load their type and card with the row.


def type_label(membership) -> Optional[str]:
    """The base membership's type as it reads on screen, or None."""
    kind = getattr(membership, "membership_type", None)
    return kind.name if kind is not None else None


def card_label(membership) -> Optional[str]:
    """The rider card on a membership as it reads on screen -- the list's name
    for it, or as typed -- or None."""
    card = getattr(membership, "card", None)
    if card is not None:
        return card.name
    return (getattr(membership, "card_name", None) or "").strip() or None


def card_end(membership) -> CardEnd:
    """The day the rider card on a membership runs out.

    Its own date where it was given one. Otherwise the membership's, where the
    association's card goes with it -- for life too, unless the card is sold
    for a set time -- and not known for any other card.
    """
    own = getattr(membership, "card_expires_at", None)
    if own is not None:
        return CardEnd(own)
    ends = getattr(getattr(membership, "card", None), "ends", None)
    if ends not in _WITH_MEMBERSHIP:
        return CardEnd(None)
    if getattr(membership, "is_life", False):
        return CardEnd(None, is_life=True, with_membership=True) if ends == ENDS_WITH_MEMBERSHIP else CardEnd(None)
    until = getattr(membership, "expires_at", None)
    return CardEnd(until, with_membership=until is not None)


def card_at(membership, as_of: Optional[date]) -> Optional[dict]:
    """The rider card as an office reads it: its name, the day it runs out, and
    whether that is before `as_of`, the show's last day (None where either is
    unknown). Shown, never a flag. None where the membership has no card."""
    name = card_label(membership)
    if name is None:
        return None
    end = card_end(membership)
    return {
        "name": name,
        "ends_on": end.ends_on,
        "is_life": end.is_life,
        "ended": lapsed(end.ends_on, end.is_life, as_of),
    }


def card_fields(membership) -> dict:
    """What a membership payload says about its type and its rider card."""
    name = card_label(membership)
    end = card_end(membership)
    return {
        "membership_type_id": getattr(membership, "membership_type_id", None),
        "membership_type": type_label(membership),
        "rider_card": None if name is None else {
            "card_id": getattr(membership, "card_id", None),
            "name": name,
            "expires_at": getattr(membership, "card_expires_at", None),
            "ends_on": end.ends_on,
            "is_life": end.is_life,
            "with_membership": end.with_membership,
        },
    }


# ── Writing ───────────────────────────────────────────────────────────────────


def set_type(membership, card) -> None:
    """Give a membership this type -- an `AssociationCard`, or None. The
    relationship is set with the column, so the row reads its new type before
    the next load."""
    membership.membership_type = card
    membership.membership_type_id = card.id if card is not None else None


def set_card(membership, pick: Optional[CardPick]) -> None:
    """Make `pick` the rider card on a membership, in place of any it held.
    None takes that off."""
    card, name, expires_at = pick or CardPick(None, None, None)
    membership.card = card
    membership.card_id = card.id if card is not None else None
    membership.card_name = None if card is not None else name
    membership.card_expires_at = expires_at


def copy_card(target, source) -> None:
    """Put `source`'s rider card on `target`, with its date."""
    card = getattr(source, "card", None)
    if card is not None:
        target.card, target.card_id = card, card.id
    else:
        # A card not loaded with its row goes across by its id alone. Setting
        # the relationship to None as well would undo it: the flush syncs the
        # column from a changed relationship, and None clears it.
        target.card_id = getattr(source, "card_id", None)
    target.card_name = getattr(source, "card_name", None)
    target.card_expires_at = getattr(source, "card_expires_at", None)


def copy_type_and_card(target, source) -> None:
    """Put `source`'s type and rider card on `target`, as a show's copy takes
    the profile's. `target` holds neither yet."""
    kind = getattr(source, "membership_type", None)
    if kind is not None:
        set_type(target, kind)
    else:
        target.membership_type_id = getattr(source, "membership_type_id", None)
    copy_card(target, source)


# ── Checking what somebody sent ───────────────────────────────────────────────


async def _the_list(db, association_id: UUID, kind: str) -> list[AssociationCard]:
    rows = (
        await db.execute(
            select(AssociationCard).where(AssociationCard.association_id == association_id)
        )
    ).scalars().all()
    return [row for row in rows if row.kind == kind]


async def _called(db, association_id: UUID) -> tuple[str, str]:
    """An association's code, and its name for a rider card, for a refusal."""
    association = await db.get(Association, association_id)
    code = association.code if association is not None else "this association"
    return code, eligibility_name(association)


async def resolve_type(db, association_id: UUID, type_id: Optional[UUID]) -> Optional[AssociationCard]:
    """The type to store on a base membership, refused unless it is one of that
    association's. None is "not given"."""
    if type_id is None:
        return None
    for row in await _the_list(db, association_id, KIND_MEMBERSHIP):
        if row.id == type_id:
            return row
    code, _ = await _called(db, association_id)
    raise HTTPException(422, f"That is not a type of {code} membership.")


async def resolve_card(db, association_id: UUID, sent, today: Optional[date] = None) -> Optional[CardPick]:
    """The rider card to store on a membership, refused where it is wrong.
    None is no card.

    One of the association's own where it has a list: a typed name is refused
    there, because the office needs the exact card, and another association's
    card would say something false. Where it has none, the name as typed.
    """
    if sent is None:
        return None
    name = (sent.card_name or "").strip() or None
    if (sent.card_id is None) == (name is None):
        _, called = await _called(db, association_id)
        raise HTTPException(422, f"Pick the {called} from the list or type it, one or the other.")
    cards = await _the_list(db, association_id, KIND_CARD)
    if sent.card_id is not None:
        card = next((row for row in cards if row.id == sent.card_id), None)
        if card is None:
            code, called = await _called(db, association_id)
            raise HTTPException(422, f"That {called} is not on {code}'s list.")
        return CardPick(card, None, _checked_date(card, sent.expires_at, today))
    if any(row.is_active for row in cards):
        code, called = await _called(db, association_id)
        raise HTTPException(422, f"Pick the {called} from {code}'s list.")
    if len(name) > MAX_CARD_NAME_LENGTH:
        _, called = await _called(db, association_id)
        raise HTTPException(422, f"The {called} can be at most {MAX_CARD_NAME_LENGTH} characters.")
    return CardPick(None, name, sent.expires_at)


def _checked_date(card, expires_at: Optional[date], today: Optional[date]) -> Optional[date]:
    """A card's own date, refused where its association's rule makes it wrong:
    a card that runs to December 31 ends on one, no later than next year's."""
    if expires_at is None or getattr(card, "ends", None) != ENDS_DECEMBER_31:
        return expires_at
    if (expires_at.month, expires_at.day) != (12, 31):
        raise HTTPException(422, f"{card.name} ends December 31. Pick the year it is for.")
    last = (today or date.today()).year + CARD_YEARS_AHEAD
    if not FIRST_CARD_YEAR <= expires_at.year <= last:
        raise HTTPException(422, f"The year for {card.name} is {FIRST_CARD_YEAR} to {last}.")
    return expires_at
