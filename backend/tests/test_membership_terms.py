"""A base membership's number, and when it runs out (migrations 232, 233).

The number is asked for only where the association gives its members one: not
WSCA, MNSPHC or any saddle club, whose membership is on file without it.

A life membership has no date and never lapses, and any membership may be one,
a youth one too (the owner, 2026-12-22). The rider card on it is
`test_membership_cards`. Display only: nothing here refuses
an entry or flags one.
"""
import asyncio
from datetime import date

import pytest
from fastapi import HTTPException
from uuid import uuid4

from exhibitor_merge import OTHER, membership_choice
from membership_terms import (
    changed_dates,
    lapsed,
    member_value,
    new_dates,
    numbers_members,
)
from models import Association
from routers.people import _exhibitor_reg_out, _member_number, _require_expiry_for_breed
from routers.show_office import _build_check
from schemas import ExhibitorRegistrationCreate
from tests.test_membership_cards import (
    APHA,
    INDIVIDUAL,
    JUNE,
    WSCA,
    YOUTH,
    _CardsDb,
    _export,
    _listed,
    _ShowCopy,
    _update,
    a_membership,
    an_association,
)

# A club from the public club list: told by its type, with nothing set on it.
SADDLE_CLUB = Association(id=uuid4(), code="LAKERS", name="Lake Region Riders", association_type="saddle_club")
NUMBER_NONE = pytest.mark.parametrize("association", [WSCA, SADDLE_CLUB], ids=lambda body: body.code)


# ── The number, where the association gives one ───────────────────────────────

def test_a_number_is_asked_for_only_where_the_association_gives_one():
    assert numbers_members(APHA)
    assert not numbers_members(WSCA) and not numbers_members(SADDLE_CLUB)
    # One added before the question was asked of it numbers its members.
    assert numbers_members(Association(code="NEW", association_type="club"))


def test_the_association_list_says_whose_id_may_be_left_blank():
    listed = _listed(*(
        an_association(code=code, association_type=kind, issues_member_numbers=numbers)
        for code, kind, numbers in [("APHA", "breed", True), ("WSCA", "club", False), ("LAKERS", "saddle_club", True)]
    ))
    assert [(row.code, row.issues_member_numbers) for row in listed] == [
        ("APHA", True), ("WSCA", False), ("LAKERS", False),
    ]


def _number(association, sent):
    return asyncio.run(_member_number(association.id, sent, _CardsDb(association=association)))


@NUMBER_NONE
@pytest.mark.parametrize("sent", [None, "", "   "])
def test_a_membership_there_is_saved_without_one(association, sent):
    assert _number(association, sent) is None


@NUMBER_NONE
def test_a_number_given_there_anyway_is_kept(association):
    assert _number(association, " 77 ") == "77"


@pytest.mark.parametrize("sent", [None, "", "   "])
def test_a_blank_number_is_refused_where_the_association_gives_one(sent):
    with pytest.raises(HTTPException) as refused:
        _number(APHA, sent)
    assert (refused.value.status_code, refused.value.detail) == (422, "Enter the APHA membership ID.")


@pytest.mark.parametrize("sent", [None, ""])
def test_a_number_typed_only_because_it_was_asked_for_comes_off_again(sent):
    row = a_membership(association=WSCA, number="none")
    out, _ = _update(row, member_number=sent)
    assert out.member_number is None and row.expires_at == JUNE
    # APHA gave theirs, so it stays; an edit that leaves it out leaves it alone.
    numbered = a_membership()
    with pytest.raises(HTTPException):
        _update(numbered, member_number=sent)
    assert _update(numbered, is_life=True)[0].member_number == "A-1"


def test_a_show_takes_a_membership_without_a_number_on_the_same_terms(monkeypatch):
    show = _ShowCopy(monkeypatch, cards=(), association=WSCA)
    assert show.add(member_number=None)["member_number"] is None and show.committed
    show = _ShowCopy(monkeypatch)
    with pytest.raises(HTTPException) as refused:
        show.add(member_number=None)
    assert refused.value.status_code == 422
    assert not show.committed

    mine = a_membership(association=WSCA, number="none")
    show = _ShowCopy(monkeypatch, profile=[mine], cards=(), association=WSCA)
    assert show.update(mine.id, member_number=None)["member_number"] is None
    assert mine.member_number == "none"  # the profile's is theirs to change


def test_the_desk_and_the_export_read_it_as_a_member_and_not_as_missing():
    assert member_value(a_membership(association=WSCA, number=None)) == "member"
    assert member_value(a_membership()) == "A-1"
    fields, row = _export(number=None)
    assert row["member:APHA"] == "Member" and fields["member:APHA"]["default"]
    assert (row["member:WSCA"], fields["member:WSCA"]["default"]) == (None, False)


def test_two_records_without_a_number_agree():
    mine = {"association": WSCA, "number": None}
    assert membership_choice(a_membership(**mine), a_membership(**mine)) is None
    assert membership_choice(a_membership(**mine), a_membership(association=WSCA, number="77")) == OTHER


# ── A date, or for life ───────────────────────────────────────────────────────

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
    dated, life = a_membership(), a_membership(life=True)
    assert changed_dates(dated, {"is_life": True}) == (True, None)
    assert changed_dates(life, {"expires_at": JUNE}) == (False, JUNE)
    assert changed_dates(life, {"is_life": False, "expires_at": None}) == (False, None)
    assert changed_dates(life, {"member_number": "A-2"}) is None
    with pytest.raises(HTTPException):
        changed_dates(life, {"is_life": True, "expires_at": JUNE})


def test_a_life_breed_membership_needs_no_date():
    # Returns before it reads anything: no session is needed.
    asyncio.run(_require_expiry_for_breed(APHA.id, None, None, is_life=True))


def test_the_profile_edit_ticks_life():
    out, _ = _update(a_membership(kind=INDIVIDUAL), is_life=True)
    assert (out.is_life, out.expires_at) == (True, None)
    assert _exhibitor_reg_out(a_membership(life=True)).is_life


def test_the_create_body_takes_life():
    body = ExhibitorRegistrationCreate(association_id=uuid4(), member_number="1", is_life=True)
    assert body.is_life and body.expires_at is None


# ── Nothing checks a membership's type against Life ───────────────────────────

@pytest.mark.parametrize("row, body", [
    (a_membership(kind=YOUTH), {"is_life": True}),
    (a_membership(kind=INDIVIDUAL, life=True), {"membership_type_id": YOUTH.id}),
])
def test_a_youth_membership_may_be_a_life_one_on_the_profile(row, body):
    # The owner, 2026-12-22: GaitDesk does no validation with the youth type.
    out, _ = _update(row, **body)
    assert (out.membership_type, out.is_life) == ("Youth", True)


def test_a_show_takes_a_youth_life_membership_too(monkeypatch):
    show = _ShowCopy(monkeypatch)
    show.add(membership_type_id=YOUTH.id, is_life=True)
    assert show.committed
    mine = a_membership(kind=YOUTH)
    show = _ShowCopy(monkeypatch, profile=[mine])
    show.update(mine.id, is_life=True)
    assert show.committed


# ── Where the office reads it ─────────────────────────────────────────────────

def test_the_desk_reads_a_life_membership_as_current():
    check = _build_check("exhibitor_membership", "A-1", None, APHA, as_of=date(2026, 6, 1), is_life=True)
    assert (check["lapsed"], check["is_life"]) == (False, True)


def test_the_export_says_life():
    fields, row = _export(expires_at=None, is_life=True)
    assert row["member_expires:APHA"] == "Life"
    assert fields["member_expires:APHA"]["default"]


def test_life_against_a_date_is_a_conflict_and_life_fills_no_date():
    assert membership_choice(a_membership(), a_membership(life=True)) == "conflict"
    assert membership_choice(a_membership(expires=None), a_membership(life=True)) == OTHER
    assert membership_choice(a_membership(life=True), a_membership(life=True)) is None
