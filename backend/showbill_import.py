"""A show built from its own show bill: matching what the bill names, and creating it.

`extraction/showbill.py` reads the bill. This module does the rest:

* **`prepare_draft`** matches what the bill *names* -- a judge, a venue, a club,
  the breed body -- against what the app already *holds*, and routes every
  class to a discipline the way the Class Builder would. Every match is a
  suggestion, and every one carries the reason it was made.
* **`create_show_from_read`** creates the show as a DRAFT from the read and
  what a person settled on the confirm page -- name, type, dates, who each
  judge is, which venue -- filled in as far as the bill allows, futurities and
  side pots included (`showbill_draft.py` builds it). Nothing waits on an
  Accept; every doubt about the read is in the show's office notes.
* **`apply_import`** creates a show from a payload in one transaction: the show
  and its staff row, venue, judges, club sanctioning, classes, fees,
  futurities, side pots, and the bill itself on file.

Three rules worth stating, because each was a real mistake before this existed:

* **A name is not an identity.** A judge on the bill is attached on its own
  only when one registry judge has exactly that name. Anybody else is the
  person's to find in the directory, or to add with an email or a phone --
  a second registry row for somebody already in it, with nothing to tell
  them apart, is the outcome the registry never recovers from.
* **An existing judge's cards are not edited from here.** The registry is shared
  by every show that judge ever worked and editing it is admin-only
  (`routers/judges.py`); the bill's "APHA/WSCA" beside a judge is used only
  when the judge is being created.
* **One class of a name per show day**, the Class Builder's own rule
  (`routers/classes.py::_assert_name_free`). `apply_import` refuses a payload
  that breaks it; `create_show_from_read` creates the first and says so in
  the office notes, since the bill printing a class twice is not the office's
  mistake to be refused over.

The pure functions are tested without a database (`tests/test_showbill_import.py`);
the SQL around them is not, for the reason `tests/factories.py` gives.
"""

from __future__ import annotations

import asyncio
import logging
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, update

from division_names import division_key
from sqlalchemy.ext.asyncio import AsyncSession

from breed_associations import require_breed
from models import (
    Association,
    ClassSanctioning,
    Discipline,
    Division,
    Futurity,
    FuturityClass,
    FuturityFeeTier,
    Judge,
    Show,
    ShowBillImport,
    ShowBillImportDocument,
    ShowDocument,
    ShowFee,
    ShowJudge,
    ShowManager,
    ShowSanctioning,
    ShowSecretary,
    ShowStallPeriod,
    SidePot,
    SidePotClass,
    Venue,
)
from schemas import DEFAULT_SIDE_POT_PAYOUT_SCHEDULE, ShowBillImportApply, default_d_percents
from class_names.disciplines import DISCIPLINE_KEYWORDS, classify_class_name, entered_by_qualification
from company_show_defaults import apply_to_new_show, load_defaults
from company_show_rules import adopt_company_rules
from company_venues import keep_venue, refuse_same_address
from show_companies import show_setup_company_for
from class_numbers import number_in_order
from stabling import EARLY_MOVE_IN_PREFIX, stalls_open_from

logger = logging.getLogger(__name__)

# A read that has not finished in this long never will: the process that owned
# it is gone (a deploy, a restart). The reader reports it as failed rather than
# leaving the review screen spinning forever, so no sweeper has to exist.
READ_TIMEOUT = timedelta(minutes=20)

STATUS_PENDING = "pending"
STATUS_SUCCEEDED = "succeeded"
STATUS_FAILED = "failed"

INTERRUPTED_MESSAGE = (
    "The read was interrupted before it finished. Upload the show bill again, "
    "or set the show up by hand."
)

# Supporting documents read with the bill (migration 201). Every document goes
# to the model in one request, twice (one per pass), and a request is capped at
# 32 MB -- base64 adds a third, so 20 MB of files leaves room for the prompt and
# the schema. Four is more than any show's papers need: the bill, a rules and
# information sheet, a futurity sheet, a stall form.
MAX_SUPPORTING_DOCUMENTS = 4
MAX_UPLOAD_TOTAL_BYTES = 20 * 1024 * 1024


async def supporting_filenames(db: AsyncSession, import_ids: Iterable[UUID]) -> dict[UUID, list[str]]:
    """The supporting documents' names for each import, in the order chosen --
    without their bytes."""
    ids = list(import_ids)
    if not ids:
        return {}
    rows = (
        await db.execute(
            select(ShowBillImportDocument.import_id, ShowBillImportDocument.original_filename)
            .where(ShowBillImportDocument.import_id.in_(ids))
            .order_by(ShowBillImportDocument.import_id, ShowBillImportDocument.position)
        )
    ).all()
    out: dict[UUID, list[str]] = {}
    for row in rows:
        out.setdefault(row.import_id, []).append(row.original_filename)
    return out


# --- Status --------------------------------------------------------------------


def effective_status(status: str, created_at: Optional[datetime], now: datetime) -> str:
    """The status a reader should act on.

    A `pending` row older than `READ_TIMEOUT` is reported as `failed`: the task
    that would have finished it lived in a process that no longer exists.
    """
    if status == STATUS_PENDING and created_at is not None and now - created_at > READ_TIMEOUT:
        return STATUS_FAILED
    return status


# --- Matching what the bill names against what the app holds -------------------

_NON_WORD = re.compile(r"[^a-z0-9]+")


def normalize_name(value: Optional[str]) -> str:
    """Case, spacing and punctuation folded away -- "Leigh-Ann" is "leigh ann"."""
    return " ".join(_NON_WORD.sub(" ", (value or "").lower()).split())


def match_judge(first_name: str, last_name: str, registry: Iterable[Any]) -> dict[str, Any]:
    """Which registry judges this name could be, and whether one is suggested.

    `registry` rows need `id`, `first_name`, `last_name`. A single exact match
    (after `normalize_name`) is suggested; several people of one name are all
    offered and none is picked, since choosing between them is exactly the call
    a name cannot make. A registry judge with the same last name is offered as
    a candidate either way -- "Tim" on the bill and "Timothy" on file is the
    reviewer's to decide.
    """
    first, last = normalize_name(first_name), normalize_name(last_name)
    exact, same_last = [], []
    for judge in registry:
        if normalize_name(judge.last_name) != last:
            continue
        if normalize_name(judge.first_name) == first:
            exact.append(judge.id)
        else:
            same_last.append(judge.id)
    return {
        "suggested_judge_id": exact[0] if len(exact) == 1 else None,
        "candidate_judge_ids": exact + same_last,
        "matched_on": "name" if len(exact) == 1 else None,
    }


def match_venue(name: Optional[str], city: Optional[str], venues: Iterable[Any]) -> Optional[Any]:
    """The venue on file with this name, or None.

    Exact after normalising, and -- where two venues share a name, which a
    "County Fairgrounds" does -- only when the city agrees too. A venue is a
    shared row every show at it points at, so the wrong one is a show quietly
    listed at somebody else's arena.
    """
    wanted = normalize_name(name)
    if not wanted:
        return None
    same_name = [v for v in venues if normalize_name(v.name) == wanted]
    if len(same_name) == 1:
        return same_name[0].id
    wanted_city = normalize_name(city)
    in_city = [v for v in same_name if wanted_city and normalize_name(v.city) == wanted_city]
    return in_city[0].id if len(in_city) == 1 else None


def match_association(code: Optional[str], name: Optional[str], associations: Iterable[Any]) -> Optional[Any]:
    """The `associations` row a printed code or name refers to, or None.

    The code first -- it is what the bill prints beside a judge or a class --
    then the full name, both case-insensitive. Unknown is None, never a guess.
    """
    rows = list(associations)
    wanted_code = (code or "").strip().upper()
    if wanted_code:
        for row in rows:
            if row.code.upper() == wanted_code:
                return row.id
    wanted_name = normalize_name(name)
    if wanted_name:
        for row in rows:
            if normalize_name(row.name) == wanted_name:
                return row.id
    return None


def _infer_score_type(name: str) -> str:
    """Same heuristic as `routers/disciplines._infer_score_type`, which the
    Class Builder uses for a discipline name no standard row matches."""
    from routers.disciplines import _infer_score_type as infer

    return infer(name)


def _known_disciplines() -> dict[str, tuple[str, str]]:
    """The classifier's own discipline names, keyed case-insensitively."""
    known: dict[str, tuple[str, str]] = {}
    for _keyword, name, score_type in DISCIPLINE_KEYWORDS:
        known.setdefault(name.lower(), (name, score_type))
    return known


_KNOWN_DISCIPLINES = _known_disciplines()


def resolve_discipline(discipline: Optional[str], class_name: str) -> tuple[str, str]:
    """(discipline name, score type) for a class, the way the importers route one.

    Two pieces of evidence, and each is right where the other is wrong:

    * **The heading** the bill printed the class under, when it names one of
      the app's disciplines (in any case -- bills print headings in capitals,
      and "HALTER" is not even a keyword the classifier knows). It is what
      rescues "Yearling Fillies", which says nothing of halter, and what keeps
      "Ranch WT Trail" in Ranch Trail and "Lead Line Trail Ages 3-8" in Lead
      Line, both of which the name alone routes to plain Trail.
    * **The class name**, through the ordered classifier the APHA and AQHA
      catalog imports use -- which wins over a known heading only when it names
      a more specific form of it: "In-Hand Trail" printed under TRAIL, or
      "Performance Halter" under HALTER.

    A heading the app has never heard of is kept as a discipline of its own,
    rather than dumped in "Unassigned", which is the one discipline nobody can
    act on. Checked against the hand transcription of the MNSPHC bill, where
    it agrees on all 172 classes.
    """
    heading = " ".join((discipline or "").split())
    by_name = classify_class_name(class_name)
    known = _KNOWN_DISCIPLINES.get(heading.lower()) if heading else None
    if known is not None:
        if by_name is not None and by_name[0] != known[0] and known[0].lower() in by_name[0].lower():
            return by_name
        return known
    if by_name is not None:
        return by_name
    if not heading:
        return "Unassigned", "placement"
    routed = classify_class_name(heading)
    if routed is not None:
        return routed
    if heading.isupper():
        heading = heading.title()
    return heading, _infer_score_type(heading)


def class_fee_cents(amount_cents: int, per_judge: bool, judge_count: int) -> int:
    """A class price as the app stores it: the per-judge rate multiplied out.

    What `seed_mnsphc_paint_o_rama.FEE_CENTS` did by hand -- "$9 per judge x 4
    APHA judges" is $36 on the class. Used for the review screen's first figure
    only; the screen shows the arithmetic and the reviewer submits the result.
    """
    if not per_judge:
        return amount_cents
    return amount_cents * max(judge_count, 0)


def prepare_draft(
    extracted: dict[str, Any],
    *,
    associations: Iterable[Any],
    judges: Iterable[Any],
    venues: Iterable[Any],
) -> dict[str, Any]:
    """The review screen's starting point: the read, plus every match it implies.

    Returns the extraction unchanged beside a `resolved` block, so the screen
    can show what the bill said next to what the app will do with it.
    """
    show = extracted.get("show") or {}
    assoc_rows = list(associations)
    judge_rows = list(judges)
    clubs_by_id = {a.id: a for a in assoc_rows if a.association_type == "club"}

    # The breed association the bill names, matched on its code; none is Open
    # (migration 236).
    breed = show.get("breed_association")
    breed_association_id = next(
        (
            a.id
            for a in assoc_rows
            if breed and a.association_type == "breed" and a.code.upper() == breed.upper()
        ),
        None,
    )

    resolved_judges = []
    for judge in extracted.get("judges") or []:
        match = match_judge(judge["first_name"], judge["last_name"], judge_rows)
        match["association_ids"] = [
            aid
            for aid in (match_association(code, None, assoc_rows) for code in judge.get("associations") or [])
            if aid is not None
        ]
        resolved_judges.append(match)

    # Only clubs. A bill that lists "APHA" among its sanctioning bodies is
    # naming the breed body again, which the show runs under, not an overlay.
    resolved_clubs = []
    club_id_by_code: dict[str, Any] = {}
    for club in extracted.get("clubs") or []:
        aid = match_association(club["code"], club.get("name"), assoc_rows)
        is_club = aid in clubs_by_id
        resolved_clubs.append(
            {
                "association_id": aid if is_club else None,
                "is_breed_association": aid is not None and not is_club,
            }
        )
        if is_club:
            club_id_by_code[club["code"].upper()] = aid

    resolved_classes = []
    for cls in extracted.get("classes") or []:
        discipline, score_type = resolve_discipline(cls.get("discipline"), cls["name"])
        resolved_classes.append(
            {
                "discipline": discipline,
                "score_type": score_type,
                "entered_by_qualification": bool(cls.get("is_championship"))
                or entered_by_qualification(cls["name"]),
                "club_association_ids": [
                    club_id_by_code[code.upper()]
                    for code in cls.get("club_codes") or []
                    if code.upper() in club_id_by_code
                ],
                "unknown_club_codes": [
                    code for code in cls.get("club_codes") or [] if code.upper() not in club_id_by_code
                ],
            }
        )

    return {
        "breed_association_id": breed_association_id,
        "venue_id": match_venue(show.get("venue_name"), show.get("venue_city"), venues),
        "judges": resolved_judges,
        "clubs": resolved_clubs,
        "classes": resolved_classes,
    }


# --- Checking the reviewed payload -----------------------------------------------


def apply_problems(body: Any) -> list[str]:
    """Everything wrong with a reviewed payload that needs no database to see.

    Collected rather than raised one at a time: the reviewer fixes a 170-row
    table in one sitting, and being told about the second problem only after
    fixing the first is how a screen like this gets abandoned.
    """
    problems: list[str] = []
    show = body.show
    start, end = show.start_date, show.end_date

    outside = [c for c in body.classes if not (start <= c.class_date <= end)]
    if outside:
        names = ", ".join(f"{c.class_name} ({c.class_date.isoformat()})" for c in outside[:5])
        more = f" and {len(outside) - 5} more" if len(outside) > 5 else ""
        problems.append(
            f"{len(outside)} class{'es' if len(outside) != 1 else ''} fall outside the show's dates "
            f"({start.isoformat()} to {end.isoformat()}): {names}{more}."
        )

    seen: dict[tuple[date, str], str] = {}
    duplicates: list[str] = []
    for c in body.classes:
        key = (c.class_date, " ".join(c.class_name.lower().split()))
        if key in seen:
            duplicates.append(f"{seen[key]} on {c.class_date.isoformat()}")
        else:
            seen[key] = c.class_name
    if duplicates:
        problems.append(
            "A show runs one class of a name per day, and these appear twice: "
            + "; ".join(duplicates[:5])
            + (f" and {len(duplicates) - 5} more" if len(duplicates) > 5 else "")
            + ". Rename one or untick it."
        )

    club_ids = {club.association_id for club in body.clubs}
    if len(club_ids) != len(body.clubs):
        problems.append("A club is listed twice under sanctioning.")
    unsanctioned = sorted({c.class_name for c in body.classes if set(c.club_association_ids) - club_ids})
    if unsanctioned:
        problems.append(
            "Some classes are marked for a club the show is not sanctioned by: "
            + ", ".join(unsanctioned[:5])
            + ". Add the club under sanctioning or clear it from those classes."
        )

    for judge in body.judges:
        if judge.judge_id is None and not ((judge.first_name or "").strip() and (judge.last_name or "").strip()):
            problems.append("Every new judge needs a first and last name.")
            break
    picked = [j.judge_id for j in body.judges if j.judge_id is not None]
    if len(picked) != len(set(picked)):
        problems.append("The same registry judge is on the panel twice.")

    venue = body.venue
    if venue is not None and venue.venue_id is None and not (venue.name or "").strip():
        problems.append("A new venue needs a name.")

    n = len(body.classes)
    for program in [*body.futurities, *body.side_pots]:
        if any(not 0 <= i < n for i in program.class_indexes):
            problems.append(f"{program.name} names a class the show doesn't have.")
    names = [f.name.strip().lower() for f in body.futurities]
    if len(names) != len(set(names)):
        problems.append("Two futurities have the same name.")

    return problems


def fee_problems(body: Any) -> list[str]:
    """The fee rules the fee editors enforce, applied to every row at once.

    The same two guards `routers/show_fees.py` runs on a single create -- the
    early-rate pair and the bedding-only minimum -- reused rather than restated,
    with each message put against the fee it is about.
    """
    from routers.show_fees import _assert_early_rate_valid, _assert_min_quantity_valid

    problems = []
    for fee in body.fees:
        try:
            _assert_early_rate_valid(
                unit=fee.unit,
                amount_cents=fee.amount_cents,
                early_amount_cents=fee.early_amount_cents,
                early_deadline=fee.early_deadline,
            )
            _assert_min_quantity_valid(unit=fee.unit, min_quantity=fee.min_quantity)
        except HTTPException as exc:
            problems.append(f"{fee.label}: {exc.detail}")
    return problems


# The rows setup Step 3 (Lodging & Boarding) manages, found by `code` alone --
# see `LodgingClient`'s SLOTS. A stall line imported as `horse_stall` would sit
# outside that screen, which would then offer an empty Stalls card, and filling
# it in would put a second stall charge on every bill beside the imported one.
_LODGING_SLOTS = (
    ("stall", ("per_stall",)),
    ("shavings", ("per_bag",)),
    ("camping", ("per_night", "per_day", "per_show")),
)
# The Early Move-In Pass, offered under Move-in on the same step: a stall line
# the bill sells for moving in before stalls open ("Early arrival — stall").
_EARLY_MOVE_IN_CODE = "early_move_in"
_EARLY_MOVE_IN = re.compile(
    r"\b(early[\s-]+(arrival|move[\s-]*in)|priority[\s-]+move[\s-]*in|move[\s-]*in[\s-]+early)\b",
    re.IGNORECASE,
)
_TACK = re.compile(r"\btack\b", re.IGNORECASE)
# A parking or other permit (`frontend/lib/permits.ts`): the Lodging step's
# *Parking & permits* card finds it by this prefix. A bill's "Parking Permit"
# priced for the show was given the camping slot before it existed.
PERMIT_PREFIX = "permit_"
_PERMIT_UNITS = {"per_show", "per_day"}
# A camping or electrical hook-up option (`frontend/lib/camping.ts`): the first
# keeps the `camping` slot's code, each further one is `camping_` and its name,
# so the Lodging step's *Camping* card lists every one -- WSCA's full-show,
# Wed-Fri and Fri-Mon electrical are three options at three prices.
CAMPING_PREFIX = "camping_"
_CAMPING_UNITS = {"per_night", "per_day", "per_show"}
_CAMPING = re.compile(r"(camp|hook[\s-]*ups?\b|electric|\brv\b|\bwater\b|\bsewer\b)", re.IGNORECASE)
_PERMIT = re.compile(
    r"\b(permits?|parking|side[\s-]*by[\s-]*sides?|utvs?|atvs?|golf[\s-]*carts?|vehicles?)\b",
    re.IGNORECASE,
)
# `hookup` is the pre-108 name for the camping line, and `early_arrival_stall`
# what this import called the pass before the step offered one; the Lodging
# step still claims a row carrying either, so no imported fee may be handed it.
_RESERVED_CODES = {
    "stall",
    "shavings",
    "camping",
    "hookup",
    _EARLY_MOVE_IN_CODE,
    "early_arrival_stall",
}
# A stall line that is not *the* stall: the bill's tack stall, its early-arrival
# or priority move-in, its late-departure nights. Those are real reservable
# lines, and they live on the Boarding Fees screen rather than in a Lodging step
# slot -- bar the first early-arrival stall, which is the Early Move-In Pass.
_NOT_THE_MAIN_LINE = re.compile(
    r"\b(tack|early|late|arrival|departure|extra|additional|priority|move[\s-]*in)\b",
    re.IGNORECASE,
)


def fee_codes(fees: Iterable[tuple[str, str]], *, stalls_priced: bool = False) -> list[str]:
    """A `show_fees.code` for each (label, unit), unique within the show.

    The main stall, shavings and camping lines take the Lodging step's own codes
    -- what `seed_mnsphc_paint_o_rama.py` does by hand -- so that step opens on
    the rows the bill priced rather than beside them. Only a line that reads as
    the main one is given a slot: a bill whose only stall price is for early
    arrival has not priced a stall. The first early-arrival stall line is the
    step's Early Move-In Pass (`early_move_in`). Everything else gets the slug
    `ShowChargesEditor.codeFromLabel` makes, with a counter where two labels
    fold to one, and never one of the reserved slot codes.
    """
    fees = list(fees)
    codes: list[Optional[str]] = [None] * len(fees)
    used = set(_RESERVED_CODES)
    # Permits first, so none is mistaken for the camping line.
    for i, (label, unit) in enumerate(fees):
        if unit in _PERMIT_UNITS and _PERMIT.search(label):
            slug = _NON_WORD.sub("_", label.strip().lower()).strip("_")[:50] or "permit"
            code, n = f"{PERMIT_PREFIX}{slug}", 2
            while code in used:
                code, n = f"{PERMIT_PREFIX}{slug}_{n}", n + 1
            used.add(code)
            codes[i] = code
    # Every camping or hook-up option the bill prices: the first takes the slot.
    camping = [
        i for i, (label, unit) in enumerate(fees)
        if codes[i] is None and unit in _CAMPING_UNITS and _CAMPING.search(label)
    ]
    # The plain line keeps the slot's code where there is one, not an early-
    # arrival or late-departure night beside it.
    main = next((i for i in camping if not _NOT_THE_MAIN_LINE.search(fees[i][0])), camping[0] if camping else None)
    for i in camping:
        if i == main:
            codes[i] = "camping"
            continue
        slug = _NON_WORD.sub("_", fees[i][0].strip().lower()).strip("_")[:50] or "option"
        code, k = f"{CAMPING_PREFIX}{slug}", 2
        while code in used:
            code, k = f"{CAMPING_PREFIX}{slug}_{k}", k + 1
        used.add(code)
        codes[i] = code
    for slot, units in _LODGING_SLOTS:
        if slot == "stall" and stalls_priced:
            continue
        if slot == "camping" and camping:
            continue
        main = next(
            (
                i
                for i, (label, unit) in enumerate(fees)
                if codes[i] is None and unit in units and not _NOT_THE_MAIN_LINE.search(label)
            ),
            None,
        )
        if main is not None:
            codes[main] = slot

    # The pass is priced per stall, like the stall itself; an early-arrival
    # night or hook-up is a different line, and so is an early tack stall.
    early = next(
        (
            i
            for i, (label, unit) in enumerate(fees)
            if codes[i] is None
            and unit == "per_stall"
            and _EARLY_MOVE_IN.search(label)
            and not _TACK.search(label)
        ),
        None,
    )
    if early is not None and not stalls_priced:
        codes[early] = _EARLY_MOVE_IN_CODE

    for i, (label, _unit) in enumerate(fees):
        if codes[i] is not None:
            continue
        base = _NON_WORD.sub("_", label.strip().lower()).strip("_")[:60] or "charge"
        code, n = base, 2
        while code in used:
            code = f"{base}_{n}"
            n += 1
        used.add(code)
        codes[i] = code
    return codes  # type: ignore[return-value]


_STALL_LABEL = {"box": "Box stall", "tie": "Tie stall", "tack": "Tack stall"}


def _stall_lines(show_id: UUID, periods: list, period_ids: list[UUID], *, taken: set[str]) -> list[ShowFee]:
    """Each period's stall prices and Early Move-In Pass as the Lodging step's
    *Stalls & move-in* card writes them (`StallsCard.save`), so the step opens
    on the bill's periods with every price in its cell: one `per_stall` line
    per stall type, named "Box stall — Pleasure", and the pass as an add-on
    named "Early Move-In Pass — Pleasure". The show's first box or tie stall
    takes `stall`, the code the rest of the app has always found it by; every
    other line its type and the start of its period's id."""
    rows: list[ShowFee] = []
    used = set(taken) | _RESERVED_CODES
    first_horse_stall = True
    for p, period_id in zip(periods, period_ids):
        short = period_id.hex[:8]
        name = p.name.strip()
        for st in p.stalls:
            if st.kind in ("box", "tie") and first_horse_stall:
                code = "stall"
                first_horse_stall = False
            else:
                base = code = f"stall_{st.kind}_{short}"
                n = 2
                while code in used:
                    code, n = f"{base}_{n}", n + 1
            used.add(code)
            rows.append(
                ShowFee(
                    show_id=show_id,
                    code=code,
                    label=f"{_STALL_LABEL[st.kind]} — {name}",
                    amount_cents=st.amount_cents,
                    unit="per_stall",
                    notes=(st.notes or "").strip() or None,
                    early_amount_cents=st.early_amount_cents,
                    early_deadline=st.early_deadline,
                    stall_kind=st.kind,
                    stall_period_id=period_id,
                    horses_per_tack_stall=st.horses_per_tack_stall if st.kind == "tack" else None,
                    sort_order=len(rows) + 1,
                )
            )
    for p, period_id in zip(periods, period_ids):
        ps = p.early_move_in_pass
        if ps is None:
            continue
        rows.append(
            ShowFee(
                show_id=show_id,
                code=f"{EARLY_MOVE_IN_PREFIX}{period_id.hex[:8]}",
                label=f"Early Move-In Pass — {p.name.strip()}",
                amount_cents=ps.amount_cents,
                unit="per_stall",
                notes="\n".join(x for x in ((ps.label or "").strip(), (ps.notes or "").strip()) if x) or None,
                stall_kind="add_on",
                stall_period_id=period_id,
                move_in_date=ps.move_in_date,
                move_in_time=ps.move_in_time if ps.move_in_date else None,
                move_in_end_date=ps.move_in_end_date if ps.move_in_date else None,
                move_in_end_time=ps.move_in_end_time if ps.move_in_date and ps.move_in_end_date else None,
                one_per_exhibitor=ps.one_per_exhibitor,
                sort_order=len(rows) + 1,
            )
        )
    return rows


# --- Creating the show ------------------------------------------------------------


def _reject(problems: list[str]) -> None:
    if problems:
        raise HTTPException(
            422,
            {
                "msg": (
                    problems[0]
                    if len(problems) == 1
                    else f"{len(problems)} things need fixing before the show can be created."
                ),
                "problems": problems,
            },
        )


async def apply_import(
    import_id: UUID,
    body: Any,
    *,
    user_id: UUID,
    user_role: str,
    db: AsyncSession,
) -> UUID:
    """Create the show in one transaction and return its id.

    The import row is locked first, so a double press creates one show and the
    second press is told which show the first one made.
    """
    imp = (
        await db.execute(
            select(
                ShowBillImport.id,
                ShowBillImport.created_by_user_id,
                ShowBillImport.status,
                ShowBillImport.show_id,
                ShowBillImport.original_filename,
                ShowBillImport.mime_type,
                ShowBillImport.file_size,
            )
            .where(ShowBillImport.id == import_id)
            .with_for_update()
        )
    ).one_or_none()
    if imp is None or (user_role != "ADMIN" and imp.created_by_user_id != user_id):
        raise HTTPException(404, "Show bill import not found")
    if imp.show_id is not None:
        raise HTTPException(
            409,
            {"msg": "A show has already been created from this show bill.", "show_id": str(imp.show_id)},
        )
    if imp.status != STATUS_SUCCEEDED:
        raise HTTPException(409, "This show bill has not been read successfully, so there is nothing to create.")

    _reject(apply_problems(body) + fee_problems(body))

    # None is an Open show (migration 236).
    breed_association = await require_breed(db, body.show.breed_association_id)

    problems: list[str] = []

    club_ids = [club.association_id for club in body.clubs]
    if club_ids:
        found = (
            await db.execute(
                select(Association.id).where(
                    Association.id.in_(club_ids),
                    Association.association_type == "club",
                    Association.is_active.is_(True),
                )
            )
        ).scalars().all()
        if len(set(found)) != len(set(club_ids)):
            problems.append("A sanctioning club is not an active club in the registry.")

    venue_id = None
    if body.venue is not None:
        if body.venue.venue_id is not None:
            if await db.get(Venue, body.venue.venue_id) is None:
                problems.append("The venue picked is no longer on file.")
            venue_id = body.venue.venue_id
        elif user_role not in ("ADMIN", "SHOW_MANAGER"):
            # The rule `POST /venues` already enforces, for the same reason: a
            # venue is shared by every show held there.
            problems.append(
                "Only a show manager or an admin can add a venue. Pick one from the list, "
                "or leave the venue blank and add it later."
            )
        else:
            refusal = await refuse_same_address(db, body.venue)
            if refusal:
                problems.append(refusal)

    registry_ids = [j.judge_id for j in body.judges if j.judge_id is not None]
    if registry_ids:
        found = (await db.execute(select(Judge.id).where(Judge.id.in_(registry_ids)))).scalars().all()
        if len(set(found)) != len(set(registry_ids)):
            problems.append("A judge picked from the registry is no longer on file.")

    # Same identity rule as `POST /judges` (migration 085): name + email. The
    # screen offered the registry match; a clash here means it was declined
    # without an email to tell the two people apart.
    for pick in body.judges:
        if pick.judge_id is not None:
            continue
        first, last = pick.first_name.strip(), pick.last_name.strip()
        email = (pick.email or "").strip()
        clash = (
            await db.execute(
                select(Judge.id).where(
                    func.lower(Judge.first_name) == first.lower(),
                    func.lower(Judge.last_name) == last.lower(),
                    func.lower(func.coalesce(Judge.email, "")) == email.lower(),
                )
            )
        ).first()
        if clash is not None:
            problems.append(
                f"{first} {last} is already in the judge registry. Pick them from the list, "
                "or add an email to show this is somebody else."
            )

    new_judge_assoc_ids = {aid for j in body.judges if j.judge_id is None for aid in j.association_ids}
    assoc_by_id: dict[Any, Association] = {}
    if new_judge_assoc_ids:
        assoc_rows = (
            await db.execute(select(Association).where(Association.id.in_(new_judge_assoc_ids)))
        ).scalars().all()
        assoc_by_id = {a.id: a for a in assoc_rows}
        if len(assoc_by_id) != len(new_judge_assoc_ids):
            problems.append("A judge's association is not in the registry.")
    _reject(problems)

    # --- Venue ---
    if body.venue is not None and body.venue.venue_id is None:
        venue = Venue(
            name=body.venue.name.strip(),
            address=(body.venue.address or "").strip() or None,
            city=(body.venue.city or "").strip() or None,
            state=(body.venue.state or "").strip() or None,
            zip=(body.venue.zip or "").strip() or None,
            created_by_user_id=user_id,
        )
        db.add(venue)
        await db.flush()
        venue_id = venue.id

    # --- The show, its company, and the caller's staff row (as `POST /shows` does) ---
    s = body.show
    # Refuses a caller whose companies are all on Free (migration 169).
    company_id = await show_setup_company_for(db, user_id, user_role, s.company_id)
    show = Show(
        name=s.name.strip(),
        venue_id=venue_id,
        breed_association_id=s.breed_association_id,
        start_date=s.start_date,
        end_date=s.end_date,
        entry_deadline=s.entry_deadline,
        status="DRAFT",
        show_number=(s.show_number or "").strip() or None,
        region=(s.region or "").strip() or None,
        shavings_ban_outside=s.shavings_ban_outside,
        requires_coggins=s.requires_coggins,
        requires_health_certificate=s.requires_health_certificate,
        health_certificate_valid_days=s.health_certificate_valid_days,
        requires_vaccination=s.requires_vaccination,
        vaccination_notes=(s.vaccination_notes or "").strip() or None,
        stalling_notes=(s.stalling_notes or "").strip() or None,
        public_notes=s.public_notes,
        office_notes=s.office_notes,
        created_by_user_id=user_id,
        company_id=company_id,
        # The bill's class numbers are kept as printed (migration 191) when it
        # printed any. A bill that numbers nothing is numbered down the running
        # order instead, as a show built by hand is.
        class_numbers_as_printed=any((c.class_number or "").strip() for c in body.classes),
    )
    # Migration 217: the company's defaults fill what a bill never says (its
    # desk checks, stalling rules, back numbers) and what this one left blank;
    # what the bill read stands.
    apply_to_new_show(show, await load_defaults(db, company_id), from_bill=True)
    # The first period's move-in is the show's "stalls open", as
    # `PUT /shows/{id}/stall-periods` keeps it.
    show.stalls_open_date, show.stalls_open_time = stalls_open_from(body.stall_periods)
    db.add(show)
    await db.flush()
    # Migration 223: the venue, new or picked, goes on the company's own list.
    await keep_venue(db, company_id, venue_id)
    # Ids given here rather than at the flush: a stall line's code is made
    # from its period's.
    period_ids = [uuid.uuid4() for _ in body.stall_periods]
    for order, (p, period_id) in enumerate(zip(body.stall_periods, period_ids)):
        db.add(
            ShowStallPeriod(
                id=period_id,
                show_id=show.id,
                name=p.name.strip(),
                move_in_date=p.move_in_date,
                move_in_time=p.move_in_time,
                move_out_date=p.move_out_date,
                move_out_time=p.move_out_time,
                move_out_note=(p.move_out_note or "").strip() or None,
                move_in_notes=(p.move_in_notes or "").strip() or None,
                sort_order=order,
            )
        )
    if body.stall_periods:
        await db.flush()
    # Through the company when there is one (migration 156): a per-show row as
    # well would keep the caller on the show after they had left the company.
    if company_id is None:
        if user_role == "SHOW_SECRETARY":
            db.add(ShowSecretary(show_id=show.id, user_id=user_id))
        elif user_role == "SHOW_MANAGER":
            db.add(ShowManager(show_id=show.id, user_id=user_id))

    # --- Judges: registry picks as they are, new ones created with their cards ---
    for order, pick in enumerate(body.judges, start=1):
        judge_id = pick.judge_id
        if judge_id is None:
            judge = Judge(
                first_name=pick.first_name.strip(),
                last_name=pick.last_name.strip(),
                email=(pick.email or "").strip() or None,
                phone=(pick.phone or "").strip() or None,
                created_by_user_id=user_id,
            )
            judge.associations = [assoc_by_id[aid] for aid in dict.fromkeys(pick.association_ids)]
            db.add(judge)
            await db.flush()
            judge_id = judge.id
        db.add(ShowJudge(show_id=show.id, judge_id=judge_id, sort_order=order))

    # --- Club sanctioning ---
    for club in body.clubs:
        db.add(
            ShowSanctioning(
                show_id=show.id,
                association_id=club.association_id,
                fee_amount_cents=club.fee_amount_cents,
                fee_unit=club.fee_unit,
            )
        )
    await db.flush()

    # --- Classes: the Class Builder's own importer, a day at a time ---
    from routers.classes import _create_classes_auto_routed

    # A class code is the breed body's catalog identifier (`class_associations`
    # keys it on the breed association). An Open show has no breed body to hold
    # one against, so a code printed on an Open bill is left off rather than
    # filed where nothing would ever read it.
    keeps_codes = breed_association is not None
    by_day: dict[date, list[Any]] = {}
    for cls in body.classes:
        by_day.setdefault(cls.class_date, []).append(cls)
    # Created a day at a time, so the ids come back in that order; put them
    # back in payload order for the futurities and side pots, which name their
    # classes by payload index.
    made_classes: list[Any] = []
    payload_order = [i for day in sorted(by_day) for i, c in enumerate(body.classes) if c.class_date == day]
    for day in sorted(by_day):
        reviewed = by_day[day]
        items = []
        for cls in reviewed:
            discipline, score_type = resolve_discipline(cls.discipline, cls.class_name)
            items.append(
                {
                    "name": cls.class_name.strip(),
                    "bracket": (cls.bracket or "").strip() or None,
                    "association_code": (
                        (cls.association_class_code or "").strip() or None if keeps_codes else None
                    ),
                    "explicit_discipline": discipline,
                    "explicit_score_type": score_type,
                }
            )
        # Created in date order, program order within a day, so the running
        # sort order the importer assigns is already the schedule's numbering.
        created = await _create_classes_auto_routed(
            show_id=show.id,
            items=items,
            breed_association_id=show.breed_association_id,
            class_date=day,
            db=db,
        )
        made_classes.extend(created)
        for cls, made in zip(reviewed, created):
            made.entry_fee_cents = cls.entry_fee_cents
            made.entered_by_qualification = cls.entered_by_qualification
            if show.class_numbers_as_printed:
                # Verbatim, blank included: a Grand & Reserve class the bill
                # printed no number for has none here either.
                made.class_number = (cls.class_number or "").strip()
            for aid in dict.fromkeys(cls.club_association_ids):
                db.add(ClassSanctioning(class_id=made.id, association_id=aid))
    # Otherwise 1..N down the schedule, which `made_classes` already is, with
    # the qualifying classes left unnumbered -- set above, after the create.
    number_in_order(made_classes, as_printed=show.class_numbers_as_printed)

    # The riders' ages the bill states for its divisions (migration 212), put
    # on the divisions the classes just made -- matched as the importer
    # matched them, so a legend's "Jr" finds the "Jr." the classes filed under.
    if body.divisions:
        made_divisions = (
            await db.execute(select(Division).where(Division.show_id == show.id))
        ).scalars().all()
        by_key = {division_key(d.name): d for d in made_divisions}
        for stated in body.divisions:
            division = by_key.get(division_key(stated.name))
            if division is not None and division.age_min is None and division.age_max is None:
                division.age_min, division.age_max = stated.age_min, stated.age_max

    # The company's Show Rules (migration 225), on whichever of the bill's
    # divisions and events share a name with its own lists -- and its Horses &
    # Riders answers. The bill's lists are the show's; nothing is added to them.
    await db.flush()
    await adopt_company_rules(
        db,
        show,
        division_ids=(await db.execute(select(Division.id).where(Division.show_id == show.id))).scalars().all(),
        discipline_ids=(await db.execute(select(Discipline.id).where(Discipline.show_id == show.id))).scalars().all(),
        rules_too=True,
    )

    # --- Fees ---
    fee_rows: list[ShowFee] = []
    # The periods' stall prices and passes first, as the Lodging step saves
    # them: fees list in this order at sign-up and on the bill.
    stalls_priced = any(p.stalls or p.early_move_in_pass for p in body.stall_periods)
    codes = fee_codes(((f.label, f.unit) for f in body.fees), stalls_priced=stalls_priced)
    stall_rows = _stall_lines(show.id, body.stall_periods, period_ids, taken=set(codes))
    fee_rows.extend(stall_rows)
    for order, (fee, code) in enumerate(zip(body.fees, codes), start=len(stall_rows) + 1):
        fee_rows.append(
            ShowFee(
                show_id=show.id,
                code=code,
                label=fee.label.strip(),
                amount_cents=fee.amount_cents,
                unit=fee.unit,
                notes=(fee.notes or "").strip() or None,
                sort_order=order,
                early_amount_cents=fee.early_amount_cents,
                early_deadline=fee.early_deadline,
                min_quantity=fee.min_quantity,
            )
        )
    db.add_all(fee_rows)
    await db.flush()

    # Read after the flush above: a class's id is assigned when it is written.
    class_ids = [UUID(int=0)] * len(body.classes)
    class_by_index: dict[int, Any] = {}
    for made, i in zip(made_classes, payload_order):
        class_ids[i] = made.id
        class_by_index[i] = made

    # --- Futurities and side pots, as their own create routes make them ---
    for fut in body.futurities:
        futurity = Futurity(
            show_id=show.id,
            name=fut.name.strip(),
            description=fut.description,
            entry_deadline=fut.entry_deadline,
            late_fee_cents=fut.late_fee_cents,
            office_fee_member_cents=fut.office_fee_member_cents,
            office_fee_nonmember_cents=fut.office_fee_nonmember_cents,
            entry_instructions=fut.entry_instructions,
            award_notice=fut.award_notice,
            rules_notice=fut.rules_notice,
            refund_policy=fut.refund_policy,
        )
        db.add(futurity)
        await db.flush()
        for i in dict.fromkeys(fut.class_indexes):
            db.add(FuturityClass(futurity_id=futurity.id, class_id=class_ids[i]))
        for tier in fut.fee_tiers:
            db.add(
                FuturityFeeTier(
                    futurity_id=futurity.id,
                    name=tier.name,
                    amount_cents=tier.amount_cents,
                    sort_order=tier.sort_order,
                )
            )
    for p in body.side_pots:
        timed = p.scoring_method == "fastest_time"
        pot = SidePot(
            show_id=show.id,
            name=p.name.strip(),
            description=p.description,
            entry_fee_cents=p.entry_fee_cents,
            payback_percent=p.payback_percent,
            payout_schedule=dict(DEFAULT_SIDE_POT_PAYOUT_SCHEDULE),
            scoring_method=p.scoring_method,
            added_money_cents=p.added_money_cents,
            d_count=p.d_count if timed else 1,
            d_split_ms=p.d_split_ms,
            d_percents=default_d_percents(p.d_count if timed else 1),
        )
        if timed:
            # A pot paid on time reads its classes' times, and its own create
            # route refuses a class that is not timed (migration 205). The bill
            # says these are where the times come from, so they are timed.
            for i in p.class_indexes:
                made = class_by_index.get(i)
                if made is not None and made.score_type != "time":
                    made.score_type = "time"
        db.add(pot)
        await db.flush()
        for i in dict.fromkeys(p.class_indexes):
            db.add(SidePotClass(side_pot_id=pot.id, class_id=class_ids[i]))

    # --- The bill itself, on file. `showbill_source` stays 'generated':
    # switching the Show Bill button to the upload is its own deliberate press
    # in setup Step 9, exactly as it is for a bill uploaded there. ---
    if body.attach_showbill:
        file_data = (
            await db.execute(select(ShowBillImport.file_data).where(ShowBillImport.id == import_id))
        ).scalar_one()
        db.add(
            ShowDocument(
                show_id=show.id,
                document_type="SHOWBILL",
                original_filename=imp.original_filename,
                file_data=file_data,
                mime_type=imp.mime_type,
                file_size=imp.file_size,
                uploaded_by_user_id=user_id,
            )
        )

    await db.execute(
        update(ShowBillImport)
        .where(ShowBillImport.id == import_id)
        .values(
            show_id=show.id,
            accepted=body.model_dump(mode="json"),
            applied_at=datetime.now(timezone.utc),
        )
    )
    await db.commit()
    return show.id


async def resolve_read(db: AsyncSession, extracted: dict[str, Any]) -> dict[str, Any]:
    """`prepare_draft` against what the app holds now, with each class matched
    to every breed association's list of codes (`catalog_matches`)."""
    associations = (
        await db.execute(select(Association).where(Association.is_active.is_(True)))
    ).scalars().all()
    judges = (await db.execute(select(Judge).where(Judge.is_active.is_(True)))).scalars().all()
    venues = (await db.execute(select(Venue))).scalars().all()
    resolved = prepare_draft(
        extracted,
        associations=associations,
        judges=judges,
        venues=venues,
    )
    resolved["class_codes"] = await catalog_matches(
        db, extracted, [a for a in associations if a.association_type == "breed"]
    )
    return resolved


async def catalog_matches(
    db: AsyncSession, extracted: dict[str, Any], breed_associations: list[Any]
) -> dict[str, list[Optional[dict[str, Any]]]]:
    """For each breed association whose list gives codes, the row each class
    on the bill is, in the bill's order: `{"code", "name", "division"}`, or
    None where nothing matched (`class_catalog_match`). Every such list, not
    only the one the bill names, because the confirm page may change the breed
    association the show runs under (2026-12-23, "match codes, keep the bill").
    """
    import class_catalog_match
    import standard_classes

    classes = extracted.get("classes") or []
    if not classes:
        return {}
    out: dict[str, list[Optional[dict[str, Any]]]] = {}
    for association in breed_associations:
        rows = await standard_classes.list_classes(db, association.id)
        if not any(row.code for row in rows):
            continue
        out[str(association.id)] = [
            {"code": row.code, "name": row.name, "division": row.division} if row else None
            for row in class_catalog_match.match_codes(classes, rows)
        ]
    return out


def settled_class_codes(
    extracted: dict[str, Any],
    resolved: dict[str, Any],
    breed_association_id: Optional[UUID],
    chosen: Optional[list[Optional[str]]],
    listed: set[str],
) -> Optional[list[Optional[str]]]:
    """The code each class on the bill is created with, in the bill's order.

    The office's choice from the confirm page where it sent one (`chosen`, None
    for no code); otherwise the code the bill printed, then the match on the
    breed association's list. An Open show keeps no code (`apply_import`). A
    code the office chose must be on the list, or be the one the bill printed:
    the confirm page offers nothing else, and a typed code would go out on the
    association's results unchecked.
    """
    classes = extracted.get("classes") or []
    if breed_association_id is None:
        return None
    matches = (resolved.get("class_codes") or {}).get(str(breed_association_id)) or []
    out: list[Optional[str]] = []
    for i, cls in enumerate(classes):
        printed = (cls.get("association_class_code") or "").strip() or None
        if chosen is not None and i < len(chosen):
            code = (chosen[i] or "").strip() or None
            if code and code != printed and code.upper() not in listed:
                raise HTTPException(
                    400,
                    f"{code} is not a code on the list this show runs under. Pick one from the list, "
                    "or leave the class without a code.",
                )
            out.append(code)
            continue
        match = matches[i] if i < len(matches) else None
        out.append(printed or (match or {}).get("code"))
    return out


def drafted_notes(extracted: dict[str, Any]) -> dict[str, Optional[str]]:
    """The show notes and office notes the confirm page starts from: what the
    bill tells exhibitors, and what it tells the show office, that no field
    holds."""
    from showbill_draft import office_notes_text, public_notes_text

    return {
        "public_notes": public_notes_text(extracted),
        "office_notes": office_notes_text(extracted),
    }


def start_problems(start: Any, extracted: dict[str, Any], user_role: str) -> list[str]:
    """What the confirm page must settle before Create: who every judge the
    bill names is, and -- for somebody who may add a venue -- which venue."""
    problems = []
    judges = extracted.get("judges") or []
    if len(start.judges) != len(judges):
        problems.append(
            f"The bill names {len(judges)} judge{'s' if len(judges) != 1 else ''}: pick each one from the "
            "directory, add them, or leave them off."
        )
    show = extracted.get("show") or {}
    if show.get("venue_name") and start.venue is None and user_role in ("ADMIN", "SHOW_MANAGER"):
        problems.append(f"Pick the venue, {show['venue_name']}, from the directory, or add it.")
    if start.venue is not None and start.venue.new is not None and user_role not in ("ADMIN", "SHOW_MANAGER"):
        problems.append("Only a show manager or an admin can add a venue. Pick one from the directory, or leave it blank.")
    picked = [c.judge_id for c in start.judges if c.judge_id is not None]
    if len(picked) != len(set(picked)):
        problems.append("The same judge is picked twice.")
    return problems


async def create_show_from_read(
    import_id: UUID,
    start: Any,
    *,
    user_id: UUID,
    user_role: str,
    db: AsyncSession,
) -> UUID:
    """Create the DRAFT show from a read and what a person settled on the
    confirm page (`ShowBillImportStart`), filled in as far as the bill allows."""
    from showbill_draft import draft_from_read

    row = (
        await db.execute(
            select(
                ShowBillImport.created_by_user_id,
                ShowBillImport.status,
                ShowBillImport.show_id,
                ShowBillImport.company_id,
                ShowBillImport.extracted,
            ).where(ShowBillImport.id == import_id)
        )
    ).one_or_none()
    if row is None or (user_role != "ADMIN" and row.created_by_user_id != user_id):
        raise HTTPException(404, "Show bill import not found")
    if row.show_id is not None:
        raise HTTPException(
            409,
            {"msg": "A show has already been created from this show bill.", "show_id": str(row.show_id)},
        )
    if row.status != STATUS_SUCCEEDED or not row.extracted:
        raise HTTPException(409, "This show bill has not been read successfully, so there is nothing to create.")

    _reject(start_problems(start, row.extracted, user_role))
    resolved = await resolve_read(db, row.extracted)
    listed: set[str] = set()
    if start.breed_association_id is not None and start.class_codes is not None:
        import standard_classes

        listed = {
            r.code.strip().upper()
            for r in await standard_classes.list_classes(db, start.breed_association_id)
            if r.code
        }
    class_codes = settled_class_codes(
        row.extracted, resolved, start.breed_association_id, start.class_codes, listed
    )
    draft = draft_from_read(
        row.extracted,
        resolved,
        name=start.name,
        breed_association_id=start.breed_association_id,
        start_date=start.start_date,
        end_date=start.end_date,
        judge_choices=[c.model_dump(exclude_none=True) for c in start.judges],
        venue_choice=start.venue.model_dump(exclude_none=True) if start.venue else None,
        class_codes=class_codes,
    )
    payload = ShowBillImportApply.model_validate(
        draft.payload(
            attach_showbill=start.attach_showbill,
            public_notes=start.public_notes,
            office_notes=start.office_notes,
        )
    )
    # The company the confirm page says, else the one the bill was uploaded for.
    payload.show.company_id = start.company_id or row.company_id
    return await apply_import(import_id, payload, user_id=user_id, user_role=user_role, db=db)


# --- The background read -------------------------------------------------------

# Strong references to running reads. `asyncio.create_task` holds only a weak
# one, and a read garbage-collected mid-flight would leave its row pending
# until the timeout called it failed.
_running: set[asyncio.Task] = set()


def start_read(import_id: UUID) -> None:
    """Read the bill after the request that uploaded it has returned."""
    task = asyncio.create_task(_read(import_id))
    _running.add(task)
    task.add_done_callback(_running.discard)


async def _read(import_id: UUID) -> None:
    from database import AsyncSessionLocal
    from extraction.showbill import SupportingDocument, extract_showbill

    values: dict[str, Any]
    try:
        async with AsyncSessionLocal() as db:
            file = (
                await db.execute(
                    select(
                        ShowBillImport.file_data,
                        ShowBillImport.mime_type,
                        ShowBillImport.original_filename,
                    ).where(ShowBillImport.id == import_id)
                )
            ).one_or_none()
            if file is None:
                # Cancelled before the read began (`DELETE /show-bill-imports/{id}`).
                return
            supporting = [
                SupportingDocument(content=d.file_data, mime_type=d.mime_type, filename=d.original_filename)
                for d in (
                    await db.execute(
                        select(
                            ShowBillImportDocument.file_data,
                            ShowBillImportDocument.mime_type,
                            ShowBillImportDocument.original_filename,
                        )
                        .where(ShowBillImportDocument.import_id == import_id)
                        .order_by(ShowBillImportDocument.position)
                    )
                ).all()
            ]
        result = await extract_showbill(
            file.file_data, file.mime_type, file.original_filename, supporting=supporting
        )
        values = {
            "status": result.status,
            "error_message": result.error_message,
            "extracted": result.fields or None,
            "model": result.model,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
        }
    except Exception:  # noqa: BLE001 - the row must never be left pending
        logger.exception("showbill import %s: read failed", import_id)
        values = {
            "status": STATUS_FAILED,
            "error_message": "Could not read the show bill. Try again, or set the show up by hand.",
        }

    # A read cancelled while it ran updates no row: the upload is gone, and so
    # is anything there was to say about it.
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(
                update(ShowBillImport)
                .where(ShowBillImport.id == import_id)
                .values(completed_at=datetime.now(timezone.utc), **values)
            )
            await db.commit()
    except Exception:  # noqa: BLE001 - nothing left to report it to
        logger.exception("showbill import %s: could not record the read", import_id)
