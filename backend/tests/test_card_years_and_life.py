"""When a card runs out, and life memberships (migration 232).

A calendar-year card -- APHA's six show cards, AQHA's Level 1 cards -- runs
January 1 to December 31 of a year the membership names, apart from the
membership's own date; every other card runs with the membership. A life
membership has no date and never lapses. Display only: nothing here refuses an
entry or flags one.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from data_export import build_data_export
from exhibitor_merge import OTHER, _membership_text, card_choice, membership_choice
from membership_cards import (
    card_fields,
    card_words,
    card_years,
    copy_card,
    resolve_card_year,
    runs_by_year,
    set_card,
)
from membership_terms import changed_dates, lapsed, new_dates
from registration_profile import take_memberships
from routers.people import _exhibitor_reg_out, _require_expiry_for_breed
from routers.show_office import _build_check
from schemas import ExhibitorRegistrationCreate
from tests.test_membership_cards import APHA, _ShowCopy, _update, a_card, a_membership

TODAY = date(2026, 12, 18)

# APHA's Amateur card runs by the calendar year; its Individual membership card
# runs with the membership, as an AQHA Amateur card does.
YEARLY = a_card("Amateur")
YEARLY.runs = "calendar_year"
WITH_MEMBERSHIP = a_card("Individual", status="open")
WITH_MEMBERSHIP.runs = "membership"


def a_member(card=None, *, year=None, life=False, expires=date(2027, 6, 14)):
    row = a_membership(card)
    row.card_year = year
    row.is_life = life
    row.expires_at = None if life else expires
    row.exhibitor_id = uuid4()
    return row


# ── How a card runs ───────────────────────────────────────────────────────────

def test_only_a_calendar_year_card_runs_by_year():
    assert runs_by_year(YEARLY)
    assert not runs_by_year(WITH_MEMBERSHIP)
    assert not runs_by_year(None)
    # A card from before migration 232 says nothing, and runs with the membership.
    assert not runs_by_year(a_card("Old"))


def test_the_picker_offers_last_year_to_next():
    assert list(card_years(TODAY)) == [2025, 2026, 2027]


def test_a_calendar_year_card_reads_with_its_year():
    assert card_words(a_member(YEARLY, year=2026)) == "Amateur, 2026 card"
    assert card_words(a_member(YEARLY)) == "Amateur, year not given"
    # Any other card reads by its name alone, year or not.
    assert card_words(a_member(WITH_MEMBERSHIP)) == "Individual"
    assert card_words(a_member()) is None


def test_the_payload_carries_the_year_and_life():
    out = _exhibitor_reg_out(a_member(YEARLY, year=2026, life=True))
    assert (out.card_name, out.card_year, out.is_life, out.expires_at) == ("Amateur", 2026, True, None)


# ── Storing the year ──────────────────────────────────────────────────────────

def test_a_calendar_year_card_takes_a_year():
    assert resolve_card_year(YEARLY, 2026, TODAY) == 2026
    assert resolve_card_year(YEARLY, None, TODAY) is None
    # An older year, as the Competition Cards box recovered it, saves again.
    assert resolve_card_year(YEARLY, 2019, TODAY) == 2019


def test_a_card_that_runs_with_the_membership_takes_no_year():
    with pytest.raises(HTTPException) as refused:
        resolve_card_year(WITH_MEMBERSHIP, 2026, TODAY)
    assert refused.value.status_code == 422
    assert "runs with the membership" in refused.value.detail
    with pytest.raises(HTTPException):
        resolve_card_year(None, 2026, TODAY)


def test_a_year_after_next_is_refused():
    with pytest.raises(HTTPException) as refused:
        resolve_card_year(YEARLY, 2028, TODAY)
    assert "1990 to 2027" in refused.value.detail
    with pytest.raises(HTTPException):
        resolve_card_year(YEARLY, 1989, TODAY)


def test_setting_another_card_drops_the_year():
    row = a_member(YEARLY, year=2026)
    set_card(row, WITH_MEMBERSHIP, None, 2026)
    assert row.card_year is None
    set_card(row, YEARLY, None, 2027)
    assert row.card_year == 2027
    set_card(row, None, None)
    assert (row.card_id, row.card_year) == (None, None)


def test_the_year_goes_with_the_card_to_a_shows_copy():
    target = SimpleNamespace()
    copy_card(target, a_member(YEARLY, year=2026))
    assert (target.card, target.card_year) == (YEARLY, 2026)
    # A card not loaded with its row goes by its id, and its year with it.
    unloaded = a_member(YEARLY, year=2025)
    unloaded.card = None
    target = SimpleNamespace()
    copy_card(target, unloaded)
    assert (target.card_id, target.card_year) == (YEARLY.id, 2025)


def test_a_shows_copy_takes_the_year_and_life():
    copy = SimpleNamespace(memberships=[], memberships_saved_at=None)
    take_memberships(copy, [a_member(YEARLY, year=2026, life=True)])
    (row,) = copy.memberships
    assert (row.card_year, row.is_life, row.expires_at) == (2026, True, None)


def test_the_profile_edit_sends_the_year_with_the_card_or_alone():
    row = a_member(YEARLY, year=2025)
    out, _ = _update(row, [YEARLY, WITH_MEMBERSHIP], card_year=2026)
    assert (out.card_name, out.card_year) == ("Amateur", 2026)
    out, _ = _update(row, [YEARLY, WITH_MEMBERSHIP], card_id=WITH_MEMBERSHIP.id, card_year=None)
    assert (out.card_name, out.card_year) == ("Individual", None)
    with pytest.raises(HTTPException):
        _update(row, [YEARLY, WITH_MEMBERSHIP], card_year=2026)


def test_a_card_added_at_a_show_keeps_its_year_on_that_shows_copy(monkeypatch):
    show = _ShowCopy(monkeypatch, cards=(YEARLY, WITH_MEMBERSHIP))
    out = show.add(card_id=YEARLY.id, card_year=2026, expires_at=date(2027, 6, 14))
    assert (out["card_name"], out["card_year"]) == ("Amateur", 2026)


def test_changing_only_the_year_at_a_show_leaves_the_profile_alone(monkeypatch):
    held = a_member(YEARLY, year=2025)
    show = _ShowCopy(monkeypatch, profile=[held], cards=(YEARLY, WITH_MEMBERSHIP))
    out = show.update(held.id, card_year=2026)
    assert out["card_year"] == 2026
    assert held.card_year == 2025


# ── Life memberships ──────────────────────────────────────────────────────────

def test_a_life_membership_never_lapses():
    assert lapsed(None, True, date(2026, 6, 1)) is False
    assert lapsed(date(2026, 5, 1), False, date(2026, 6, 1)) is True
    assert lapsed(None, False, date(2026, 6, 1)) is None


def test_a_new_membership_is_life_or_has_a_date_not_both():
    assert new_dates(True, None) == (True, None)
    assert new_dates(False, date(2027, 1, 1)) == (False, date(2027, 1, 1))
    with pytest.raises(HTTPException) as refused:
        new_dates(True, date(2027, 1, 1))
    assert refused.value.status_code == 422


def test_ticking_life_clears_the_date_and_a_date_ends_life():
    dated = a_member(expires=date(2027, 6, 14))
    assert changed_dates(dated, {"is_life": True}) == (True, None)
    life = a_member(life=True)
    assert changed_dates(life, {"expires_at": date(2027, 6, 14)}) == (False, date(2027, 6, 14))
    assert changed_dates(life, {"is_life": False, "expires_at": None}) == (False, None)
    assert changed_dates(life, {"member_number": "A-2"}) is None
    with pytest.raises(HTTPException):
        changed_dates(life, {"is_life": True, "expires_at": date(2027, 6, 14)})


def test_a_life_breed_membership_needs_no_date():
    # Returns before it reads anything: no session is needed.
    asyncio.run(_require_expiry_for_breed(APHA.id, None, None, is_life=True))


def test_the_profile_edit_ticks_life():
    row = a_member(expires=date(2027, 6, 14))
    out, _ = _update(row, [], is_life=True)
    assert (out.is_life, out.expires_at) == (True, None)


def test_the_create_body_takes_life():
    body = ExhibitorRegistrationCreate(association_id=uuid4(), member_number="1", is_life=True)
    assert body.is_life and body.expires_at is None


# ── Where the office reads it ─────────────────────────────────────────────────

def test_the_desk_reads_a_life_membership_as_current():
    check = _build_check("exhibitor_membership", "A-1", None, APHA, as_of=date(2026, 6, 1), is_life=True)
    assert (check["lapsed"], check["is_life"]) == (False, True)


def test_the_desk_says_when_a_cards_year_ended_before_the_show():
    ended = _build_check(
        "exhibitor_membership", "A-1", None, APHA, as_of=date(2027, 3, 7), card="Amateur", card_year=2026,
    )
    assert (ended["card_year"], ended["card_year_ended"]) == (2026, True)
    current = _build_check(
        "exhibitor_membership", "A-1", None, APHA, as_of=date(2026, 6, 1), card="Amateur", card_year=2026,
    )
    assert current["card_year_ended"] is False
    assert _build_check("exhibitor_membership", "A-1", None, APHA)["card_year_ended"] is None


def test_the_export_says_life_and_has_a_card_year_column():
    from tests.test_data_export import APHA as EXPORT_APHA, EXHIBITOR_ONE, a_person, a_record, fields_by_key

    person = a_person(memberships={
        EXPORT_APHA: {"number": "M-900", "expires_at": None, "is_life": True, "card": "Amateur", "card_year": 2026},
    })
    export = build_data_export(a_record(people={EXHIBITOR_ONE: person}))
    fields = fields_by_key(export)
    assert fields["member_card_year:APHA"]["label"] == "APHA card year"
    assert fields["member_card_year:APHA"]["default"]
    assert fields["member_expires:APHA"]["default"]
    assert not fields["member_card_year:WSCA"]["default"]
    row = export["placings"][0]
    assert (row["member_expires:APHA"], row["member_card_year:APHA"]) == ("Life", 2026)


# ── Merging two records ───────────────────────────────────────────────────────

def test_the_same_card_for_another_year_is_a_conflict():
    assert card_choice(a_member(YEARLY, year=2025), a_member(YEARLY, year=2026)) == "conflict"
    assert membership_choice(a_member(YEARLY, year=2025), a_member(YEARLY, year=2026)) == "conflict"


def test_a_year_only_the_other_record_gives_fills_the_blank():
    assert card_choice(a_member(YEARLY), a_member(YEARLY, year=2026)) == OTHER
    assert card_choice(a_member(YEARLY, year=2026), a_member(YEARLY)) is None
    assert card_choice(a_member(YEARLY, year=2026), a_member(YEARLY, year=2026)) is None


def test_life_against_a_date_is_a_conflict_and_life_fills_no_date():
    assert membership_choice(a_member(), a_member(life=True)) == "conflict"
    assert membership_choice(a_member(expires=None), a_member(life=True)) == OTHER
    assert membership_choice(a_member(life=True), a_member(life=True)) is None


def test_the_merge_says_the_year_and_life():
    assert _membership_text(a_member(YEARLY, year=2026, life=True)) == "A-1 · Amateur, 2026 card · life membership"
    assert _membership_text(a_member(WITH_MEMBERSHIP)) == "A-1 · Individual card · expires 2027-06-14"
