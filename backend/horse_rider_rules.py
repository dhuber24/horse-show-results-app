"""The show's Horses & Riders rules (migration 210): the check both entry
doors run, and what the setup step of that name writes.

Two rules, each answered the same four ways:

* **Horses per rider** -- the most different horses one rider may show.
* **Riders per horse** -- the most different riders who may show one horse.

Each is either no rule (the default), or a number set **by division**, **by
event** (discipline), or **by division and event**. The choice is also where
the number is counted: "by division" counts every class of that division at
the show, "by event" every class of that discipline whatever its division,
"by division and event" the classes of that discipline in that division --
usually a single class. Under the choice, **one number applies to all of
them**, or there is **a different number for each** (migration 214); a
division or event with no number has no limit.

**A horse is shown once in each class** -- the baseline every show keeps
(`entries_class_horse_uniq`) -- **unless the show allows it more than once in
that class** (migration 213): a box on the step, and the classes it applies to,
such as a fun class two riders share a horse in. Even there one rider shows a
horse once in a class. "Riders per horse" counts riders across classes, and in
such a class within it. And as before: an individually worked class (pattern
or timed) takes several horses from one rider, a rail class one
(`rides_several_horses`).

**Team classes are not counted**: their riders are a team, under `teams.py`.
**"Unassigned"** -- the importer's placeholder division and discipline -- is no
division or event to count by.

**The rules refuse.** The association checks in `rules/` only flag; these are
the show office's own, so an exhibitor entering online is stopped, and the desk
is refused with `overridable` and may send `override_horse_rules` to enter
anyway (decided 2026-11-24). A horse twice in one class, where the class does
not allow it, is never overridable; nor is one rider on one horse twice in a
class.

Only live entries count: a scratched entry is not a horse being shown. Nothing
here names an association -- the numbers are the office's.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Iterable, Mapping, Optional, Sequence
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from class_numbers import class_label
from division_names import division_label
from models import Class, Discipline, Division, Entry, Exhibitor, Horse
from teams import is_team_class

#: The two rules.
HORSES_PER_RIDER = "horses_per_rider"
RIDERS_PER_HORSE = "riders_per_horse"
RULES = (HORSES_PER_RIDER, RIDERS_PER_HORSE)

#: How each is answered: no rule, or a number by division, by event, or both.
NONE = "none"
BY_DIVISION = "division"
BY_DISCIPLINE = "discipline"
BY_BOTH = "division_discipline"
MODES = (NONE, BY_DIVISION, BY_DISCIPLINE, BY_BOTH)

#: The CHECK's bounds on a number.
MIN_COUNT, MAX_COUNT = 1, 99

REFUSAL_CODE = "HORSE_RIDER_RULE"

#: The importer's placeholder for a class whose bill named no division or
#: discipline. Neither is a thing to count by.
UNASSIGNED = "Unassigned"

#: Scope = (division_id, discipline_id), None on the side the mode ignores.
Scope = tuple[Optional[UUID], Optional[UUID]]


@dataclass(frozen=True)
class Rules:
    horses_per_rider: str = NONE
    riders_per_horse: str = NONE
    #: rule -> the one number for every division or event (None: no limit).
    #: Read unless the rule has a number for each (`each`).
    counts: Mapping[str, Optional[int]] = field(default_factory=dict)
    #: The rules with a different number for each division or event.
    each: frozenset = frozenset()
    #: The show allows a horse more than once in the classes it ticked.
    horse_more_than_once: bool = False
    #: (rule, division_id, discipline_id) -> number. Kept for every mode, so
    #: changing the answer and back brings the numbers back.
    limits: Mapping[tuple[str, Optional[UUID], Optional[UUID]], int] = field(default_factory=dict)

    def mode(self, rule: str) -> str:
        return self.horses_per_rider if rule == HORSES_PER_RIDER else self.riders_per_horse

    def limit(self, rule: str, division_id: Optional[UUID], discipline_id: Optional[UUID]) -> Optional[tuple[Scope, int]]:
        """The scope a class is counted in for this rule, with its number --
        or None where the rule has no number there."""
        mode = self.mode(rule)
        if mode == BY_DIVISION and division_id is not None:
            scope: Scope = (division_id, None)
        elif mode == BY_DISCIPLINE and discipline_id is not None:
            scope = (None, discipline_id)
        elif mode == BY_BOTH and division_id is not None and discipline_id is not None:
            scope = (division_id, discipline_id)
        else:
            return None
        number = self.limits.get((rule, *scope)) if rule in self.each else self.counts.get(rule)
        return (scope, number) if number is not None else None

    def allows_horse_again(self, cls: "ClassFacts") -> bool:
        """Whether a horse may be shown more than once in this class: the
        show's box is on and the class is ticked."""
        return self.horse_more_than_once and cls.horse_more_than_once


#: A show that has not answered, and the step's default: no rules.
NO_RULES = Rules()


def rules_from_row(row, limits: Iterable = ()) -> Rules:
    return Rules(
        horses_per_rider=row.horses_per_rider,
        riders_per_horse=row.riders_per_horse,
        counts={rule: getattr(row, f"{rule}_count", None) for rule in RULES},
        each=frozenset(rule for rule in RULES if getattr(row, f"{rule}_each", False)),
        horse_more_than_once=bool(getattr(row, "horse_more_than_once", False)),
        limits={(l.rule, l.division_id, l.discipline_id): l.max_count for l in limits},
    )


def show_rules(show) -> Rules:
    """The show's rules, from `Show.horse_rider_rules` and `Show.horse_rider_limits`,
    which load with the show; no rules where it has not answered."""
    row = getattr(show, "horse_rider_rules", None)
    if row is None:
        return NO_RULES
    return rules_from_row(row, getattr(show, "horse_rider_limits", None) or [])


def rules_summary(show) -> Optional[dict]:
    """The answers, for the public show payload; None until the show answers."""
    row = getattr(show, "horse_rider_rules", None)
    if row is None:
        return None
    return {
        HORSES_PER_RIDER: row.horses_per_rider,
        RIDERS_PER_HORSE: row.riders_per_horse,
        "horse_more_than_once": bool(row.horse_more_than_once),
    }


# ── Which classes take several horses from one rider ─────────────────────────

INDIVIDUAL_SCORE_TYPES = frozenset({"pattern", "time"})

# "Longe Line", "Yearling Longe Line", WSCA's "Longeline", and "lunge".
_LONGE_LINE = re.compile(r"\b(longe|lunge)", re.IGNORECASE)


def is_longe_line(class_name: Optional[str], discipline_name: Optional[str] = None) -> bool:
    return any(_LONGE_LINE.search(text or "") for text in (class_name, discipline_name))


def rides_several_horses(cls, discipline_name: Optional[str] = None) -> bool:
    """Whether one rider may enter this class on more than one horse: an
    individually worked class -- pattern or timed, judged one horse at a time --
    and not a team or Longe Line class; any other class only when scored as a
    pattern, which was the rule for every class before migration 210."""
    individual = (
        not is_team_class(cls)
        and not is_longe_line(getattr(cls, "class_name", None), discipline_name)
        and getattr(cls, "score_type", None) in INDIVIDUAL_SCORE_TYPES
    )
    return individual or getattr(cls, "score_type", None) == "pattern"


# ── What the check reads ──────────────────────────────────────────────────────


@dataclass(frozen=True)
class ClassFacts:
    id: UUID
    label: str
    team: bool = False
    division_id: Optional[UUID] = None
    #: The division with its riders' ages (migration 212), for the refusals.
    division_label: Optional[str] = None
    discipline_id: Optional[UUID] = None
    discipline_name: Optional[str] = None
    #: Ticked on the step as a class a horse may be in more than once
    #: (migration 213); it counts only while the show's box is on.
    horse_more_than_once: bool = False


@dataclass(frozen=True)
class EntryFacts:
    """A live entry -- or the one being made -- as far as the rules read it."""

    class_id: UUID
    exhibitor_id: UUID
    horse_id: Optional[UUID]
    division_id: Optional[UUID] = None
    discipline_id: Optional[UUID] = None
    team: bool = False
    rider_name: str = ""
    horse_name: str = ""


@dataclass(frozen=True)
class Breach:
    rule: str
    message: str
    #: Whether the desk may enter anyway.
    overridable: bool = True


def _count(n: int, noun: str) -> str:
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"


def _where(scope: Scope, cls: ClassFacts) -> str:
    """Where a scope is counted, in words."""
    division, discipline = scope
    if division is not None and discipline is not None:
        return f"{cls.discipline_name or 'this event'} in the {cls.division_label or 'same'} division"
    if division is not None:
        return f"the {cls.division_label or 'same'} division"
    return cls.discipline_name or "this event"


def _in_scope(entry: EntryFacts, scope: Scope) -> bool:
    division, discipline = scope
    return (division is None or entry.division_id == division) and (
        discipline is None or entry.discipline_id == discipline
    )


def check_entry(rules: Rules, cls: ClassFacts, new: EntryFacts, entries: Iterable[EntryFacts], *, you: bool) -> list[Breach]:
    """Every way entering `new` in `cls` breaks the show's rules.

    `entries` are the show's live entries -- those in the class, and those in
    its division and discipline; anything more is ignored. `you` words the
    refusals for the exhibitor, who is told about nobody else; otherwise they
    are for the office, with names.
    """
    entries = [e for e in entries if not e.team]
    horse = new.horse_name or "This horse"
    who = "You" if you else (new.rider_name or "This exhibitor")
    already = "You already show" if you else f"{who} already shows"

    in_class = [e for e in entries if e.class_id == cls.id]
    if new.horse_id is not None and any(
        e.exhibitor_id == new.exhibitor_id and e.horse_id == new.horse_id for e in in_class
    ):
        return [Breach("pair_in_class", f"{already} {horse} in {cls.label}.", overridable=False)]
    if (
        new.horse_id is not None
        and not rules.allows_horse_again(cls)
        and any(e.horse_id == new.horse_id for e in in_class)
    ):
        return [
            Breach(
                "horse_once",
                f"{horse} is already entered in {cls.label}. A horse is shown once in each class.",
                overridable=False,
            )
        ]
    if cls.team:
        return []

    out: list[Breach] = []
    found = rules.limit(HORSES_PER_RIDER, cls.division_id, cls.discipline_id)
    if found is not None:
        scope, number = found
        horses = {e.horse_id for e in entries if e.exhibitor_id == new.exhibitor_id and _in_scope(e, scope)}
        if new.horse_id not in horses and len(horses) >= number:
            where = _where(scope, cls)
            out.append(
                Breach(
                    HORSES_PER_RIDER,
                    f"{already} {_count(len(horses), 'horse')} in {where}. At this show a rider may show "
                    f"up to {_count(number, 'horse')} in {where}.",
                )
            )
    found = rules.limit(RIDERS_PER_HORSE, cls.division_id, cls.discipline_id)
    if found is not None and new.horse_id is not None:
        scope, number = found
        riders = {e.exhibitor_id for e in entries if e.horse_id == new.horse_id and _in_scope(e, scope)}
        if new.exhibitor_id not in riders and len(riders) >= number:
            where = _where(scope, cls)
            out.append(
                Breach(
                    RIDERS_PER_HORSE,
                    f"{horse} is already shown by {_count(len(riders), 'rider')} in {where}. At this show "
                    f"a horse may be shown by up to {_count(number, 'rider')} in {where}.",
                )
            )
    return out


def picker_limits(rules: Rules, cls: ClassFacts) -> dict:
    """What a class picker needs to stop offering a class to one more horse:
    the most horses one rider may show where this class is counted, and that
    place as a key -- classes sharing a key are counted together. The entry
    doors still decide, and alone know about other riders."""
    found = None if cls.team else rules.limit(HORSES_PER_RIDER, cls.division_id, cls.discipline_id)
    if found is None:
        return {"horse_limit": None, "horse_scope": None}
    (division, discipline), number = found
    return {"horse_limit": number, "horse_scope": f"{division or '-'}:{discipline or '-'}"}


def refusal(cls_id: UUID, breaches: Sequence[Breach], *, desk: bool) -> HTTPException:
    """The 409 for a refused entry. `overridable` only at the desk, and only
    when every breach may be overridden."""
    messages: list[str] = []
    for b in breaches:
        if b.message not in messages:
            messages.append(b.message)
    return HTTPException(
        409,
        {
            "code": REFUSAL_CODE,
            "rule": breaches[0].rule,
            "message": " ".join(messages),
            "overridable": desk and all(b.overridable for b in breaches),
            "class_id": str(cls_id),
        },
    )


# ── Reading what the check needs ──────────────────────────────────────────────


async def discipline_names(db: AsyncSession, discipline_ids: Iterable[UUID]) -> dict[UUID, str]:
    ids = {i for i in discipline_ids if i is not None}
    if not ids:
        return {}
    rows = await db.execute(select(Discipline.id, Discipline.name).where(Discipline.id.in_(ids)))
    return dict(rows.all())


async def class_facts(db: AsyncSession, classes: Iterable) -> dict[UUID, ClassFacts]:
    classes = list(classes)
    disciplines = await discipline_names(db, (c.discipline_id for c in classes))
    division_ids = {c.division_id for c in classes if c.division_id is not None}
    divisions = {}
    if division_ids:
        rows = await db.execute(
            select(Division.id, Division.name, Division.age_min, Division.age_max).where(Division.id.in_(division_ids))
        )
        divisions = {i: (name, lo, hi) for i, name, lo, hi in rows.all()}
    out = {}
    for c in classes:
        discipline = disciplines.get(c.discipline_id)
        division = divisions.get(c.division_id)
        out[c.id] = ClassFacts(
            id=c.id,
            label=class_label(c),
            team=is_team_class(c),
            division_id=c.division_id if division and division[0] != UNASSIGNED else None,
            division_label=division_label(*division) if division else None,
            discipline_id=c.discipline_id if discipline and discipline != UNASSIGNED else None,
            discipline_name=discipline if discipline != UNASSIGNED else None,
            horse_more_than_once=bool(getattr(c, "horse_more_than_once", False)),
        )
    return out


class EntryRules:
    """The show's rules and every live entry they need, read once for a door.

    The desk reads it for one class; online registration for a batch, and
    adds each entry as it goes (`add`) so entries submitted together count
    against each other -- nothing is flushed until the end.
    """

    def __init__(self, rules: Rules, facts: dict[UUID, ClassFacts], entries: list[EntryFacts]):
        self.rules = rules
        self.facts = facts
        self.entries = entries

    @classmethod
    async def load(cls, db: AsyncSession, show, classes: Iterable) -> "EntryRules":
        classes = list(classes)
        rules = show_rules(show)
        facts = await class_facts(db, classes)
        entries: list[EntryFacts] = []
        if facts:
            scope = [Class.id.in_(list(facts))]
            division_ids = {f.division_id for f in facts.values() if f.division_id is not None}
            discipline_ids = {f.discipline_id for f in facts.values() if f.discipline_id is not None}
            if division_ids:
                scope.append(Class.division_id.in_(division_ids))
            if discipline_ids:
                scope.append(Class.discipline_id.in_(discipline_ids))
            rows = await db.execute(
                select(
                    Entry.class_id,
                    Entry.exhibitor_id,
                    Entry.horse_id,
                    Class.division_id,
                    Class.discipline_id,
                    Class.team_size,
                    Exhibitor.full_name,
                    Horse.name,
                )
                .join(Class, Class.id == Entry.class_id)
                .join(Exhibitor, Exhibitor.id == Entry.exhibitor_id)
                .outerjoin(Horse, Horse.id == Entry.horse_id)
                .where(Class.show_id == show.id, Entry.status != "WITHDRAWN", or_(*scope))
            )
            for class_id, exhibitor_id, horse_id, division_id, discipline_id, team_size, rider, horse in rows.all():
                entries.append(
                    EntryFacts(
                        class_id=class_id,
                        exhibitor_id=exhibitor_id,
                        horse_id=horse_id,
                        division_id=division_id,
                        discipline_id=discipline_id,
                        team=bool(team_size and team_size >= 2),
                        rider_name=rider or "",
                        horse_name=horse or "",
                    )
                )
        return cls(rules, facts, entries)

    def new_entry(
        self, class_id: UUID, exhibitor_id: UUID, horse_id: Optional[UUID], *, rider_name: str = "", horse_name: str = ""
    ) -> EntryFacts:
        f = self.facts[class_id]
        return EntryFacts(
            class_id=class_id,
            exhibitor_id=exhibitor_id,
            horse_id=horse_id,
            division_id=f.division_id,
            discipline_id=f.discipline_id,
            team=f.team,
            rider_name=rider_name,
            horse_name=horse_name,
        )

    def check(self, new: EntryFacts, *, you: bool) -> list[Breach]:
        return check_entry(self.rules, self.facts[new.class_id], new, self.entries, you=you)

    def add(self, new: EntryFacts) -> None:
        """Count an entry this request is making against the rest of it."""
        self.entries.append(new)

    def picker(self, class_id: UUID) -> dict:
        return picker_limits(self.rules, self.facts[class_id])

    def allows_horse_again(self, class_id: UUID) -> bool:
        """What an entry in this class records as `horse_more_than_once`."""
        return self.rules.allows_horse_again(self.facts[class_id])
