"""A competition card is a year's card, and that is the whole design.

A card runs 1 January to 31 December, so the expiry is derived rather than
stored and renewing is raising the year. Which divisions ask for a card is the
organizer's answer (`test_division_requirements.py`).
"""
from datetime import date

from competition_cards import (
    MAX_CARD_YEAR,
    MIN_CARD_YEAR,
    card_expiry,
    current_card_year,
    division_label,
    is_current,
)


# ── The one date ─────────────────────────────────────────────────────────────

def test_a_card_expires_on_the_last_day_of_its_year():
    assert card_expiry(2026) == date(2026, 12, 31)


def test_a_card_is_good_through_its_own_last_day():
    # Inclusive: somebody showing on 31 December holds a valid card, and an
    # off-by-one here turns them away at the gate on the last show of the year.
    assert is_current(2026, date(2026, 12, 31))
    assert not is_current(2026, date(2027, 1, 1))


def test_a_card_is_judged_against_the_date_it_is_given_not_today():
    # The signature has no default on purpose — a show office asks whether the
    # card covers *the show*, the same rule health paperwork follows.
    assert is_current(2025, date(2025, 6, 1))
    assert not is_current(2025, date(2026, 6, 1))


def test_next_years_card_is_current_today():
    # Renewing early is the normal case in December, and a 2027 card held in
    # 2026 is not somehow invalid.
    assert is_current(2027, date(2026, 12, 15))


def test_the_card_year_is_the_calendar_year():
    assert current_card_year(date(2026, 1, 1)) == 2026
    assert current_card_year(date(2026, 12, 31)) == 2026


# ── Labels ───────────────────────────────────────────────────────────────────

def test_a_kind_the_office_typed_reads_as_typed():
    assert division_label("Novice Amateur") == "Novice Amateur"


def test_a_code_filed_before_migration_225_reads_as_words():
    assert division_label("NOVICE_AMATEUR") == "Novice Amateur"


# ── Bounds ───────────────────────────────────────────────────────────────────

def test_the_year_bounds_bracket_a_real_card_year():
    assert MIN_CARD_YEAR <= 2026 <= MAX_CARD_YEAR
