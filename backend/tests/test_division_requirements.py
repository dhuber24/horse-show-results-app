"""Show Rules, Entry Requirements (migration 225): what an entry in a division
needs, where the organizer said so -- and nothing where it did not.

They flag, never refuse; these pin which flags an entry gets.
"""
from datetime import date
from types import SimpleNamespace

from division_requirements import (
    CARD_REQUIRED,
    RELATIONSHIP_REQUIRED,
    STATEMENT_KIND,
    STATEMENT_REQUIRED,
    card_kind_key,
    entry_issues,
    holds_card,
    requirements_summary,
    wants_statement,
)

LAST_DAY = date(2026, 6, 3)


def division(**overrides):
    values = dict(
        name="Amateur",
        requires_relationship_to_owner=False,
        attestation_text=None,
        required_card=None,
    )
    values.update(overrides)
    return SimpleNamespace(**values)


def card(kind, year=2026):
    return SimpleNamespace(division=kind, valid_year=year)


def issues(div, *, relationship=None, signed=False, cards=()):
    return entry_issues(
        div, relationship=relationship, signed_statement=signed, cards=cards, show_last_day=LAST_DAY
    )


# ── Off: nothing asked, nothing flagged ─────────────────────────────────────

def test_a_division_that_asks_nothing_flags_nothing():
    assert issues(division()) == []
    assert requirements_summary(division()) is None


def test_a_class_with_no_division_flags_nothing():
    assert issues(None) == []
    assert requirements_summary(None) is None


# ── Relationship to owner ───────────────────────────────────────────────────

def test_relationship_asked_and_missing_is_flagged():
    [issue] = issues(division(requires_relationship_to_owner=True))
    assert issue["code"] == RELATIONSHIP_REQUIRED
    assert issue["severity"] == "warning"


def test_relationship_asked_and_given_is_not():
    assert issues(division(requires_relationship_to_owner=True), relationship="Self") == []


def test_a_blank_relationship_is_no_answer():
    [issue] = issues(division(requires_relationship_to_owner=True), relationship="   ")
    assert issue["code"] == RELATIONSHIP_REQUIRED


# ── Signed statement ────────────────────────────────────────────────────────

def test_statement_asked_and_unsigned_is_flagged():
    [issue] = issues(division(attestation_text="I have not won $5,000."))
    assert issue["code"] == STATEMENT_REQUIRED


def test_statement_signed_is_not():
    assert issues(division(attestation_text="I have not won $5,000."), signed=True) == []


def test_the_division_statement_tick_and_the_pre_225_one_both_sign():
    assert wants_statement([STATEMENT_KIND])
    assert wants_statement(["novice_eligibility"])
    assert not wants_statement([])
    assert not wants_statement(None)


# ── Competition card ────────────────────────────────────────────────────────

def test_card_asked_and_none_on_file_is_flagged():
    [issue] = issues(division(required_card="Amateur"))
    assert issue["code"] == CARD_REQUIRED


def test_a_current_card_of_that_kind_satisfies_it():
    assert issues(division(required_card="Amateur"), cards=[card("Amateur")]) == []


def test_last_years_card_does_not():
    [issue] = issues(division(required_card="Amateur"), cards=[card("Amateur", 2025)])
    assert issue["code"] == CARD_REQUIRED


def test_a_card_of_another_kind_does_not():
    [issue] = issues(division(required_card="Amateur"), cards=[card("Novice Amateur")])
    assert issue["code"] == CARD_REQUIRED


def test_kinds_match_however_they_were_typed_or_filed():
    assert card_kind_key("Novice Amateur") == card_kind_key("NOVICE_AMATEUR") == card_kind_key("novice  amateur")
    assert holds_card([card("YOUTH_WALK_TROT_11_18")], "Youth Walk-Trot 11-18", LAST_DAY)


# ── All three ───────────────────────────────────────────────────────────────

def test_every_requirement_unmet_is_its_own_flag():
    div = division(requires_relationship_to_owner=True, attestation_text="Statement", required_card="Amateur")
    assert [i["code"] for i in issues(div)] == [RELATIONSHIP_REQUIRED, STATEMENT_REQUIRED, CARD_REQUIRED]
    assert requirements_summary(div) == {
        "requires_relationship_to_owner": True,
        "attestation_text": "Statement",
        "required_card": "Amateur",
    }


def test_the_class_id_rides_on_each_flag():
    [issue] = entry_issues(
        division(required_card="Amateur"),
        relationship=None,
        signed_statement=False,
        cards=(),
        show_last_day=LAST_DAY,
        class_id="abc",
    )
    assert issue["class_id"] == "abc"
