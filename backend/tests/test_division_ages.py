"""A division's rider ages as a requirement (`division_ages.py`, 2026-12-15).

Wherever an age is typed it is a requirement, counted the way the division
says: on a date the organizer chooses -- a day of the show's year, or of the
year before it, which then sets a rider's age for the whole show year -- by the
age turned during the show's year, or on the show's first day.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import division_ages
from division_ages import (
    AGE_BASES,
    CALENDAR_YEAR,
    DATE,
    DEFAULT_AGE_BASIS,
    RIDER_AGE,
    SHOW_DAY,
    AgeRule,
    age_breach,
    age_limits,
    age_reason,
    age_rule,
    counting_date,
    desk_age_breach,
    rider_age,
    valid_day,
    when_words,
)
from routers import entries

MARCH_SHOW = date(2027, 3, 5)
JANUARY_1 = AgeRule(DATE, 1, 1)
#: December 1 of the year before the show: December 1, 2026 sets every rider's
#: age for all of 2027.
DECEMBER_1_BEFORE = AgeRule(DATE, 12, 1, year_before=True)


def division(name="Youth", age_min=14, age_max=18, rule=JANUARY_1):
    return SimpleNamespace(
        name=name,
        age_min=age_min,
        age_max=age_max,
        age_as_of=rule.basis,
        age_date_month=rule.month,
        age_date_day=rule.day,
        age_date_year_before=rule.year_before,
        required_card=None,
    )


def breach(div, born, *, start=MARCH_SHOW, you=True, rider_name=""):
    return age_breach(div, born, start, class_label="Class 5 (Youth Trail)", you=you, rider_name=rider_name)


# ── The rule a division holds ─────────────────────────────────────────────────


def test_the_bases_are_the_three_the_page_offers_and_a_date_is_the_default():
    assert AGE_BASES == ("date", "calendar_year", "show_day")
    assert DEFAULT_AGE_BASIS == DATE
    assert AgeRule() == JANUARY_1


def test_the_rule_is_read_off_the_division_s_columns():
    assert age_rule(division(rule=DECEMBER_1_BEFORE)) == DECEMBER_1_BEFORE
    assert age_rule(division(rule=AgeRule(SHOW_DAY))) == AgeRule(SHOW_DAY)


def test_a_division_saved_before_the_columns_counts_on_january_1_of_the_show_s_year():
    old = SimpleNamespace(name="Youth", age_min=14, age_max=18)
    assert age_rule(old) == JANUARY_1
    assert age_rule(SimpleNamespace(age_as_of="january_1")) == JANUARY_1


@pytest.mark.parametrize(
    "month, day, real",
    [(1, 1, True), (12, 31, True), (2, 29, True), (2, 30, False), (4, 31, False), (13, 1, False), (0, 1, False)],
)
def test_a_chosen_day_must_be_a_day_of_some_year(month, day, real):
    assert valid_day(month, day) is real


# ── The day an age is counted on ──────────────────────────────────────────────


def test_a_date_is_in_the_show_s_year():
    assert counting_date(JANUARY_1, MARCH_SHOW) == date(2027, 1, 1)
    assert counting_date(AgeRule(DATE, 6, 30), MARCH_SHOW) == date(2027, 6, 30)


def test_a_date_in_the_year_before_sets_the_age_for_the_whole_show_year():
    """The owner's example: December 1, 2026 dictates a rider's age for all of
    2027, whenever in 2027 the show is."""
    for show in (date(2027, 1, 2), MARCH_SHOW, date(2027, 12, 20)):
        assert counting_date(DECEMBER_1_BEFORE, show) == date(2026, 12, 1)
    # The next year's shows move on a year with it.
    assert counting_date(DECEMBER_1_BEFORE, date(2028, 3, 1)) == date(2027, 12, 1)


def test_february_29_is_the_28th_in_a_year_without_one():
    leap_day = AgeRule(DATE, 2, 29)
    assert counting_date(leap_day, MARCH_SHOW) == date(2027, 2, 28)
    assert counting_date(leap_day, date(2028, 3, 1)) == date(2028, 2, 29)


def test_the_age_turned_is_counted_at_the_end_of_the_show_s_year():
    assert counting_date(AgeRule(CALENDAR_YEAR), MARCH_SHOW) == date(2027, 12, 31)


def test_the_show_day_is_the_first_day():
    assert counting_date(AgeRule(SHOW_DAY), MARCH_SHOW) == MARCH_SHOW


# ── A rider's age, each way ───────────────────────────────────────────────────


@pytest.mark.parametrize(
    "rule, age",
    [
        # Born June 15, 2009; a show on March 5, 2027.
        (JANUARY_1, 17),  # 17 on January 1, 2027
        (DECEMBER_1_BEFORE, 17),  # 17 on December 1, 2026
        (AgeRule(DATE, 7, 1), 18),  # 18 by July 1, 2027
        (AgeRule(CALENDAR_YEAR), 18),  # turns 18 in 2027
        (AgeRule(SHOW_DAY), 17),  # 17 on March 5, 2027
    ],
)
def test_each_rule_counts_its_own_way(rule, age):
    assert rider_age(date(2009, 6, 15), rule, MARCH_SHOW) == age


def test_a_birthday_on_the_counting_day_counts():
    assert rider_age(date(2009, 1, 1), JANUARY_1, MARCH_SHOW) == 18
    assert rider_age(date(2009, 3, 5), AgeRule(SHOW_DAY), MARCH_SHOW) == 18
    assert rider_age(date(2009, 3, 6), AgeRule(SHOW_DAY), MARCH_SHOW) == 17


def test_december_1_of_the_year_before_can_be_a_year_younger_than_january_1():
    """Born December 20, 2008: 17 on December 1, 2026, 18 by January 1, 2027."""
    born = date(2008, 12, 20)
    assert rider_age(born, DECEMBER_1_BEFORE, MARCH_SHOW) == 17
    assert rider_age(born, JANUARY_1, MARCH_SHOW) == 18


def test_the_age_turned_ignores_the_birthday():
    assert rider_age(date(2009, 12, 31), AgeRule(CALENDAR_YEAR), MARCH_SHOW) == 18
    assert rider_age(date(2009, 1, 1), AgeRule(CALENDAR_YEAR), MARCH_SHOW) == 18


def test_a_date_of_birth_as_text_is_read_and_none_is_none():
    assert rider_age("2009-06-15", JANUARY_1, MARCH_SHOW) == 17
    assert rider_age(None, JANUARY_1, MARCH_SHOW) is None
    assert rider_age("not a date", JANUARY_1, MARCH_SHOW) is None


def test_when_words_say_the_day():
    assert when_words(JANUARY_1, MARCH_SHOW) == "on January 1, 2027"
    assert when_words(DECEMBER_1_BEFORE, MARCH_SHOW) == (
        "on December 1, 2026, which sets a rider's age for all of 2027"
    )
    assert when_words(AgeRule(CALENDAR_YEAR), MARCH_SHOW) == "by the age they turn in 2027"
    assert when_words(AgeRule(SHOW_DAY), MARCH_SHOW) == "on the show's first day, March 5, 2027"


# ── The breach ────────────────────────────────────────────────────────────────


def test_a_division_without_ages_asks_nothing_even_with_no_date_of_birth():
    assert breach(division(age_min=None, age_max=None), None) is None
    assert breach(None, None) is None


def test_a_rider_within_the_ages_may_enter():
    assert breach(division(), date(2010, 6, 1)) is None  # 16
    assert breach(division(), date(2008, 6, 1)) is None  # 18 on January 1
    assert breach(division(), date(2012, 12, 31)) is None  # 14 on January 1


def test_a_rider_too_old_is_told_online_why():
    found = breach(division(), date(2008, 1, 1))  # 19 on January 1, 2027
    assert found.rule == RIDER_AGE
    assert found.message == (
        "Class 5 (Youth Trail) is in the Youth (14-18) division, for riders aged 14 to 18 "
        "on January 1, 2027. You are 19 then."
    )


def test_a_date_in_the_year_before_says_which_year_it_sets():
    found = breach(division(rule=DECEMBER_1_BEFORE), date(2007, 11, 1))  # 19 on December 1, 2026
    assert found.message == (
        "Class 5 (Youth Trail) is in the Youth (14-18) division, for riders aged 14 to 18 "
        "on December 1, 2026, which sets a rider's age for all of 2027. You are 19 then."
    )


def test_a_rider_too_young_is_named_to_the_desk_and_may_be_entered_anyway():
    found = breach(division(), date(2013, 6, 1), you=False, rider_name="Sam Reed")
    assert found.overridable is True
    assert found.message.endswith("Sam Reed is 13 then.")


def test_the_age_turned_is_said_as_such():
    found = breach(division(rule=AgeRule(CALENDAR_YEAR)), date(2008, 12, 31))
    assert found.message == (
        "Class 5 (Youth Trail) is in the Youth (14-18) division, for riders aged 14 to 18 "
        "by the age they turn in 2027. You turn 19 in 2027."
    )
    desk = breach(division(rule=AgeRule(CALENDAR_YEAR)), date(2008, 12, 31), you=False, rider_name="Sam Reed")
    assert desk.message.endswith("Sam Reed turns 19 in 2027.")


def test_the_same_rider_fits_one_date_and_not_another():
    """Born December 20, 2008, at a March 2027 show: 17 on December 1, 2026, 18 on
    January 1, 2027 -- so an "aged 17 and under" division takes them only one way."""
    born = date(2008, 12, 20)
    assert breach(division(age_min=None, age_max=17, rule=DECEMBER_1_BEFORE), born) is None
    assert breach(division(age_min=None, age_max=17, rule=JANUARY_1), born) is not None


def test_no_date_of_birth_refuses_with_what_to_do():
    online = breach(division(), None)
    assert online.rule == RIDER_AGE
    assert online.message.endswith("Add your date of birth to your registration to enter it.")
    desk = breach(division(), None, you=False, rider_name="Sam Reed")
    assert desk.overridable is True
    assert desk.message.endswith("Sam Reed has no date of birth on file at this show.")
    assert breach(division(), None, you=False).message.endswith("This exhibitor has no date of birth on file at this show.")


@pytest.mark.parametrize(
    "age_min, age_max, words, label",
    [
        (19, None, "aged 19 and over", "Amateur (19 & Over)"),
        (None, 10, "aged 10 and under", "Amateur (10 & Under)"),
        (12, 12, "aged 12", "Amateur (12)"),
    ],
)
def test_one_sided_and_single_ages_read_naturally(age_min, age_max, words, label):
    found = breach(division("Amateur", age_min, age_max), date(2016, 6, 1) if age_min else date(2000, 6, 1))
    assert f"the {label} division, for riders {words} on January 1, 2027." in found.message


def test_a_name_that_already_says_its_ages_is_not_repeated():
    found = breach(division("Youth 14-18"), date(2000, 1, 1))
    assert "is in the Youth 14-18 division" in found.message


def test_a_division_saved_before_the_columns_is_checked_on_january_1():
    old = SimpleNamespace(name="Youth", age_min=14, age_max=18)  # no age columns
    assert "on January 1, 2027" in breach(old, date(2000, 1, 1)).message


def test_a_show_with_no_start_date_checks_nothing():
    assert breach(division(), date(2000, 1, 1), start=None) is None


# ── Greying out a class beforehand ────────────────────────────────────────────


def test_the_online_list_is_told_why_a_class_is_closed_to_this_rider():
    assert age_reason(division(), date(2013, 6, 1), MARCH_SHOW) == (
        "The Youth (14-18) division is for riders aged 14 to 18 on January 1, 2027. You are 13 then."
    )
    assert age_reason(division(rule=AgeRule(CALENDAR_YEAR)), date(2008, 6, 1), MARCH_SHOW).endswith(
        "You turn 19 in 2027."
    )


def test_the_online_list_says_a_date_of_birth_is_missing():
    assert age_reason(division(), None, MARCH_SHOW).endswith(
        "Add your date of birth to your registration to enter it."
    )


def test_the_online_list_leaves_open_what_the_door_would_take():
    assert age_reason(division(), date(2010, 6, 1), MARCH_SHOW) is None
    assert age_reason(division(age_min=None, age_max=None), None, MARCH_SHOW) is None
    assert age_reason(None, None, MARCH_SHOW) is None
    assert age_reason(division(), None, None) is None


def test_the_desk_is_sent_the_ages_and_the_day_they_are_counted_on():
    assert age_limits(division(rule=DECEMBER_1_BEFORE), MARCH_SHOW) == {
        "age_min": 14,
        "age_max": 18,
        "counted_on": date(2026, 12, 1),
        "age_as_of": "date",
        "words": "for riders aged 14 to 18 on December 1, 2026, which sets a rider's age for all of 2027",
    }
    assert age_limits(division(rule=AgeRule(CALENDAR_YEAR)), MARCH_SHOW)["counted_on"] == date(2027, 12, 31)
    assert age_limits(division(age_min=None, age_max=None), MARCH_SHOW) is None
    assert age_limits(None, MARCH_SHOW) is None


def test_the_desk_class_schema_carries_the_age_rule():
    """The desk's class list is served through `ShowDeskClassOut`, which drops
    any key it does not name."""
    from schemas import ShowDeskClassOut

    row = ShowDeskClassOut.model_validate(
        {
            "id": "00000000-0000-0000-0000-000000000001",
            "class_number": "5",
            "class_name": "Youth Trail",
            "class_date": date(2027, 3, 5),
            "status": "OPEN",
            "score_type": "rail",
            "age_rule": age_limits(division(), MARCH_SHOW),
        }
    )
    dumped = row.model_dump(mode="json")
    assert dumped["age_rule"] == {
        "age_min": 14,
        "age_max": 18,
        "counted_on": "2027-01-01",
        "age_as_of": "date",
        "words": "for riders aged 14 to 18 on January 1, 2027",
    }


# ── The desk's door ───────────────────────────────────────────────────────────

SHOW = uuid4()
CLASS = uuid4()
EXHIBITOR = uuid4()


class _Passed(Exception):
    """The entry got past every rule: the test stops it there."""


async def _nothing(*_args, **_kwargs):
    return None


def _desk(monkeypatch, *, div, born, hidden=False, copy=None):
    show = SimpleNamespace(id=SHOW, start_date=MARCH_SHOW)
    cls = SimpleNamespace(
        id=CLASS, show_id=SHOW, status="OPEN", class_number="5", class_name="Youth Trail",
        division=div, discipline_id=None, score_type="rail",
    )
    rider = SimpleNamespace(id=EXHIBITOR, full_name="Sam Reed", date_of_birth=born, user_id=uuid4())
    horse = SimpleNamespace(id=uuid4(), name="Dun It")

    def loader(row):
        async def load(*_args, **_kwargs):
            return row
        return load

    monkeypatch.setattr(entries, "_assert_show_access", _nothing)
    monkeypatch.setattr(entries, "_get_show_or_404", loader(show))
    monkeypatch.setattr(entries, "_get_class_or_404", loader(cls))
    monkeypatch.setattr(entries, "_get_horse_or_404", loader(horse))
    monkeypatch.setattr(entries, "_get_exhibitor_or_404", loader(rider))
    monkeypatch.setattr(entries, "assert_may_enter", _nothing)
    monkeypatch.setattr(entries, "discipline_names", loader({}))
    monkeypatch.setattr(entries, "rides_several_horses", lambda *_args: True)
    no_rules = SimpleNamespace(new_entry=lambda *_args, **_kwargs: None, check=lambda *_args, **_kwargs: [])
    monkeypatch.setattr(entries, "EntryRules", SimpleNamespace(load=loader(no_rules)))
    monkeypatch.setattr(division_ages, "hidden_at_show", loader(frozenset({EXHIBITOR}) if hidden else frozenset()))
    monkeypatch.setattr(division_ages, "load_copy", loader(copy))

    def passed(*_args, **_kwargs):
        raise _Passed

    monkeypatch.setattr(entries, "is_team_class", passed)


def _enter(override=False):
    body = entries.EntryCreate(horse_id=uuid4(), exhibitor_id=EXHIBITOR, override_horse_rules=override)
    return entries.create_entry(
        SHOW, CLASS, body, x_api_key="key", x_user_id=str(uuid4()), x_user_role="SHOW_SECRETARY", db=None
    )


def test_the_desk_is_refused_a_rider_outside_the_ages_and_may_enter_anyway(monkeypatch):
    _desk(monkeypatch, div=division(), born=date(2008, 1, 1))
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_enter())
    assert refused.value.status_code == 409
    detail = refused.value.detail
    assert detail["code"] == "HORSE_RIDER_RULE"
    assert detail["rule"] == RIDER_AGE
    assert detail["overridable"] is True
    assert detail["message"].endswith("Sam Reed is 19 then.")

    with pytest.raises(_Passed):
        asyncio.run(_enter(override=True))


def test_the_desk_enters_a_rider_within_the_ages(monkeypatch):
    _desk(monkeypatch, div=division(), born=date(2010, 6, 1))
    with pytest.raises(_Passed):
        asyncio.run(_enter())


def test_the_desk_reads_the_registration_s_date_of_birth_over_the_profile(monkeypatch):
    """The exhibitor corrected it for this show: the show goes by its own copy."""
    copy = SimpleNamespace(details_saved_at=date(2026, 12, 1), date_of_birth=date(2010, 6, 1))
    _desk(monkeypatch, div=division(), born=date(2000, 1, 1), copy=copy)
    with pytest.raises(_Passed):
        asyncio.run(_enter())


def test_the_desk_is_never_told_an_age_it_may_not_read(monkeypatch):
    """An account on the roster that never registered for this show: its details
    read as hidden, so the refusal says no date of birth, not the age."""
    _desk(monkeypatch, div=division(), born=date(2008, 1, 1), hidden=True)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_enter())
    assert refused.value.detail["message"].endswith("Sam Reed has no date of birth on file at this show.")
    assert "19" not in refused.value.detail["message"]


def test_a_division_without_ages_reads_nothing(monkeypatch):
    _desk(monkeypatch, div=division(age_min=None, age_max=None), born=None)

    async def must_not_ask(*_args, **_kwargs):
        raise AssertionError("read the rider's details for a division without ages")

    monkeypatch.setattr(division_ages, "hidden_at_show", must_not_ask)
    monkeypatch.setattr(division_ages, "load_copy", must_not_ask)
    with pytest.raises(_Passed):
        asyncio.run(_enter())


def test_a_class_with_no_division_reads_nothing(monkeypatch):
    _desk(monkeypatch, div=None, born=None)
    with pytest.raises(_Passed):
        asyncio.run(_enter())
    assert asyncio.run(desk_age_breach(None, SimpleNamespace(id=SHOW), SimpleNamespace(), None, "ADMIN")) is None


# ── The exhibitor's own door ──────────────────────────────────────────────────

HORSE = uuid4()


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def all(self):
        return list(self._rows)


class _QueueDb:
    """Answers the door's queries in the order it asks them: the classes, the
    horses, then this exhibitor's entries already in those classes."""

    def __init__(self, *answers):
        self.answers = list(answers)

    async def execute(self, _query):
        return _Result(self.answers.pop(0))


def _online(monkeypatch, *, div, born, copy=None):
    from routers import show_registration as door

    show = SimpleNamespace(id=SHOW, start_date=MARCH_SHOW, status="PUBLISHED", company_id=None)
    cls = SimpleNamespace(
        id=CLASS, show_id=SHOW, status="OPEN", class_number="5", class_name="Youth Trail",
        division=div, discipline_id=None, entered_by_qualification=False,
    )
    rider = SimpleNamespace(id=EXHIBITOR, full_name="Sam Reed", date_of_birth=born)

    def loader(row):
        async def load(*_args, **_kwargs):
            return row
        return load

    def passed(*_args, **_kwargs):
        raise _Passed

    monkeypatch.setattr(door, "INTERNAL_API_KEY", "key")
    monkeypatch.setattr(door, "_load_entry_window_show_or_403", loader(show))
    monkeypatch.setattr(door, "_load_exhibitor_for_user", loader(rider))
    monkeypatch.setattr(door, "load_copy", loader(copy))
    monkeypatch.setattr(door, "_registration_horses", loader(({HORSE: "Self"}, {})))
    monkeypatch.setattr(door, "entry_refusal", lambda _cls: None)
    monkeypatch.setattr(door, "_load_show_entry", loader(SimpleNamespace(id=uuid4())))
    monkeypatch.setattr(door, "is_on_roster", lambda _row: True)
    monkeypatch.setattr(door, "discipline_names", loader({}))
    monkeypatch.setattr(door, "rides_several_horses", lambda *_args: True)
    no_rules = SimpleNamespace(new_entry=lambda *_args, **_kwargs: None, check=lambda *_args, **_kwargs: [])
    monkeypatch.setattr(door, "EntryRules", SimpleNamespace(load=loader(no_rules)))
    monkeypatch.setattr(door, "load_show_pots", loader([]))
    monkeypatch.setattr(door, "is_team_class", passed)

    body = door.ShowRegistrationCreate(entries=[door.ShowRegistrationItem(class_id=CLASS, horse_id=HORSE)])
    db = _QueueDb([cls], [SimpleNamespace(id=HORSE, name="Dun It", registrations=[])], [])
    return door.register_for_show(SHOW, body, x_api_key="key", x_user_id=str(uuid4()), db=db)


def test_an_exhibitor_outside_the_ages_is_refused_online_and_may_not_override(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_online(monkeypatch, div=division(rule=AgeRule(SHOW_DAY)), born=date(2013, 6, 1)))
    detail = refused.value.detail
    assert refused.value.status_code == 409
    assert detail["code"] == "HORSE_RIDER_RULE"
    assert detail["rule"] == RIDER_AGE
    assert detail["overridable"] is False
    assert detail["message"] == (
        "Class 5 (Youth Trail) is in the Youth (14-18) division, for riders aged 14 to 18 "
        "on the show's first day, March 5, 2027. You are 13 then."
    )


def test_an_exhibitor_within_the_ages_enters_online(monkeypatch):
    with pytest.raises(_Passed):
        asyncio.run(_online(monkeypatch, div=division(), born=date(2010, 6, 1)))


def test_online_the_registration_s_date_of_birth_is_the_one_read(monkeypatch):
    copy = SimpleNamespace(details_saved_at=date(2026, 12, 1), date_of_birth=None)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_online(monkeypatch, div=division(), born=date(2010, 6, 1), copy=copy))
    assert refused.value.detail["message"].endswith("Add your date of birth to your registration to enter it.")
