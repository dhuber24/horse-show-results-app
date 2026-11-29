"""When two division names are the same division.

A show bill abbreviates as it goes: one page prints "Jr.", the next "Jr", and
"Int." sits beside "Int". Read literally, every spelling became its own
division, so one age group was split in two on every screen that groups by
division. Migration 211 merged the ones already made.

Only punctuation of that kind is ignored -- periods, case and spacing. "Jr" and
"Jr 17 & Under" stay separate: the second carries an age the first does not,
and deciding they are one is the office's call, not the importer's.
"""

from __future__ import annotations

import re
from typing import Optional

_SPACES = re.compile(r"\s+")


def division_key(name: str) -> str:
    """The name with periods, case and runs of spaces folded away."""
    return _SPACES.sub(" ", (name or "").replace(".", " ")).strip().casefold()


# ── The ages beside a division's name (migration 212) ────────────────────────

_NUMBER = re.compile(r"\d+")


def age_text(age_min: Optional[int], age_max: Optional[int]) -> Optional[str]:
    """A division's ages as a show bill prints them: "11-13", "10 & Under",
    "50 & Over", or None where none are stated."""
    if age_min is None and age_max is None:
        return None
    if age_min is None:
        return f"{age_max} & Under"
    if age_max is None:
        return f"{age_min} & Over"
    if age_min == age_max:
        return str(age_min)
    return f"{age_min}-{age_max}"


def division_label(name: str, age_min: Optional[int] = None, age_max: Optional[int] = None) -> str:
    """The division as it reads on its own: "Jr. (11-13)".

    The name alone where it states no ages, and where it already says them --
    "Jr. 17 & Under", "Youth Walk-Trot 11-18" -- rather than "Jr. 17 & Under
    (17 & Under)". For a division shown on its own: a list of divisions, a
    standings table, the division on a show bill's class row. Never written into
    the name, which stays what the show printed: imports, class names and
    `division_key` match on it.
    """
    text = age_text(age_min, age_max)
    if text is None:
        return name
    stated = set(_NUMBER.findall(name or ""))
    if {str(n) for n in (age_min, age_max) if n is not None} <= stated:
        return name
    return f"{name} ({text})"
