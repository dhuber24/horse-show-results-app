"""Matching the classes a show bill prints to an association's class list.

A show read off its bill is built from the classes the bill prints, under the
names it prints (2026-12-23, the owner's call: "match codes, keep the bill").
Where the show runs under a breed association whose list gives codes (AQHA,
APHA, PtHA), each class the bill printed without a code is matched to that list
here, and the confirm page shows every match so the office can change it. A
code the bill printed is the bill's, and is never replaced.

**A match is only ever a suggestion, and only an unambiguous one.** Bills and
lists word classes differently -- "Amateur Western Pleasure" on the bill is
"Am Western Pleasure" on APHA's list and "WESTERN PLEASURE" under AQHA's
Amateur division -- so both sides are reduced to the set of words they say,
with the abbreviations both use spelled out. A class matches a row only when
exactly one row says the same words, read with its division or without it, and
anything less certain is left unmatched for the office: a wrong code would go
out on the association's results.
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
_NOISE = {"and", "the", "of", "class", "division", "a", "&", "-", "with"}
_SPLIT = re.compile(r"[^a-z0-9&]+")


def words(text: Optional[str]) -> frozenset[str]:
    """The words a class name says, abbreviations spelled out."""
    lowered = (text or "").lower()
    lowered = re.sub(r"walk\s*[/-]?\s*trot|\bw\s*/\s*t\b", " walk trot ", lowered)
    # A class with no age group is the all-ages one: APHA's list says "A
    # Western Pleasure All Ages" where a bill says "Amateur Western Pleasure".
    lowered = re.sub(r"\ball[\s-]*ages?\b", " ", lowered)
    # Showmanship is always at halter; lists say so and bills often don't.
    lowered = re.sub(r"showmanship\s+at\s+halter", "showmanship", lowered)
    lowered = re.sub(r"(\d+)\s*(?:yr|yo|y)\b", r"\1 year", lowered)
    lowered = re.sub(r"(\d+)\s*&\s*u\b", r"\1 under", lowered)
    out: set[str] = set()
    for token in _SPLIT.split(lowered):
        if not token or token in _NOISE:
            continue
        out.update(_WORDS.get(token, token).split())
    return frozenset(out)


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
        finds AQHA's Amateur WESTERN PLEASURE rather than Youth's.
        """
        wanted = words(name) | words(bracket)
        if not wanted:
            return None
        full = self.full.get(wanted, [])
        if len(full) == 1:
            return full[0]
        bare = self.bare.get(wanted, [])
        if not full and len(bare) == 1:
            return bare[0]
        return None


def match(name: str, bracket: Optional[str], rows: Iterable[Any]) -> Optional[Any]:
    """`ListIndex.match` over a list read once."""
    return ListIndex(rows).match(name, bracket)


def match_codes(classes: Iterable[dict], rows: list[Any]) -> list[Optional[Any]]:
    """The row each class the bill printed is, in the bill's order, from the
    list's coded rows. A class the bill printed a code for is that code's row,
    or nothing where the list has no such code -- the bill's code stands either
    way."""
    index = ListIndex(row for row in rows if row.code)
    out: list[Optional[Any]] = []
    for cls in classes:
        printed = (cls.get("association_class_code") or "").strip()
        if printed:
            out.append(index.by_code.get(printed.upper()))
            continue
        out.append(index.match(cls.get("name") or "", cls.get("bracket")))
    return out
