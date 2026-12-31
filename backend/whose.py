"""Whose each division, event and class on a show is (the owner, 2026-12-30: "no
events are shared, all classes either have the association code or none (for open
classes)").

* **A division or an event is one association's, or an open one.** Its association is a
  breed association the show runs under or a club that sanctions it
  (`associations_on`), and `association_id` NULL is an open one (migrations 256 and
  257). At an AQHA and NSBA show AQHA's Trail, NSBA's Trail and the open Trail are
  three events, each with its own rules. None stands in for another.
* **A class is whose its division and its event are**, and those are never two
  different ones' (`require_one_association`). `Class.division_association_id` says
  whose. One in an open division and event is an open class: it has no code, it is in
  no association's file, and the whole panel judges it.
* **A class's code is its own association's** (`ClassAssociation`). A class of AQHA's
  may be short of its code, and never carries APHA's.
* **Where two of them have the same name, the show tells them apart**: *Trail (AQHA)*,
  *Trail (NSBA)*, and *Trail* for the open one. A name on the show already stays as it
  is (`NamesOnShow`).

Which of the organization's own records a show takes is `company_list_sources.py`'s.
"""
from __future__ import annotations

import re
from collections import defaultdict
from types import MappingProxyType
from typing import Any, Callable, Iterable, Mapping, Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from breed_associations import show_breeds
from division_names import division_key
from models import Association

#: What an open division, event or class is told apart by, where an association has the
#: plain name already.
OPEN = "Open"

#: The division and the event of a class nobody has put in one.
UNASSIGNED = "Unassigned"
_UNASSIGNED = re.compile(rf"{UNASSIGNED}(?: \([^()]*\))?")


def associations_on(show: Any) -> dict[UUID, str]:
    """The associations a show's divisions, events and classes can be: its breed
    associations in their order, then the clubs that sanction it, each with its code.
    `show` needs both loaded, as an ordinary read has them."""
    clubs = sorted((c.association for c in show.sanctioning or [] if c.association), key=lambda a: a.code)
    return {a.id: a.code for a in [*(breed.association for breed in show_breeds(show)), *clubs]}


async def codes_of(db: AsyncSession, association_ids: Iterable[Optional[UUID]]) -> dict[UUID, str]:
    """These associations' codes, whatever the show runs under now."""
    association_ids = set(association_ids) - {None}
    if not association_ids:
        return {}
    codes = await db.execute(select(Association.id, Association.code).where(Association.id.in_(association_ids)))
    return dict(codes.all())


def taken_to_be(show: Any) -> Optional[UUID]:
    """Whose a division or an event is where whoever added it did not say: the breed
    association's at a show under one, and nobody's at any other."""
    breeds = show_breeds(show)
    return breeds[0].association.id if len(breeds) == 1 else None


def asked_for(show: Any, body: Any) -> Optional[UUID]:
    """Whose the division, event or class somebody is adding is: what `body` says, and
    `taken_to_be` where it says nothing."""
    if "association_id" not in body.model_fields_set:
        return taken_to_be(show)
    return require_on_show(show, body.association_id)


def require_on_show(show: Any, association_id: Optional[UUID]) -> Optional[UUID]:
    """`association_id`, refused where the show does not run under it."""
    if association_id is not None and association_id not in associations_on(show):
        raise HTTPException(422, "This show does not run under that association. Reload the page.")
    return association_id


def named_in(text: str, codes: Mapping[UUID, str]) -> Optional[UUID]:
    """The one of these associations the text names by its code: *AQHA fee* is AQHA's.
    None where it names none of them, or more than one."""
    said = {word.upper() for word in re.findall(r"[^\W_]+", text)}
    named = [association_id for association_id, code in codes.items() if code.upper() in said]
    return named[0] if len(named) == 1 else None


def require_one_association(show: Any, event: Any, division: Any) -> None:
    """Refuse a class in one association's event and another's division."""
    if event.association_id == division.association_id:
        return
    codes = associations_on(show)

    def whose(row: Any) -> str:
        return f"{codes.get(row.association_id, 'another association')}'s" if row.association_id else "an open one"

    raise HTTPException(
        422,
        f"The event {event.name} is {whose(event)} and the division {division.name} is {whose(division)}. "
        "A class goes in a division and an event of the same association, or in two open ones.",
    )


# ── Names ────────────────────────────────────────────────────────────────────


def told_apart(name: str, code: Optional[str]) -> str:
    """*Trail (AQHA)*; an open one's is *Trail (Open)*."""
    return f"{name} ({code or OPEN})"


def plain_name(name: str, code: Optional[str]) -> str:
    """A name without what told it apart: *Trail (AQHA)* of AQHA's is *Trail*."""
    ending = f" ({code or OPEN})"
    return name[: -len(ending)] if name.endswith(ending) and len(name) > len(ending) else name


def is_unassigned(name: Optional[str]) -> bool:
    """Whether a division or an event is the one classes wait in until the office puts
    them somewhere."""
    return bool(name) and _UNASSIGNED.fullmatch(name) is not None


def is_unassigned_sql(column: Any) -> Any:
    """`is_unassigned`, of a column in a query."""
    return or_(column == UNASSIGNED, column.like(f"{UNASSIGNED} (%)"))


class NamesOnShow:
    """What a show calls each association's division, event or class of a name, and
    which of its rows that is.

    `rows` are the ones it has, each with its `name` and `association_id`. `coming` is
    what is about to be added, each as whose it is and its name, so that a whole list is
    told apart at once: a new APHA and AQHA show has *Amateur (APHA)* and *Amateur
    (AQHA)*, and one that ran under APHA alone goes on calling APHA's *Amateur* that
    when AQHA's comes. `left` is the code of any association the show no longer runs
    under and still has a row of.
    """

    def __init__(
        self,
        show: Any,
        rows: Iterable[Any] = (),
        coming: Iterable[tuple[Optional[UUID], str]] = (),
        key: Callable[[str], str] = division_key,
        left: Mapping[UUID, str] = MappingProxyType({}),
    ):
        self._codes = {**left, **associations_on(show)}
        self._name_key = key
        self._rows: dict[tuple[Optional[UUID], str], Any] = {}
        self._names: set[str] = set()
        self._having: dict[str, set[Optional[UUID]]] = defaultdict(set)
        for row in rows:
            self.add(row)
        for association_id, name in coming:
            self._having[self._key(association_id, name)].add(association_id)

    def plain(self, association_id: Optional[UUID], name: str) -> str:
        return plain_name(name, self._codes.get(association_id) if association_id else None)

    def _key(self, association_id: Optional[UUID], name: str) -> str:
        return self._name_key(self.plain(association_id, name))

    def add(self, row: Any) -> None:
        """A row now on the show."""
        key = self._key(row.association_id, row.name)
        self._rows.setdefault((row.association_id, key), row)
        self._names.add(self._name_key(row.name))
        self._having[key].add(row.association_id)

    def row(self, association_id: Optional[UUID], name: str) -> Optional[Any]:
        """The show's own of this association's and this name, whatever it is called."""
        return self._rows.get((association_id, self._key(association_id, name)))

    def names_of(self, association_id: Optional[UUID]) -> list[str]:
        """The names of this association's on the show, without what tells them apart."""
        return [self.plain(whose, row.name) for (whose, _), row in self._rows.items() if whose == association_id]

    def __call__(self, association_id: Optional[UUID], name: str) -> str:
        """What the show calls this one: the name it has there, or is to be given."""
        held = self.row(association_id, name)
        if held is not None:
            return held.name
        name = self.plain(association_id, name)
        others = self._having.get(self._name_key(name), set()) - {association_id}
        if self._name_key(name) in self._names or (others and association_id is not None):
            return self._told_apart(association_id, name)
        return name

    def typed(self, association_id: Optional[UUID], name: str) -> str:
        """The name a row takes when the office types it this one: what they typed, told
        apart only where another association's row is called that. Refused where its own
        association has one of the name."""
        held = self.row(association_id, name)
        if held is not None:
            raise HTTPException(409, f"“{held.name}” is already on this show.")
        if self._name_key(name) in self._names:
            return self._told_apart(association_id, self.plain(association_id, name))
        return name

    def _told_apart(self, association_id: Optional[UUID], name: str) -> str:
        return told_apart(name, self._codes.get(association_id) if association_id else None)


async def names_on(db: AsyncSession, show: Any, rows: Iterable[Any]) -> NamesOnShow:
    """`NamesOnShow` of the show's own rows, those of an association it no longer runs
    under among them."""
    rows = list(rows)
    left = await codes_of(db, {row.association_id for row in rows} - associations_on(show).keys())
    return NamesOnShow(show, rows, left=left)


__all__ = [
    "OPEN",
    "UNASSIGNED",
    "NamesOnShow",
    "asked_for",
    "associations_on",
    "codes_of",
    "is_unassigned",
    "is_unassigned_sql",
    "names_on",
    "plain_name",
    "require_on_show",
    "require_one_association",
    "taken_to_be",
    "told_apart",
]
