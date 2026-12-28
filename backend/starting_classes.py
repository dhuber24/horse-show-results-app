"""Which of an association's classes a division and an event start with (the
owner's request, 2026-12-27: a class is created once a division and an event
have been added).

APHA's list has one class for four pairs in five. For the rest it has several,
and a show chooses between them: Open Trail is run for all ages, or as Junior
and Senior, and may have a Green class beside it. Creating them all would put a
horse in two or three classes of one thing, so a pair starts with **the fewest
that take every horse once**, and the others stay on the association's list for
the organizer to add:

1. the class for horses of all ages ("Trail All Ages");
2. with none, Junior and Senior, where the list has the two ("Junior Stallions,
   2 & Under" and "Senior Stallions, 3 & Over");
3. with neither, one for each age ("Yearling In-Hand Trail", "Two-Year-Old
   In-Hand Trail").

* **Halter is by sex**, so the three are tried for stallions, mares and geldings
  each, and the Grand and Reserve Champion classes come with them.
* **A class for some of the horses another takes is not a starting one**: Green,
  Overo and Tobiano, Hackamore, Broodmares. Nor is one of another name filed
  under the same event (Boxing, under Working Cow Horse), or one the list allows
  under a rule ("See SC-192"). Each is taken only where the pair has nothing else.
* **A class allowed only in some zones is never one** ("Zone 12, 13, 14 only"),
  even where the pair has nothing else, as Youth In-Hand Trail has not: an
  organization does not say which zone its shows are in.

Every association words its list its own way: this was read against APHA's 2027
list, every pair of it, and another's needs the same before it is offered.
"""
from __future__ import annotations

import re
from collections import defaultdict
from typing import Any, Iterable

from class_names.disciplines import entered_by_qualification

_BRACKETS = re.compile(r"\([^)]*\)")
#: The division, at the front of a class's name: "A Masters", "Novice Youth".
_RIDERS = re.compile(
    r"^(?:(?:open|amateur|am|a|novice|nov|na|ny|youth|y|walk-trot|masters?)\b[\s.]*)+", re.IGNORECASE
)
#: What shuts no horse out: "All Ages", "One Year & Older", the riders' ages.
_NO_LIMIT = re.compile(
    r"\b(?:all ages|all sexes|one year & older|masters?|\d+\s*&\s*(?:under|over)|\d+-\d+)\b", re.IGNORECASE
)
_SOME_HORSES = re.compile(r"\b(?:green|overo|tobiano|hackamore|broodmares?)\b", re.IGNORECASE)
_UNDER_A_RULE = re.compile(r"\(see\b[^)]*\)", re.IGNORECASE)
_SOME_ZONES = re.compile(r"\([^)]*\bzones?\b[^)]*\)", re.IGNORECASE)
_JUNIOR = re.compile(r"\b(?:jr|junior)\b\.?(?:\s+horse\b)?", re.IGNORECASE)
_SENIOR = re.compile(r"\b(?:sr|senior)\b\.?(?:\s+horse\b)?", re.IGNORECASE)
_ONE_AGE = re.compile(
    r"\b(?:weanlings?|yearlings?|aged|(?:two|three|four|five|\d+)-y(?:ea)?rs?(?:-olds?)?)\b", re.IGNORECASE
)
_AND_OLDER = re.compile(r"&\s*older\b", re.IGNORECASE)
_WORD = re.compile(r"[a-z0-9]+")


def _plain(name: str) -> str:
    """The name without its division, brackets, or anything that shuts no horse
    out: "A Jr Western Pleasure (5 & Under)" is "Jr Western Pleasure"."""
    return _NO_LIMIT.sub(" ", _RIDERS.sub("", _BRACKETS.sub(" ", name).strip()))


def _kind(plain: str, event: str) -> str:
    """What a class is of, beside its event and its horses' ages: "" for the
    event itself, "stallions", "rifle"."""
    for pattern in (_JUNIOR, _SENIOR, _ONE_AGE, _AND_OLDER):
        plain = pattern.sub(" ", plain)
    said = set(_WORD.findall(event.lower())) | {"and"}
    return " ".join(word for word in _WORD.findall(plain.lower()) if word not in said)


def _every_horse_once(named: list[tuple[str, Any]]) -> list[Any]:
    """Of the classes of one kind, those that take every horse once."""
    all_ages = [row for plain, row in named if not any(
        p.search(plain) for p in (_JUNIOR, _SENIOR, _ONE_AGE, _AND_OLDER)
    )]
    if all_ages:
        return all_ages[:1]
    junior = [row for plain, row in named if _JUNIOR.search(plain)]
    senior = [row for plain, row in named if _SENIOR.search(plain)]
    if junior and senior:
        return [junior[0], senior[0]]
    single = [row for plain, row in named if len(_ONE_AGE.findall(plain)) == 1]
    return single or [row for _, row in named]


def starting_classes(rows: Iterable[Any], event: str) -> list[Any]:
    """The classes, of an association's for one division and one event, that the
    pair starts with, in the list's order. `rows` need a `name`."""
    rows = [row for row in rows if not _SOME_ZONES.search(row.name)]
    if len(rows) < 2:
        return rows
    champions = [row for row in rows if entered_by_qualification(row.name)]
    judged = [row for row in rows if not entered_by_qualification(row.name)]
    for some in (_SOME_HORSES, _UNDER_A_RULE):
        judged = [row for row in judged if not some.search(row.name)] or judged

    kinds: dict[str, list[tuple[str, Any]]] = defaultdict(list)
    for row in judged:
        plain = _plain(row.name)
        kinds[_kind(plain, event)].append((plain, row))
    # The event itself, where the list has it, over the others filed under it.
    of_one_kind = [kinds[""]] if "" in kinds else list(kinds.values())
    first = {id(row) for named in of_one_kind for row in _every_horse_once(named)}
    first |= {id(row) for row in champions}
    return [row for row in rows if id(row) in first]


__all__ = ["starting_classes"]
