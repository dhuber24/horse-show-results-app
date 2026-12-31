"""An association's own divisions and events, offered to an organization's lists
(the owner's request, 2026-12-27): *Add APHA divisions* and *Add APHA events* on
the Divisions & Events page of an organization that puts on APHA's shows
(`company_associations.py`). AQHA's are offered since 2026-12-29.

**Read off the association's class list, never written down here.** GaitDesk
already keeps that list and an admin uploads each year's (`standard_classes.py`),
so what is offered moves with it: a split the association drops goes with the
next upload. APHA's 14-18 youth classes went that way, and its 2027 list splits
Youth at 13 & Under and 18 & Under.

* **A division is the list's own**, and the name a class picked from the list
  files under on a show. AQHA's headings give four, and its class names the rest
  (`_read_aqha`).
* **An age split is one the list prints on its class names**: "13 & Under",
  "5-10", "Masters 50 & Over". Whether a division is split is the organizer's
  to say, division by division. Ages on one event alone are the horse's
  ("Junior Stallions, 2 & Under"), so a split must be printed on two or more.
* **Ages stand beside their division where most of their events have a class for
  everybody too**, and are added without splitting it, as Masters is: NSBA has
  *Amateur Trail* and *Amateur 50 & Over Trail*, and AQHA has a youth *TRAIL*
  and a *TRAIL 13 AND UNDER*.
* **Ages are offered only as printed.** APHA's list does not say how old an
  Amateur is, so Amateur comes with no age. AQHA's Select and Small Fry are ages
  by another name, so those two come with them.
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
from functools import lru_cache
from typing import Any, Callable, Iterable, Iterator, Optional

from class_levels import LEVEL_TAIL
from class_names.disciplines import classify_class_name
from division_ages import SHOW_DAY
from division_names import division_key

_ALL_AGES = (None, None)


@dataclass(frozen=True)
class NameWithAges:
    """A division to add, with its riders' ages where the list prints them."""
    name: str
    age_min: Optional[int] = None
    age_max: Optional[int] = None
    #: How a rider's age is counted (`division_ages`), where the association
    #: does not go by January 1.
    age_as_of: Optional[str] = None


@dataclass(frozen=True)
class DivisionChoice(NameWithAges):
    """A division whole, and the splits it can be added as instead (none, or
    two and more)."""
    splits: tuple[NameWithAges, ...] = ()
    #: The ways its ages divide it, each by its splits' names, where there is
    #: more than one: AQHA splits Youth in two or in three.
    ways: tuple[tuple[str, ...], ...] = ()


@dataclass(frozen=True)
class EventChoice:
    name: str
    default_score_type: str
    note: Optional[str] = None


# ── Who a class is for ──────────────────────────────────────────────────────


@dataclass(frozen=True)
class _ClassFor:
    """Who a class on a list is for, by its heading there and its name."""
    division: str
    ages: tuple[Optional[int], Optional[int]] = _ALL_AGES
    #: In the age group the association has a word for: Masters, Select.
    in_group: bool = False


_TRAILING_NOTE = re.compile(r"\s*\([^)]*\)\s*$")
_AGES = r"(?:(\d+)\s*(?:&|and)\s*(under|over)|(\d+)\s*-\s*(\d+))"
_AGES_LAST = re.compile(_AGES + r"$", re.IGNORECASE)
_AGES_FIRST = re.compile(_AGES + r"\b", re.IGNORECASE)
_MASTERS = re.compile(r"\bmasters?\b", re.IGNORECASE)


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


def _heading(row: Any) -> str:
    return " ".join(row.division.split())


def _read_headed(row: Any) -> _ClassFor:
    """A class on a list whose headings are its divisions: APHA's, NRHA's and
    NSBA's."""
    division = _heading(row)
    return _ClassFor(division, printed_ages(row.name, division), bool(_MASTERS.search(row.name)))


#: What an AQHA class name starts with, where that is whose class it is; `{}` is
#: the heading. The longer of two that start alike comes first.
_AQHA_STARTS = {
    "SMALL FRY": "Small Fry",
    "WALK TROT": "{} Walk-Trot",
    "WALK-TROT": "{} Walk-Trot",
    "LEVEL 1 HORSE NON-PRO": "Level 1 Horse Non-Pro",
    "VRH COWBOY": "VRH Cowboy",
    "VRH LIMITED": "VRH Limited {}",
    "VRH ROOKIE": "VRH Rookie {}",
    "VRH": "VRH {}",
    "VERSATILITY": "VRH {}",
    "RHC": "RHC {}",
}


def _read_aqha(row: Any) -> _ClassFor:
    """A class on AQHA's list, which is headed Open, Amateur, Youth and
    Equestrians With Disabilities. The first three hold divisions that only the
    names say: "TRAIL - Level 1", "WALK TROT TRAIL - Level 1", "SMALL FRY TRAIL".

    * **Rookie and Level 1 are divisions**, as AQHA calls them (SHW802). **A
      Level 2 or 3 class stays under its heading**: those two run together
      (SHW112), and standings add up by division.
    * **Versatility Ranch Horse has divisions of its own** (SHW552), which shows
      give their own high points, and so has the Ranching Heritage Challenge
      (SHW559.2). RHC's Limited, Cowboy and Rookie are a class or two each, and
      stay in its Open, Amateur and Youth.
    * **Select and Small Fry are ages by another name**: 50 & Over (SHW225.2)
      and 9 & Under (SHW756.2), which the list does not print.
    """
    heading = _heading(row)
    if heading not in ("Open", "Amateur", "Youth"):
        return _ClassFor(heading)
    name = " ".join(row.name.upper().split())
    level = LEVEL_TAIL.search(name)
    if level:
        name = name[: level.start()]
    start = name.removeprefix("SELECT ")
    division = next((called for words, called in _AQHA_STARTS.items() if start.startswith(words)), None)
    if division is None:
        division = "{}"
        if level and level[1].startswith("RO"):  # "ROOKIE", or "ROK" where cut short
            division = "Rookie {}"
        elif level and level[1].endswith("1"):  # "LEVEL 1", "LV1"
            division = "Level 1 {}"
    division = division.format(heading)
    if division == "Small Fry":
        return _ClassFor(division, (None, 9))
    if re.search(r"\bSELECT\b", name):
        return _ClassFor(division, (50, None), in_group=True)
    # "13 AND UN" is cut short, and "12 14" has no hyphen.
    name = re.sub(r"\bAND UN$", "AND UNDER", name)
    return _ClassFor(division, printed_ages(re.sub(r"\b(\d+) (\d+)$", r"\1-\2", name)))


# ── What is offered ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class _Offer:
    """What an association's list cannot say about itself."""
    #: How a class on it says who it is for.
    read: Callable[[Any], _ClassFor] = _read_headed
    #: Headings on the list that are not divisions.
    not_divisions: frozenset[str] = frozenset()
    #: Said beside an event whose name does not show all it takes in, or where
    #: in the world it is held.
    event_notes: dict[str, str] = field(default_factory=dict)
    #: What a division's `in_group` riders are called, and how their age is
    #: counted where not on January 1.
    group: str = "{} Masters"
    group_as_of: Optional[str] = None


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
    "AQHA": _Offer(
        read=_read_aqha,
        group="Select {}",
        # "Upon turning 50 years of age" (SHW225.2), not the January 1 of a youth's.
        group_as_of=SHOW_DAY,
        # Where each is held: SHW791, 793 to 796.
        event_notes={
            "Calas": "Mexico only",
            "Colas": "Mexico only",
            "Halter — Group": "Get of Sire, Sire and Get, Produce of Dam, and Mare and Foal",
            "Lasso Cumprido": "South America only",
            "Lazo de Panama": "Panama only",
            "Longe Line": "outside the US and Canada only",
            "Timed Ranch Trail": "China only",
            "Vaquejada": "South America only",
            "Working Cow Horse": "includes Boxing and Box Drive",
        },
    ),
    "NRHA": _Offer(),
    "NSBA": _Offer(),
}


def _age_words(ages: tuple[Optional[int], Optional[int]]) -> str:
    low, high = ages
    if low is None:
        return f"{high} & Under"
    if high is None:
        return f"{low} & Over"
    return f"{low}-{high}"


def _ways(ages: list[tuple]) -> list[tuple]:
    """The ways these ages divide a division between them, fewest first, each age
    starting where the one before it ends: AQHA's 13 & Under and 14-18, or 11 &
    Under, 12-14 and 15-18. None for ages that overlap, as APHA's 13 & Under and
    18 & Under do, or that leave riders out, as 50 & Over does."""
    first = min((low or 0 for low, _ in ages), default=0)
    last = max((high or 999 for _, high in ages), default=0)

    def starting(at: int) -> Iterator[tuple]:
        for low, high in ages:
            if (low or 0) != at or (high or 999) < at:
                continue
            if (high or 999) == last:
                yield ((low, high),)
            else:
                yield from (((low, high), *rest) for rest in starting(high + 1))

    return sorted((way for way in starting(first) if len(way) > 1), key=len)


def _division(offer: _Offer, name: str, events: dict[tuple, set], ages: tuple) -> DivisionChoice:
    """One division. `events` are the list's for each of its riders' ages, by
    whether they are its group's; `ages` are its own where it prints none."""
    for_everybody = events.get((False, _ALL_AGES), set())
    by_age = lambda ages: (ages[0] or 0, ages[1] or 999)  # noqa: E731
    # Most, not all: one class gone from a long list does not split a division.
    has_everybodys = lambda on: 2 * len(on & for_everybody) > len(on)  # noqa: E731

    def ages_of(wanted) -> list[tuple]:
        return sorted(
            (ages for (in_group, ages), on in events.items()
             if ages != _ALL_AGES and len(on) >= 2 and wanted(in_group, on)),
            key=by_age,
        )

    printed = ages_of(lambda in_group, on: not in_group and not has_everybodys(on))
    beside = ages_of(lambda in_group, on: not in_group and has_everybodys(on))
    group = ages_of(lambda in_group, on: in_group)
    called = lambda ages: f"{name} {_age_words(ages)}"  # noqa: E731

    # Ages that divide it are offered so, and one that fits none of the ways is
    # not: AQHA has a Rookie 12-14 in two events, and no 11 & Under beside it.
    ways = _ways([*printed, *beside])
    if ways:
        fits = list(dict.fromkeys(ages for way in ways for ages in way))
        printed, beside = [a for a in fits if a in printed], [a for a in fits if a in beside]

    if printed:
        lows, highs = [a[0] for a in printed], [a[1] for a in printed]
        ages = (None if None in lows else min(lows), None if None in highs else max(highs))
        splits = []
    else:
        if ways:
            ages = (ways[0][0][0], ways[0][-1][1])
        # Classes for every age, beside the ones for some: the division itself.
        splits = [NameWithAges(name, *ages)]
    splits += [NameWithAges(called(a), *a) for a in [*printed, *beside]]
    splits += [NameWithAges(offer.group.format(name), *a, offer.group_as_of) for a in group[:1]]
    return DivisionChoice(
        name, *ages,
        splits=tuple(splits) if len(splits) > 1 else (),
        ways=tuple(tuple(called(a) for a in way) for way in ways) if len(ways) > 1 else (),
    )


def division_choices(code: str, rows: Iterable[Any]) -> list[DivisionChoice]:
    """The divisions on an association's list, by name, with their splits."""
    offer = OFFERED[code]
    events: dict[str, dict[tuple, set]] = defaultdict(lambda: defaultdict(set))
    headings: dict[str, str] = {}
    for row in rows:
        who = offer.read(row)
        events[who.division][who.in_group, who.ages].add(classify_class_name(row.name))
        headings[who.division] = _heading(row)
    choices: dict[str, DivisionChoice] = {}
    # The headings first: a division only the names say is for riders of its
    # heading's ages, as AQHA's Youth Walk-Trot is for Youth's.
    for name in sorted(events, key=lambda name: headings[name] != name):
        if division_key(name) not in offer.not_divisions:
            heading = choices.get(headings[name])
            ages = (heading.age_min, heading.age_max) if heading else _ALL_AGES
            choices[name] = _division(offer, name, events[name], ages)
    return sorted(choices.values(), key=lambda choice: choice.name.casefold())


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

#: The same few names are compared for every class on a list.
_key = lru_cache(maxsize=2048)(division_key)


def _choice_of(division: str, choices: Iterable[DivisionChoice]) -> Optional[DivisionChoice]:
    return next((c for c in choices if _key(c.name) == _key(division)), None)


def _split_of(offer: _Offer, who: _ClassFor, choice: DivisionChoice) -> Optional[NameWithAges]:
    """The split of its division a class is for: None where the division has
    none, or the class prints no split's ages ("Y Ranch Horse Conformation")."""
    group = offer.group.format(choice.name)
    if who.in_group:
        # A Masters class is Masters whether or not the list repeats its age.
        return next((s for s in choice.splits if s.name == group), None)
    return next((s for s in choice.splits if s.name != group and (s.age_min, s.age_max) == who.ages), None)


def _by_its_ages(choice: DivisionChoice) -> Optional[NameWithAges]:
    """A whole division called by its ages, *Youth 18 & Under*: one of APHA's
    splits. AQHA's list has no such name, and an organization that puts on APHA's
    shows as well may have it."""
    ages = (choice.age_min, choice.age_max)
    return None if ages == _ALL_AGES else NameWithAges(f"{choice.name} {_age_words(ages)}", *ages)


def _beside(offer: _Offer, split: NameWithAges, choice: DivisionChoice) -> bool:
    """Whether a split is one an organization may have as well as the whole
    division: Masters, and NSBA's *Amateur 50 & Over*, next to an *Amateur*."""
    return split.name == offer.group.format(choice.name) or any(s.name == choice.name for s in choice.splits)


def division_on_show(
    code: str, row: Any, choices: Iterable[DivisionChoice], show_divisions: Iterable[str]
) -> str:
    """The division a class picked from an association's list files under on a
    show: the age split it is for where the show has that split, else the list's
    own. `show_divisions` are that association's on the show, by their own names.

    An organization that splits Youth has *Youth 13 & Under* on its shows and
    no *Youth*, so "Y Trail 13 & Under" goes there rather than bringing an
    unsplit Youth back. A class printing no ages goes to the split that takes in
    the whole division (*Youth 18 & Under*), where the show has only splits.

    One of AQHA's goes to the division its name says (*Level 1 Amateur*) where
    the show has that, and to its heading's (*Amateur*) where it does not.
    """
    offer = OFFERED.get(code)
    if offer is None:
        return row.division
    who = offer.read(row)
    have = {_key(name) for name in show_divisions}
    for division in dict.fromkeys((who.division, _heading(row))):
        choice = _choice_of(division, choices)
        if choice is None:
            continue
        for one in (_split_of(offer, who, choice), choice, None if who.in_group else _by_its_ages(choice)):
            if one is not None and _key(one.name) in have:
                return one.name
    return row.division


def files_under(code: str, row: Any, choices: Iterable[DivisionChoice], division: str) -> bool:
    """Whether a class picked from an association's list goes in this division of its,
    on a show that has it."""
    return _key(division_on_show(code, row, choices, [division])) == _key(division)


def division_for(
    code: str, row: Any, choices: Iterable[DivisionChoice], held: Iterable[str]
) -> Optional[NameWithAges]:
    """The division an organization runs a class of an association's list in: one
    on its own list (`held`, by name), or the one to add to it with the class.
    None for a class under a heading that is no division (APHA's *Calas & Colas*).

    The age split it is for, or the whole division where the organization has
    that: a division is whole or split, never both. A split that stands beside
    its division (Masters, and every one of AQHA's) is added either way. A class
    printing no ages goes to the whole division, or, where that is split, to the
    split that takes in everybody.
    """
    offer = OFFERED[code]
    who = offer.read(row)
    choice = _choice_of(who.division, choices)
    if choice is None:
        return None
    have = {_key(name) for name in held}
    has = lambda division: _key(division.name) in have  # noqa: E731
    split = _split_of(offer, who, choice)
    if split is not None and (has(split) or _beside(offer, split, choice)):
        return split
    whole = NameWithAges(choice.name, choice.age_min, choice.age_max)
    if has(whole):
        return whole
    if split is not None:
        return split
    by_its_ages = _by_its_ages(choice)
    if by_its_ages is None:
        return whole
    is_split = any(has(s) and not _beside(offer, s, choice) for s in choice.splits)
    return by_its_ages if has(by_its_ages) or (is_split and by_its_ages in choice.splits) else whole


def prints_a_split(code: str, row: Any, choices: Iterable[DivisionChoice]) -> bool:
    """Whether a class says which split of its division it is for."""
    offer = OFFERED[code]
    who = offer.read(row)
    choice = _choice_of(who.division, choices)
    return choice is not None and _split_of(offer, who, choice) is not None
