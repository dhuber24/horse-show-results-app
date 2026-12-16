"""Competition cards an exhibitor holds (migration 134).

Some divisions are entered on a card rather than on age or membership -- an
amateur card, a novice card -- renewed each year. Which divisions ask for one is
the show organizer's answer (`divisions.required_card`, migration 225), and the
card's kind is free text in the office's own words ("Amateur", "Novice Youth"),
matched by `division_requirements.card_kind_key`.

**A card runs to 31 December of its year**, so it is filed with a year rather
than an expiry date: a date on the request would be a second, editable copy of a
rule the app already knows (`card_expiry`).

Nothing here names an association: any body the exhibitor belongs to may issue
a card, and GaitDesk enforces no association's rule book (2026-12-14).
"""
from __future__ import annotations

from datetime import date

from division_requirements import card_kind_label

#: The bounds on a card's year. Wide on purpose: they only keep a mistyped year
#: out of the table. Mirrors the CHECK constraint (migration 225).
MIN_CARD_YEAR = 1900
MAX_CARD_YEAR = 2100

#: The longest kind the office may type.
MAX_KIND_LENGTH = 60


def division_label(division: str) -> str:
    """How a card's kind reads on screen."""
    return card_kind_label(division)


def card_expiry(valid_year: int) -> date:
    """31 December of the competition year. The whole rule, in one place."""
    return date(valid_year, 12, 31)


def is_current(valid_year: int, as_of: date) -> bool:
    """Is the card still good on `as_of`?

    `as_of` is never defaulted to today, for the reason health paperwork and
    membership expiry are not: the question a show office asks is whether the
    card covers *the show*, and a card that lapses on the last day of a
    New Year's show is exactly the one to chase. A card is good through the last
    day of its year, so this is inclusive.
    """
    return card_expiry(valid_year) >= as_of


def current_card_year(today: date) -> int:
    """The competition year a card bought today would be for: the calendar year."""
    return today.year
