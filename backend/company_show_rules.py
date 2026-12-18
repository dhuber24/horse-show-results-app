"""An organization's Show Rules, and how they reach its shows (migration 225).

An organization sets its rules once, on the Show Rules page of My Organizations:
its own division and event lists, the Horses & Riders rules (with numbers per
division, per event or per both, keyed to those lists), what an entry in each
division needs, and how classes are judged and posted. Each show's setup can
change its copy afterwards.

**Copied, never read live** -- as the show defaults of migration 217 are
(`company_show_defaults.py`): changing the organization's rules changes no show
that exists. Three ways they reach a show:

* **A show made on Step 1** gets the organization's divisions and events, and
  with them every rule that points at them (`copy_lists_to_new_show`).
* **A show made from a bill** keeps the bill's divisions and events; the
  organization's rules attach wherever a name matches (`adopt_company_rules`).
* **A division or event added later** picks up the organization's rules for it
  when its name matches -- the same function, given the rows just made.

Names match as `division_names.division_key` folds them -- case, periods and
runs of spaces -- the same folding the importer uses, so "Jr." and "jr" are one.

Only rows just made are touched: an option the office cleared on an existing
division is never put back by adding another.
"""
from __future__ import annotations

from typing import Iterable, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from division_names import division_key
from models import (
    ClassConflictMember,
    ClassConflictRule,
    CompanyClassConflictRule,
    CompanyDiscipline,
    CompanyDivision,
    CompanyHorseRiderLimit,
    CompanyHorseRiderRules,
    Discipline,
    Division,
    HorseRiderLimit,
    HorseRiderRules,
)

#: The columns a show's Horses & Riders answers share with the organization's.
RULE_COLUMNS = (
    "horses_per_rider",
    "riders_per_horse",
    "horses_per_rider_each",
    "horses_per_rider_count",
    "riders_per_horse_each",
    "riders_per_horse_count",
    "horse_more_than_once",
    "classes_per_horse_day",
    "classes_per_horse_show",
)

#: What an entry in a division needs, on both the show's row and the organization's
#: -- how the division counts a rider's age among them (`age_as_of` and its
#: date), which is the organizer's even where the show's ages came from its bill.
#: `required_card` is retired for now (2026-12-17) and still copied, so what an
#: organizer typed follows the division to a new show unread.
REQUIREMENT_COLUMNS = (
    "age_as_of",
    "age_date_month",
    "age_date_day",
    "age_date_year_before",
    "requires_relationship_to_owner",
    "attestation_text",
    "required_card",
    "rider_statuses",
)


async def company_lists(db: AsyncSession, company_id: UUID):
    divisions = (
        await db.execute(
            select(CompanyDivision)
            .where(CompanyDivision.company_id == company_id)
            .order_by(CompanyDivision.sort_order, CompanyDivision.name)
        )
    ).scalars().all()
    disciplines = (
        await db.execute(
            select(CompanyDiscipline)
            .where(CompanyDiscipline.company_id == company_id)
            .order_by(CompanyDiscipline.sort_order, CompanyDiscipline.name)
        )
    ).scalars().all()
    return list(divisions), list(disciplines)


async def copy_lists_to_new_show(db: AsyncSession, show) -> None:
    """Put the organization's divisions and events on a show just made on
    Step 1, and every rule that points at them. A no-op for a show with no
    company, or a company with no lists. `show` must be flushed (it needs an id).
    """
    if show.company_id is None:
        return
    divisions, disciplines = await company_lists(db, show.company_id)
    made_divisions: list[Division] = []
    made_disciplines: list[Discipline] = []
    for order, d in enumerate(divisions, start=1):
        row = Division(show_id=show.id, name=d.name, sort_order=order * 10)
        db.add(row)
        made_divisions.append(row)
    for order, d in enumerate(disciplines, start=1):
        row = Discipline(
            show_id=show.id,
            name=d.name,
            sort_order=order * 10,
            default_score_type=d.default_score_type or "placement",
        )
        db.add(row)
        made_disciplines.append(row)
    await db.flush()
    await adopt_company_rules(
        db,
        show,
        division_ids=[d.id for d in made_divisions],
        discipline_ids=[d.id for d in made_disciplines],
        rules_too=True,
    )


async def adopt_company_rules(
    db: AsyncSession,
    show,
    division_ids: Iterable[UUID] = (),
    discipline_ids: Iterable[UUID] = (),
    rules_too: bool = False,
) -> None:
    """Attach the organization's rules to the show's divisions and events
    named in `division_ids` / `discipline_ids` -- rows just made -- wherever a
    name matches one on the organization's lists.

    * The division's ages (where the show's has none), how it counts a
      rider's age, and its entry requirements.
    * Every Horses & Riders number keyed on a matching division, event or
      pair, where the show has no number there yet.
    * With `rules_too`, the organization's Horses & Riders answers, where the
      show has none of its own yet -- a show made on Step 1 or from a bill --
      and its class conflicts (migration 228), each group keeping the
      divisions and events whose names match. A conflict left with an empty
      group is not copied. A division added later joins no conflict: which
      group it belongs in is the office's to say.

    Flushes; the caller commits.
    """
    company_id = getattr(show, "company_id", None)
    if company_id is None:
        return
    new_divisions = set(division_ids)
    new_disciplines = set(discipline_ids)
    if not (new_divisions or new_disciplines or rules_too):
        return

    company_divisions, company_disciplines = await company_lists(db, company_id)
    company_rules = await db.get(CompanyHorseRiderRules, company_id)
    if not (company_divisions or company_disciplines or company_rules):
        return
    company_limits = (
        await db.execute(
            select(CompanyHorseRiderLimit).where(CompanyHorseRiderLimit.company_id == company_id)
        )
    ).scalars().all()
    show_divisions = (
        await db.execute(select(Division).where(Division.show_id == show.id))
    ).scalars().all()
    show_disciplines = (
        await db.execute(select(Discipline).where(Discipline.show_id == show.id))
    ).scalars().all()
    existing_limits = (
        await db.execute(select(HorseRiderLimit).where(HorseRiderLimit.show_id == show.id))
    ).scalars().all() if company_limits else []
    show_has_rules = (await db.get(HorseRiderRules, show.id)) is not None if rules_too else True
    company_conflicts = (
        await db.execute(
            select(CompanyClassConflictRule)
            .where(CompanyClassConflictRule.company_id == company_id)
            .order_by(CompanyClassConflictRule.sort_order, CompanyClassConflictRule.created_at)
        )
    ).scalars().all() if rules_too and not show_has_rules else []

    db.add_all(apply_company_rules(
        show_id=show.id,
        company_divisions=company_divisions,
        company_disciplines=company_disciplines,
        company_rules=company_rules,
        company_limits=company_limits,
        show_divisions=show_divisions,
        show_disciplines=show_disciplines,
        show_has_rules=show_has_rules,
        existing_limits=existing_limits,
        new_division_ids=new_divisions,
        new_discipline_ids=new_disciplines,
        rules_too=rules_too,
        company_conflicts=company_conflicts,
    ))
    await db.flush()


def apply_company_rules(
    *,
    show_id,
    company_divisions,
    company_disciplines,
    company_rules,
    company_limits,
    show_divisions,
    show_disciplines,
    show_has_rules: bool,
    existing_limits,
    new_division_ids,
    new_discipline_ids,
    rules_too: bool,
    company_conflicts=(),
) -> list:
    """`adopt_company_rules` without the database: sets the new divisions' ages
    and requirements in place, and answers the rows to add -- the show's
    Horses & Riders answers (with `rules_too`, where it has none) and every
    number keyed on a division, event or pair just made."""
    new_division_ids = set(new_division_ids)
    new_discipline_ids = set(new_discipline_ids)
    division_by_key = {division_key(d.name): d for d in show_divisions}
    discipline_by_key = {division_key(d.name): d for d in show_disciplines}
    # company row id -> the show's row of the same name
    division_map = {
        c.id: division_by_key[division_key(c.name)]
        for c in company_divisions
        if division_key(c.name) in division_by_key
    }
    discipline_map = {
        c.id: discipline_by_key[division_key(c.name)]
        for c in company_disciplines
        if division_key(c.name) in discipline_by_key
    }

    # The division's ages and what an entry in it needs.
    for c in company_divisions:
        division = division_map.get(c.id)
        if division is None or division.id not in new_division_ids:
            continue
        if division.age_min is None and division.age_max is None:
            division.age_min, division.age_max = c.age_min, c.age_max
        for column in REQUIREMENT_COLUMNS:
            setattr(division, column, getattr(c, column))

    added: list = []
    # The Horses & Riders answers, where the show has none yet.
    if rules_too and company_rules is not None and not show_has_rules:
        added.append(HorseRiderRules(
            show_id=show_id,
            **{column: getattr(company_rules, column) for column in RULE_COLUMNS},
        ))

    # The class conflicts, with the answers: each member whose name matches.
    if rules_too and not show_has_rules:
        for order, conflict in enumerate(company_conflicts):
            members = []
            for m in conflict.members:
                if m.side == "b" and conflict.b_every_other:
                    continue
                if m.company_division_id is not None and m.company_division_id in division_map:
                    members.append(ClassConflictMember(side=m.side, division_id=division_map[m.company_division_id].id))
                elif m.company_discipline_id is not None and m.company_discipline_id in discipline_map:
                    members.append(
                        ClassConflictMember(side=m.side, discipline_id=discipline_map[m.company_discipline_id].id)
                    )
            sides = {m.side for m in members}
            if "a" not in sides or ("b" not in sides and not conflict.b_every_other):
                continue
            added.append(ClassConflictRule(
                show_id=show_id,
                applies_to=conflict.applies_to,
                b_every_other=bool(conflict.b_every_other),
                sort_order=order,
                members=members,
            ))

    # The numbers keyed on a division, event or pair just made.
    existing = {(l.rule, l.division_id, l.discipline_id) for l in existing_limits}
    for limit in company_limits:
        division = discipline = None
        if limit.company_division_id is not None:
            division = division_map.get(limit.company_division_id)
            if division is None:
                continue
        if limit.company_discipline_id is not None:
            discipline = discipline_map.get(limit.company_discipline_id)
            if discipline is None:
                continue
        touches_new = (division is not None and division.id in new_division_ids) or (
            discipline is not None and discipline.id in new_discipline_ids
        )
        if not touches_new:
            continue
        key = (limit.rule, division.id if division else None, discipline.id if discipline else None)
        if key in existing:
            continue
        existing.add(key)
        added.append(HorseRiderLimit(
            show_id=show_id,
            rule=limit.rule,
            division_id=key[1],
            discipline_id=key[2],
            max_count=limit.max_count,
        ))
    return added


async def adopt_for_show_id(
    db: AsyncSession,
    show_id: UUID,
    division_ids: Iterable[UUID] = (),
    discipline_ids: Iterable[UUID] = (),
) -> None:
    """`adopt_company_rules` for a caller holding only the show's id."""
    from models import Show

    show = await db.get(Show, show_id)
    if show is not None:
        await adopt_company_rules(db, show, division_ids, discipline_ids)


def blank_to_none(value: Optional[str]) -> Optional[str]:
    text = " ".join((value or "").split()) if value is not None else ""
    return text or None
