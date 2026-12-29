"""An association's own divisions and events, offered to an organization's lists
(the owner's request, 2026-12-27): *Add APHA divisions* and *Add APHA events* on
the Divisions & Events page of an organization that puts on APHA's shows
(`company_associations.py`).

**Read off the association's class list, never written down here.** GaitDesk
already keeps that list and an admin uploads each year's (`standard_classes.py`),
so what is offered moves with it: a split the association drops goes with the
next upload. APHA's 14-18 youth classes went that way, and its 2027 list splits
Youth at 13 & Under and 18 & Under.

* **A division is the list's own**, and the name a class picked from the list
  files under on a show.
* **An age split is one the list prints on its class names**: "13 & Under",
  "5-10", "Masters 50 & Over". Whether a division is split is the organizer's
  to say, division by division. Ages on one event alone are the horse's
  ("Junior Stallions, 2 & Under"), so a split must be printed on two or more.
* **Ages stand beside their division where each of their events has a class for
  everybody too**, and are added without splitting it, as Masters is: NSBA has
  *Amateur Trail* and *Amateur 50 & Over Trail*.
* **Ages are offered only as printed.** APHA's list does not say how old an
  Amateur is, so Amateur comes with no age.
* **An event is the name GaitDesk files the class under**
  (`classify_class_name`), so an organization's events and those the Class
  Builder makes are the same rows.

They are names to pick from: an organization's list takes only what is added to
it, keeps its own names beside them, and may rename or remove any.

**Where a class of the list goes** is asked twice, and the answers differ. A show
files a class under a division it has, or the list's own (`division_on_show`). An
organization's list takes in the division a class is for, so one not on it yet is
added with the class (`division_for`).
"""
from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

from class_names.disciplines import classify_class_name
from division_names import division_key


@dataclass(frozen=True)
class _Offer:
    """What an association's list cannot say about itself."""
    #: Headings on the list that are not divisions.
    not_divisions: frozenset[str] = frozenset()
    #: Said beside an event whose name does not show all it takes in.
    event_notes: dict[str, str] = field(default_factory=dict)


#: The associations whose names are offered. Each one's list was read against
#: this module before it was added: they do not word their classes alike. One not
#: here is still an answer to *What type of Breed/Club shows does your
#: organization put on?*; its names are typed or uploaded.
OFFERED: dict[str, _Offer] = {
    "APHA": _Offer(
        # Two events, filed on the list under a heading of their own.
        not_divisions=frozenset({"calas & colas (mexico only)"}),
        event_notes={
            "Calas": "Mexico only",
            "Colas": "Mexico only",
            "Color Class": "includes Overo and Tobiano Color",
            "Halter — Group": "Get of Sire and Produce of Dam",
            "Mounted Shooting": "includes Rifle and Shotgun",
            "Pleasure Driving": "includes Utility Driving",
            "Working Cow Horse": "includes Boxing",
        },
    ),
    "NRHA": _Offer(),
    "NSBA": _Offer(),
}


@dataclass(frozen=True)
class NameWithAges:
    """A division to add, with its riders' ages where the list prints them."""
    name: str
    age_min: Optional[int] = None
    age_max: Optional[int] = None


@dataclass(frozen=True)
class DivisionChoice(NameWithAges):
    """A division whole, and the splits it can be added as instead (none, or
    two and more)."""
    splits: tuple[NameWithAges, ...] = ()


@dataclass(frozen=True)
class EventChoice:
    name: str
    default_score_type: str
    note: Optional[str] = None


_TRAILING_NOTE = re.compile(r"\s*\([^)]*\)\s*$")
_AGES = r"(?:(\d+)\s*(?:&|and)\s*(under|over)|(\d+)\s*-\s*(\d+))"
_AGES_LAST = re.compile(_AGES + r"$", re.IGNORECASE)
_AGES_FIRST = re.compile(_AGES + r"\b", re.IGNORECASE)
_MASTERS = re.compile(r"\bmasters?\b", re.IGNORECASE)

_ALL_AGES = (None, None)


def printed_ages(name: str, division: str = "") -> tuple[Optional[int], Optional[int]]:
    """The riders' ages a class name gives, or (None, None): at its end ("Y Trail
    13 & Under") or straight after its division ("Amateur 50 & Over Trail"). One
    in brackets is the horse's ("A Jr Western Pleasure (5 & Under)") and is not
    read."""
    text = _TRAILING_NOTE.sub("", " ".join((name or "").split()))
    found = _AGES_LAST.search(text)
    if not found and division and text.casefold().startswith(f"{division.casefold()} "):
        found = _AGES_FIRST.match(text, len(division) + 1)
    if not found:
        return _ALL_AGES
    limit, side, low, high = found.groups()
    if side:
        return (None, int(limit)) if side.lower() == "under" else (int(limit), None)
    return int(low), int(high)


def _age_words(ages: tuple[Optional[int], Optional[int]]) -> str:
    low, high = ages
    if low is None:
        return f"{high} & Under"
    if high is None:
        return f"{low} & Over"
    return f"{low}-{high}"


def _division(name: str, rows: list[Any]) -> DivisionChoice:
    # The events on the list for each of the division's ages.
    events: dict[tuple, set] = defaultdict(set)
    for row in rows:
        events[(bool(_MASTERS.search(row.name)), printed_ages(row.name, name))].add(classify_class_name(row.name))
    for_everybody = events.pop((False, _ALL_AGES), set())
    by_age = lambda ages: (ages[0] or 0, ages[1] or 999)  # noqa: E731

    def ages_of(wanted) -> list[tuple]:
        return sorted(
            (ages for (masters, ages), on in events.items()
             if ages != _ALL_AGES and len(on) >= 2 and wanted(masters, on)),
            key=by_age,
        )

    printed = ages_of(lambda masters, on: not masters and not on <= for_everybody)
    beside = ages_of(lambda masters, on: not masters and on <= for_everybody)
    masters = ages_of(lambda masters, on: masters)

    whole = _ALL_AGES
    if printed:
        lows, highs = [a[0] for a in printed], [a[1] for a in printed]
        whole = (None if None in lows else min(lows), None if None in highs else max(highs))
        splits = []
    else:
        # Classes for every age, beside the ones for some: the division itself.
        splits = [NameWithAges(name)]
    splits += [NameWithAges(f"{name} {_age_words(ages)}", *ages) for ages in [*printed, *beside]]
    splits += [NameWithAges(f"{name} Masters", *ages) for ages in masters[:1]]
    return DivisionChoice(name, *whole, splits=tuple(splits) if len(splits) > 1 else ())


def division_choices(code: str, rows: Iterable[Any]) -> list[DivisionChoice]:
    """The divisions on an association's list, by name, with their splits."""
    offer = OFFERED[code]
    by_division: dict[str, list[Any]] = defaultdict(list)
    for row in rows:
        by_division[" ".join(row.division.split())].append(row)
    return [
        _division(name, by_division[name])
        for name in sorted(by_division, key=str.casefold)
        if division_key(name) not in offer.not_divisions
    ]


def event_choices(code: str, rows: Iterable[Any]) -> list[EventChoice]:
    """The events on an association's list, by name. A class whose name reads
    as no event is left out."""
    offer = OFFERED[code]
    score_types = dict(found for row in rows if (found := classify_class_name(row.name)))
    return [
        EventChoice(name, score_types[name], offer.event_notes.get(name))
        for name in sorted(score_types, key=str.casefold)
    ]


# ── Where a class of the list goes ──────────────────────────────────────────


def _choice_of(row: Any, choices: Iterable[DivisionChoice]) -> Optional[DivisionChoice]:
    return next((c for c in choices if division_key(c.name) == division_key(row.division)), None)


def _split_of(row: Any, choice: DivisionChoice) -> Optional[NameWithAges]:
    """The split of its division a class is for: None where the division has
    none, or the class prints no split's ages ("Y Ranch Horse Conformation")."""
    masters = bool(_MASTERS.search(row.name))
    ages = printed_ages(row.name, choice.name)
    for split in choice.splits:
        if masters != bool(_MASTERS.search(split.name)):
            continue
        # A Masters class is Masters whether or not the list repeats its age.
        if masters or (split.age_min, split.age_max) == ages:
            return split
    return None


def _split_for_all(choice: DivisionChoice) -> Optional[NameWithAges]:
    """The split that takes in its whole division: *Youth 18 & Under*."""
    whole = (choice.age_min, choice.age_max)
    return next((s for s in choice.splits if (s.age_min, s.age_max) == whole), None)


def _beside(split: NameWithAges, choice: DivisionChoice) -> bool:
    """Whether a split is one an organization may have as well as the whole
    division: Masters, and NSBA's *Amateur 50 & Over*, next to an *Amateur*."""
    return bool(_MASTERS.search(split.name)) or any(s.name == choice.name for s in choice.splits)


def division_on_show(row: Any, choices: Iterable[DivisionChoice], show_divisions: Iterable[str]) -> str:
    """The division a class picked from the list files under on a show: the age
    split it is for where the show has that split, else the list's own.

    An organization that splits Youth has *Youth 13 & Under* on its shows and
    no *Youth*, so "Y Trail 13 & Under" goes there rather than bringing an
    unsplit Youth back. A class printing no ages goes to the split that takes in
    the whole division (*Youth 18 & Under*), where the show has only splits.
    """
    choice = _choice_of(row, choices)
    if choice is None:
        return row.division
    have = {division_key(name) for name in show_divisions}
    split = _split_of(row, choice)
    if split is not None and division_key(split.name) in have:
        return split.name
    if not _MASTERS.search(row.name) and division_key(choice.name) not in have:
        for_all = _split_for_all(choice)
        if for_all is not None and division_key(for_all.name) in have:
            return for_all.name
    return row.division


def division_for(row: Any, choices: Iterable[DivisionChoice], held: Iterable[str]) -> Optional[NameWithAges]:
    """The division an organization runs a class of the list in: one on its list
    (`held`, by name), or the one to add to it with the class. None for a class
    under a heading that is no division (APHA's *Calas & Colas*).

    The age split it is for, or the whole division where the organization has
    that: a division is whole or split, never both. A split that stands beside
    its division (Masters) is added either way. A class printing no ages goes to
    the whole division, or, where that is split, to the split that takes in
    everybody.
    """
    choice = _choice_of(row, choices)
    if choice is None:
        return None
    have = {division_key(name) for name in held}
    has = lambda division: division_key(division.name) in have  # noqa: E731
    split = _split_of(row, choice)
    if split is not None and (has(split) or _beside(split, choice)):
        return split
    whole = NameWithAges(choice.name, choice.age_min, choice.age_max)
    if has(whole):
        return whole
    if split is not None:
        return split
    is_split = any(has(s) and not _beside(s, choice) for s in choice.splits)
    return (_split_for_all(choice) if is_split else None) or whole


def prints_a_split(row: Any, choices: Iterable[DivisionChoice]) -> bool:
    """Whether a class says which split of its division it is for."""
    choice = _choice_of(row, choices)
    return choice is not None and _split_of(row, choice) is not None
