"""A body's class list, offered to a show (2026-12-23).

Three things the owner decided, each tested here:

* a class picked from a list is called on the schedule what the list calls it,
  with its division in front only where the list's name alone is ambiguous;
* a show read off its bill keeps the bill's classes and names, and is offered a
  code for each from the breed association's list -- only where exactly one
  class on the list says the same thing;
* the office settles those codes on the confirm page, and a code it sends must
  be on the list, or be the one the bill printed.
"""
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from class_catalog_match import ListIndex, match, match_codes, words
from showbill_import import settled_class_codes
from standard_classes import gives_codes, show_class_names


def row(code, name, division):
    return SimpleNamespace(id=uuid4(), code=code, name=name, division=division, sort_order=0)


APHA = [
    row("WP1", "Western Pleasure All Ages", "Open"),
    row("WP3", "Sr Western Pleasure", "Open"),
    row("AWP1", "Am Western Pleasure", "Amateur"),
    row("YWP2", "Y Western Pleasure 13 & Under", "Youth"),
    row("NAWP", "NA Western Pleasure", "Novice Amateur"),
]
AQHA = [
    row("242000", "WESTERN PLEASURE", "Amateur"),
    row("442000", "WESTERN PLEASURE", "Youth"),
    row("242001", "WESTERN PLEASURE - Level 1", "Amateur"),
    row("142000", "JUNIOR WESTERN PLEASURE", "Open"),
]


# ── The name a picked class takes ────────────────────────────────────────────

def test_a_name_the_list_prints_once_is_kept_as_printed():
    names = show_class_names(APHA)
    assert [names[r.id] for r in APHA] == [r.name for r in APHA]


def test_a_name_printed_under_two_divisions_takes_its_division_in_front():
    names = show_class_names(AQHA)
    assert names[AQHA[0].id] == "Amateur WESTERN PLEASURE"
    assert names[AQHA[1].id] == "Youth WESTERN PLEASURE"
    # Said once, so left alone.
    assert names[AQHA[2].id] == "WESTERN PLEASURE - Level 1"
    assert names[AQHA[3].id] == "JUNIOR WESTERN PLEASURE"


def test_only_the_breed_association_the_show_runs_under_gives_codes():
    apha, nrha = uuid4(), uuid4()
    show = SimpleNamespace(breed_association_id=apha)
    assert gives_codes(show, apha)
    assert not gives_codes(show, nrha)
    assert not gives_codes(SimpleNamespace(breed_association_id=None), apha)


# ── Matching a bill's class to the list ──────────────────────────────────────

def test_abbreviations_are_read_as_the_words_they_stand_for():
    assert words("Am Western Pleasure") == words("Amateur Western Pleasure")
    assert words("NA Western Pleasure") == words("Novice Amateur Western Pleasure")
    assert words("Y Western Pleasure 13 & Under") == words("Youth Western Pleasure 13 and Under")
    assert words("Jr. Trail") == words("Junior Trail")
    assert words("Walk/Trot Equitation") == words("Walk-Trot Equitation")


def test_a_bill_class_finds_the_list_row_that_says_the_same_words():
    assert match("Amateur Western Pleasure", None, APHA).code == "AWP1"
    assert match("Youth Western Pleasure 13 & Under", None, APHA).code == "YWP2"
    assert match("Senior Western Pleasure", None, APHA).code == "WP3"


def test_the_bills_division_heading_is_read_with_the_class():
    # AQHA prints the division beside the name, not in it.
    assert match("Western Pleasure", "Amateur", AQHA).code == "242000"
    assert match("Western Pleasure", "Youth", AQHA).code == "442000"
    assert match("Junior Western Pleasure", None, AQHA).code == "142000"


def test_all_ages_and_at_halter_say_nothing_a_bill_must_repeat():
    # APHA's real wording: "A" for Amateur, and the all-ages class says so.
    listed = [
        row("AWP1", "A Western Pleasure All Ages", "Amateur"),
        row("AWP2", "A Jr Western Pleasure (5 & Under)", "Amateur"),
        row("ASH1", "Showmanship at Halter", "Amateur"),
        row("YSH1", "Showmanship at Halter", "Youth"),
    ]
    assert match("Amateur Western Pleasure", None, listed).code == "AWP1"
    assert match("Western Pleasure", "Amateur", listed).code == "AWP1"
    assert match("Amateur Showmanship", None, listed).code == "ASH1"
    assert match("Showmanship", "Youth", listed).code == "YSH1"
    # Without its division the bill's Showmanship could be either.
    assert match("Showmanship", None, listed) is None


def test_an_ambiguous_class_is_left_for_the_office():
    # Amateur and Youth both run a WESTERN PLEASURE: the bill must say which.
    assert match("Western Pleasure", None, AQHA) is None
    assert match("Western Pleasure", "Ranch", AQHA) is None
    assert match("Halter Mares", None, APHA) is None


def test_a_code_the_bill_printed_stands_and_is_matched_by_code():
    found = match_codes(
        [
            {"name": "Whatever the bill calls it", "association_class_code": "wp3"},
            {"name": "Amateur Western Pleasure", "association_class_code": None},
            {"name": "Something else", "association_class_code": "NOPE"},
        ],
        APHA,
    )
    assert [f.code if f else None for f in found] == ["WP3", "AWP1", None]


def test_a_list_without_codes_offers_nothing_to_match():
    uncoded = [row(None, "Western Pleasure", "Open")]
    assert match_codes([{"name": "Western Pleasure"}], uncoded) == [None]
    assert ListIndex(uncoded).match("Western Pleasure", None).code is None


# ── Settling the codes on the confirm page ───────────────────────────────────

BREED = uuid4()
EXTRACTED = {
    "classes": [
        {"name": "Amateur Western Pleasure", "association_class_code": None},
        {"name": "Sr Western Pleasure", "association_class_code": "WP3"},
        {"name": "Ranch Riding", "association_class_code": None},
    ]
}
RESOLVED = {
    "class_codes": {
        str(BREED): [{"code": "AWP1"}, {"code": "WP3"}, None],
    }
}


def test_left_alone_the_bills_codes_and_the_matches_stand():
    assert settled_class_codes(EXTRACTED, RESOLVED, BREED, None, set()) == ["AWP1", "WP3", None]


def test_an_open_show_keeps_no_code():
    assert settled_class_codes(EXTRACTED, RESOLVED, None, None, set()) is None


def test_the_offices_choice_wins_including_no_code():
    chosen = [None, "WP3", "RR1"]
    assert settled_class_codes(EXTRACTED, RESOLVED, BREED, chosen, {"RR1"}) == [None, "WP3", "RR1"]


def test_a_code_the_office_sends_must_be_on_the_list_or_the_bills():
    with pytest.raises(HTTPException) as err:
        settled_class_codes(EXTRACTED, RESOLVED, BREED, [None, None, "MADE-UP"], {"RR1"})
    assert err.value.status_code == 400
    # The bill's own code is allowed even where the list lacks it.
    assert settled_class_codes(EXTRACTED, RESOLVED, BREED, [None, "WP3", None], set())[1] == "WP3"
