"""Matching the classes a show bill prints to an association's class list.

A show read off its bill is built from the classes the bill prints, under the
names it prints (2026-12-23, the owner's call: "match codes, keep the bill").
Each class is matched to the lists of the associations the show runs under here,
which helps say whose it is and gives it that one's code (`showbill_classes.py`),
and the confirm page shows every match so the office can change it. A code the
bill printed is the bill's, and is never replaced. A class typed on the Class
Builder is matched the same way (`class_association.py`).

**A match is only ever a suggestion, and only an unambiguous one.** Bills and
lists word classes differently -- "Amateur Western Pleasure" on the bill is
"Am Western Pleasure" on APHA's list and "WESTERN PLEASURE" under AQHA's
Amateur division -- so both sides are reduced to the set of words they say,
with the abbreviations both use spelled out. A class matches a row only when
exactly one row says the same words, or one of several says them in the same
order, and one that names no division is only ever the open one. Anything less
certain is left unmatched for the office: a wrong code would go out on the
association's results.
"""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

# Abbreviations bills and lists both use, spelled out. A value of several words
# stands for all of them ("NA" is Novice Amateur).
_WORDS = {
    "am": "amateur", "amt": "amateur", "amat": "amateur", "ao": "amateur",
    "y": "youth", "yth": "youth", "ya": "youth",
    "op": "open",
    "jr": "junior", "sr": "senior",
    "nov": "novice",
    "na": "novice amateur", "ny": "novice youth",
    "wt": "walk trot",
    "yr": "year", "yrs": "year", "years": "year", "yo": "year old",
    "u": "under",
    "hus": "hunter under saddle",
    "geldings": "gelding", "mares": "mare", "stallions": "stallion",
    "yearlings": "yearling", "weanlings": "weanling", "olds": "old",
    "championship": "champion",
    "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6",
}
# Words that say nothing about which class it is.
_NOISE = {"and", "the", "of", "class", "division", "a", "&", "-", "with", "age", "ages"}
# What some say in full and others leave out, there being no other kind: showmanship is
# at halter, and so is a class of stallions, mares or geldings; horsemanship by itself is
# western, and equitation hunt seat.
_SAME = (
    (re.compile(r"walk\s*[/-]?\s*trot|\bw\s*/\s*t\b"), " walk trot "),
    # A class with no age group is the all-ages one: APHA's list says "A
    # Western Pleasure All Ages" where a bill says "Amateur Western Pleasure".
    (re.compile(r"\ball[\s-]*ages?\b"), " "),
    (re.compile(r"showmanship\s+at\s+halter"), "showmanship"),
    (re.compile(r"\bhalter\W+(?=(?:stallion|mare|gelding)s?\b)"), ""),
    (re.compile(r"\bwestern\s+(?=horsemanship\b)"), ""),
    (re.compile(r"\bhunt[\s-]*seat\s+(?=equitation\b)"), ""),
    (re.compile(r"(\d+)\s*(?:yr|yo|y)\b"), r"\1 year"),
    (re.compile(r"(\d+)\s*&\s*u\b"), r"\1 under"),
)
_SPLIT = re.compile(r"[^a-z0-9&]+")


def _said(text: Optional[str]) -> tuple[str, ...]:
    """What a class name says, word by word: abbreviations spelled out, and none of
    the words that say nothing about which class it is."""
    said = (text or "").lower()
    for written, same in _SAME:
        said = written.sub(same, said)
    tokens = (token for token in _SPLIT.split(said) if token and token not in _NOISE)
    return tuple(word for token in tokens for word in _WORDS.get(token, token).split())


def words(text: Optional[str]) -> frozenset[str]:
    """The same, in no order."""
    return frozenset(_said(text))


def _only(rows: list[Any], name: str) -> Optional[Any]:
    """The one of these that a class is: the only one, or of several that say the same
    words, the one that says them in the same order. *Get of Sire* is not *Sire and Get*,
    nor *Two-Year-Old Mares - Level 3* a *Three-Year-Old Mares - Level 2*."""
    if len(rows) > 1:
        said = _said(name)
        rows = [row for row in rows if said in (_said(row.name), _said(f"{row.division} {row.name}"))]
    return rows[0] if len(rows) == 1 else None


class ListIndex:
    """One list's rows by the words they say, read with their division in front
    and read alone, built once for a whole bill's classes."""

    def __init__(self, rows: Iterable[Any]):
        self.full: dict[frozenset[str], list[Any]] = {}
        self.bare: dict[frozenset[str], list[Any]] = {}
        self.by_code: dict[str, Any] = {}
        for row in rows:
            name = words(row.name)
            self.full.setdefault(name | words(row.division), []).append(row)
            self.bare.setdefault(name, []).append(row)
            if row.code:
                self.by_code.setdefault(row.code.strip().upper(), row)

    def match(self, name: str, bracket: Optional[str]) -> Optional[Any]:
        """The one row on the list this bill's class is, or None.

        The bill's class says its name and, where the bill gave one, its
        division (`bracket`). A row read with its division is preferred to one
        read without it, so "Western Pleasure" under a bill's Amateur heading
        finds AQHA's Amateur WESTERN PLEASURE rather than Youth's. A class that
        more than one division has, and says none of them, is the open one: a bill
        prints Amateur or Youth on theirs, and hardly ever Open on that.
        """
        wanted = words(name) | words(bracket)
        if not wanted:
            return None
        if wanted in self.full:
            return _only(self.full[wanted], name)
        rows = self.bare.get(wanted, [])
        if len(rows) > 1:
            rows = [row for row in rows if words(row.division) == {"open"}]
        return _only(rows, name)


def match(name: str, bracket: Optional[str], rows: Iterable[Any]) -> Optional[Any]:
    """`ListIndex.match` over a list read once."""
    return ListIndex(rows).match(name, bracket)
