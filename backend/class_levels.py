"""Levels: which classes ask an exhibitor or a horse what (migration 240).

An association that levels its classes says so in its class list, and GaitDesk
reads it there rather than keeping a list of its own. **AQHA** writes the level
into the code's last two digits:

    00  not leveled            03  Level 2, by the exhibitor's record
    01  Rookie                 04  Level 1, by the horse's record
    02  Level 1, exhibitor     05  Level 2, by the horse's record
    06  Level 3

and the division into the first (1 Open, 2 Amateur, 4 Youth, 6 EWD, which is
not leveled). That is SHW250 exactly: Amateur and Youth classes, and Open
halter and cattle classes, go by the exhibitor (02/03); other Open classes by
the horse (04/05). Small Fry is the one exception, coded 02 and not leveled
(SHW756). The class's name is not read for its level, which is how "Western
Dressage Level 1 Test 1" (a dressage test, coded 00) stays out.

**What is asked.** Each entry in a leveled class asks one or two Yes/No
questions -- is the exhibitor (or the horse) eligible for this level, in this
class, this year? -- the way AQHA's Find Your Level shows it:

* Rookie asks both (SHW252.1: the exhibitor under 10 lifetime points in the
  class, the horse under 50), with no division, since both count every one.
  VRH's rookie classes ask only the exhibitor (VRH has rules of its own), and
  so do the over fence classes, where the horse's limit does not apply
  (SHW252.1; the four are named in SHW112.17).
* Level 1 or 2 asks whoever the code says, the exhibitor in the class's
  division (amateur and youth points are not counted toward Open, SHW250).
* Level 3 asks nothing: a level may be shown above, never below (SHW251.1).
* Level 1 Horse Non-Pro asks the horse (SHW238.2).

**A class, as AQHA levels it,** is the list's own name with the level, Select,
Junior/Senior and the youth age groups taken off -- SHW114.3 calls those splits
of one class -- so "Select Western Pleasure - Level 1" and "Western Pleasure
14-18 - Level 1" ask about Western Pleasure. Halter goes by sex ("Halter
Mares"), as AQHA's codes group it.

Recorded only, never checked or enforced: the show office's own rules may read
these answers later. Another association is added with a reader of its own in
`READERS`.

**"Levels" is this code's word.** A screen heads them with the association's own
name for what says which classes a rider may show in: AQHA's Skill Level
(`membership_cards.eligibility_name`, migration 245).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable, NamedTuple, Optional
from uuid import UUID

from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from membership_cards import eligibility_name
from models import (
    Association,
    AssociationStandardClass,
    ExhibitorLevel,
    Horse,
    HorseLevel,
    ShowRegistrationLevel,
    ShowRegistrationProfile,
)

LEVELS = ("rookie", "level_1", "level_2")
LEVEL_LABELS = {"rookie": "Rookie", "level_1": "Level 1", "level_2": "Level 2"}
SUBJECTS = ("exhibitor", "horse")


@dataclass(frozen=True)
class ClassLeveling:
    """What one coded class asks."""

    level: str  # rookie | level_1 | level_2
    division: str  # Open | Amateur | Youth
    class_key: str
    class_name: str
    asks_exhibitor: bool
    asks_horse: bool


@dataclass(frozen=True)
class Question:
    """One Yes/No question: is this exhibitor (or this horse) eligible for this
    level, in this class? `horse_id` is set on a horse's question at a show,
    where the rider may have several horses."""

    association_id: UUID
    subject: str  # exhibitor | horse
    division: Optional[str]
    class_key: str
    class_name: str
    level: str
    horse_id: Optional[UUID] = None

    @property
    def key(self) -> tuple:
        return answer_key(
            self.association_id, self.subject, self.horse_id, self.division, self.class_key, self.level
        )


def answer_key(association_id, subject, horse_id, division, class_key, level) -> tuple:
    """How a question and its answer find each other."""
    return (
        str(association_id),
        subject,
        str(horse_id) if horse_id else None,
        division or None,
        class_key,
        level,
    )


# ── AQHA ──────────────────────────────────────────────────────────────────────

_AQHA_DIVISIONS = {"1": "Open", "2": "Amateur", "4": "Youth"}
# suffix -> (level, whose record)
_AQHA_SUFFIXES = {
    "01": ("rookie", "both"),
    "02": ("level_1", "exhibitor"),
    "03": ("level_2", "exhibitor"),
    "04": ("level_1", "horse"),
    "05": ("level_2", "horse"),
}

_LEVEL_TAIL = re.compile(r"[\s-]*(ROOKIE|ROK|LEVEL\s*[123]|LVL?\s*[123])\s*$")
# A show's own name for the class, read when AQHA's list lacks its code, says
# its level its own way: "... L1", "... (Level 1)", "L1 Amateur ...".
_SHOW_LEVEL_TAIL = re.compile(r"(\s+L[123]|\s*\((ROOKIE|LEVEL\s*[123]|L[123])\))$")
_HORSE_NON_PRO = re.compile(r"^LEVEL 1 HORSE NON-PRO\s+")
# ...and starts with its division, which the code already says and the list's
# names never carry.
_HEAD = re.compile(r"^(OPEN|AMATEUR|AMAT|YOUTH|SELECT|ROOKIE|LEVEL\s*[123]|LVL?\s*[123]|L[123])\s+")
_OPEN_AGE = re.compile(r"^(JUNIOR|SENIOR|JR|SR|TWO-YEAR-OLD)\s+")
_YOUTH_AGE = re.compile(r"(^|\s+)(11 AND UNDER|12\s*-?\s*14|13 AND UN(DER)?|14\s*-?\s*18|15\s*-?\s*18)(?=\s|$)")
_HALTER_AGE = re.compile(
    r"^(ALL AGES|WEANLING|YEARLING|TWO-YEAR-OLD|THREE-YEAR-OLD|AGED)\s+|\s+(TWO AND UNDER|THREE AND OVER)$"
)
_CHAMPION = re.compile(r"^(PERFORMANCE\s+)?(GRAND|RESERVE) CHAMPION\s+")
# SHW112.17's over fence classes.
_OVER_FENCES = {"HUNTER HACK", "EQUITATION OVER FENCES", "WORKING HUNTER", "JUMPING"}
_ALIASES = {
    "STAKE RACING": "STAKE RACE",
    "DALLY TEAM ROPING (HEADING)": "DALLY TEAM ROPING-HEADING",
    "DALLY TEAM ROPING (HEELING)": "DALLY TEAM ROPING-HEELING",
    "HEADING": "DALLY TEAM ROPING-HEADING",
    "HEELING": "DALLY TEAM ROPING-HEELING",
    "SHOWMANSHIP": "SHOWMANSHIP AT HALTER",
}


def aqha_class_key(name: str) -> str:
    """The class as AQHA levels it, upper case: the list's name (or the show's
    own, when the list lacks the code) with its division, level, Select,
    Junior/Senior and age group taken off."""
    n = " ".join((name or "").upper().replace("&", " AND ").split())
    n = _SHOW_LEVEL_TAIL.sub("", n)
    n = _LEVEL_TAIL.sub("", n)
    # Glued on with no space: "PERFORMANCE RESERVE CHAMPION GELDINGSLV1".
    n = re.sub(r"(LV[123]|ROK)$", "", n).strip(" -")
    for _ in range(4):
        before = n
        n = _HEAD.sub("", _HORSE_NON_PRO.sub("", n))
        if n == before:
            break
    n = _OPEN_AGE.sub("", n)
    n = _YOUTH_AGE.sub("", n).strip()
    n = n.replace("WALK-TROT", "WALK TROT")
    if n.startswith("VRH ROOKIE "):
        n = "VRH " + n[len("VRH ROOKIE "):]
    # A halter championship is the halter class's: "Grand Champion Mares".
    champion = _CHAMPION.match(n)
    performance = ""
    if champion:
        performance = "PERFORMANCE " if champion.group(1) else ""
        n = n[champion.end():]
    for _ in range(2):
        n = _HALTER_AGE.sub("", n).strip()
    if n == "GELDING":
        n = "GELDINGS"
    if n in ("STALLIONS", "MARES", "GELDINGS"):
        n = f"HALTER {n}"
    n = " ".join((performance + n).split())
    return _ALIASES.get(n, n)


def read_aqha(code: Optional[str], name: Optional[str]) -> Optional[ClassLeveling]:
    """What an AQHA class asks, from its code and its name on AQHA's list, or
    None for a class that asks nothing."""
    digits = (code or "").strip()
    if not digits.isdigit() or len(digits) not in (6, 7):
        return None
    division = _AQHA_DIVISIONS.get(digits[0])
    suffix = _AQHA_SUFFIXES.get(digits[-2:])
    if division is None or suffix is None:
        return None
    upper = " ".join((name or "").upper().split())
    if upper.startswith("SMALL FRY"):
        return None
    level, whose = suffix
    key = aqha_class_key(upper)
    if not key:
        return None
    # Rookie's limit on the horse covers neither (SHW252.1).
    horse_rookie = not key.startswith("VRH ") and key not in _OVER_FENCES
    return ClassLeveling(
        level=level,
        division=division,
        class_key=key,
        class_name=display_name(key),
        asks_exhibitor=whose in ("exhibitor", "both"),
        asks_horse=whose == "horse" or (whose == "both" and horse_rookie),
    )


READERS = {"AQHA": read_aqha}


def level_names(association_code: str) -> list[str]:
    """The levels an association's classes ask, lowest first: AQHA's Rookie,
    Level 1 and Level 2. Empty for one whose classes ask none."""
    return [LEVEL_LABELS[level] for level in LEVELS] if association_code in READERS else []


_SMALL_WORDS = {"AND", "AT", "OF", "ON", "THE"}
_ACRONYMS = {"VRH", "RHC", "HUS", "EWD"}


def display_name(key: str) -> str:
    """"WESTERN PLEASURE" -> "Western Pleasure"; "SHOWMANSHIP AT HALTER" ->
    "Showmanship at Halter"."""
    words = []
    for i, word in enumerate(key.split()):
        if word in _ACRONYMS:
            words.append(word)
        elif i and word in _SMALL_WORDS:
            words.append(word.lower())
        else:
            words.append("-".join(part.capitalize() for part in word.split("-")))
    return " ".join(words)


def questions_for(association_id: UUID, leveling: ClassLeveling, horse_id: Optional[UUID]) -> list[Question]:
    """The questions one entry in this class asks."""
    out = []
    if leveling.asks_exhibitor:
        out.append(
            Question(
                association_id=association_id,
                subject="exhibitor",
                division=None if leveling.level == "rookie" else leveling.division,
                class_key=leveling.class_key,
                class_name=leveling.class_name,
                level=leveling.level,
            )
        )
    if leveling.asks_horse and horse_id is not None:
        out.append(
            Question(
                association_id=association_id,
                subject="horse",
                division=None,
                class_key=leveling.class_key,
                class_name=leveling.class_name,
                level=leveling.level,
                horse_id=horse_id,
            )
        )
    return out


# ── Reading the class list ────────────────────────────────────────────────────

class LeveledClass(NamedTuple):
    """A class that asks something, with the association that levels it."""

    association_id: UUID
    association_code: str
    leveling: ClassLeveling
    # The association's own name for these: AQHA's Skill Level.
    eligibility_name: str


async def class_levelings(classes: Iterable, db: AsyncSession) -> dict:
    """`{class_id: LeveledClass}` for the classes that ask something. Each class
    needs `associations` loaded, with each one's `association`. A code the list
    no longer has is read from the class's own name."""
    wanted = []
    for cls in classes:
        for ca in getattr(cls, "associations", None) or []:
            association = getattr(ca, "association", None)
            code = (ca.association_class_code or "").strip()
            if association is None or not code or association.code not in READERS:
                continue
            wanted.append((cls, association, code))
    if not wanted:
        return {}
    pairs = {(association.id, code) for _, association, code in wanted}
    rows = await db.execute(
        select(
            AssociationStandardClass.breed_association_id,
            AssociationStandardClass.code,
            AssociationStandardClass.name,
        ).where(
            tuple_(AssociationStandardClass.breed_association_id, AssociationStandardClass.code).in_(list(pairs))
        )
    )
    names = {(r.breed_association_id, r.code): r.name for r in rows}
    out = {}
    for cls, association, code in wanted:
        reader = READERS[association.code]
        leveling = reader(code, names.get((association.id, code)) or cls.class_name or "")
        if leveling is not None:
            out[cls.id] = LeveledClass(association.id, association.code, leveling, eligibility_name(association))
    return out


async def association_questions(association_id: UUID, association_code: str, db: AsyncSession) -> dict:
    """Every question an association's list can ask, for the profile grids:
    `{"exhibitor": [...], "horse": [...]}`, each a sorted list of
    `{division, class_key, class_name, level}`."""
    reader = READERS.get(association_code)
    if reader is None:
        return {"exhibitor": [], "horse": []}
    rows = await db.execute(
        select(AssociationStandardClass.code, AssociationStandardClass.name).where(
            AssociationStandardClass.breed_association_id == association_id,
            AssociationStandardClass.code.isnot(None),
        )
    )
    exhibitor: dict = {}
    horse: dict = {}
    for code, name in rows:
        leveling = reader(code, name)
        if leveling is None:
            continue
        for q in questions_for(association_id, leveling, UUID(int=0)):
            item = {
                "division": q.division,
                "class_key": q.class_key,
                "class_name": q.class_name,
                "level": q.level,
            }
            target = exhibitor if q.subject == "exhibitor" else horse
            target[(q.division or "", q.class_key, q.level)] = item
    order = {level: i for i, level in enumerate(LEVELS)}

    def sort(items: dict) -> list:
        return sorted(items.values(), key=lambda i: (i["class_name"], i["division"] or "", order[i["level"]]))

    return {"exhibitor": sort(exhibitor), "horse": sort(horse)}


# ── Answers ───────────────────────────────────────────────────────────────────

async def exhibitor_answers(exhibitor_id: UUID, show_year: int, db: AsyncSession, association_ids=None) -> list:
    q = select(ExhibitorLevel).where(
        ExhibitorLevel.exhibitor_id == exhibitor_id, ExhibitorLevel.show_year == show_year
    )
    if association_ids is not None:
        q = q.where(ExhibitorLevel.association_id.in_(list(association_ids)))
    return list((await db.execute(q)).scalars().all())


async def horse_answers(horse_ids: Iterable[UUID], show_year: int, db: AsyncSession, association_ids=None) -> list:
    ids = list(horse_ids)
    if not ids:
        return []
    q = select(HorseLevel).where(HorseLevel.horse_id.in_(ids), HorseLevel.show_year == show_year)
    if association_ids is not None:
        q = q.where(HorseLevel.association_id.in_(list(association_ids)))
    return list((await db.execute(q)).scalars().all())


async def copy_answers(registration_id: Optional[UUID], db: AsyncSession) -> list:
    if registration_id is None:
        return []
    result = await db.execute(
        select(ShowRegistrationLevel).where(ShowRegistrationLevel.registration_id == registration_id)
    )
    return list(result.scalars().all())


def key_of(row) -> tuple:
    """The answer key of a stored row of any of the three tables."""
    if isinstance(row, ExhibitorLevel):
        return answer_key(row.association_id, "exhibitor", None, row.division, row.class_key, row.level)
    if isinstance(row, HorseLevel):
        return answer_key(row.association_id, "horse", row.horse_id, None, row.class_key, row.level)
    return answer_key(row.association_id, row.subject, row.horse_id, row.division, row.class_key, row.level)


async def known_answers(
    *, exhibitor_id: UUID, horse_ids: Iterable[UUID], show_year: int, registration_id: Optional[UUID], db: AsyncSession
) -> dict:
    """`{answer_key: (eligible, source)}`: this show's copy first, then the
    profiles. `source` is `show` for the copy's, `profile` for a profile's."""
    out: dict = {}
    for row in await exhibitor_answers(exhibitor_id, show_year, db):
        out[key_of(row)] = (row.eligible, "profile")
    for row in await horse_answers(horse_ids, show_year, db):
        out[key_of(row)] = (row.eligible, "profile")
    for row in await copy_answers(registration_id, db):
        if row.show_year == show_year:
            out[key_of(row)] = (row.eligible, "show")
    return out


async def set_exhibitor_answer(db, *, exhibitor_id, question: Question, show_year, eligible, user_id) -> None:
    row = (
        await db.execute(
            select(ExhibitorLevel).where(
                ExhibitorLevel.exhibitor_id == exhibitor_id,
                ExhibitorLevel.association_id == question.association_id,
                ExhibitorLevel.show_year == show_year,
                ExhibitorLevel.division.is_(None)
                if question.division is None
                else ExhibitorLevel.division == question.division,
                ExhibitorLevel.class_key == question.class_key,
                ExhibitorLevel.level == question.level,
            )
        )
    ).scalar_one_or_none()
    if eligible is None:
        if row is not None:
            await db.delete(row)
        return
    if row is None:
        db.add(
            ExhibitorLevel(
                exhibitor_id=exhibitor_id,
                association_id=question.association_id,
                show_year=show_year,
                division=question.division,
                class_key=question.class_key,
                class_name=question.class_name,
                level=question.level,
                eligible=eligible,
                reported_by_user_id=user_id,
            )
        )
    elif row.eligible != eligible:
        row.eligible = eligible
        row.class_name = question.class_name
        row.reported_by_user_id = user_id
        row.reported_at = _now()


async def set_horse_answer(db, *, horse_id, question: Question, show_year, eligible, user_id) -> None:
    row = (
        await db.execute(
            select(HorseLevel).where(
                HorseLevel.horse_id == horse_id,
                HorseLevel.association_id == question.association_id,
                HorseLevel.show_year == show_year,
                HorseLevel.class_key == question.class_key,
                HorseLevel.level == question.level,
            )
        )
    ).scalar_one_or_none()
    if eligible is None:
        if row is not None:
            await db.delete(row)
        return
    if row is None:
        db.add(
            HorseLevel(
                horse_id=horse_id,
                association_id=question.association_id,
                show_year=show_year,
                class_key=question.class_key,
                class_name=question.class_name,
                level=question.level,
                eligible=eligible,
                reported_by_user_id=user_id,
            )
        )
    elif row.eligible != eligible:
        row.eligible = eligible
        row.class_name = question.class_name
        row.reported_by_user_id = user_id
        row.reported_at = _now()


def _now():
    from datetime import datetime, timezone

    return datetime.now(timezone.utc)


@dataclass
class Recorded:
    """What `record_entry_answers` wrote, for the response and the tests."""

    to_show: int = 0
    to_profile: int = 0


def missing_horse_answers(questions: Iterable[Question], given: dict, known: dict) -> list[Question]:
    """The horse questions nobody has answered: not given now, not on this
    show's copy, not on the horse's profile. A rider must answer them."""
    return [q for q in questions if q.subject == "horse" and q.key not in given and q.key not in known]


async def record_entry_answers(
    db: AsyncSession,
    *,
    copy,
    exhibitor_id: UUID,
    owned_horse_ids: set,
    questions: Iterable[Question],
    given: dict,
    known: dict,
    show_year: int,
    user_id: Optional[UUID],
    user_name: Optional[str],
) -> Recorded:
    """Put each question's answer on the show's copy, and a new answer on the
    profile it belongs to.

    `given` is what was answered while entering (`{answer_key: eligible}`) and
    wins. Otherwise a profile's answer is copied over the first time a class
    asks it. An exhibitor's answer always reaches their profile; a horse's
    only where the person entering owns it. A question nobody answered is left
    out -- the caller has already refused a horse's (`missing_horse_answers`).
    """
    done = Recorded()
    existing = {key_of(r): r for r in await copy_answers(copy.id, db)}
    seen = set()
    for q in questions:
        if q.key in seen:
            continue
        seen.add(q.key)
        if q.key in given:
            eligible = given[q.key]
            source = "registration"
            if q.subject == "exhibitor":
                await set_exhibitor_answer(
                    db, exhibitor_id=exhibitor_id, question=q, show_year=show_year, eligible=eligible, user_id=user_id
                )
                done.to_profile += 1
            elif q.horse_id in owned_horse_ids:
                await set_horse_answer(
                    db, horse_id=q.horse_id, question=q, show_year=show_year, eligible=eligible, user_id=user_id
                )
                done.to_profile += 1
        elif q.key in known and known[q.key][1] == "profile":
            eligible = known[q.key][0]
            source = "profile"
        else:
            continue
        row = existing.get(q.key)
        if row is not None:
            if source == "registration" and row.eligible != eligible:
                row.eligible = eligible
                row.source = source
                row.reported_by_user_id = user_id
                row.reported_by_name = user_name
                row.reported_at = _now()
                done.to_show += 1
            continue
        row = ShowRegistrationLevel(
            registration_id=copy.id,
            association_id=q.association_id,
            show_year=show_year,
            subject=q.subject,
            horse_id=q.horse_id if q.subject == "horse" else None,
            division=q.division,
            class_key=q.class_key,
            class_name=q.class_name,
            level=q.level,
            eligible=eligible,
            source=source,
            reported_by_user_id=user_id,
            reported_by_name=user_name,
        )
        db.add(row)
        existing[q.key] = row
        done.to_show += 1
    return done


def answer_label(level: str, division: Optional[str], class_name: str) -> str:
    """"Amateur Western Pleasure Level 1", "Western Pleasure Rookie"."""
    head = f"{division} {class_name}" if division else class_name
    return f"{head} {LEVEL_LABELS.get(level, level)}"


# ── For the screens ───────────────────────────────────────────────────────────

def leveling_out(asked: LeveledClass) -> dict:
    """What a class asks, for the registration screen."""
    leveling = asked.leveling
    return {
        "association_id": str(asked.association_id),
        "association_code": asked.association_code,
        "eligibility_name": asked.eligibility_name,
        "level": leveling.level,
        "division": leveling.division,
        "class_key": leveling.class_key,
        "class_name": leveling.class_name,
        "asks_exhibitor": leveling.asks_exhibitor,
        "asks_horse": leveling.asks_horse,
    }


def known_out(known: dict) -> list:
    """`known_answers` as a list the registration screen matches its
    questions against, the key's own parts named."""
    return [
        {
            "association_id": association_id,
            "subject": subject,
            "horse_id": horse_id,
            "division": division,
            "class_key": class_key,
            "level": level,
            "eligible": eligible,
            "source": source,
        }
        for (association_id, subject, horse_id, division, class_key, level), (eligible, source) in known.items()
    ]


async def show_level_answers(show_id: UUID, db: AsyncSession) -> dict:
    """`{exhibitor_id: [answer, ...]}`: what each exhibitor's registration at
    this show holds, for the desk and the Data Export. The exhibitor's own
    answers first, then each horse's."""
    rows = await db.execute(
        select(
            ShowRegistrationLevel,
            ShowRegistrationProfile.exhibitor_id,
            Association.code,
            Association.eligibility_name,
            Horse.name.label("horse_name"),
        )
        .join(ShowRegistrationProfile, ShowRegistrationProfile.id == ShowRegistrationLevel.registration_id)
        .join(Association, Association.id == ShowRegistrationLevel.association_id)
        .outerjoin(Horse, Horse.id == ShowRegistrationLevel.horse_id)
        .where(ShowRegistrationProfile.show_id == show_id)
    )
    order = {level: i for i, level in enumerate(LEVELS)}
    out: dict = {}
    for found in rows.all():
        row = found[0]
        out.setdefault(found.exhibitor_id, []).append(
            {
                "association_id": row.association_id,
                "association_code": found.code,
                "eligibility_name": eligibility_name(found),
                "subject": row.subject,
                "horse_id": row.horse_id,
                "horse_name": found.horse_name,
                "division": row.division,
                "class_key": row.class_key,
                "class_name": row.class_name,
                "level": row.level,
                "eligible": row.eligible,
                "source": row.source,
                "reported_by_name": row.reported_by_name,
                "reported_at": row.reported_at,
            }
        )
    for answers in out.values():
        answers.sort(
            key=lambda a: (
                a["subject"] != "exhibitor",
                (a["horse_name"] or "").lower(),
                a["class_name"],
                a["division"] or "",
                order.get(a["level"], 9),
            )
        )
    return out


def answers_text(answers: list) -> str:
    """One cell of the Data Export: "Western Pleasure Rookie: Yes; Amateur
    Western Pleasure Level 1: No; Doc Bar (horse) Western Pleasure Rookie: Yes"."""
    parts = []
    for a in answers:
        label = answer_label(a["level"], a["division"], a["class_name"])
        if a["subject"] == "horse":
            label = f"{a['horse_name'] or 'Horse'} (horse) {label}"
        parts.append(f"{label}: {'Yes' if a['eligible'] else 'No'}")
    return "; ".join(parts)
