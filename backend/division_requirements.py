"""What an entry in a division needs, where the show organizer said so.

Show Rules, Entry Requirements (migration 225). Each division may ask, and none
does unless the organizer set it on the show (or on the organization's own list
it was copied from):

* **The horse's relationship to its owner** (`requires_relationship_to_owner`)
  -- how the rider is entitled to show a horse they may not own.
* **A signed statement** (`attestation_text`) -- the organizer's own words, for
  eligibility the app cannot check (points, prize money). Recorded on the entry
  by `attestations.py`, never verified.
* **A competition card of a named kind** (`required_card`, e.g. "Amateur") --
  one the exhibitor has on file, current for the show's year.

**They flag, they never refuse** -- the same as health paperwork and the
registration-number flags (`horse_eligibility.py`): a missing answer is the
show office's to chase, and the entry is kept. The issues go back on the entry
as `association_warnings`, which both entry screens already show.

Nothing here names an association. GaitDesk enforces no association's rule
book (2026-12-14); these are the organizer's rules.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Iterable, Optional

#: How a rider may be entitled to show a horse they do not own. Offered in the
#: entry screens (`frontend/lib/relationship-options.ts`, which groups them) and
#: checked here, so a value that arrives is one somebody could report against.
#: "Leased horse" is here because a lease is how many riders show a horse they
#: do not own; it is not a lease record.
RELATIONSHIP_OPTIONS = (
    "Self",
    "Leased horse",
    "Spouse",
    "Mother",
    "Father",
    "Son",
    "Daughter",
    "Brother",
    "Sister",
    "Grandparent",
    "Grandchild",
    "Stepparent",
    "Stepchild",
    "Stepbrother",
    "Stepsister",
    "Half-brother",
    "Half-sister",
    "Step-grandparent",
    "Father-in-law",
    "Mother-in-law",
    "Brother-in-law",
    "Sister-in-law",
    "Son-in-law",
    "Daughter-in-law",
    "Aunt",
    "Uncle",
    "Niece",
    "Nephew",
    "Legal ward",
    "Family-owned farm or ranch",
    "Family-owned corporation",
)

#: The one kind of signed statement there is: the division's own.
STATEMENT_KIND = "division_statement"
#: What an older entry screen sends for the same tick (before migration 225).
LEGACY_STATEMENT_KINDS = frozenset({"novice_eligibility"})

RELATIONSHIP_REQUIRED = "RELATIONSHIP_REQUIRED"
STATEMENT_REQUIRED = "STATEMENT_REQUIRED"
CARD_REQUIRED = "CARD_REQUIRED"

_NOT_ALNUM = re.compile(r"[^0-9a-z]+")


def card_kind_key(kind: Optional[str]) -> str:
    """A card kind as matching compares it: lower case, letters and digits only.

    "Novice Amateur", "novice amateur" and a pre-225 row's "NOVICE_AMATEUR" are
    one kind; so are "Youth Walk-Trot 11–18" and "YOUTH_WALK_TROT_11_18".
    """
    return _NOT_ALNUM.sub("", (kind or "").casefold())


def card_kind_label(kind: str) -> str:
    """How a stored kind reads. A pre-225 code reads as words."""
    if kind and kind.isupper():
        return " ".join(part.capitalize() for part in kind.split("_") if part)
    return kind or ""


def wants_statement(kinds: Iterable[str]) -> bool:
    """Whether the entrant ticked the division's statement."""
    return any(k == STATEMENT_KIND or k in LEGACY_STATEMENT_KINDS for k in kinds or ())


def holds_card(cards: Iterable, kind: str, as_of: date) -> bool:
    """Whether one of these cards is of this kind and good on `as_of`.

    `cards` are rows with `division` (the kind) and `valid_year`. A card is good
    through 31 December of its year (`competition_cards.is_current`), and
    `as_of` is the show's last day: the question is whether it covers the show.
    """
    from competition_cards import is_current

    want = card_kind_key(kind)
    return any(
        card_kind_key(getattr(card, "division", None)) == want
        and is_current(getattr(card, "valid_year", 0) or 0, as_of)
        for card in cards or ()
    )


def _warning(code: str, message: str, class_id=None) -> dict:
    issue = {"severity": "warning", "code": code, "message": message}
    if class_id is not None:
        issue["class_id"] = str(class_id)
    return issue


def entry_issues(
    division,
    *,
    relationship: Optional[str],
    signed_statement: bool,
    cards: Iterable,
    show_last_day: Optional[date],
    class_id=None,
    class_text: str = "this class",
) -> list[dict]:
    """The division's requirements this entry has not met, as flags.

    `division` is the class's `Division` row (or anything with its three
    columns); None, or a division that asks nothing, has nothing to flag.
    """
    if division is None:
        return []
    name = getattr(division, "name", None) or "this division"
    issues: list[dict] = []
    if getattr(division, "requires_relationship_to_owner", False) and not (relationship or "").strip():
        issues.append(_warning(
            RELATIONSHIP_REQUIRED,
            f"{name} asks how the rider is entitled to show this horse. Say the "
            f"relationship to the horse's owner for {class_text}.",
            class_id,
        ))
    statement = (getattr(division, "attestation_text", None) or "").strip()
    if statement and not signed_statement:
        issues.append(_warning(
            STATEMENT_REQUIRED,
            f"{name} asks for a signed statement on {class_text}, and it has not been signed.",
            class_id,
        ))
    card = (getattr(division, "required_card", None) or "").strip()
    if card and not holds_card(cards, card, show_last_day or date.today()):
        issues.append(_warning(
            CARD_REQUIRED,
            f"{name} asks for a current {card} card, and none is on file for the show's year.",
            class_id,
        ))
    return issues


def requirements_summary(division) -> Optional[dict]:
    """What a division asks of an entry, for the entry screens; None for nothing."""
    if division is None:
        return None
    statement = (getattr(division, "attestation_text", None) or "").strip() or None
    card = (getattr(division, "required_card", None) or "").strip() or None
    relationship = bool(getattr(division, "requires_relationship_to_owner", False))
    if not (statement or card or relationship):
        return None
    return {
        "requires_relationship_to_owner": relationship,
        "attestation_text": statement,
        "required_card": card,
    }


async def load_cards(db, exhibitor_id) -> list:
    """The competition cards an exhibitor has on file, for `holds_card`."""
    from sqlalchemy import select

    from models import ExhibitorCompetitionCard

    if exhibitor_id is None:
        return []
    result = await db.execute(
        select(ExhibitorCompetitionCard).where(ExhibitorCompetitionCard.exhibitor_id == exhibitor_id)
    )
    return list(result.scalars().all())
