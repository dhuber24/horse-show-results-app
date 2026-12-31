"""An association's divisions, age splits and events, read off its class list
(2026-12-27): what the Divisions & Events page offers, and where a class picked
from the list files on a show that uses the splits. Names are those APHA's 2027
list prints, and below them NSBA's, NRHA's and AQHA's.
"""
from types import SimpleNamespace

import pytest

from association_names import (
    NameWithAges,
    division_choices,
    division_for,
    division_on_show,
    event_choices,
    printed_ages,
)


def row(division, name):
    return SimpleNamespace(division=division, name=name)


APHA = [
    row("Youth", "Y Trail 18 & Under"),
    row("Youth", "Y Trail 13 & Under"),
    row("Youth", "Y Western Pleasure 18 & Under"),
    row("Youth", "Y Western Pleasure 13 & Under"),
    row("Youth", "Y Halter Mares All Ages"),
    row("Youth", "Y Jr Halter Mares (2 & Under)"),
    row("Youth", "Y Lead Line Age 3-8 (Regular & SPB)"),
    row("Youth Walk-Trot", "Y Walk-Trot Trail 5-10"),
    row("Youth Walk-Trot", "Y Walk-Trot Trail 11-18"),
    row("Youth Walk-Trot", "Y Walk-Trot Western Pleasure 5-10"),
    row("Youth Walk-Trot", "Y Walk-Trot Western Pleasure 11-18"),
    row("Amateur", "A Trail All Ages"),
    row("Amateur", "A Masters Trail 50 & Over"),
    row("Amateur", "A Masters Western Pleasure 50 & Over"),
    row("Amateur", "A Masters English Versatility Pattern"),
    row("Amateur", "A Jr Western Pleasure (5 & Under)"),
    row("Novice Amateur", "NA Trail All Ages"),
    row("Novice Amateur", "NA Boxing All Ages"),
    row("Open", "Junior Stallions, 2 & Under"),
    row("Open", "Senior Mares, 3 & Over"),
    row("Open", "Trail All Ages"),
    row("Calas & Colas (Mexico Only)", "Calas All Ages"),
]
CHOICES = division_choices("APHA", APHA)
BY_NAME = {c.name: c for c in CHOICES}


def test_ages_are_read_off_the_end_of_a_name_and_never_out_of_brackets():
    assert printed_ages("Y Trail 13 & Under") == (None, 13)
    assert printed_ages("A Masters Trail 50 & Over") == (50, None)
    assert printed_ages("Y Walk-Trot Trail 5-10") == (5, 10)
    assert printed_ages("Longe Line (Zone 12, 13, 14 only) 50 & Over") == (50, None)
    assert printed_ages("A Jr Western Pleasure (5 & Under)") == (None, None)
    assert printed_ages("Trail All Ages") == (None, None)


def test_the_divisions_are_the_lists_own_without_the_heading_that_is_two_events():
    assert [c.name for c in CHOICES] == ["Amateur", "Novice Amateur", "Open", "Youth", "Youth Walk-Trot"]


def test_a_division_splits_where_the_list_prints_riders_ages():
    assert BY_NAME["Youth"].splits == (
        NameWithAges("Youth 13 & Under", None, 13),
        NameWithAges("Youth 18 & Under", None, 18),
    )
    assert BY_NAME["Youth Walk-Trot"].splits == (
        NameWithAges("Youth Walk-Trot 5-10", 5, 10),
        NameWithAges("Youth Walk-Trot 11-18", 11, 18),
    )
    assert BY_NAME["Amateur"].splits == (NameWithAges("Amateur"), NameWithAges("Amateur Masters", 50, None))


def test_ages_printed_after_the_division_are_read_there_and_nowhere_else():
    assert printed_ages("Amateur 50 & Over Trail", "Amateur") == (50, None)
    assert printed_ages("Novice Amateur  50 & over Trail", "novice amateur") == (50, None)
    assert printed_ages("Youth 14-18 Reining", "Youth") == (14, 18)
    assert printed_ages("Youth Rookie 18 & Under Reining", "Youth") == (None, None)
    assert printed_ages("Amateur 50 & Over Trail") == (None, None)


NSBA = [
    row(division, f"{prefix} {event}")
    for division, prefix in (
        ("Amateur", "Amateur"), ("Amateur", "Amateur 50 & Over"),
        ("Novice Amateur", "Novice Amateur"), ("Novice Amateur", "Novice Amateur 50 & Over"),
        ("Youth", "Youth"), ("Open", "Junior"), ("Open", "Senior"),
    )
    for event in ("Western Pleasure", "Trail", "Showmanship at Halter")
]


def test_ages_beside_a_class_for_everybody_stand_beside_the_division():
    """NSBA has Amateur Trail and Amateur 50 & Over Trail, so neither takes the
    other's place, and Amateur is not split by them."""
    choices = {c.name: c for c in division_choices("NSBA", NSBA)}
    assert choices["Amateur"].splits == (
        NameWithAges("Amateur"), NameWithAges("Amateur 50 & Over", 50, None),
    )
    assert choices["Novice Amateur"].splits[1] == NameWithAges("Novice Amateur 50 & Over", 50, None)
    assert (choices["Amateur"].age_min, choices["Amateur"].age_max) == (None, None)
    assert choices["Youth"].splits == choices["Open"].splits == ()
    # APHA's Youth has its 13 & Under in place of everybody, so that one is split.
    assert NameWithAges("Youth") not in BY_NAME["Youth"].splits


def test_a_show_files_a_class_beside_its_division_where_it_has_that():
    choices = division_choices("NSBA", NSBA)
    trail = row("Amateur", "Amateur 50 & Over Trail")
    assert division_on_show("NSBA", trail, choices, ["Amateur", "Amateur 50 & Over"]) == "Amateur 50 & Over"
    assert division_on_show("NSBA", trail, choices, ["Amateur"]) == "Amateur"


def test_nrhas_one_event_splits_no_division():
    nrha = [row("Youth", "Youth 13 & Under Reining"), row("Youth", "Youth 14-18 Reining"), row("Open", "Open Reining")]
    assert [(c.name, c.splits) for c in division_choices("NRHA", nrha)] == [("Open", ()), ("Youth", ())]
    assert [e.name for e in event_choices("NRHA", nrha)] == ["Reining"]


def test_a_horses_age_is_no_split():
    assert BY_NAME["Open"].splits == ()
    assert BY_NAME["Novice Amateur"].splits == ()


def test_a_division_left_whole_takes_in_every_split():
    whole = {c.name: (c.age_min, c.age_max) for c in CHOICES}
    assert whole["Youth"] == (None, 18)
    assert whole["Youth Walk-Trot"] == (5, 18)
    # The list prints no youngest age for an Amateur, so none is offered.
    assert whole["Amateur"] == (None, None)
    assert whole["Open"] == (None, None)


def test_events_are_the_names_classes_file_under_each_once():
    events = {e.name: e for e in event_choices("APHA", APHA)}
    assert list(events) == sorted(events, key=str.casefold)
    assert events["Trail"].default_score_type == "pattern"
    assert events["Working Cow Horse"].note == "includes Boxing"
    assert events["Calas"].note == "Mexico only"
    assert "Lead Line" in events


def test_no_list_loaded_offers_nothing():
    assert division_choices("APHA", []) == []
    assert event_choices("APHA", []) == []


def files_under(division, name, *on_show):
    return division_on_show("APHA", row(division, name), CHOICES, on_show)


def test_a_picked_class_files_under_the_split_the_show_has():
    split = ("Youth 13 & Under", "Youth 18 & under", "Amateur", "Amateur Masters")
    assert files_under("Youth", "Y Trail 13 & Under", *split) == "Youth 13 & Under"
    assert files_under("Youth", "Y Trail 18 & Under", *split) == "Youth 18 & Under"
    assert files_under("Amateur", "A Masters Trail 50 & Over", *split) == "Amateur Masters"
    assert files_under("Amateur", "A Masters English Versatility Pattern", *split) == "Amateur Masters"
    assert files_under("Amateur", "A Trail All Ages", *split) == "Amateur"


def test_a_class_for_the_whole_division_goes_to_the_split_that_covers_it():
    assert files_under("Youth", "Y Halter Mares All Ages", "Youth 13 & Under", "Youth 18 & Under") == "Youth 18 & Under"
    assert files_under("Youth", "Y Halter Mares All Ages", "Youth", "Youth 18 & Under") == "Youth"


def test_a_show_without_splits_files_as_the_list_says():
    assert files_under("Youth", "Y Trail 13 & Under", "Youth") == "Youth"
    assert files_under("Youth", "Y Trail 13 & Under") == "Youth"
    assert files_under("Amateur", "A Masters Trail 50 & Over", "Amateur") == "Amateur"
    # Another association's list, whose splits are not read.
    assert division_on_show("PtHA", row("Youth", "YA - Trail 13 & Under"), (), ("Youth 13 & Under",)) == "Youth"


# ── AQHA's, whose headings are four and whose names say the rest (2026-12-29) ─


EVENTS = ("TRAIL", "REINING", "WESTERN RIDING")
AQHA = [
    *(
        row("Amateur", f"{select}{event}{level}")
        for event in EVENTS
        for select in ("", "SELECT ")
        for level in ("", " - Rookie", " - Level 1", " - Level 2", " - Level 3")
    ),
    *(
        row("Youth", f"{event}{ages}{level}")
        for event in EVENTS
        for ages in ("", " 13 AND UNDER", " 14-18")
        for level in ("", " - Rookie", " - Level 1", " - Level 2", " - Level 3")
    ),
    *(row("Youth", f"{event} {ages}") for event in EVENTS for ages in ("11 AND UNDER", "12-14", "15-18")),
    # Two events have a Rookie class at this age, and none at the ages beside it.
    row("Youth", "BARREL RACING - Rookie"),
    row("Youth", "BARREL RACING 12-14 - Rookie"),
    row("Youth", "WORKING WESTERN RAIL ROOKIE"),
    row("Youth", "WORKING WESTERN RAIL 12 14 ROOKIE"),
    row("Youth", "WALK TROT TRAIL - Level 1"),
    row("Youth", "SMALL FRY TRAIL"),
    row("Youth", "SMALL FRY WESTERN PLEASURE"),
    row("Youth", "VRH LIMITED RANCH RIDING"),
    row("Youth", "GRAND CHAMPION MARES"),
    row("Amateur", "WALK-TROT RANCH RIDING"),
    row("Amateur", "SELECT WALK TROT HUNT SEAT EQUITATION - Level 1"),
    row("Open", "JUNIOR TRAIL"),
    row("Open", "JUNIOR TRAIL - Level 1"),
    row("Open", "CALAS"),
    row("Equestrians With Disabilities", "WALK-TROT RANCH RIDING (INDEPENDENT)"),
]
AQHA_CHOICES = division_choices("AQHA", AQHA)
AQHA_BY_NAME = {c.name: c for c in AQHA_CHOICES}


@pytest.mark.parametrize(
    "heading, name, division",
    [
        ("Amateur", "TRAIL", "Amateur"),
        ("Amateur", "TRAIL - Level 1", "Level 1 Amateur"),
        ("Youth", "TRAIL - Rookie", "Rookie Youth"),
        ("Open", "JUNIOR TRAIL - Level 1", "Level 1 Open"),
        # Those two run together, and count toward one standing.
        ("Amateur", "TRAIL - Level 2", "Amateur"),
        ("Amateur", "TRAIL - Level 3", "Amateur"),
        # As the list cuts its long names short.
        ("Youth", "PERFORMANCE RESERVE CHAMPION GELDINGSLV1", "Level 1 Youth"),
        ("Youth", "WORKING COW HORSE BOXING - ROK", "Rookie Youth"),
        # A dressage test, not a level.
        ("Open", "WESTERN DRESSAGE LEVEL 1 TEST 1", "Open"),
        # Every one of these is Level 1, and Walk-Trot is what says whose it is.
        ("Amateur", "WALK TROT TRAIL - Level 1", "Amateur Walk-Trot"),
        ("Youth", "WALK-TROT RANCH TRAIL", "Youth Walk-Trot"),
        ("Equestrians With Disabilities", "WALK-TROT RANCH RIDING (SUPPORTED)", "Equestrians With Disabilities"),
        ("Youth", "SMALL FRY TRAIL", "Small Fry"),
        ("Open", "LEVEL 1 HORSE NON-PRO SHOWMANSHIP", "Level 1 Horse Non-Pro"),
        ("Open", "VRH COWBOY RANCH RIDING", "VRH Cowboy"),
        ("Open", "VRH SENIOR RANCH RIDING", "VRH Open"),
        ("Open", "VERSATILITY JUNIOR RANCH HORSE", "VRH Open"),
        ("Amateur", "VRH RANCH CONFORMATION MARES", "VRH Amateur"),
        ("Amateur", "VRH LIMITED CONFORMATION", "VRH Limited Amateur"),
        ("Youth", "VRH ROOKIE RANCH RIDING", "VRH Rookie Youth"),
        ("Open", "RHC LTD OPEN 5 & 6 YR-OLD WORKING RANCH HORSE", "RHC Open"),
        ("Youth", "RHC ROOKIE YOUTH BOXING", "RHC Youth"),
        ("Open", "RANCH RIDING", "Open"),
    ],
)
def test_aqhas_class_names_say_the_divisions_its_headings_do_not(heading, name, division):
    listed = row(heading, name)
    choices = division_choices("AQHA", [listed])
    assert [c.name for c in choices] == [division]
    assert division_for("AQHA", listed, choices, []).name == division


def test_aqhas_youth_is_offered_whole_split_in_two_and_split_in_three():
    youth = AQHA_BY_NAME["Youth"]
    # The list prints no "18 & Under": it is what the splits come to together.
    assert (youth.age_min, youth.age_max) == (None, 18)
    assert youth.splits == (
        NameWithAges("Youth", None, 18),
        NameWithAges("Youth 13 & Under", None, 13),
        NameWithAges("Youth 14-18", 14, 18),
        NameWithAges("Youth 11 & Under", None, 11),
        NameWithAges("Youth 12-14", 12, 14),
        NameWithAges("Youth 15-18", 15, 18),
    )
    assert youth.ways == (
        ("Youth 13 & Under", "Youth 14-18"),
        ("Youth 11 & Under", "Youth 12-14", "Youth 15-18"),
    )
    assert AQHA_BY_NAME["Level 1 Youth"].splits[1:] == (
        NameWithAges("Level 1 Youth 13 & Under", None, 13),
        NameWithAges("Level 1 Youth 14-18", 14, 18),
    )
    # One way of splitting it says nothing the splits do not.
    assert AQHA_BY_NAME["Level 1 Youth"].ways == BY_NAME["Youth Walk-Trot"].ways == ()


def test_an_age_that_makes_up_no_whole_split_is_not_offered():
    """Rookie 12-14 is in two events, with no 11 & Under or 15-18 to go with it."""
    rookie = AQHA_BY_NAME["Rookie Youth"]
    assert [s.name for s in rookie.splits] == ["Rookie Youth", "Rookie Youth 13 & Under", "Rookie Youth 14-18"]
    for name in ("BARREL RACING 12-14 - Rookie", "WORKING WESTERN RAIL 12 14 ROOKIE"):
        assert division_for("AQHA", row("Youth", name), AQHA_CHOICES, []).name == "Rookie Youth"


def test_a_youth_division_the_names_say_is_for_riders_of_youths_ages():
    ages = {c.name: (c.age_min, c.age_max) for c in AQHA_CHOICES}
    assert ages["Youth Walk-Trot"] == ages["VRH Limited Youth"] == ages["Rookie Youth"] == (None, 18)
    # The list gives an Amateur no age, and neither do these.
    assert ages["Amateur"] == ages["Level 1 Amateur"] == ages["Amateur Walk-Trot"] == ages["Open"] == (None, None)


def test_select_and_small_fry_come_with_the_ages_they_stand_for():
    # Select is from the 50th birthday on, so a show counts it on its own day.
    assert AQHA_BY_NAME["Amateur"].splits == (
        NameWithAges("Amateur"), NameWithAges("Select Amateur", 50, None, "show_day"),
    )
    assert AQHA_BY_NAME["Rookie Amateur"].splits[1].name == "Select Rookie Amateur"
    assert AQHA_BY_NAME["Small Fry"] == type(AQHA_BY_NAME["Small Fry"])("Small Fry", None, 9)
    # One event has a Select walk-trot class, which is no split.
    assert AQHA_BY_NAME["Amateur Walk-Trot"].splits == ()
    masters = BY_NAME["Amateur"].splits[1]
    assert (masters.name, masters.age_as_of) == ("Amateur Masters", None)


def test_one_class_taken_off_a_long_list_does_not_change_how_a_division_splits():
    """An admin corrects the list by hand. AQHA's Youth is a class for everybody
    and one for each age in nearly every event, and stays so."""
    without = [r for r in AQHA if (r.division, r.name) != ("Youth", "TRAIL")]
    assert {c.name: c for c in division_choices("AQHA", without)}["Youth"] == AQHA_BY_NAME["Youth"]


def test_a_split_of_aqhas_is_added_beside_its_division():
    """A youth TRAIL and a TRAIL 13 AND UNDER are two classes, and Youth is never
    split for halter, so an organization may have both divisions."""
    where = lambda name, *held: division_for("AQHA", row("Youth", name), AQHA_CHOICES, held)  # noqa: E731
    assert where("TRAIL 13 AND UNDER", "Youth") == NameWithAges("Youth 13 & Under", None, 13)
    assert where("TRAIL 14-18 - Level 2", "Youth 13 & Under").name == "Youth 14-18"
    assert where("GRAND CHAMPION MARES", "Youth 13 & Under", "Youth 14-18") == NameWithAges("Youth", None, 18)
    # APHA's name for the same riders, on the list of one that puts on both.
    assert where("TRAIL", "Youth 13 & Under", "Youth 18 & Under").name == "Youth 18 & Under"
    assert where("TRAIL", "Youth", "Youth 18 & Under").name == "Youth"


def test_a_show_files_an_aqha_class_by_its_name_where_it_has_that_division():
    on = lambda heading, name, *show: division_on_show("AQHA", row(heading, name), AQHA_CHOICES, show)  # noqa: E731
    assert on("Amateur", "TRAIL - Level 1", "Amateur", "Level 1 Amateur") == "Level 1 Amateur"
    assert on("Amateur", "SELECT TRAIL - Level 1", "Amateur", "Level 1 Amateur") == "Level 1 Amateur"
    assert on("Youth", "TRAIL 13 AND UNDER", "Youth", "Youth 13 & Under") == "Youth 13 & Under"
    # A show that has not got it files the class as it did before: by the heading.
    assert on("Amateur", "TRAIL - Level 1", "Amateur") == "Amateur"
    assert on("Amateur", "SELECT TRAIL - Level 1", "Amateur", "Select Amateur") == "Select Amateur"
    assert on("Youth", "SMALL FRY TRAIL") == "Youth"


def test_aqhas_events_say_where_in_the_world_they_are_held():
    notes = {e.name: e.note for e in event_choices("AQHA", AQHA)}
    assert notes["Calas"] == "Mexico only" and notes["Trail"] is None
