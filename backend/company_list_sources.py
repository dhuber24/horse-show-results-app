"""Which of an organization's divisions, events and classes a show takes, and whose
each is there (the owner, 2026-12-29 and 2026-12-30).

An *Amateur* off APHA's list, one off AQHA's and one the organization made itself are
three records, each with its own ages, rules and classes. Divisions, events and classes
are all kept so: a list has a name once for each of them, and a class is in a division
and an event of its own association's.

* **A show takes what its Step 1 says it is** (`whose_on_show`): the records of every
  breed association it runs under and every club that sanctions it, each as that one's,
  and the organization's own. Never another association's.
* **The organization's own are for open classes**: a costume class at an AQHA show, and
  every class at an Open show. The owner: "An Open Show will need to create its own
  Divisions and Events, if their club isn't part of the pre-loaded list."
* **Unless they can only be the show's breed association's**: a show under one, that the
  organization has added nothing of because there was nothing to add. GaitDesk has no
  names to offer for PtHA or ApHC, so an organization that puts on their shows has
  typed them. So has one that made its lists before there were any to add from.
* **Nothing is merged**: a show under APHA whose organization has an *Amateur* of its
  own as well has both, told apart (`whose.NamesOnShow`).
"""
from __future__ import annotations

from typing import Any, Iterable, Mapping, NamedTuple, Optional
from uuid import UUID

from association_names import OFFERED
from breed_associations import show_breeds
from division_names import division_key
from whose import NamesOnShow, associations_on

#: Whose each of the organization's records is on a show, by whose it is on the
#: organization's lists (None is its own). One that is not here is for other shows.
Whose = Mapping[Optional[UUID], Optional[UUID]]


def whose_on_show(show: Any, *lists: Iterable[Any]) -> Whose:
    """`lists` are the organization's divisions and events, all of them. A class is in
    one of each, so an association with classes has some."""
    whose: dict[Optional[UUID], Optional[UUID]] = {i: i for i in (*associations_on(show), None)}
    breeds = show_breeds(show)
    if len(breeds) == 1:
        breed = breeds[0].association
        added_from = {row.association_id for rows in lists for row in rows} - {None}
        if not added_from or (breed.code not in OFFERED and breed.id not in added_from):
            whose[None] = breed.id
    return whose


class Taken(NamedTuple):
    """One of the organization's records on a show: whose it is there, and its name."""
    record: Any
    association_id: Optional[UUID]
    name: str


def taken(show: Any, records: Iterable[Any], whose: Whose, rows: Iterable[Any] = (), key=division_key) -> list[Taken]:
    """The records a show takes, in the list's order, each with what the show calls it.
    `rows` are what the show has already, which keep their names."""
    its: dict[tuple, Any] = {}
    for record in records:
        if record.association_id in whose:
            # "Jr." and "jr" are one on a show.
            its.setdefault((whose[record.association_id], key(record.name)), record)
    called = NamesOnShow(show, rows, [(i, record.name) for (i, _), record in its.items()], key)
    return [Taken(record, i, called(i, record.name)) for (i, _), record in its.items()]


def on_the_show(show: Any, records: Iterable[Any], rows: Iterable[Any], whose: Whose) -> dict[UUID, Any]:
    """The show's division or event that each of the organization's records is, by the
    record's id: the one of the same association's and the same name."""
    there = NamesOnShow(show, rows)
    found = {r.id: there.row(whose[r.association_id], r.name) for r in records if r.association_id in whose}
    return {record_id: row for record_id, row in found.items() if row is not None}


__all__ = ["Taken", "Whose", "on_the_show", "taken", "whose_on_show"]
