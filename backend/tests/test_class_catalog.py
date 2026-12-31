"""A body's class list, offered to a show (2026-12-23).

Two things the owner decided, each tested here:

* a class picked from a list is called on the schedule what the list calls it,
  with its division in front only where the list's name alone is ambiguous;
* a class off a bill, or typed, is a class on an association's list only where
  exactly one there says the same thing.

Whose each class on a bill is, and its code, is `test_showbill_classes.py`'s.
"""
from types import SimpleNamespace
from uuid import uuid4

from class_catalog_match import ListIndex, match, words
from standard_classes import gives_codes, names_on_schedule, show_class_names
from tests.factories import make_association, show_under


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
    apha, aqha, nrha = make_association("APHA"), make_association("AQHA"), make_association("NRHA", "club")
    both = show_under(apha, aqha, clubs=[nrha])
    assert gives_codes(both, apha.id) and gives_codes(both, aqha.id)
    assert not gives_codes(both, nrha.id)
    assert not gives_codes(show_under(aqha), apha.id)
    assert not gives_codes(show_under(), apha.id)


def test_a_name_on_both_lists_says_whose_it_is_at_a_show_under_both():
    apha, aqha = make_association("APHA"), make_association("AQHA")
    lists = [
        (apha, [row("BM1", "Broodmares", "Open"), row("TR1", "Trail", "Open")]),
        (aqha, [row("170000", "BROODMARES", "Open"), row("160000", "TRAIL", "Amateur"), row("460000", "TRAIL", "Youth")]),
    ]

    def names(show, scheduled=(), lists=lists):
        named = names_on_schedule(show, lists, scheduled)
        return [[named[r.id] for r in rows] for _body, rows in lists]

    quarter = ["Amateur TRAIL", "Youth TRAIL"]
    both = show_under(apha, aqha)
    assert names(both) == [["Broodmares (APHA)", "Trail"], ["BROODMARES (AQHA)", *quarter]]
    # One on the schedule already keeps its name.
    ran = [SimpleNamespace(name="Broodmares", association_id=apha.id)]
    assert names(both, ran) == [["Broodmares", "Trail"], ["BROODMARES (AQHA)", *quarter]]
    # Under AQHA alone there is only AQHA's list to take them from.
    assert names(show_under(aqha), lists=lists[1:]) == [["BROODMARES", *quarter]]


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


def test_classes_that_say_the_same_words_are_told_apart_by_their_order():
    # Each pair is AQHA's, in one division.
    listed = [
        row("109000", "GET OF SIRE", "Open"),
        row("109100", "SIRE AND GET", "Open"),
        row("205506", "TWO-YEAR-OLD MARES - Level 3", "Amateur"),
        row("205603", "THREE-YEAR-OLD MARES - Level 2", "Amateur"),
    ]
    assert match("Get of Sire", "Open", listed).code == "109000"
    assert match("Sire & Get", "Open", listed).code == "109100"
    assert match("2-Year-Old Mares, Level 3", "Amateur", listed).code == "205506"
    # As a schedule has it, with its division in front.
    assert match("Amateur Three-Year-Old Mares - Level 2", "Amateur", listed).code == "205603"
    # In neither's order, it could be either.
    assert match("Level 2 Three-Year-Old Mares", "Amateur", listed) is None


def test_a_class_that_names_no_division_is_the_open_one():
    # A bill's *Two Year Old Mares* is between its Amateur ones and its Youth ones.
    listed = [
        row("105500", "TWO-YEAR-OLD MARES", "Open"),
        row("205500", "TWO-YEAR-OLD MARES", "Amateur"),
        row("405500", "TWO-YEAR-OLD MARES", "Youth"),
        row("212000", "SHOWMANSHIP AT HALTER", "Amateur"),
        row("412000", "SHOWMANSHIP AT HALTER", "Youth"),
    ]
    # The reader has the horse's age as its division, where the bill gives no rider's.
    assert match("Two Year Old Mares", "Two Year Old", listed).code == "105500"
    assert match("Amateur Two Year Old Mares", None, listed).code == "205500"
    # Nobody runs an open Showmanship, so that one is not known.
    assert match("Showmanship", None, listed) is None


def test_a_bill_leaves_out_what_goes_without_saying():
    listed = [
        row("240000", "WESTERN HORSEMANSHIP", "Amateur"),
        row("252000", "HUNT SEAT EQUITATION", "Amateur"),
        row("253000", "EQUITATION OVER FENCES", "Amateur"),
        row("277000", "PERFORMANCE HALTER GELDINGS", "Amateur"),
        row("AMH7", "A Halter, Geldings All Ages", "Amateur"),
        row("WT15", "Y Walk-Trot Hunter Under Saddle 11-18", "Youth Walk-Trot"),
        row("26000", "AM - Ranch Horsemanship", "Amateur"),
    ]
    assert match("Amateur Horsemanship", None, listed).code == "240000"
    assert match("Amateur Equitation", None, listed).code == "252000"
    assert match("Amateur Hunt Seat Equitation Over Fences", None, listed).code == "253000"
    assert match("Amateur Performance Geldings", None, listed).code == "277000"
    assert match("Amateur Geldings", None, listed).code == "AMH7"
    assert match("Youth WT Hunter Under Saddle Ages 11-18", "Youth Walk-Trot 11-18", listed).code == "WT15"
    # Said to be something else, it is not that one.
    assert match("Amateur Bareback Horsemanship", None, listed) is None


def test_an_ambiguous_class_is_left_for_the_office():
    # Amateur and Youth both run a WESTERN PLEASURE: the bill must say which.
    assert match("Western Pleasure", None, AQHA) is None
    assert match("Western Pleasure", "Ranch", AQHA) is None
    assert match("Halter Mares", None, APHA) is None


def test_a_list_without_codes_still_says_a_class_is_on_it():
    uncoded = ListIndex([row(None, "Western Pleasure", "Open")])
    assert uncoded.match("Western Pleasure", None).code is None and uncoded.by_code == {}
