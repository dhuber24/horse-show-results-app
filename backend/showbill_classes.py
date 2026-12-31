"""Whose each class on a show bill is, and its code there (the owner, 2026-12-30: "no
events are shared, all classes either have the association code or none (for open
classes)").

A bill prints every class on one schedule, whoever's it is: an AQHA show's has AQHA's
*80. Amateur Trail*, NSBA's *80N* beside it and an open *84. All Breed Trail*. `settle`
gives each line of it to one association, or to nobody, by what the bill says, the
surest first:

1. **The office's word**, from the confirm page.
2. **A breed association it is marked for**, in its name, its heading or beside it, or by
   a code of that one's printed with it. Marked for two, it is a class for each: neither's
   class is ever the other's.
3. **A club's own class** (`_Bill.runs`): one printed beside another of the same name, or
   at the club's price. A class a club only approves stays whose it is. A club GaitDesk
   has no class list of has no classes of its own here: its are open ones that it
   approves, as an organization's own lists have them.
4. **"All breed"**, or a mark for an association the show is not under: an open class.
5. **Its price**: *AQHA classes $15 a judge*, *All Breed classes $10 a judge*.
6. **The lists**: the breed association whose list has the class. Where two have it, a
   class for each if the bill tells the two apart nowhere, and the one the bill is under
   otherwise.
7. **None of that**: the breed association the bill is under, with no code. A futurity's
   class is an open one, and so is one at no price on a bill that prices that
   association's classes.

Nothing here waits on the office. What a line came to and why is on the confirm page,
where any of it can be changed, and later on the show's Classes tab.
"""
from __future__ import annotations

import re
from collections import defaultdict
from types import MappingProxyType
from typing import Any, Iterable, Mapping, NamedTuple, Optional, Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

import standard_classes
from breed_associations import OPEN_CODE
from class_catalog_match import ListIndex, words
from class_names.disciplines import entered_by_qualification

#: A class or a price that says it is for any horse.
ALL_BREED = re.compile(r"\b(?:all|any|open)[\s-]*breeds?\b", re.IGNORECASE)

#: Why a class is whose it is where the bill says nothing about it.
NOT_MARKED = "Not marked on the bill"

_NONE: Mapping = MappingProxyType({})


class ClassIs(NamedTuple):
    """A class to make: whose it is, None for an open one, and its code there."""

    association_id: Optional[UUID]
    code: Optional[str] = None


class Line(NamedTuple):
    """What a class printed on the bill makes, nearly always one class, and what on the
    bill says so. `name` is its name without the associations in it: *APHA/AQHA Amateur
    Trail* is *Amateur Trail*."""

    classes: tuple[ClassIs, ...]
    why: str
    name: str = ""


async def lists_of(db: AsyncSession, associations: Iterable[Any]) -> dict[UUID, ListIndex]:
    """The class lists of the ones GaitDesk has a list of."""
    out: dict[UUID, ListIndex] = {}
    for association in associations:
        rows = await standard_classes.list_classes(db, association.id)
        if rows:
            out[association.id] = ListIndex(rows)
    return out


def bills_own(extracted: dict[str, Any], breeds: Iterable[Any]) -> Optional[Any]:
    """Of the breed associations a show runs under, the one its bill is under: the show
    number it prints is that one's. The first, where that one was not picked."""
    breeds = list(breeds)
    code = ((extracted.get("show") or {}).get("breed_association") or "").upper()
    return next((breed for breed in breeds if breed.code.upper() == code), next(iter(breeds), None))


class PrintedCodes:
    """The associations a bill names by their codes: GaitDesk's own codes, and whatever
    the bill calls its clubs. One GaitDesk does not list is None."""

    def __init__(self, extracted: dict[str, Any], associations: Iterable[Any]):
        from showbill_import import match_association

        associations = list(associations)
        self._ids: dict[str, Optional[UUID]] = {a.code.upper(): a.id for a in associations}
        for club in extracted.get("clubs") or []:
            code = club["code"].upper()
            self._ids.setdefault(code, match_association(club["code"], club.get("name"), associations))
        named = ((extracted.get("show") or {}).get("breed_association") or "").upper()
        if named:
            self._ids.setdefault(named, None)
        self._ids.pop(OPEN_CODE, None)
        any_of = "|".join(map(re.escape, sorted(self._ids, key=len, reverse=True)))
        self._pattern = re.compile(rf"\b({any_of})\b", re.IGNORECASE) if any_of else None

    def in_words(self, *texts: Optional[str]) -> dict[str, Optional[UUID]]:
        """The ones these words name, by the code, in the order they are said."""
        found = self._pattern.findall(" / ".join(text or "" for text in texts)) if self._pattern else []
        return {code.upper(): self._ids[code.upper()] for code in found}

    def beside(self, codes: Iterable[str]) -> dict[str, Optional[UUID]]:
        """The ones the reader gave a class as marked for."""
        return {code.upper(): self._ids.get(code.upper()) for code in codes}

    def without(self, text: Optional[str]) -> str:
        """The words without the codes in them, and without what only joined them."""
        text = (text or "").strip()
        bare = self._pattern.sub(" ", text) if self._pattern else text
        if bare == text:
            return text
        return " ".join(re.sub(r"^[\s/&,+()-]+|[\s/&,+(-]+$|\([\s/&,]*\)", " ", bare).split())


class _Bill:
    """A bill's classes at a show under these breed associations and clubs."""

    def __init__(
        self,
        extracted: dict[str, Any],
        codes: PrintedCodes,
        breeds: Sequence[Any],
        clubs: Sequence[Any],
        lists: Mapping[UUID, ListIndex],
    ):
        self.classes = extracted.get("classes") or []
        self._codes = codes
        self._lists = lists
        self._rates = {rate["key"]: rate for rate in extracted.get("class_rates") or []}
        # The bill's own first, and the clubs with classes of their own first.
        own = bills_own(extracted, breeds)
        self._breeds = sorted(breeds, key=lambda breed: breed is not own)
        self._clubs = sorted(clubs, key=lambda club: club.id not in lists)
        self._breed_ids = {breed.id for breed in breeds}
        self._on_show = self._breed_ids | {club.id for club in clubs}
        self._marks = [
            {
                **codes.in_words(cls.get("name"), cls.get("bracket"), cls.get("discipline")),
                **codes.beside(cls.get("club_codes") or []),
            }
            for cls in self.classes
        ]
        # The row of each list that each class is. A club's is only asked where the show
        # is under no breed association.
        self._rows = {
            association.id: [
                lists[association.id].match(codes.without(cls.get("name")), codes.without(cls.get("bracket")))
                for cls in self.classes
            ]
            for association in self._breeds or self._clubs
            if association.id in lists
        }
        self._namesakes: dict[tuple, list[int]] = defaultdict(list)
        for i in range(len(self.classes)):
            self._namesakes[self._namesake_key(i)].append(i)
        #: Whether the bill marks any class for one of the show's breed associations.
        self._marks_breeds = any(self._breed_ids & set(marks.values()) for marks in self._marks)
        #: Whether it prices one's classes by its name.
        self._prices_breeds = any(self._breed_ids & self._priced_for(rate) for rate in self._rates.values())
        #: The clubs whose classes it prints beside others of the same name.
        self._beside = {
            club.id for i in range(len(self.classes)) for club in clubs if self._has_companion(i, club)
        }

    # ── What the bill says about a class ─────────────────────────────────────

    def _namesake_key(self, i: int) -> tuple:
        cls = self.classes[i]
        said = words(self._codes.without(cls.get("name"))) | words(self._codes.without(cls.get("bracket")))
        return cls.get("date"), said

    def _has_companion(self, i: int, club: Any) -> bool:
        """Whether a class marked for this club is printed beside another of the same name
        that is not the club's: *80. Amateur Trail / 80N. NSBA*."""
        if club.id not in self._marks[i].values():
            return False

        def number(at: int) -> str:
            return (self.classes[at].get("number") or "").strip().upper()

        def numbered_after(other: int) -> bool:
            mine, its = number(i), number(other)
            return bool(its) and mine != its and mine.startswith(its) and mine[len(its) :].strip(" -").isalpha()

        return any(
            club.id not in self._marks[other].values() or numbered_after(other)
            for other in self._namesakes[self._namesake_key(i)]
            if other != i
        )

    def _has_the_clubs_beside(self, i: int, club: Any) -> bool:
        """Whether the club's own class is the one printed beside this one, which is then
        somebody else's however it is marked."""
        return any(
            other != i and self._has_companion(other, club) for other in self._namesakes[self._namesake_key(i)]
        )

    def _priced_for(self, rate: Optional[dict[str, Any]]) -> set:
        """Whose classes a price is for, as the bill names it: the associations' ids, or
        `ALL_BREED`. Nobody's in particular where it names none (*Youth $7 per judge*), or
        a breed association and somebody else."""
        for text in (rate or {}).get("label"), (rate or {}).get("association_code"), (rate or {}).get("printed_text"):
            named: set = set(self._codes.in_words(text).values())
            if ALL_BREED.search(text or ""):
                named.add(ALL_BREED)
            if named:
                return named if named <= self._breed_ids or len(named) == 1 else set()
        return set()

    def _rate_of(self, i: int) -> Optional[dict[str, Any]]:
        return self._rates.get(self.classes[i].get("rate_key"))

    def _listed(self, association: Any, i: int) -> Optional[Any]:
        """The one row of this association's list that the class is."""
        rows = self._rows.get(association.id)
        return rows[i] if rows else None

    def _has_code(self, breed: Any, code: str) -> bool:
        return breed.id in self._lists and code.upper() in self._lists[breed.id].by_code

    def runs(self, i: int, club: Any) -> bool:
        """Whether a class marked for a club is the club's own, and not another's that it
        approves."""
        if club.id not in self._marks[i].values():
            return False
        priced_for = self._priced_for(self._rate_of(i))
        if priced_for:
            return club.id in priced_for
        if self._has_the_clubs_beside(i, club):
            return False
        # Its own where the bill prints its classes apart, or no breed association has it.
        return club.id in self._beside or not any(self._listed(breed, i) for breed in self._breeds)

    def _stands_apart(self, i: int) -> Optional[str]:
        """Why a class that is on no list is not taken to be the breed association's, or
        None. One horses are called back into never has a price, and says nothing by it."""
        cls = self.classes[i]
        if cls.get("futurity") or cls.get("is_futurity"):
            return "A futurity’s class"
        called_back = cls.get("is_championship") or entered_by_qualification(cls["name"])
        if self._prices_breeds and not called_back and not (self._rate_of(i) or {}).get("amount_cents"):
            return "No price on the bill"
        return None

    # ── Whose it is ──────────────────────────────────────────────────────────

    def line(self, i: int) -> Line:
        cls = self.classes[i]
        return self._whose(i)._replace(name=self._codes.without(cls["name"]) or cls["name"])

    def _whose(self, i: int) -> Line:
        cls, marks = self.classes[i], self._marks[i]
        marked = [breed for breed in self._breeds if breed.id in marks.values()]
        printed = (cls.get("association_class_code") or "").strip() or None
        holder = next((b for b in marked or self._breeds if printed and self._has_code(b, printed)), None)

        def theirs(breeds: Sequence[Any], why: str) -> Line:
            """A class for each of these. A printed code is the one's that has it, and
            the first's where nobody has."""
            whose = holder or breeds[0]
            return Line(
                tuple(
                    ClassIs(breed.id, printed)
                    if printed and breed is whose
                    else ClassIs(breed.id, getattr(self._listed(breed, i), "code", None))
                    for breed in breeds
                ),
                why,
            )

        def a_clubs(club: Any, why: str) -> Line:
            return Line((ClassIs(club.id if club.id in self._lists else None),), why)

        if marked:
            return theirs(marked, f"Marked {_and(breed.code for breed in marked)} on the bill")
        club = next((club for club in self._clubs if self._has_companion(i, club)), None)
        if holder and not club:
            return theirs([holder], "Its code is printed on the bill")
        club = club or next((club for club in self._clubs if self.runs(i, club)), None)
        if club:
            return a_clubs(club, f"Marked {club.code} on the bill")
        if ALL_BREED.search(" / ".join(cls.get(part) or "" for part in ("name", "bracket", "discipline"))):
            return _open("All breed on the bill")
        if marks and not self._on_show & set(marks.values()):
            return _open(f"Marked {_and(marks)} on the bill")

        breeds = self._breeds
        rate = self._rate_of(i)
        priced_for = self._priced_for(rate)
        if priced_for:
            why = f"Priced as “{rate.get('label') or rate['key']}”"
            breeds = [breed for breed in self._breeds if breed.id in priced_for]
            if len(breeds) == 1:
                return theirs(breeds, why)
            if not breeds:
                club = next((club for club in self._clubs if club.id in priced_for), None)
                return a_clubs(club, why) if club else _open(why)

        listed = [breed for breed in breeds if self._listed(breed, i)]
        if len(listed) > 1 and self._marks_breeds:
            listed = listed[:1]
        if listed:
            several = "s" if len(listed) > 1 else ""
            return theirs(listed, f"On {_and(f'{breed.code}’s' for breed in listed)} list{several}")
        if not breeds:
            clubs = [club for club in self._clubs if self._listed(club, i)]
            return a_clubs(clubs[0], f"On {clubs[0].code}’s list") if len(clubs) == 1 else _open(NOT_MARKED)
        with_lists = [f"{breed.code}’s" for breed in breeds if breed.id in self._lists]
        why = f"Not on {' or '.join(with_lists)} list" if with_lists else NOT_MARKED
        apart = self._stands_apart(i)
        return _open(f"{apart}. {why}") if apart else theirs(breeds[:1], why)


def _open(why: str) -> Line:
    return Line((ClassIs(None),), why)


def _and(names: Iterable[str]) -> str:
    return " and ".join(names)


def settle(
    extracted: dict[str, Any],
    associations: Iterable[Any],
    breeds: Sequence[Any],
    clubs: Sequence[Any] = (),
    lists: Mapping[UUID, ListIndex] = _NONE,
    chosen: Mapping[int, Sequence[ClassIs]] = _NONE,
) -> list[Line]:
    """What each class on the bill makes at a show under these breed associations and
    clubs, in the bill's order. `associations` are all that GaitDesk has, so that a mark
    for another is known for one; `lists` are the show's own associations' (`lists_of`);
    and `chosen` is what the office said, by the class's place on the bill."""
    bill = _Bill(extracted, PrintedCodes(extracted, associations), breeds, clubs, lists)
    return [
        Line(tuple(chosen[i]), "Chosen on this page") if i in chosen else bill.line(i)
        for i in range(len(bill.classes))
    ]


def require_choices(
    chosen: Mapping[int, Sequence[Any]],
    extracted: dict[str, Any],
    on_show: Mapping[UUID, str],
    lists: Mapping[UUID, ListIndex],
) -> dict[int, tuple[ClassIs, ...]]:
    """What the office said on the confirm page about some of the classes, checked: each
    is a class on the bill, given to an association of the show (`on_show`, by id) or to
    nobody, at most once."""
    classes = extracted.get("classes") or []
    out: dict[int, tuple[ClassIs, ...]] = {}
    for i, line in chosen.items():
        if not 0 <= i < len(classes) or not line:
            raise HTTPException(422, "One of those classes is not on the bill. Reload the page.")
        made: dict[Optional[UUID], ClassIs] = {}
        for its in line:
            if its.association_id is not None and its.association_id not in on_show:
                raise HTTPException(
                    422,
                    f"{classes[i]['name']} is given to an association this show does not run under. "
                    "Pick whose it is again.",
                )
            code = require_code(its.code, its.association_id, classes[i], on_show, lists)
            made[its.association_id] = ClassIs(its.association_id, code)
        out[i] = tuple(made.values())
    return out


def require_code(
    code: Optional[str],
    association_id: Optional[UUID],
    cls: dict[str, Any],
    on_show: Mapping[UUID, str],
    lists: Mapping[UUID, ListIndex],
) -> Optional[str]:
    """A code the office chose for a class, as its association's list has it. Refused where
    the list has no such code and the bill did not print it: a typed one would go out on
    the association's results unchecked."""
    code = (code or "").strip()
    if not code:
        return None
    if association_id is None:
        raise HTTPException(422, f"{cls['name']} is an open class, which has no code. Say whose it is, or clear the code.")
    row = lists[association_id].by_code.get(code.upper()) if association_id in lists else None
    if row is not None:
        return row.code
    if code == (cls.get("association_class_code") or "").strip():
        return code
    raise HTTPException(
        400,
        f"{code} is not a code on {on_show[association_id]}'s list. Pick one from the list, "
        "or leave the class without a code.",
    )


def with_older_codes(
    lines: Iterable[Line],
    codes: Mapping[UUID, Sequence[Optional[str]]],
    extracted: dict[str, Any],
    on_show: Mapping[UUID, str],
    lists: Mapping[UUID, ListIndex],
) -> list[Line]:
    """The lines with the codes a page from before 2026-12-30 sends: a breed
    association's code for every class on the bill, None for none. They count for the
    classes that are that association's."""
    classes = extracted.get("classes") or []
    return [
        line._replace(
            classes=tuple(
                ClassIs(
                    its.association_id,
                    require_code(codes[its.association_id][i], its.association_id, classes[i], on_show, lists),
                )
                if i < len(codes.get(its.association_id) or ())
                else its
                for its in line.classes
            )
        )
        for i, line in enumerate(lines)
    ]


def matches_by_list(
    extracted: dict[str, Any], associations: Iterable[Any], lists: Mapping[UUID, ListIndex]
) -> dict[str, list[Optional[dict[str, Any]]]]:
    """For each breed association whose list gives codes, the row each class on the bill
    is, in the bill's order: `{"code", "name", "division"}`, or None where none matched
    (`class_catalog_match`). Whoever's the class is: it is what the class becomes there if
    the office gives it to that one."""
    associations = list(associations)
    codes = PrintedCodes(extracted, associations)
    out: dict[str, list[Optional[dict[str, Any]]]] = {}
    for association in associations:
        index = lists.get(association.id)
        if association.association_type != "breed" or index is None or not index.by_code:
            continue
        rows = []
        for cls in extracted.get("classes") or []:
            printed = (cls.get("association_class_code") or "").strip().upper()
            row = index.by_code.get(printed) or index.match(
                codes.without(cls.get("name")), codes.without(cls.get("bracket"))
            )
            rows.append({"code": row.code, "name": row.name, "division": row.division} if row and row.code else None)
        out[str(association.id)] = rows
    return out


__all__ = [
    "ALL_BREED",
    "ClassIs",
    "Line",
    "PrintedCodes",
    "bills_own",
    "lists_of",
    "matches_by_list",
    "require_choices",
    "require_code",
    "settle",
    "with_older_codes",
]
