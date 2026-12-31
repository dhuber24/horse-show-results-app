"""What number a class carries, and how a class is named in a sentence.

Two ways a show's classes get their numbers (`shows.class_numbers_as_printed`,
migration 191). The office picks one on the show's Classes tab -- "Assign class
numbers manually" or "System-generated class numbers" -- and can switch at any
time (`PUT /shows/{id}/classes/numbering`):

* **As printed** ("Assign class numbers manually"). The office types each
  number -- "12", "5N", "2-3", "A" -- or leaves it blank. A show read off its
  bill starts this way, keeping the numbers exactly as printed, because that
  is the number exhibitors write on their entry forms and the announcer calls.
  Moving, adding or deleting a class leaves every other class's number alone.
  A class the bill printed no number for (a Grand & Reserve class, a "Ship
  Challenge") has none here either. A class added afterwards takes the next
  whole number after the highest on the show. **No two classes share a
  number** (`holder_of`): "5n" is "5N", and only a blank can repeat.

* **Running order** ("System-generated class numbers"). Numbered 1..N down
  the schedule, date then position, and renumbered whenever that order
  changes; a show built by hand starts this way. A class entered by
  qualifying -- a Grand & Reserve champion class, which horses are called back
  into -- is skipped: show bills do not number them, and giving one a number
  pushes every class after it one off the bill. Switching a show to this
  renumbers it at once, and the numbers typed by hand are gone.

No number is the empty string, not NULL: `classes.class_number` is NOT NULL
text, and every reader already treats it as text. The database does not hold
numbers unique (migration 028 dropped that when every number was derived), so
the rule above is kept here.
"""

from __future__ import annotations

import re
from typing import Any, Iterable, Sequence

# Longest number a class may carry. A bill's numbers are short ("112N",
# "2-3"); anything longer is a misread name, not a number.
NUMBER_MAX_LENGTH = 20

_LEADING_DIGITS = re.compile(r"^\s*(\d+)")


def number_in_order(ordered: Sequence[Any], *, as_printed: bool) -> None:
    """Set `sort_order` 1..N down `ordered`, and -- unless the numbers are the
    bill's -- the class numbers to match, skipping qualifying classes."""
    n = 0
    for i, cls in enumerate(ordered, start=1):
        cls.sort_order = i
        if as_printed:
            continue
        if cls.entered_by_qualification:
            cls.class_number = ""
        else:
            n += 1
            cls.class_number = str(n)


def next_number(existing: Iterable[str]) -> str:
    """The next whole number after the highest on the show. "112N" counts as
    112, so a class added after the bill's last one is 113."""
    highest = 0
    for number in existing:
        m = _LEADING_DIGITS.match(number or "")
        if m:
            highest = max(highest, int(m.group(1)))
    return str(highest + 1)


def number_key(number: str | None) -> str:
    """A class number as two are compared: "5n" is "5N", and " 39" is "39"."""
    return (number or "").strip().casefold()


def holder_of(number: str, others: Iterable[Any]) -> Any | None:
    """The class among `others` that already carries `number`, if any. A blank
    is never held: any number of classes can have no number."""
    key = number_key(number)
    if not key:
        return None
    for cls in others:
        if number_key(getattr(cls, "class_number", "")) == key:
            return cls
    return None


def taken_message(number: str, holder: Any) -> str:
    """Why a typed number was refused, naming the class that has it and its day,
    since a show runs one class name on several days."""
    day = getattr(holder, "class_date", None)
    when = f" ({day:%b} {day.day})" if day else ""
    name = getattr(holder, "class_name", "") or "another class"
    return f"#{number.strip()} is already {name}{when}. Pick another number, or leave it blank."


def hash_label(cls: Any) -> str:
    """'#12 Western Pleasure', or just the name for a class with no number."""
    number = (getattr(cls, "class_number", "") or "").strip()
    name = getattr(cls, "class_name", "") or ""
    return f"#{number} {name}".strip() if number else name


def class_label(cls: Any) -> str:
    """'Class 12 (Western Pleasure)', or just the name for a class with no number."""
    number = (getattr(cls, "class_number", "") or "").strip()
    name = getattr(cls, "class_name", "") or ""
    if not number:
        return name or "A class"
    return f"Class {number} ({name})" if name else f"Class {number}"
