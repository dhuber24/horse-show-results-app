"""High-point standings: posted placings turned into points (migration 147).

A show's leaderboard and a season circuit's are the same computation over a
different set of shows and a different chart, so both run through here.

The decisions, settled once so the two cannot disagree:

* **The chart is data.** `point_system_awards` says what a place earns in a
  class of a given size; the largest band at or below the class size applies,
  and a class smaller than the smallest band earns nothing. Nothing here knows
  any association's numbers.
* **Only posted classes count**, like every public results screen: a placing
  is not official until a human posts the class, and a leaderboard that moved
  on a half-typed card would move back.
* **Each judge's card counts on its own.** A three-judge class is three
  placings, which is how breed points are earned. This is not combining the
  cards into one result -- the app still does not decide who won the class.
* **Class size is the entries in the class**, withdrawn ones left out: the
  horses that could have been placed, which is what "a class of ten" means on
  an association chart.
* **A tie shares the place's points.** Two horses tied for second both earn
  second; nothing is split, because the chart gives no rule for splitting.
* **Only a placed card earns points** (`placings.is_placed`). A judge who
  disqualified an entry did not rank it, so it earns nothing from that card.
* **Standings are per division, per horse and rider, across every
  discipline** -- points from Amateur Halter and Amateur Western Pleasure add
  into one Amateur standing. Divisions are matched by name across a circuit's
  shows, since each show has its own division rows.
* **A class the office left out earns nothing** (`classes.high_point_eligible`,
  migration 167). Its placings stand and are posted like any other; they are
  simply not added in -- at the show, and in every circuit it counts toward.
* **Team classes have a standing of their own** (migration 192, `tally_team`).
  Every rider on a placed team earns that placing's points in one Team High
  Point standing, ranked by rider: the way WSCA's own Championship results
  list every rider against one placing's points, and the way gymkhana scoring
  (Gymkhana America) credits each team member. Same chart, read for the number
  of teams in the class. A rider on two teams in one class (a timed class
  allows it) keeps the better placing on each judge's card -- one class, one
  placing.
* **Whether a team class also counts toward the division standings is the
  show's call** (`shows.team_points_in_divisions`, migration 208). Off -- the
  default -- it adds nothing there. On, every rider on a placed team also earns
  the placing's full points in the team class's division, with the horse they
  rode (the team's own horse where they brought none), as though they had
  placed there alone; the better-placing rule holds there too. Each card
  carries its own show's answer, so a circuit adds each show up its own way.
* **What a class is worth is the same chart, read for that class**
  (`class_points`): the band for its size, one card per judge on the panel.
  The leaderboard and the High Point page print it beside each class, so the
  standings can be checked against what each class put up for grabs.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Iterable, Optional
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from models import Class, Discipline, Division, Entry, Exhibitor, Horse, Result, Show, ShowJudge
from division_names import division_label
from placings import is_placed
from teams import TEAM_SIZE_MIN, load_teammates

Chart = dict[int, dict[int, Decimal]]


def may_use_point_system(
    role: str,
    company_id: Optional[UUID],
    member_of: Iterable[UUID],
    show_id: Optional[UUID] = None,
) -> bool:
    """Whether a caller may see a points system in the library and choose it
    (migration 148).

    A GaitDesk admin may use every library system. Anybody else a system one of
    their own show companies owns -- one club's charts never appear in another
    club's pickers -- or a **GaitDesk standard** system, which no company owns:
    the associations' own charts (migration 151), which every show may score by.
    The public leaderboards still print whatever chart a show scores by; this
    is about who may pick one, not who may read it.

    **A show's own chart is not in the library at all** (migration 153), for an
    admin either. It has no company, so without this it would read as a
    standard system and turn up in every company's list; it is reached through
    its show, by whoever works that show, and nothing else may be scored by it.
    """
    if show_id is not None:
        return False
    if role == "ADMIN":
        return True
    return company_id is None or company_id in set(member_of)


def may_edit_point_system(
    role: str,
    company_id: Optional[UUID],
    member_of: Iterable[UUID],
    show_id: Optional[UUID] = None,
) -> bool:
    """Whether a caller may change or delete a library points system: its own
    company's people, or an admin. A standard system is every company's to use
    and only GaitDesk's to change -- a show that scores differently takes a copy
    of its own. A show's own chart is changed through its show, never here."""
    if show_id is not None:
        return False
    if role == "ADMIN":
        return True
    return company_id is not None and company_id in set(member_of)


def build_chart(awards: Iterable) -> Chart:
    """`{min_entries: {place: points}}` from award rows or dicts."""
    chart: Chart = {}
    for award in awards:
        get = award.get if isinstance(award, dict) else lambda k: getattr(award, k)
        chart.setdefault(int(get("min_entries")), {})[int(get("place"))] = Decimal(str(get("points")))
    return chart


def place_limits(minimums: Iterable[int]) -> dict[int, int]:
    """How many places each row of a chart may award, keyed on the row's first
    class size (migration 152).

    A row is a range of class sizes: it runs from its own size to one below the
    next row's, so rows starting at 3, 5 and 10 are 3-4, 5-9 and 10 or more. A
    bounded row may pay as many places as the **largest** class in its range --
    a 5-9 row can pay down to 9th, since a class of nine has a 9th place. The
    last row is open-ended and has only its first size to go by, so it may pay
    that many: "45 or more" pays at most 45.
    """
    ordered = sorted(set(minimums))
    return {
        size: (ordered[i + 1] - 1) if i + 1 < len(ordered) else size
        for i, size in enumerate(ordered)
    }


def range_label(minimum: int, limits: dict[int, int]) -> str:
    """"3-4" for a bounded row, "45 or more" for the last one."""
    later = sorted(size for size in limits if size > minimum)
    if not later:
        return f"{minimum} or more"
    top = later[0] - 1
    return str(minimum) if top == minimum else f"{minimum}-{top}"


def points_for(chart: Chart, place: Optional[int], class_size: int) -> Decimal:
    """What `place` earns in a class of `class_size` horses."""
    if place is None:
        return Decimal(0)
    bands = [minimum for minimum in chart if minimum <= class_size]
    if not bands:
        return Decimal(0)
    return chart[max(bands)].get(place, Decimal(0))


def class_points(chart: Chart, class_size: int) -> list[Decimal]:
    """What each place earns on one judge's card in a class of `class_size`,
    first place first -- the band `points_for` reads, as a list.

    No deeper than the class: a 5-9 row may pay down to 9th, but a class of six
    has no 7th place to earn it. Empty for a class smaller than every band.
    """
    bands = [minimum for minimum in chart if minimum <= class_size]
    if not bands:
        return []
    band = chart[max(bands)]
    deepest = min(max(band, default=0), class_size)
    return [band.get(place, Decimal(0)) for place in range(1, deepest + 1)]


def summarize_class(chart: Chart, class_size: int, cards: int, eligible: bool) -> dict:
    """How many points one class put up for grabs (migration 167's leaderboard
    table), from the same chart the standings are added up on.

    `points_by_place` and `first_place_points` are one judge's card;
    `points_available` is every card together, since each judge's card earns
    its own points. A class the office left out of high point puts nothing up,
    though its chart reading is still reported so the table can say what it
    would have been worth. A tie is not anticipated: two horses tied for second
    both earn second, which is the standings' rule, not this one's.
    """
    by_place = class_points(chart, class_size)
    per_card = sum(by_place, Decimal(0))
    cards = max(cards, 1)
    return {
        "entries": class_size,
        "cards": cards,
        "points_by_place": [float(points) for points in by_place],
        "first_place_points": float(by_place[0]) if by_place else 0.0,
        "places_paid": sum(1 for points in by_place if points > 0),
        "points_per_card": float(per_card),
        "points_available": float(per_card * cards) if eligible else 0.0,
    }


@dataclass(frozen=True)
class Card:
    """One judge's placing of one entry in a posted class."""

    show_id: UUID
    class_id: UUID
    division_name: str
    division_sort: int
    exhibitor_id: UUID
    exhibitor_name: str
    horse_id: Optional[UUID]
    horse_name: Optional[str]
    place: Optional[int]
    outcome: str
    class_size: int
    # Whose card (`results.judge_id`), so a rider on two teams in one class
    # keeps one placing per card -- None is the unattributed card.
    judge_id: Optional[UUID] = None
    # A team class's card (migration 192): it earns Team High Point, not the
    # division standings, and every rider on the team earns it.
    team_class: bool = False
    # The rest of the team, as `(exhibitor_id, name)` -- the entrant is the
    # card's own exhibitor.
    teammates: tuple = ()
    # The entry the card is for -- a team seat may ride for a club of its own
    # (`club_points.ClubContext.seat`).
    entry_id: Optional[UUID] = None
    # The horse each teammate rode, as `(horse_id, horse_name)` in `teammates`'
    # order -- `(None, None)` for the team's own horse, the card's.
    teammate_horses: tuple = ()
    # Whether this team class's show also counts it toward the division
    # standings (`shows.team_points_in_divisions`, migration 208).
    team_in_divisions: bool = False
    # The division with its riders' ages, for the standings' heading
    # (migration 212). Empty where the caller built the card without one.
    division_label: str = ""


@dataclass
class _Pair:
    exhibitor_id: UUID
    exhibitor_name: str
    horse_id: Optional[UUID]
    horse_name: Optional[str]
    points: Decimal = Decimal(0)
    class_ids: set = field(default_factory=set)
    show_ids: set = field(default_factory=set)


def _division_key(name: str) -> str:
    return " ".join((name or "").split()).lower()


def rank(points: list[Decimal]) -> list[int]:
    """Competition ranks for points already sorted high to low: 10, 8, 8, 5
    ranks 1, 2, 2, 4."""
    ranks: list[int] = []
    for index, value in enumerate(points):
        ranks.append(ranks[-1] if index and value == points[index - 1] else index + 1)
    return ranks


def _team_riders(card: Card) -> list[tuple]:
    """Everybody on a team card, as `(exhibitor_id, name, horse_id, horse_name)`:
    the entrant on the entry's horse, then each teammate on the horse they
    brought, or the team's own where they brought none."""
    riders = [(card.exhibitor_id, card.exhibitor_name, card.horse_id, card.horse_name)]
    horses = card.teammate_horses or ((None, None),) * len(card.teammates)
    for (rider_id, rider_name), (horse_id, horse_name) in zip(card.teammates, horses):
        if horse_id is None:
            horse_id, horse_name = card.horse_id, card.horse_name
        riders.append((rider_id, rider_name, horse_id, horse_name))
    return riders


def tally(cards: Iterable[Card], chart: Chart) -> list[dict]:
    """Standings per division, each ranked by points, highest first, in the
    show's own division order. A division's classes count together whatever
    discipline they run in.

    A team class counts here only where its show says so
    (`Card.team_in_divisions`, migration 208): then every rider on the team
    earns the placing, with the horse they rode, keeping the better placing
    where they rode on two teams in one class -- one class, one placing per
    card, as in `tally_team`.
    """
    divisions: dict[str, dict] = {}
    # (rider, class, judge) -> (points, card, horse_id, horse_name, name)
    team_best: dict[tuple, tuple] = {}

    def add(card: Card, earned: Decimal, rider_id, rider_name, horse_id, horse_name) -> None:
        division = divisions.setdefault(
            _division_key(card.division_name),
            {
                "name": card.division_name,
                "label": card.division_label or card.division_name,
                "sort": card.division_sort,
                "pairs": {},
            },
        )
        division["sort"] = min(division["sort"], card.division_sort)
        pair = division["pairs"].setdefault(
            (rider_id, horse_id),
            _Pair(rider_id, rider_name, horse_id, horse_name),
        )
        pair.points += earned
        pair.class_ids.add(card.class_id)
        pair.show_ids.add(card.show_id)

    for card in cards:
        # Team classes earn Team High Point (`tally_team`), and count here too
        # only where the show says so.
        if (card.team_class and not card.team_in_divisions) or not is_placed(card):
            continue
        earned = points_for(chart, card.place, card.class_size)
        if earned <= 0:
            continue
        if not card.team_class:
            add(card, earned, card.exhibitor_id, card.exhibitor_name, card.horse_id, card.horse_name)
            continue
        for rider_id, rider_name, horse_id, horse_name in _team_riders(card):
            key = (rider_id, card.class_id, card.judge_id)
            held = team_best.get(key)
            if held is None or earned > held[0]:
                team_best[key] = (earned, card, horse_id, horse_name, rider_name)

    for (rider_id, _class_id, _judge_id), (earned, card, horse_id, horse_name, rider_name) in team_best.items():
        add(card, earned, rider_id, rider_name, horse_id, horse_name)

    return [
        {
            "name": division["name"],
            # With the riders' ages, for the heading (migration 212).
            "label": division["label"],
            "standings": _ranked(division["pairs"].values()),
        }
        for division in sorted(divisions.values(), key=lambda d: (d["sort"], d["name"].lower()))
    ]


def _ranked(pairs: Iterable["_Pair"]) -> list[dict]:
    """A standings table: highest points first, ties ranked alike."""
    ordered = sorted(
        pairs,
        key=lambda p: (-p.points, p.exhibitor_name.lower(), (p.horse_name or "").lower()),
    )
    ranks = rank([p.points for p in ordered])
    return [
        {
            "rank": r,
            "exhibitor_id": str(p.exhibitor_id),
            "exhibitor_name": p.exhibitor_name,
            "horse_id": str(p.horse_id) if p.horse_id else None,
            "horse_name": p.horse_name,
            "points": float(p.points),
            "class_count": len(p.class_ids),
            "show_count": len(p.show_ids),
        }
        for r, p in zip(ranks, ordered)
    ]


# What the Team High Point table is called wherever it is shown.
TEAM_STANDINGS_NAME = "Team High Point"


def tally_team(cards: Iterable[Card], chart: Chart) -> Optional[dict]:
    """The Team High Point standing, or None until a team class earns a point.

    Every rider on a placed team -- whoever entered it and each teammate --
    earns the placing's points, ranked by rider alone: a tandem team rides one
    horse between two riders, and a rider's points from a tandem and a rescue
    race add up whoever they rode with. A rider on two teams in one class keeps
    the better placing on each judge's card.
    """
    best: dict[tuple, tuple[Decimal, UUID]] = {}
    names: dict[UUID, str] = {}
    for card in cards:
        if not card.team_class or not is_placed(card):
            continue
        earned = points_for(chart, card.place, card.class_size)
        if earned <= 0:
            continue
        for rider_id, rider_name in ((card.exhibitor_id, card.exhibitor_name), *card.teammates):
            names.setdefault(rider_id, rider_name)
            key = (rider_id, card.class_id, card.judge_id)
            held = best.get(key)
            if held is None or earned > held[0]:
                best[key] = (earned, card.show_id)
    if not best:
        return None
    riders: dict[UUID, _Pair] = {}
    for (rider_id, class_id, _judge_id), (earned, show_id) in best.items():
        rider = riders.setdefault(rider_id, _Pair(rider_id, names[rider_id], None, None))
        rider.points += earned
        rider.class_ids.add(class_id)
        rider.show_ids.add(show_id)
    return {"name": TEAM_STANDINGS_NAME, "standings": _ranked(riders.values())}


# A division with no sort order sorts after every one that has one.
_UNSORTED = 10**6


def _shown(entry_class_id):
    """The entries a class's size counts: the horses shown. Neither a scratch
    nor a no-show at the gate (migration 162) went into the ring."""
    return (
        (Entry.class_id == entry_class_id)
        & (Entry.status != "WITHDRAWN")
        & Entry.gate_no_show.is_(False)
    )


async def load_cards(db: AsyncSession, show_ids: list[UUID]) -> tuple[list[Card], int]:
    """Every placed-or-not card in the shows' posted classes that count toward
    high point, and how many posted classes there were -- counted or not, since
    the results pages list every one of them."""
    if not show_ids:
        return [], 0

    posted = (
        Class.show_id.in_(show_ids),
        Class.status != "DRAFT",
        Class.results_published_at.isnot(None),
    )

    size_rows = await db.execute(
        select(Class.id, func.count(Entry.id))
        .outerjoin(Entry, _shown(Class.id))
        .where(*posted)
        .group_by(Class.id)
    )
    sizes = {class_id: count for class_id, count in size_rows.all()}

    rows = await db.execute(
        select(
            Class.show_id,
            Class.id,
            Division.name,
            Division.sort_order,
            Entry.exhibitor_id,
            Exhibitor.full_name,
            Entry.horse_id,
            Horse.name,
            Result.place,
            Result.outcome,
            Result.judge_id,
            Entry.id,
            Class.team_size,
            Show.team_points_in_divisions,
            Division.age_min,
            Division.age_max,
        )
        .join(Show, Show.id == Class.show_id)
        .join(Result, Result.class_id == Class.id)
        .join(Entry, Entry.id == Result.entry_id)
        .join(Exhibitor, Exhibitor.id == Entry.exhibitor_id)
        .join(Division, Division.id == Class.division_id)
        .outerjoin(Horse, Horse.id == Entry.horse_id)
        # A class the office left out of high point (migration 167) is posted
        # and on every results page; it adds nothing here.
        .where(*posted, Class.high_point_eligible.is_(True), Entry.status != "WITHDRAWN")
    )
    rows = rows.all()
    # The rest of each team, in a team class (migration 192).
    teams = await load_teammates(
        db, (row[11] for row in rows if (row[12] or 0) >= TEAM_SIZE_MIN)
    )
    cards = [
        Card(
            show_id=show_id,
            class_id=class_id,
            division_name=division_name,
            division_sort=_UNSORTED if division_sort is None else division_sort,
            exhibitor_id=exhibitor_id,
            exhibitor_name=exhibitor_name or "",
            horse_id=horse_id,
            horse_name=horse_name,
            place=place,
            outcome=outcome or "placed",
            class_size=sizes.get(class_id, 0),
            judge_id=judge_id,
            team_class=(team_size or 0) >= TEAM_SIZE_MIN,
            teammates=tuple((t.exhibitor_id, t.name) for t in teams.get(entry_id, [])),
            entry_id=entry_id,
            teammate_horses=tuple((t.horse_id, t.horse_name) for t in teams.get(entry_id, [])),
            team_in_divisions=bool(team_in_divisions),
            division_label=division_label(division_name, age_min, age_max),
        )
        for (
            show_id, class_id, division_name, division_sort, exhibitor_id,
            exhibitor_name, horse_id, horse_name, place, outcome, judge_id,
            entry_id, team_size, team_in_divisions, age_min, age_max,
        ) in rows
    ]
    return cards, len(sizes)


# The points fields a class row carries, all None where the show has no chart:
# there is nothing to read a class's worth off, and 0 would claim there were.
_NO_POINTS = {
    "points_by_place": None,
    "first_place_points": None,
    "places_paid": None,
    "points_per_card": None,
    "points_available": None,
}


async def load_class_summaries(
    db: AsyncSession,
    show_id: UUID,
    chart: Optional[Chart],
    posted_only: bool,
) -> list[dict]:
    """One show's classes, in schedule order, each with its entries and -- where
    the show has a chart -- what it puts up for grabs (`summarize_class`).

    `posted_only` is the public leaderboard's view: the classes whose placings
    are official, the same ones the standings add up. The show office's High
    Point page reads every class, so which ones count can be settled before the
    show starts and the points read off as entries come in.

    Entries are the horses shown, the standings' own class size (`_shown`).
    Cards are the judges on the panel -- the scribe screens deal every class
    one card per show judge -- or the cards actually filed where there are
    more, an unattributed card beside the panel's.
    """
    conditions = [Class.show_id == show_id]
    if posted_only:
        conditions += [Class.status != "DRAFT", Class.results_published_at.isnot(None)]

    size = (
        select(func.count(Entry.id))
        .where(_shown(Class.id))
        .correlate(Class)
        .scalar_subquery()
    )
    rows = await db.execute(
        select(
            Class.id,
            Class.class_number,
            Class.class_name,
            Class.class_date,
            Class.status,
            Class.results_published_at,
            Class.high_point_eligible,
            Division.name,
            Discipline.name,
            size.label("size"),
            Class.team_size,
            Division.age_min,
            Division.age_max,
        )
        .outerjoin(Division, Division.id == Class.division_id)
        .outerjoin(Discipline, Discipline.id == Class.discipline_id)
        .where(*conditions)
        .order_by(Class.class_date, Class.sort_order.nullslast(), Class.class_number)
    )

    panel = (
        await db.execute(
            select(func.count(ShowJudge.id)).where(ShowJudge.show_id == show_id)
        )
    ).scalar_one()
    # Distinct (class, judge) pairs, a NULL judge counting once: one per card.
    filed: dict[UUID, int] = {}
    pairs = await db.execute(
        select(Result.class_id, Result.judge_id)
        .join(Class, Class.id == Result.class_id)
        .where(Class.show_id == show_id)
        .distinct()
    )
    for class_id, _judge_id in pairs.all():
        filed[class_id] = filed.get(class_id, 0) + 1

    # Whether this show's team classes also count toward their division
    # (migration 208), so each team class row can say where its points go.
    team_in_divisions = bool(
        (
            await db.execute(select(Show.team_points_in_divisions).where(Show.id == show_id))
        ).scalar_one_or_none()
    )

    out = []
    for (
        class_id, class_number, class_name, class_date, status,
        published_at, eligible, division_name, discipline_name, class_size, team_size,
        age_min, age_max,
    ) in rows.all():
        cards = max(panel, filed.get(class_id, 0), 1)
        row = {
            "class_id": str(class_id),
            "class_number": class_number,
            "class_name": class_name,
            "class_date": class_date,
            "division_name": division_name,
            "division_label": division_label(division_name, age_min, age_max) if division_name else None,
            # The office picks classes to count by division, discipline or both.
            "discipline_name": discipline_name,
            "posted": published_at is not None and status != "DRAFT",
            "eligible": bool(eligible),
            # A team class earns Team High Point (migration 192); its entries
            # are teams. It counts toward its division too only where the show
            # says so (migration 208).
            "team": (team_size or 0) >= TEAM_SIZE_MIN,
            "team_in_division": team_in_divisions and (team_size or 0) >= TEAM_SIZE_MIN,
            "entries": class_size or 0,
            "cards": cards,
        }
        row.update(
            summarize_class(chart, class_size or 0, cards, bool(eligible))
            if chart is not None
            else _NO_POINTS
        )
        out.append(row)
    return out
