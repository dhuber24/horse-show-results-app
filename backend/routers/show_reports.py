"""What the office sends the association after the show.

`GET /shows/{id}/reports` lists what can be produced, `.../reports/{slug}` runs
one, and `.../reports/archive` runs the set SC-110.J asks management to retain.

The whole show loads once, here, and `show_reports.py` builds every report from
that payload without querying — the same arrangement `show_financials.py` and
`financial_reports.py` use. Two things follow from it: a report cannot quote a
placing the results screen does not show, and the retention bundle cannot
disagree with the reports inside it.

Access is the show-office tier — ADMIN, or the SHOW_SECRETARY / SHOW_MANAGER
assigned to this show. A `SCRIBE` writes placings and a `GATE_STEWARD` runs the
in-gate; neither has any business reading an exhibitor's membership number off a
compliance sheet, which is the same line `show_financials.py` draws.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from backnumbers import back_numbers_for_show
from billing import class_fee_unit
from breed_associations import breeds_out, show_breeds
from class_levels import show_level_answers
from data_export import build_data_export
from database import get_db
from dependencies import require_admin_or_show_admin
from high_point import _shown
from exhibitor_reach import hidden_at_show
from registration_profile import ShowExhibitorView, exhibitor_views, load_copies_for_show
from teams import horse_label, is_team_class, rider_label, teammates_of
from judging import effective_score, is_overridden
from horse_relationships import load_horse_ties
from models import (
    Association,
    Breed,
    Class,
    ClassSanctioning,
    Discipline,
    Division,
    Entry,
    Exhibitor,
    Horse,
    HorseColor,
    HorsePattern,
    HorseRegistration,
    Judge,
    JudgeCard,
    Result,
    Show,
    ShowCompany,
    ShowEntry,
    ShowJudge,
    Trainer,
    User,
    Venue,
    judge_associations,
)
from membership_cards import card_at, eligibility_name, type_label
from membership_terms import lapsed as membership_lapsed, numbers_members
from division_names import division_label
from schemas import ReportDefinitionOut, ReportOut
from show_associations import not_held, show_associations, show_bodies
from show_companies import DATA_EXPORT, require_show_feature
from show_reports import RETENTION_SLUGS, build_report, list_reports
from routers.shows import _assert_show_access

# The role guard is on the router and the per-show check is in each endpoint —
# `require_admin_or_show_admin` says the caller is show-office tier at all, and
# `_assert_show_access` says they are that for *this* show. Same pairing the
# financials router uses.
router = APIRouter(
    prefix="/shows/{show_id}/reports",
    tags=["Show Reports"],
    dependencies=[Depends(require_admin_or_show_admin)],
)


# ── Assembling the record ──────────────────────────────────────────────────────


def _number(value) -> Optional[float]:
    return None if value is None else float(value)


def judge_name(judge: Optional[Judge]) -> Optional[str]:
    """The registry stores a judge's name in two parts; there is no `Judge.name`.

    Reading one took every report down with it — `_load_record` builds the
    judges first, so an AttributeError here 500'd the whole Show Record at any
    show with a judge assigned.
    """
    if judge is None:
        return None
    return f"{judge.first_name or ''} {judge.last_name or ''}".strip() or None


async def _load_record(show_id: UUID, db: AsyncSession, role: str) -> dict:
    """The whole show, in a fixed number of queries, as `role` may read it: the
    details of somebody who never registered are left out (`exhibitor_reach.py`).

    Everything the reports need, shaped once. A per-report query would be easier
    to write and would let two reports disagree about the same class, which is
    exactly what the registry exists to prevent.
    """
    show = (await db.execute(select(Show).where(Show.id == show_id))).scalar_one_or_none()
    if not show:
        raise HTTPException(404, "Show not found")

    # The codes of the associations the show runs under, by id: its breed
    # associations, whose lists give classes codes; every one that numbers its
    # members and their horses, clubs among them; and all of them, whose memberships
    # a rider needs. An Open show with no club has none of any.
    bodies = await show_bodies(show, db)
    breeds = {breed.association.id: breed.association.code for breed in show_breeds(show)}
    numbering = {body.id: body.code for body in bodies if numbers_members(body)}

    def told(numbers: dict, givers: dict) -> Optional[str]:
        """Numbers or codes by the association that gave them: as they are at a show
        under one, and saying whose at a show under several, "APHA 1234567"."""
        return ", ".join(
            f"{givers[i]} {number}" if len(givers) > 1 else str(number)
            for i in givers if (number := numbers.get(i))
        ) or None

    judges = [
        {"id": sj.id, "name": judge_name(sj.judge), "sort_order": sj.sort_order or 0}
        for sj in (await db.execute(
            select(ShowJudge)
            .options(selectinload(ShowJudge.judge))
            .where(ShowJudge.show_id == show_id)
            .order_by(ShowJudge.sort_order, ShowJudge.created_at)
        )).scalars().all()
    ]

    class_rows = (await db.execute(
        select(Class)
        .options(selectinload(Class.associations), selectinload(Class.division))
        .where(Class.show_id == show_id)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )).scalars().all()

    entry_counts = dict(
        (row[0], row[1])
        for row in (await db.execute(
            select(Entry.class_id, func.count(Entry.id))
            .join(Class, Class.id == Entry.class_id)
            .where(Class.show_id == show_id, Entry.status != "WITHDRAWN")
            .group_by(Entry.class_id)
        )).all()
    )

    classes = [
        {
            "id": c.id,
            "class_number": c.class_number,
            "class_name": c.class_name,
            "class_date": c.class_date,
            "sort_order": c.sort_order or 0,
            "score_type": c.score_type,
            "entry_fee_cents": c.entry_fee_cents or 0,
            "entry_fee_unit": class_fee_unit(c),
            "results_published_at": c.results_published_at,
            "pattern_posted_at": c.pattern_posted_at,
            # Its code on its own association's list.
            "association_class_code": told(
                {a.breed_association_id: a.association_class_code for a in c.associations}, breeds
            ),
            "division_label": (
                division_label(c.division.name, c.division.age_min, c.division.age_max)
                if c.division else None
            ),
            # Show Rules (migration 225): the class's division asks each entry
            # how the rider is entitled to show the horse.
            "requires_relationship_to_owner": bool(
                c.division and c.division.requires_relationship_to_owner
            ),
            "entry_count": entry_counts.get(c.id, 0),
            # Ridden by a team of this many (migration 192), or None.
            "team_size": c.team_size if is_team_class(c) else None,
        }
        for c in class_rows
    ]
    classes_by_id = {c["id"]: c for c in classes}

    entry_rows = (await db.execute(
        select(Entry)
        .join(Class, Class.id == Entry.class_id)
        .options(
            selectinload(Entry.exhibitor).selectinload(Exhibitor.registrations),
            selectinload(Entry.horse).selectinload(Horse.registrations),
            selectinload(Entry.attestations),
        )
        .where(Class.show_id == show_id)
    )).scalars().all()

    # The exhibitor's number, or the horse's where the show numbers horses
    # (migration 161).
    numbers = await back_numbers_for_show(show_id, db)

    # The membership each exhibitor gave this show, where they changed it on
    # their registration (migration 145).
    views = exhibitor_views(
        (e.exhibitor for e in entry_rows),
        await load_copies_for_show(show_id, db),
        await hidden_at_show(db, show_id, role),
    )

    # Whose numbers an entry in each class prints: the class's own association's, or
    # every one's in an open class and one whose association gives none.
    numbers_of = {
        c.id: {c.division_association_id} if c.division_association_id in numbering else set(numbering)
        for c in class_rows
    }

    def member(exhibitor, associations) -> dict:
        """An exhibitor's membership number with these of the show's associations,
        its expiry (the first to lapse of several), whether it is a life membership
        (migration 232), which has none, and whether it is a joint one (migration
        246), whose number is the primary member's."""
        held = [r for r in (exhibitor.registrations if exhibitor else ()) if r.association_id in associations]
        return {
            "member_number": told({r.association_id: r.member_number for r in held}, numbering),
            "member_expires_at": min((r.expires_at for r in held if r.expires_at), default=None),
            "member_is_life": bool(held) and all(getattr(r, "is_life", False) for r in held),
            "member_is_joint": any(getattr(r, "is_joint", False) for r in held),
        }

    def registration(horse, associations) -> Optional[str]:
        return told({
            r.association_id: r.registration_number
            for r in (horse.registrations if horse else ()) if r.association_id in associations
        }, numbering)

    entries = []
    for e in entry_rows:
        exhibitor_name = (e.exhibitor.full_name if e.exhibitor else None) or "(unnamed)"
        horse_name = e.horse.name if e.horse else None
        team = teammates_of(e)
        entries.append({
            "id": e.id,
            "class_id": e.class_id,
            "exhibitor_id": e.exhibitor_id,
            # The person who entered -- the compliance sheet and the export's
            # exhibitor columns are about them. `rider_label` and `horse_label`
            # are the entry as it is read out, a team as its riders (migration
            # 192), which is what an entry-level report prints.
            "exhibitor_name": exhibitor_name,
            "rider_label": rider_label(exhibitor_name, team) if team else exhibitor_name,
            "back_number": numbers.resolve(e.exhibitor_id, e.horse_id),
            "horse_id": e.horse_id,
            "horse_name": horse_name,
            "horse_label": horse_label(horse_name, team) if team else horse_name,
            # The rest of the team, in order, for the export's team columns.
            "team_members": [
                {
                    "exhibitor_id": t.exhibitor_id,
                    "name": t.name,
                    "horse_id": t.horse_id,
                    "horse_name": t.horse_name,
                }
                for t in team
            ],
            "registration_number": registration(e.horse, numbers_of[e.class_id]),
            **member(views.get(e.exhibitor_id) or e.exhibitor, numbers_of[e.class_id]),
            "division_label": classes_by_id[e.class_id]["division_label"],
            "requires_relationship_to_owner": classes_by_id[e.class_id]["requires_relationship_to_owner"],
            "relationship_to_owner": e.relationship_to_owner,
            "status": e.status,
            "attestations": [
                {
                    "kind": a.kind,
                    "statement": a.statement,
                    "attested_by_name": a.attested_by_name,
                    "attested_at": a.attested_at.date() if a.attested_at else None,
                }
                for a in e.attestations
            ],
        })

    results = [
        {
            "entry_id": r.entry_id,
            "class_id": r.class_id,
            "judge_id": r.judge_id,
            "place": r.place,
            "raw_score": _number(r.raw_score),
            "is_tie": bool(r.is_tie),
            "outcome": r.outcome,
            "outcome_note": r.outcome_note,
        }
        for r in (await db.execute(
            select(Result)
            .join(Class, Class.id == Result.class_id)
            .where(Class.show_id == show_id)
        )).scalars().all()
    ]

    cards = [
        {
            "class_id": c.class_id,
            "entry_id": c.entry_id,
            "judge_id": c.judge_id,
            "system_name": c.system.name if c.system else None,
            "computed_score": _number(c.computed_score),
            "effective_score": _number(effective_score(c)),
            "is_overridden": is_overridden(c),
            "override_reason": c.override_reason,
            "maneuvers": [
                {"sequence": m.sequence, "score": _number(m.score)} for m in c.maneuvers
            ],
            "penalties": [
                {"label": p.label, "value": _number(p.value), "sequence": p.sequence}
                for p in c.penalties
            ],
        }
        for c in (await db.execute(
            select(JudgeCard)
            .join(Class, Class.id == JudgeCard.class_id)
            .where(Class.show_id == show_id)
        )).scalars().all()
    ]

    # Per exhibitor, for the compliance sheet. Built from the entries already
    # loaded rather than a second pass over the database — the two would
    # otherwise be able to disagree about who entered.
    end_date = show.end_date
    people: dict[UUID, dict] = {}
    for e in entries:
        person = people.setdefault(e["exhibitor_id"], {
            "name": e["exhibitor_name"],
            # Every number they wear -- one per horse where the show numbers
            # horses -- sorted on by the lowest.
            "back_number": numbers.first_for_exhibitor(e["exhibitor_id"]),
            "back_numbers_label": numbers.label_for_exhibitor(e["exhibitor_id"]),
            "entry_count": 0,
            "horse_ids": set(),
            "divisions": set(),
            "attestation_count": 0,
            "entries_needing_relationship": 0,
        })
        if e["status"] == "WITHDRAWN":
            continue
        person["entry_count"] += 1
        person["attestation_count"] += len(e["attestations"])
        if e["horse_id"]:
            person["horse_ids"].add(e["horse_id"])
        if e["division_label"]:
            person["divisions"].add(e["division_label"])
        # Only the divisions whose show rules ask for it -- showing every entry
        # as missing a relationship would bury the ones that matter.
        if e["requires_relationship_to_owner"] and not e["relationship_to_owner"]:
            person["entries_needing_relationship"] += 1

    # Riders and horses need every association's, whichever classes they entered
    # (`show_associations.not_held`): a member's number where it gives one, and the
    # membership itself where it does not.
    person_of = {e.exhibitor_id: views.get(e.exhibitor_id) or e.exhibitor for e in entry_rows}
    papers = {
        e.horse_id: {r.association_id for r in e.horse.registrations if r.registration_number}
        for e in entry_rows if e.horse
    }
    for exhibitor_id, p in people.items():
        person = person_of[exhibitor_id]
        p.update(member(person, numbering))
        held = {
            r.association_id for r in (person.registrations if person else ())
            if r.member_number or r.association_id not in numbering
        }
        p["memberships_missing"] = not_held([(body.id, body.code) for body in bodies], held)
        p["papers_missing"] = Counter(
            code for horse_id in p["horse_ids"] for code in not_held(numbering.items(), papers.get(horse_id, set()))
        )

    exhibitors = [
        {
            "name": p["name"],
            "back_number": p["back_number"],
            "back_numbers_label": p["back_numbers_label"],
            "member_number": p["member_number"],
            "member_expires_at": p["member_expires_at"],
            "member_is_life": p["member_is_life"],
            "member_is_joint": p["member_is_joint"],
            # Whose membership they are short of, by code, and whose papers how many
            # of their horses are.
            "memberships_missing": p["memberships_missing"],
            "papers_missing": dict(p["papers_missing"]),
            # Judged against the show's end date, never today — a card that
            # lapses on the Saturday of a three-day show is what needs chasing.
            # A life membership never lapses (migration 232).
            "membership_lapsed": bool(
                membership_lapsed(p["member_expires_at"], p["member_is_life"], end_date)
            ),
            "entry_count": p["entry_count"],
            "horse_count": len(p["horse_ids"]),
            "divisions": sorted(p["divisions"]),
            "attestation_count": p["attestation_count"],
            "entries_needing_relationship": p["entries_needing_relationship"],
        }
        for p in people.values()
    ]

    return {
        "show_id": show.id,
        "show_name": show.name,
        # The breed associations' codes, none at an Open show; every association's; and
        # those that number their members and their horses.
        "association_codes": list(breeds.values()),
        "membership_codes": [body.code for body in bodies],
        "numbering_codes": list(numbering.values()),
        "breed_associations": breeds_out(show),
        "show_number": show.show_number,
        "start_date": show.start_date,
        "end_date": show.end_date,
        "judges": judges,
        "judges_by_id": {j["id"]: j for j in judges},
        "classes": classes,
        "classes_by_id": classes_by_id,
        "entries": entries,
        "entries_by_id": {e["id"]: e for e in entries},
        "results": results,
        "cards": cards,
        # Which (class, judge) pairs have anything filed — the class summary's
        # "cards filed" count, worked out once.
        "filed_cards": {(r["class_id"], r["judge_id"]) for r in results},
        "exhibitors": exhibitors,
    }


async def _load_export_extras(show_id: UUID, record: dict, db: AsyncSession, role: str) -> dict:
    """What the Data Export carries beyond the association reports.

    Added to an already-loaded record rather than folded into `_load_record`,
    so the reports pay nothing for columns only this file prints, and the
    placings are the very rows those reports print. Column queries throughout:
    `_load_record` has these rows in the session already, and a relationship
    read off one of them that it did not load is a `MissingGreenlet`.
    """
    associations = {
        row.id: {
            "id": row.id,
            "code": row.code,
            "name": row.name,
            "association_type": row.association_type,
            # Its own name for a rider card, which heads its columns (migration 245).
            "eligibility_name": eligibility_name(row),
        }
        for row in (await db.execute(
            select(
                Association.id,
                Association.code,
                Association.name,
                Association.association_type,
                Association.eligibility_name,
            )
        )).all()
    }

    # Its breed associations and `sanctioning` are `lazy="selectin"`, so this read
    # carries what `show_associations` needs -- the same list the registration
    # screen, the horse picker and the desk ask from.
    show = (await db.execute(select(Show).where(Show.id == show_id))).scalar_one()
    show_association_ids = [aid for aid, _code in await show_associations(show, db)]

    place = (await db.execute(
        select(
            ShowCompany.name.label("company"),
            Venue.name.label("venue"),
            Venue.city.label("city"),
            Venue.state.label("state"),
        )
        .select_from(Show)
        .outerjoin(ShowCompany, ShowCompany.id == Show.company_id)
        .outerjoin(Venue, Venue.id == Show.venue_id)
        .where(Show.id == show_id)
    )).one()

    classes: dict = {
        row.id: {
            "division": row.division,
            "discipline": row.discipline,
            "high_point_eligible": row.high_point_eligible,
            "sanctioned_by": [],
            "shown_count": 0,
        }
        for row in (await db.execute(
            select(
                Class.id,
                Division.name.label("division"),
                Discipline.name.label("discipline"),
                Class.high_point_eligible,
            )
            .outerjoin(Division, Division.id == Class.division_id)
            .outerjoin(Discipline, Discipline.id == Class.discipline_id)
            .where(Class.show_id == show_id)
        )).all()
    }
    for class_id, code in (await db.execute(
        select(ClassSanctioning.class_id, Association.code)
        .join(Association, Association.id == ClassSanctioning.association_id)
        .join(Class, Class.id == ClassSanctioning.class_id)
        .where(Class.show_id == show_id)
    )).all():
        if class_id in classes:
            classes[class_id]["sanctioned_by"].append(code)
    # Horses shown, counted the way the high-point standings count a class:
    # neither a scratch nor a no-show at the gate went into the ring.
    for class_id, count in (await db.execute(
        select(Entry.class_id, func.count(Entry.id))
        .join(Class, Class.id == Entry.class_id)
        .where(Class.show_id == show_id, _shown(Entry.class_id))
        .group_by(Entry.class_id)
    )).all():
        if class_id in classes:
            classes[class_id]["shown_count"] = count

    entries = {
        entry_id: {"gate_no_show": no_show}
        for entry_id, no_show in (await db.execute(
            select(Entry.id, Entry.gate_no_show)
            .join(Class, Class.id == Entry.class_id)
            .where(Class.show_id == show_id)
        )).all()
    }

    # People, read through this show's copy: the details and memberships they
    # gave this show, which is what the show holds (migration 145).
    exhibitor_ids = {e["exhibitor_id"] for e in record["entries"] if e["exhibitor_id"]}
    exhibitors: dict = {}
    if exhibitor_ids:
        copies = await load_copies_for_show(show_id, db, exhibitor_ids)
        hidden = await hidden_at_show(db, show_id, role)
        levels_by_exhibitor = await show_level_answers(show_id, db)
        # A login's address is the authority where there is one;
        # `exhibitors.email` is what the office was given at the counter.
        login_emails = dict((await db.execute(
            select(Exhibitor.id, User.email)
            .join(User, User.id == Exhibitor.user_id)
            .where(Exhibitor.id.in_(exhibitor_ids))
        )).all())
        for row in (await db.execute(
            select(Exhibitor)
            .options(selectinload(Exhibitor.registrations))
            .where(Exhibitor.id.in_(exhibitor_ids))
        )).scalars().all():
            view = ShowExhibitorView(row, copies.get(row.id), hidden=row.id in hidden)
            # Each with its type and the rider card on it (migration 233),
            # which replaced the Competition Cards box.
            memberships = {
                reg.association_id: {
                    "number": reg.member_number,
                    "expires_at": reg.expires_at,
                    "is_life": bool(getattr(reg, "is_life", False)),
                    "is_joint": bool(getattr(reg, "is_joint", False)),
                    "is_joint_primary": bool(getattr(reg, "is_joint_primary", False)),
                    "type": type_label(reg),
                    "card": card_at(reg, None),
                }
                for reg in view.registrations
            }
            exhibitors[row.id] = {
                # The Levels their registration holds (migration 240).
                "levels": levels_by_exhibitor.get(row.id, []),
                "date_of_birth": view.date_of_birth,
                "city": view.city,
                "state": view.state,
                "zip": view.zip,
                "phone": view.phone,
                "email": None if view.hidden else login_emails.get(row.id) or view.email,
                "memberships": memberships,
            }

    horse_ids = {e["horse_id"] for e in record["entries"] if e["horse_id"]}
    horses: dict = {}
    if horse_ids:
        owner = aliased(Exhibitor)
        horse_rows = (await db.execute(
            select(
                Horse.id,
                Horse.barn_name,
                Horse.foaling_date,
                Horse.sex,
                Horse.owner_name,
                Horse.owner_exhibitor_id,
                Horse.trainer_name,
                Breed.name.label("breed"),
                HorseColor.name.label("color"),
                HorsePattern.name.label("pattern"),
                owner.full_name.label("owner_exhibitor"),
                Trainer.name.label("trainer_record"),
            )
            .outerjoin(Breed, Breed.id == Horse.breed_id)
            .outerjoin(HorseColor, HorseColor.id == Horse.color_id)
            .outerjoin(HorsePattern, HorsePattern.id == Horse.pattern_id)
            .outerjoin(owner, owner.id == Horse.owner_exhibitor_id)
            .outerjoin(Trainer, Trainer.id == Horse.trainer_id)
            .where(Horse.id.in_(horse_ids))
        )).all()
        # Who co-owns each, and so whether a rider is one (migration 246).
        ties = await load_horse_ties(db, horse_rows)
        for row in horse_rows:
            horses[row.id] = {
                "barn_name": row.barn_name,
                "foaling_year": row.foaling_date.year if row.foaling_date else None,
                "sex": row.sex,
                "breed": row.breed,
                # A Paint is a colour and a pattern -- "Bay Tobiano" (migration 116).
                "color": " ".join(p for p in (row.color, row.pattern) if p) or None,
                "owner": row.owner_exhibitor or row.owner_name,
                "owner_id": row.owner_exhibitor_id,
                "co_owners": ties.co_owner_names(row),
                "co_owner_ids": ties.co_owner_ids(row),
                "trainer": row.trainer_record or row.trainer_name,
                "registrations": {},
            }
        for horse_id, association_id, number in (await db.execute(
            select(
                HorseRegistration.horse_id,
                HorseRegistration.association_id,
                HorseRegistration.registration_number,
            ).where(HorseRegistration.horse_id.in_(horse_ids))
        )).all():
            if horse_id in horses:
                horses[horse_id]["registrations"][association_id] = number

    judge_codes: dict = {}
    for show_judge_id, code in (await db.execute(
        select(ShowJudge.id, Association.code)
        .join(judge_associations, judge_associations.c.judge_id == ShowJudge.judge_id)
        .join(Association, Association.id == judge_associations.c.association_id)
        .where(ShowJudge.show_id == show_id)
    )).all():
        judge_codes.setdefault(show_judge_id, []).append(code)

    return {
        "show": {
            "company": place.company,
            "venue": place.venue,
            "venue_location": ", ".join(p for p in (place.city, place.state) if p) or None,
        },
        "associations": associations,
        "show_association_ids": show_association_ids,
        "classes": classes,
        "entries": entries,
        "exhibitors": exhibitors,
        "horses": horses,
        "judge_associations": judge_codes,
    }


# ── Endpoints ──────────────────────────────────────────────────────────────────


@router.get("", response_model=list[ReportDefinitionOut])
async def list_show_reports(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """What the reporting module can produce for this show."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    return list_reports()


@router.get("/archive")
async def get_retention_archive(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """The show's record to keep on file, in one read: the class summary, the
    results, the entry cards and the judges' cards.

    Associations and clubs commonly ask a show's management to keep the signed
    judge's cards, the results and the entry cards for a period after the show
    (an association may ask for one). The app holds all of those in some form
    and had no way to get them out together. This is that — one bundle,
    generated from the show's own data the way the show bill is, rather than an
    upload that would go stale the moment a placing is corrected.

    **The wording is generic on purpose.** It is offered at every show, whatever
    body sanctions it, so it names no association's rule; how long to keep the
    record, and whether a processed copy comes back, is the sanctioning body's
    to say.

    **It does not replace the paper**, and says so in `caveats` rather than
    letting a printout imply otherwise: the *signed* judge's cards are paper the
    judge hands to the office, and nothing the app can generate is that document.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    record = await _load_record(show_id, db, x_user_role)

    unposted = [c for c in record["classes"] if not c["results_published_at"]]
    caveats = [
        "The original signed judge's placing cards are paper the judge hands to "
        "the office. Nothing here is that document — Judges' Cards is what the "
        "scribe recorded off them. Keep the paper as well.",
        # A bundle that listed only its own output would look complete while
        # missing the one document the app cannot hold: the results as the
        # sanctioning body sends them back after processing them.
        "If your association or club sends the results back once it has "
        "processed them, keep its copy with this bundle — that is its document, "
        "not this one.",
        "How long to keep the record, and how late a correction may be asked "
        "for, are set by the association or club that sanctions the show. "
        "Check its rules; many ask for at least a year.",
        "Generated from the show's own data, so re-running it after a correction "
        "produces the corrected record. Print or export a copy at the point you "
        "need to retain one.",
    ]
    if unposted:
        caveats.append(
            f"{len(unposted)} class(es) have not been posted. Their placings are "
            "still a staff-only draft and are left out of the results."
        )
    if not record["judges"]:
        caveats.append(
            "No judges are assigned to this show, so every placing is filed "
            "against a single unattributed card."
        )

    return {
        "show_id": record["show_id"],
        "show_name": record["show_name"],
        "breed_associations": record["breed_associations"],
        # The first of them, for a page built before migration 256.
        "breed_association_code": next(iter(record["association_codes"]), None),
        "show_number": record["show_number"],
        "start_date": record["start_date"],
        "end_date": record["end_date"],
        "generated_at": datetime.now(timezone.utc),
        "caveats": caveats,
        "reports": [build_report(slug, record) for slug in RETENTION_SLUGS],
    }


@router.get("/data-export", dependencies=[Depends(require_show_feature(DATA_EXPORT))])
async def get_data_export(
    show_id: UUID,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Every column the show can export and every row, for the office to pick
    from -- see `data_export.py`.

    Declared before `/{slug}` so it is not read as a report slug. Not in the
    registry either: a registry report is a fixed column list, and this one's
    columns are the reader's choice. GaitDesk Pro, on the show's plan; the
    association reports beside it are not.
    """
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    record = await _load_record(show_id, db, x_user_role)
    record["export"] = await _load_export_extras(show_id, record, db, x_user_role)
    return {
        "show_id": record["show_id"],
        "show_name": record["show_name"],
        "generated_at": datetime.now(timezone.utc),
        **build_data_export(record),
    }


@router.get("/{slug}", response_model=ReportOut)
async def get_show_report(
    show_id: UUID,
    slug: str,
    x_api_key: str = Header(...),
    x_user_id: str = Header(...),
    x_user_role: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    """Run one report."""
    await _assert_show_access(show_id, x_api_key, x_user_id, x_user_role, db)
    record = await _load_record(show_id, db, x_user_role)

    report = build_report(slug, record)
    if report is None:
        raise HTTPException(404, "Report not found")

    return {
        **report,
        "show_id": record["show_id"],
        "show_name": record["show_name"],
        "generated_at": datetime.now(timezone.utc),
    }
