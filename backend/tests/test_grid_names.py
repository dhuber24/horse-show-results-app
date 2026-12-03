"""Renaming and removing a show's events and divisions (`grid_names.py`).

The parts that can be read without a database: which class names follow a
rename, and when a removal that would take classes with it is refused.
"""
from datetime import date
from types import SimpleNamespace

from grid_names import axis_delete_blocker, grid_class_name, grid_rename


def test_the_grid_names_a_class_event_then_division():
    assert grid_class_name(" Halter ", "Open ") == "Halter Open"


def test_a_class_the_grid_named_follows_the_rename():
    assert grid_rename("Halter Open", "Halter Open", "Halter Open All Ages") == "Halter Open All Ages"
    # Matched as the same-day rule matches: case and surrounding space.
    assert grid_rename(" halter open", "Halter Open", "Halter Senior") == "Halter Senior"


def test_a_case_only_rename_still_reaches_the_class():
    assert grid_rename("Halter open", "Halter open", "Halter Open") == "Halter Open"


def test_a_name_typed_by_hand_keeps_its_own():
    assert grid_rename("Grand & Reserve Halter Open", "Halter Open", "Halter Senior") is None
    assert grid_rename("Halter Open", "Halter Open", "Halter Open") is None


def make_class(number: str, name: str, *, entries: int = 0, results: int = 0, sort_order: int = 1):
    return SimpleNamespace(
        class_number=number,
        class_name=name,
        class_date=date(2026, 6, 13),
        sort_order=sort_order,
        entries=[object()] * entries,
        results=[object()] * results,
    )


def test_classes_nobody_entered_go_with_the_division():
    assert axis_delete_blocker("division", "Open", [make_class("1", "Halter Open")]) is None
    assert axis_delete_blocker("division", "Open", []) is None


def test_an_entered_class_stops_the_whole_removal():
    refusal = axis_delete_blocker(
        "event",
        "Halter",
        [
            make_class("1", "Halter Open"),
            make_class("2", "Halter Youth", entries=3, sort_order=2),
            make_class("3", "Halter Amateur", results=1, sort_order=3),
        ],
    )
    assert refusal is not None
    assert refusal.startswith("Nothing was removed.")
    assert "#2 Halter Youth, #3 Halter Amateur." in refusal
    assert "#1 Halter Open" not in refusal
    assert "rename the event instead" in refusal


def test_a_long_refusal_names_three_and_counts_the_rest():
    classes = [make_class(str(n), f"Class {n}", entries=1, sort_order=n) for n in range(1, 6)]
    refusal = axis_delete_blocker("division", "Youth", classes)
    assert "#1 Class 1, #2 Class 2, #3 Class 3, and 2 more." in refusal
