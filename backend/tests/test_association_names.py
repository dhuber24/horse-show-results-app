"""An association's divisions, age splits and events, read off its class list
(2026-12-27): what the Divisions & Events page offers, and where a class picked
from the list files on a show that uses the splits. Names are those APHA's 2027
list prints, and below them NSBA's and NRHA's.
"""
from types import SimpleNamespace

from association_names import NameWithAges, division_choices, division_on_show, event_choices, printed_ages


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
    assert division_on_show(trail, choices, ["Amateur", "Amateur 50 & Over"]) == "Amateur 50 & Over"
    assert division_on_show(trail, choices, ["Amateur"]) == "Amateur"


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
    return division_on_show(row(division, name), CHOICES, on_show)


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
    assert division_on_show(row("Youth", "TRAIL 13 AND UNDER"), (), ("Youth 13 & Under",)) == "Youth"
