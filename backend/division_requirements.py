"""What an entry in a division needs, where the show organizer said so.

Show Rules, Entry Requirements (migration 225). Each division may ask, and none
does unless the organizer set it on the show (or on the organization's own list
it was copied from):

* **The horse's relationship to its owner** (`requires_relationship_to_owner`)
  -- how the rider is entitled to show a horse they may not own.
* **A signed statement** (`attestation_text`) -- the organizer's own words, for
  eligibility the app cannot check (points, prize money). Recorded on the entry
  by `attestations.py`, never verified.

**They flag, they never refuse** -- the same as health paperwork and the
registration-number flags (`horse_eligibility.py`): a missing answer is the
show office's to chase, and the entry is kept. The issues go back on the entry
as `association_warnings`, which both entry screens already show.

**A division's required card is retired for now** (2026-12-17, the owner's
call). `required_card` (migration 225) is offered, sent and checked nowhere;
what organizers typed stays stored and unread. The card on a membership
(migration 230) counts toward no division until the owner's own card rules
replace it.

Nothing here names an association. GaitDesk enforces no association's rule
book (2026-12-14); these are the organizer's rules.
"""
from __future__ import annotations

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


def wants_statement(kinds: Iterable[str]) -> bool:
    """Whether the entrant ticked the division's statement."""
    return any(k == STATEMENT_KIND or k in LEGACY_STATEMENT_KINDS for k in kinds or ())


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
    class_id=None,
    class_text: str = "this class",
) -> list[dict]:
    """The division's requirements this entry has not met, as flags.

    `division` is the class's `Division` row (or anything with its two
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
    return issues


def requirements_summary(division) -> Optional[dict]:
    """What a division asks of an entry, for the entry screens; None for nothing."""
    if division is None:
        return None
    statement = (getattr(division, "attestation_text", None) or "").strip() or None
    relationship = bool(getattr(division, "requires_relationship_to_owner", False))
    if not (statement or relationship):
        return None
    return {
        "requires_relationship_to_owner": relationship,
        "attestation_text": statement,
    }
