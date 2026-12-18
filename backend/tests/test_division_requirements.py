"""Show Rules, Entry Requirements (migration 225): what an entry in a division
needs, where the organizer said so -- and nothing where it did not.

They flag, never refuse; these pin which flags an entry gets.
"""
from types import SimpleNamespace

from division_requirements import (
    RELATIONSHIP_REQUIRED,
    STATEMENT_KIND,
    STATEMENT_REQUIRED,
    entry_issues,
    requirements_summary,
    wants_statement,
)


def division(**overrides):
    values = dict(
        name="Amateur",
        requires_relationship_to_owner=False,
        attestation_text=None,
        required_card=None,
    )
    values.update(overrides)
    return SimpleNamespace(**values)


def issues(div, *, relationship=None, signed=False):
    return entry_issues(div, relationship=relationship, signed_statement=signed)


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


# ── A required card: retired for now (2026-12-17) ───────────────────────────

def test_a_card_a_division_still_has_stored_asks_nothing():
    # What an organizer typed before the card was retired stays on the row,
    # and neither flags an entry nor reaches the entry screens.
    assert issues(division(required_card="Amateur")) == []
    assert requirements_summary(division(required_card="Amateur")) is None


# ── Both ────────────────────────────────────────────────────────────────────

def test_every_requirement_unmet_is_its_own_flag():
    div = division(requires_relationship_to_owner=True, attestation_text="Statement", required_card="Amateur")
    assert [i["code"] for i in issues(div)] == [RELATIONSHIP_REQUIRED, STATEMENT_REQUIRED]
    assert requirements_summary(div) == {
        "requires_relationship_to_owner": True,
        "attestation_text": "Statement",
    }


def test_the_class_id_rides_on_each_flag():
    [issue] = entry_issues(
        division(attestation_text="Statement"),
        relationship=None,
        signed_statement=False,
        class_id="abc",
    )
    assert issue["class_id"] == "abc"
