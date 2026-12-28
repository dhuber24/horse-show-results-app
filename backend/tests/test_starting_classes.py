"""Which of APHA's classes a division and an event start with, on names as its
2027 list prints them: the fewest that take every horse once."""
from types import SimpleNamespace

from starting_classes import starting_classes


def first(event, *names):
    return [row.name for row in starting_classes([SimpleNamespace(name=n) for n in names], event)]


def test_the_class_for_all_ages_goes_before_junior_senior_and_green():
    assert first("Trail", "Trail All Ages", "Jr Trail", "Sr Trail", "Green Trail All Ages") == ["Trail All Ages"]
    assert first(
        "Western Pleasure",
        "A Western Pleasure All Ages", "A Jr Western Pleasure (5 & Under)", "A Sr Western Pleasure (6 & Over)",
    ) == ["A Western Pleasure All Ages"]
    assert first(
        "Western Pleasure",
        "A Masters Western Pleasure 50 & Over",
        "A Masters Western Pleasure Jr Horse 50 & Over",
        "A Masters Western Pleasure Sr Horse 50 & Over",
    ) == ["A Masters Western Pleasure 50 & Over"]


def test_a_pair_with_one_class_starts_with_it_whatever_it_is_called():
    assert first("Ranch Conformation", "Y Ranch Horse Conformation") == ["Y Ranch Horse Conformation"]
    assert first("Trail", "Green Trail All Ages") == ["Green Trail All Ages"]
    assert first("Trail") == []


def test_halter_starts_with_every_sex_once_and_its_champions():
    assert first(
        "Halter",
        "Grand Champion Stallion", "Reserve Champion Stallion", "Grand Champion Mare", "Reserve Champion Mare",
        "Weanling Stallions", "Yearling Stallions", "4-Yr-Old & Older Stallions", "Yearling & 2-Yr-Old Stallions",
        "Junior Stallions, 2 & Under", "Senior Stallions, 3 & Over",
        "Weanling Mares", "Yearling & Older Mares", "Junior Mares, 2 & Under", "Senior Mares, 3 & Over",
        "Broodmares",
    ) == [
        "Grand Champion Stallion", "Reserve Champion Stallion", "Grand Champion Mare", "Reserve Champion Mare",
        "Junior Stallions, 2 & Under", "Senior Stallions, 3 & Over",
        "Junior Mares, 2 & Under", "Senior Mares, 3 & Over",
    ]
    assert first(
        "Halter",
        "A Halter Stallions All Ages", "A Jr Stallions (2 & Under)", "A Sr Stallions (3 & Over)",
        "A Halter Mares All Ages", "A Yearling Mares", "A 2-Yr, 3-Yr & Aged Mares",
    ) == ["A Halter Stallions All Ages", "A Halter Mares All Ages"]
    assert first(
        "Performance Halter",
        "Performance Halter, Stallions All Ages", "Performance Halter, Jr. Stallions",
        "Performance Halter, Mares All Ages", "Performance Halter, Sr. Mares",
    ) == ["Performance Halter, Stallions All Ages", "Performance Halter, Mares All Ages"]


def test_an_event_only_run_by_the_horses_age_starts_with_each_age():
    assert first(
        "In-Hand Trail",
        "Yearling In-Hand Trail",
        "Two-Year-Old In-Hand Trail",
        "Yearling and Two-Year-Old In-Hand Trail (See SC-192)",
        "Three-Year-Old & Older In-Hand Trail (Zone 12, 13, 14 only)",
    ) == ["Yearling In-Hand Trail", "Two-Year-Old In-Hand Trail"]


def test_a_class_for_some_zones_is_never_created_by_itself():
    assert first("In-Hand Trail", "Y 3-Year-Old & Older In-Hand Trail (Zone 12, 13, 14 only) 18 & Under") == []
    assert first(
        "Longe Line",
        "A Yearling Longe Line",
        "A Yearling and Two-Year-Old Longe Line (Zone 12, 13, 14 only)",
        "A Three-Year-Old & Older Longe Line (Zone 12, 13, 14 only)",
    ) == ["A Yearling Longe Line"]


def test_the_event_itself_goes_before_others_filed_under_it():
    assert first("Working Cow Horse", "A Working Cow Horse All Ages", "A Boxing All Ages") == [
        "A Working Cow Horse All Ages"
    ]
    assert first("Mounted Shooting", "Open Mounted Shooting", "Open Rifle", "Open Rifle Jr", "Open Rifle Sr") == [
        "Open Mounted Shooting"
    ]
    assert first(
        "Color Class",
        "Color Class, One Year & Older & All Sexes",
        "Overo Color, One Year & Older & All Sexes",
        "Tobiano Color, One Year & Older & All Sexes",
    ) == ["Color Class, One Year & Older & All Sexes"]
    # Neither is the event by name, so neither is left out.
    assert first("Halter — Group", "Produce of Dam", "Get of Sire") == ["Produce of Dam", "Get of Sire"]
    assert first("Team Roping", "Timed Team Roping All Ages", "Jr Timed Team Roping", "Sr Timed Team Roping") == [
        "Timed Team Roping All Ages"
    ]
