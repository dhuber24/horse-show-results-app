"""Class numbers: the bill's as printed, or 1..N down the running order.

Pinned here (see `class_numbers.py`):

* **A show built by hand** is numbered down its running order, and a class
  entered by qualifying -- a Grand & Reserve champion class -- has no number
  and does not use one up, so the classes after it keep the bill's numbers.
* **A show read off its bill** keeps every number as printed through a move,
  and a class added later takes the next whole number after the highest.
* **A class with no number** is named without a stray "#" or "Class ()".
* **No two classes share a typed number** -- "5n" is "5N" -- but any number of
  classes can be blank, and the refusal names the class that has it and its day.
* **The import draft carries the printed number**, blank where the bill printed
  none.
"""
from datetime import date
from types import SimpleNamespace

from class_numbers import (
    class_label, hash_label, holder_of, next_number, number_in_order, taken_message,
)
from tests.test_showbill_draft import build, payload
from tests.test_showbill_import import a_class, raw_read


def cls(name, number="", qualifying=False):
    return SimpleNamespace(
        class_name=name, class_number=number, entered_by_qualification=qualifying, sort_order=None
    )


def test_running_order_skips_a_grand_and_reserve_class():
    schedule = [
        cls("Yearling Stallions"),
        cls("Aged Stallions"),
        cls("Grand & Reserve Stallions", qualifying=True),
        cls("Yearling Geldings"),
    ]
    number_in_order(schedule, as_printed=False)
    assert [c.class_number for c in schedule] == ["1", "2", "", "3"]
    assert [c.sort_order for c in schedule] == [1, 2, 3, 4]


def test_numbers_as_printed_survive_a_move():
    schedule = [cls("Trail", "73N"), cls("Grand & Reserve Mares", "", True), cls("Halter", "5")]
    number_in_order(schedule, as_printed=True)
    assert [c.class_number for c in schedule] == ["73N", "", "5"]
    assert [c.sort_order for c in schedule] == [1, 2, 3]


def test_a_class_added_to_a_printed_show_takes_the_next_whole_number():
    assert next_number(["1", "5N", "112N", "", "A", "2-3"]) == "113"
    assert next_number([]) == "1"


def test_a_typed_number_another_class_has_is_found_whatever_its_case():
    show = [cls("Trail", "5N"), cls("Halter", "39")]
    assert holder_of("5n", show).class_name == "Trail"
    assert holder_of(" 39 ", show).class_name == "Halter"
    assert holder_of("40", show) is None


def test_a_blank_number_is_never_taken():
    show = [cls("Grand & Reserve Mares"), cls("Grand & Reserve Geldings")]
    assert holder_of("", show) is None
    assert holder_of("   ", show) is None


def test_the_refusal_names_the_class_and_its_day():
    snaffle = SimpleNamespace(
        class_name="2 & 3 Yr. Old Snaffle Bit", class_number="39", class_date=date(2026, 12, 18)
    )
    assert taken_message(" 39", snaffle) == (
        "#39 is already 2 & 3 Yr. Old Snaffle Bit (Dec 18). Pick another number, or leave it blank."
    )


def test_a_class_with_no_number_is_named_without_one():
    assert hash_label(cls("Grand & Reserve Mares")) == "Grand & Reserve Mares"
    assert class_label(cls("Grand & Reserve Mares")) == "Grand & Reserve Mares"
    assert hash_label(cls("Trail", "73N")) == "#73N Trail"
    assert class_label(cls("Trail", "73N")) == "Class 73N (Trail)"


def test_the_draft_keeps_the_bill_number_and_a_blank_for_a_championship():
    draft, _x = build(
        raw_read(
            classes=[
                a_class(name="Amateur Aged Stallions", number="4"),
                a_class(name="Amateur Grand/Reserve Stallions", number=None, is_championship=True),
                a_class(name="Amateur Performance Stallions", number="5N"),
            ]
        )
    )
    numbers = [c.class_number for c in payload(draft).classes]
    assert numbers == ["4", "", "5N"]


def test_an_nsba_class_run_alongside_is_its_own_class_named_for_the_club():
    """'5. Amateur Performance Stallions / 5N. NSBA': the same horses in the
    ring, but NSBA's own fee, cards and placings -- not a duplicate to drop."""
    draft, _x = build(
        raw_read(
            classes=[
                a_class(name="Amateur Performance Stallions", number="5"),
                a_class(name="Amateur Performance Stallions", number="5N", club_codes=["NSBA"]),
                a_class(name="Amateur Performance Stallions", number="5X"),
            ]
        )
    )
    made = [(c.class_number, c.class_name) for c in payload(draft).classes]
    assert made == [
        ("5", "Amateur Performance Stallions"),
        ("5N", "Amateur Performance Stallions (NSBA)"),
    ]
    # A plain repeat with no club ("5X") is still the duplicate it always was.
