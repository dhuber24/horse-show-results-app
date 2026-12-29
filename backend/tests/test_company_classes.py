"""An organization's class list (migration 248): what an association's list
offers it, the division and event a new class brings, what a rename carries to,
and what lands on a new show."""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest

import routers.company_show_rules as show_rules
from company_classes import (
    Catalog,
    OrganizationLists,
    beside_their_event,
    offered_classes,
    places_for,
    rename_built_classes,
    show_class_items,
)
from models import CompanyDiscipline, CompanyDivision
from routers.classes import day_move_conflicts
from routers.company_show_rules import ClassItemIn, ListDisciplineIn, ListDivisionIn, ListsIn


def named(name, **more):
    return SimpleNamespace(id=uuid4(), name=name, **more)


def listed(code, division, name):
    return SimpleNamespace(id=uuid4(), code=code, division=division, name=name, notes=None, sort_order=0)


APHA_ID = uuid4()
APHA = Catalog("APHA", APHA_ID, [
    listed("AT1", "Amateur", "A Trail All Ages"),
    listed("AT6", "Amateur", "A Masters Trail 50 & Over"),
    listed("AR6", "Amateur", "A Masters Reining 50 & Over"),
    listed("ASH", "Amateur", "A Showmanship All Ages"),
    listed("YC1", "Youth", "Y Ranch Horse Conformation"),
    listed("YT1", "Youth", "Y Trail 18 & Under"),
    listed("YT2", "Youth", "Y Trail 13 & Under"),
    listed("YR1", "Youth", "Y Reining 18 & Under"),
    listed("YR2", "Youth", "Y Reining 13 & Under"),
    listed("TRL1", "Open", "Trail All Ages"),
    listed("TRL2", "Open", "Jr Trail"),
    listed("TRL3", "Open", "Sr Trail"),
    listed("AWT4", "Amateur Walk-Trot", "Trail All Ages"),
    listed("WT04", "Youth Walk-Trot", "Y Walk-Trot Trail 5-10"),
    listed("WT14", "Youth Walk-Trot", "Y Walk-Trot Trail 11-18"),
    listed("WT01", "Youth Walk-Trot", "Y Walk-Trot Showmanship 5-10"),
    listed("WT11", "Youth Walk-Trot", "Y Walk-Trot Showmanship 11-18"),
    listed("CAL1", "Calas & Colas (Mexico Only)", "Calas All Ages"),
])


def offer(divisions, events):
    """Each class's name, division and event, and which of the two the
    organization would be given with it."""
    divisions, events = [named(n) for n in divisions], [named(n) for n in events]
    names = {r.id: r.name for r in [*divisions, *events]}
    out = {}
    for c in offered_classes(APHA, divisions, events):
        assert names.get(c.division_id, c.division.name).lower() == c.division.name.lower()
        out[c.code] = (c.name, c.division.name, c.event, c.division_id is None, c.discipline_id is None)
    return out


def test_every_class_is_offered_with_the_division_and_event_it_would_bring():
    offered = offer(["Open"], ["Trail"])
    assert offered["TRL1"] == ("Open Trail All Ages", "Open", "Trail", False, False)
    assert offered["AT1"] == ("A Trail All Ages", "Amateur", "Trail", True, False)
    assert offered["YR2"] == ("Y Reining 13 & Under", "Youth 13 & Under", "Reining", True, True)
    # A heading that is no division has nowhere to go.
    assert "CAL1" not in offered and len(offered) == 17


def test_a_class_goes_to_the_age_split_it_is_for_or_to_the_division_run_whole():
    where = lambda held: {code: division for code, (_, division, *_) in offer(held, ["Trail"]).items()}  # noqa: E731
    split = where(["Youth 13 & Under", "Youth 18 & Under", "Amateur"])
    assert (split["YT1"], split["YT2"], split["YC1"]) == ("Youth 18 & Under", "Youth 13 & Under", "Youth 18 & Under")
    whole = where(["Youth", "Amateur"])
    assert {whole[code] for code in ("YT1", "YT2", "YC1")} == {"Youth"}
    # Masters stands beside its division, so it is not filed under Amateur.
    assert split["AT6"] == whole["AT6"] == "Amateur Masters"
    # One split on the list means the division is split: never Youth beside it.
    assert where(["Youth 13 & Under"])["YC1"] == "Youth 18 & Under"
    assert where([])["YC1"] == "Youth"


def test_a_name_the_list_prints_in_two_divisions_says_which():
    both = offer(["Open", "Amateur Walk-Trot"], ["trail"])
    assert both["TRL1"][0] == "Open Trail All Ages"
    assert both["AWT4"][0] == "Amateur Walk-Trot Trail All Ages"


NSBA = Catalog("NSBA", uuid4(), [
    listed(None, "Amateur", "Amateur Trail"),
    listed(None, "Amateur", "Amateur 50 & Over Trail"),
    listed(None, "Amateur", "Amateur Western Pleasure"),
    listed(None, "Amateur", "Amateur 50 & Over Western Pleasure"),
    listed(None, "Green Non Pro", "Green Non Pro Western Horsemanship"),
])


def test_ages_that_stand_beside_a_division_come_in_beside_it():
    divisions, events = [named("Amateur")], [named("Trail")]
    where = {c.name: c.division.name for c in offered_classes(NSBA, divisions, events)}
    assert where["Amateur Trail"] == "Amateur"
    assert where["Amateur 50 & Over Trail"] == "Amateur 50 & Over"


def test_a_new_class_goes_after_the_last_of_its_event():
    trail, reining, halter = uuid4(), uuid4(), uuid4()
    on = lambda name, event: SimpleNamespace(name=name, company_discipline_id=event)  # noqa: E731
    held = [on("Trail 1", trail), on("Trail 2", trail), on("Reining 1", reining)]
    new = [on("Trail 3", trail), on("Halter 1", halter), on("Trail 4", trail), on("Halter 2", halter)]
    assert [c.name for c in beside_their_event(held, new)] == [
        "Trail 1", "Trail 2", "Trail 3", "Trail 4", "Reining 1", "Halter 1", "Halter 2",
    ]


class Added:
    """The session, as far as adding rows and saving them goes."""
    def __init__(self):
        self.rows = []

    def add(self, row):
        self.rows.append(row)

    async def flush(self):
        pass

    commit = flush


def answers(value):
    async def answer(*_args, **_kwargs):
        return value
    return answer


def test_a_division_or_an_event_added_creates_no_class(monkeypatch):
    """The owner, 2026-12-28. For a day each came with its classes."""
    amateur, trail = named("Amateur"), named("Trail", default_score_type="pattern")
    apha = SimpleNamespace(id=APHA_ID, code="APHA")
    for name, value in {
        "_mine": None, "_page": {}, "company_lists": ([amateur], [trail]), "company_classes": [], "associations_of": [apha],
    }.items():
        monkeypatch.setattr(show_rules, name, answers(value))
    db = Added()
    body = ListsIn(
        divisions=[ListDivisionIn(id=amateur.id, name="Amateur"), ListDivisionIn(name="Open", association="APHA")],
        disciplines=[
            ListDisciplineIn(id=trail.id, name="Trail"),
            ListDisciplineIn(name="Reining", default_score_type="pattern"),
        ],
    )
    asyncio.run(show_rules.put_lists(uuid4(), body, "me", "SHOW_MANAGER", db))
    assert [(type(row), row.name, row.association_id) for row in db.rows] == [
        (CompanyDivision, "Open", APHA_ID),
        (CompanyDiscipline, "Reining", None),
    ]


# ── A class added brings its division and event ──────────────────────────────


def brought(codes, divisions=(), events=()):
    """Adds these APHA classes to an organization with these lists: where each
    went, and the rows its lists were given."""
    db = Added()
    lists = OrganizationLists(
        db, uuid4(),
        [named(n, sort_order=10) for n in divisions], [named(n, sort_order=10) for n in events],
    )
    ids = {row.id: row.code for row in APHA.rows if row.code in codes}
    places = places_for(APHA, set(ids), lists)
    where = {ids[i]: (division.name, event.name) for i, (division, event) in places.items()}
    return where, db.rows


def test_a_class_brings_the_division_and_event_the_organization_has_not_got():
    where, new = brought(["YR2"], ["Open"], ["Trail"])
    assert where == {"YR2": ("Youth 13 & Under", "Reining")}
    division, event = new
    assert (division.name, division.age_min, division.age_max) == ("Youth 13 & Under", None, 13)
    assert (event.name, event.default_score_type) == ("Reining", "pattern")
    assert division.association_id == event.association_id == APHA_ID
    assert division.sort_order == event.sort_order == 20 and division.company_id == event.company_id


def test_a_class_in_a_division_and_event_already_there_brings_nothing():
    assert brought(["TRL1", "TRL2"], ["open"], ["Trail"]) == (
        {"TRL1": ("open", "Trail"), "TRL2": ("open", "Trail")}, [],
    )
    where, new = brought(["YR2"], ["Youth"], ["Reining"])
    assert where == {"YR2": ("Youth", "Reining")} and new == []


def test_classes_added_together_never_bring_a_division_both_whole_and_split():
    # The one printing no ages is first on the list; it follows the split.
    where, new = brought(["YC1", "YT2"])
    assert where == {"YT2": ("Youth 13 & Under", "Trail"), "YC1": ("Youth 18 & Under", "Ranch Conformation")}
    assert sorted(r.name for r in new) == ["Ranch Conformation", "Trail", "Youth 13 & Under", "Youth 18 & Under"]
    assert brought(["YC1"])[0] == {"YC1": ("Youth", "Ranch Conformation")}


def org_class(name, division, event, association_id=None, code=None):
    return SimpleNamespace(
        id=uuid4(), name=name, company_division_id=division.id, company_discipline_id=event.id,
        association_id=association_id, association_class_code=code,
    )


def test_a_rename_carries_to_the_classes_named_after_it_and_no_other():
    open_, trail, reining = named("Open"), named("Trail"), named("Reining")
    built = org_class("Trail Open", open_, trail)
    own = org_class("Twilight Trail", open_, trail)
    blocked = org_class("Reining Open", open_, reining)
    clash = org_class("Reining Open All Ages", open_, reining)
    events = {trail.id: "Trail", reining.id: "Reining"}
    assert rename_built_classes(
        [built, own, blocked, clash], {open_.id: "Open"}, events, {open_.id: "Open All Ages"}, events
    ) == {built.id: "Trail Open All Ages"}


def test_a_class_whose_division_is_going_is_left_to_go_with_it():
    open_, trail = named("Open"), named("Trail")
    built = org_class("Trail Open", open_, trail)
    assert rename_built_classes([built], {open_.id: "Open"}, {trail.id: "Trail"}, {}, {trail.id: "Trails"}) == {}


def test_a_show_takes_a_code_only_under_that_association_and_while_it_is_listed():
    apha, aqha = uuid4(), uuid4()
    amateur, trail = named("Amateur"), named("Trail", default_score_type="pattern")
    current = org_class("A Trail All Ages", amateur, trail, apha, "AT1")
    retired = org_class("A Old Trail", amateur, trail, apha, "OLD1")
    own = org_class("Trail Amateur", amateur, trail)

    def codes(breed):
        items = show_class_items(
            [current, retired, own], {amateur.id: amateur}, {trail.id: trail}, breed, {(apha, "AT1")}
        )
        assert [(i["name"], i["bracket"], i["explicit_discipline"], i["explicit_score_type"]) for i in items] == [
            (c.name, "Amateur", "Trail", "pattern") for c in (current, retired, own)
        ]
        return [i["association_code"] for i in items]

    assert codes(apha) == ["AT1", None, None]
    assert codes(aqha) == [None, None, None]
    assert codes(None) == [None, None, None]


def test_a_class_sent_is_one_held_one_listed_or_one_built_whole():
    assert ClassItemIn(id=uuid4()).name is None
    assert ClassItemIn(name="  Trail   Open ", division_id=uuid4(), discipline_id=uuid4()).name == "Trail Open"
    # In a division and event of its own, new ones by name.
    own = ClassItemIn(name="Trail Small Fry", division_name=" Small  Fry ", discipline_id=uuid4())
    assert (own.division_name, own.division_id) == ("Small Fry", None)
    for bad in (
        {},
        {"name": "Trail Open"},
        {"name": "Trail Open", "division_id": uuid4()},
        {"name": "Trail Open", "division_name": "Open"},
        {"name": "Trail Open", "division_name": " ", "discipline_id": uuid4()},
        {"id": uuid4(), "name": "  "},
        {"id": uuid4(), "catalog_id": uuid4()},
    ):
        with pytest.raises(ValueError):
            ClassItemIn(**bad)


def test_a_name_says_whose_list_it_came_from_only_where_gaitdesk_offers_it():
    assert ListDivisionIn(name="Open", association="APHA").association == "APHA"
    assert ListDisciplineIn(name="Trail").association is None
    for model in (ListDivisionIn, ListDisciplineIn):
        with pytest.raises(ValueError):
            model(name="Open", association="WSCA")


def test_a_move_to_a_day_never_leaves_two_of_a_name_on_it():
    friday, saturday = date(2027, 5, 7), date(2027, 5, 8)
    on = lambda name, day: SimpleNamespace(class_name=name, class_date=day)  # noqa: E731
    assert day_move_conflicts([on("Trail Open", friday)], [on("Reining Open", saturday)], saturday) == []
    assert day_move_conflicts([on("Trail Open", friday)], [on("trail open ", saturday)], saturday) == ["Trail Open"]
    assert day_move_conflicts([on("Trail Open", friday), on("Trail Open", date(2027, 5, 9))], [], saturday) == [
        "Trail Open"
    ]
