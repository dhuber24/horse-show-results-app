"""A division's rider ages, as a requirement (2026-12-15, the owner's decision).

A division's ages (`divisions.age_min` / `age_max`, migration 212) were only a
label until now -- "Jr. (11-13)" on screens and the show bill. **Wherever an
age is typed, it is a requirement**: there would be no point posting ages a
rider did not have to meet. A division with both blank is open to every age,
and a name that merely says ages ("Youth 14-18") with the boxes blank checks
nothing -- the boxes are the rule.

**How a rider's age is counted is the organizer's choice, per division**
(`divisions.age_as_of`, Show Rules > Entry Requirements), named for what each
does rather than for any association that uses it:

* ``date`` -- the rider's age on a date the organizer chooses, which is then
  their age for the whole of the show's year. The date is a day of the show's
  year, or of the year before it (`age_date_year_before`): December 1, 2026
  sets a rider's age for all of 2027. Stored as a month and day
  (`age_date_month`, `age_date_day`), so an organization's choice carries to
  each of its shows in their own year. January 1 of the show's year is the
  default.
* ``calendar_year`` -- the age the rider turns during the show's year, whatever
  the birthday: the show's year less the birth year.
* ``show_day`` -- the rider's actual age on the show's first day. The first
  day, not each class's, so a rider is the same age all show long -- the same
  day `exhibitor_profile.is_minor` judges a minor on.

**It refuses, like Horses & Riders**: an exhibitor entering online is stopped
with the reason -- and the class list greys the class out beforehand
(`age_reason`) -- and the desk is refused with `overridable` and may enter
anyway (`override_horse_rules`, one exception for all of the show's own entry
rules). A rider with no date of birth on file cannot be shown to meet an age,
so that refuses too -- online it cannot happen once sign-up is done, since the
details step requires one, and the desk can type one in. Entries already made
are not re-checked.

Only the entry's own rider is checked: a team class's other riders are named
later (`teams.py`) and are not.
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date
from typing import Optional

from class_numbers import class_label
from division_names import division_label
from exhibitor_profile import age_on
from exhibitor_reach import hidden_at_show
from horse_rider_rules import Breach
from registration_profile import ShowExhibitorView, load_copy

#: How a rider's age is counted, as `divisions.age_as_of` stores it.
DATE = "date"
CALENDAR_YEAR = "calendar_year"
SHOW_DAY = "show_day"
AGE_BASES = (DATE, CALENDAR_YEAR, SHOW_DAY)
DEFAULT_AGE_BASIS = DATE

#: The breach's rule, beside Horses & Riders' own.
RIDER_AGE = "rider_age"


@dataclass(frozen=True)
class AgeRule:
    """How one division counts a rider's age. The default is January 1 of the
    show's year."""

    basis: str = DATE
    month: int = 1
    day: int = 1
    year_before: bool = False


def age_rule(division) -> AgeRule:
    """The division's rule, as its columns hold it. A division saved before
    the columns existed counts on January 1 of the show's year."""
    basis = getattr(division, "age_as_of", None)
    return AgeRule(
        basis=basis if basis in AGE_BASES else DATE,
        month=getattr(division, "age_date_month", None) or 1,
        day=getattr(division, "age_date_day", None) or 1,
        year_before=bool(getattr(division, "age_date_year_before", False)),
    )


def valid_day(month: int, day: int) -> bool:
    """Whether a month and day name a day of some year: February 29 does."""
    return 1 <= month <= 12 and 1 <= day <= (29 if month == 2 else calendar.monthrange(2001, month)[1])


def has_ages(division) -> bool:
    """Whether a division asks anything of a rider's age."""
    return division is not None and (division.age_min is not None or division.age_max is not None)


def counting_date(rule: AgeRule, show_start: date) -> date:
    """The day a rider's age is counted on, for a show starting `show_start`.

    For ``calendar_year`` it is December 31 of the show's year: the age they
    are then is the age they turn that year, whatever the birthday. A chosen
    February 29 is the 28th in a year without one."""
    if rule.basis == CALENDAR_YEAR:
        return date(show_start.year, 12, 31)
    if rule.basis == SHOW_DAY:
        return show_start
    year = show_start.year - 1 if rule.year_before else show_start.year
    return date(year, rule.month, min(rule.day, calendar.monthrange(year, rule.month)[1]))


def rider_age(date_of_birth, rule: AgeRule, show_start: date) -> Optional[int]:
    """The rider's age as the division counts it. None with no date of birth."""
    return age_on(date_of_birth, counting_date(rule, show_start))


def _day(d: date) -> str:
    return f"{d:%B} {d.day}, {d.year}"


def _ages(age_min: Optional[int], age_max: Optional[int]) -> str:
    """The ages in words: "aged 11 to 13", "aged 19 and over"."""
    if age_min is not None and age_max is not None:
        return f"aged {age_min}" if age_min == age_max else f"aged {age_min} to {age_max}"
    if age_min is not None:
        return f"aged {age_min} and over"
    return f"aged {age_max} and under"


def when_words(rule: AgeRule, show_start: date) -> str:
    """When the ages are counted, to follow "for riders aged 11 to 13"."""
    day = counting_date(rule, show_start)
    if rule.basis == CALENDAR_YEAR:
        return f"by the age they turn in {show_start.year}"
    if rule.basis == SHOW_DAY:
        return f"on the show's first day, {_day(day)}"
    if day.year < show_start.year:
        return f"on {_day(day)}, which sets a rider's age for all of {show_start.year}"
    return f"on {_day(day)}"


def for_riders(division, show_start: date) -> str:
    """Who a division is for: "for riders aged 14 to 18 on January 1, 2027"."""
    return f"for riders {_ages(division.age_min, division.age_max)} {when_words(age_rule(division), show_start)}"


def _outside(division, date_of_birth, show_start: date) -> tuple[bool, Optional[int]]:
    """(whether the rider may not enter, their age as counted -- None with no
    date of birth)."""
    age = rider_age(date_of_birth, age_rule(division), show_start)
    if age is None:
        return True, None
    within = (division.age_min is None or age >= division.age_min) and (
        division.age_max is None or age <= division.age_max
    )
    return not within, age


def _then(rule: AgeRule, show_start: date, age: int, who: Optional[str]) -> str:
    """The rider's age as counted: "You are 13 then." / "Sam turns 19 in 2027."."""
    if rule.basis == CALENDAR_YEAR:
        return f"You turn {age} in {show_start.year}." if who is None else f"{who} turns {age} in {show_start.year}."
    return f"You are {age} then." if who is None else f"{who} is {age} then."


def age_breach(
    division,
    date_of_birth,
    show_start: date,
    *,
    class_label: str,
    you: bool,
    rider_name: str = "",
) -> Optional[Breach]:
    """Why this rider may not enter a class in `division`, or None.

    `you` words it for the exhibitor entering online; otherwise it is for the
    office, with the rider's name, and the desk may enter anyway."""
    if not has_ages(division) or show_start is None:
        return None
    outside, age = _outside(division, date_of_birth, show_start)
    if not outside:
        return None
    label = division_label(division.name, division.age_min, division.age_max)
    rule = f"{class_label} is in the {label} division, {for_riders(division, show_start)}."
    who = None if you else (rider_name or "This exhibitor")
    if age is None:
        if you:
            return Breach(RIDER_AGE, f"{rule} Add your date of birth to your registration to enter it.")
        return Breach(RIDER_AGE, f"{rule} {who} has no date of birth on file at this show.")
    return Breach(RIDER_AGE, f"{rule} {_then(age_rule(division), show_start, age, who)}")


def age_reason(division, date_of_birth, show_start: date) -> Optional[str]:
    """Why the exhibitor may not enter a class in `division`, for the online
    class list to grey it out with, or None where they may. The same answer the
    entry door gives (`age_breach`), worded for a line under the class."""
    if not has_ages(division) or show_start is None:
        return None
    outside, age = _outside(division, date_of_birth, show_start)
    if not outside:
        return None
    label = division_label(division.name, division.age_min, division.age_max)
    rule = f"The {label} division is {for_riders(division, show_start)}."
    if age is None:
        return f"{rule} Add your date of birth to your registration to enter it."
    return f"{rule} {_then(age_rule(division), show_start, age, None)}"


def age_limits(division, show_start: date) -> Optional[dict]:
    """A division's ages and the day they are counted on at this show, for the
    desk's entry form to grey out a class its rider is outside -- the age is
    worked out in the browser from the date of birth the desk already holds.
    None for a division without ages."""
    if not has_ages(division) or show_start is None:
        return None
    rule = age_rule(division)
    return {
        "age_min": division.age_min,
        "age_max": division.age_max,
        "counted_on": counting_date(rule, show_start),
        # `calendar_year` is said as the age turned that year, not "then".
        "age_as_of": rule.basis,
        "words": for_riders(division, show_start),
    }


async def desk_age_breach(db, show, class_, exhibitor, role: str) -> Optional[Breach]:
    """`age_breach` for the office entering somebody: their date of birth as
    this show reads it -- their registration's copy where it holds one, the
    profile otherwise -- and none at all for an account whose details the
    office may not read (`exhibitor_reach.hidden_at_show`), so a refusal never
    tells it an age it could not see. Reads nothing for a division without ages."""
    division = getattr(class_, "division", None)
    if not has_ages(division):
        return None
    hidden = exhibitor.id in await hidden_at_show(db, show.id, role)
    copy = None if hidden else await load_copy(show.id, exhibitor.id, db)
    born = ShowExhibitorView(exhibitor, copy, hidden=hidden).date_of_birth
    return age_breach(
        division,
        born,
        show.start_date,
        class_label=class_label(class_),
        you=False,
        rider_name=exhibitor.full_name or "",
    )
