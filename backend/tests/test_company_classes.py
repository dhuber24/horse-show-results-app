"""An organization's class list (migration 248): what an association's list
offers it, the division and event a new class brings, what a rename carries to,
and what lands on a new show."""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import routers.company_show_rules as show_rules
from association_names import NameWithAges
from company_classes import (
    Catalog,
    OrganizationLists,
    beside_their_event,
    offered_classes,
    places_for,
    rename_built_classes,
)
from models import CompanyClass, CompanyDiscipline, CompanyDivision
from routers.classes import day_move_conflicts
from routers.company_show_rules import ClassesIn, ClassItemIn, ListDisciplineIn, ListDivisionIn, ListsIn


def named(name, association_id=None, **more):
    return SimpleNamespace(id=uuid4(), name=name, association_id=association_id, **more)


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
    organization would be given with it. What it holds is APHA's."""
    divisions, events = [named(n, APHA_ID) for n in divisions], [named(n, APHA_ID) for n in events]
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


def test_a_class_has_its_code_in_any_division_it_goes_in():
    # The list says Youth, and an organization or a show that splits it says more.
    assert [APHA.code_of("Y Ranch Horse Conformation", d) for d in ("Youth", "Youth 18 & Under")] == ["YC1", "YC1"]
    # That class is for all of Youth, and in nobody else's division.
    assert [APHA.code_of("Y Ranch Horse Conformation", d) for d in ("Youth 13 & Under", "Amateur")] == [None, None]
    assert APHA.code_of("A Masters Reining 50 & Over", "Amateur Masters") == "AR6"
    # Typed in other words, it is the one that says the same.
    assert APHA.code_of("Amateur Showmanship", None) == "ASH"


NSBA = Catalog("NSBA", uuid4(), [
    listed(None, "Amateur", "Amateur Trail"),
    listed(None, "Amateur", "Amateur 50 & Over Trail"),
    listed(None, "Amateur", "Amateur Western Pleasure"),
    listed(None, "Amateur", "Amateur 50 & Over Western Pleasure"),
    listed(None, "Green Non Pro", "Green Non Pro Western Horsemanship"),
])


AQHA = Catalog("AQHA", uuid4(), [
    listed("238000", "Amateur", "TRAIL"),
    listed("238002", "Amateur", "TRAIL - Level 1"),
    listed("238003", "Amateur", "TRAIL - Level 2"),
    listed("238800", "Amateur", "SELECT TRAIL"),
    listed("234800", "Amateur", "SELECT REINING"),
    listed("438000", "Youth", "TRAIL"),
    listed("438700", "Youth", "TRAIL 13 AND UNDER"),
    listed("438800", "Youth", "TRAIL 14-18"),
    listed("434000", "Youth", "REINING"),
    listed("434700", "Youth", "REINING 13 AND UNDER"),
    listed("434800", "Youth", "REINING 14-18"),
])


def test_aqhas_classes_are_offered_in_the_divisions_their_names_say():
    divisions = [named("Amateur", AQHA.association_id), named("Youth", AQHA.association_id)]
    offered = {c.code: c for c in offered_classes(AQHA, divisions, [named("Trail")])}
    assert len(offered) == len(AQHA.rows)
    where = {code: (c.division.name, c.division_id is None) for code, c in offered.items()}
    assert where["238000"] == where["238003"] == ("Amateur", False)
    assert where["238002"] == ("Level 1 Amateur", True)
    assert where["238800"] == ("Select Amateur", True)
    # Youth on the list is the class for all of Youth, and not the ones split by age.
    assert (where["438000"], where["438700"]) == (("Youth", False), ("Youth 13 & Under", True))
    # Named as AQHA prints them, with the division where it prints one name twice.
    assert (offered["238000"].name, offered["438700"].name) == ("Amateur TRAIL", "TRAIL 13 AND UNDER")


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

    def add_all(self, rows):
        self.rows.extend(rows)

    async def execute(self, _query):
        """How the standard list scores an event typed: it has none of these."""
        return SimpleNamespace(all=list)

    async def flush(self):
        pass

    commit = flush


def answers(value):
    async def answer(*_args, **_kwargs):
        return value
    return answer


def puts_on_both(monkeypatch, divisions, disciplines):
    """An organization that puts on APHA and AQHA shows and has these on its lists."""
    picked = [SimpleNamespace(id=APHA_ID, code="APHA"), SimpleNamespace(id=AQHA.association_id, code="AQHA")]
    for name, value in {
        "_mine": None, "_page": {}, "company_lists": (divisions, disciplines), "company_classes": [],
        "associations_of": picked, "catalogs_of": [APHA, AQHA],
    }.items():
        monkeypatch.setattr(show_rules, name, answers(value))


def save_lists(monkeypatch, divisions, disciplines, body):
    """Saves that organization's lists; answers the rows added."""
    puts_on_both(monkeypatch, divisions, disciplines)
    db = Added()
    asyncio.run(show_rules.put_lists(uuid4(), body, "me", "SHOW_MANAGER", db))
    return db.rows


def test_a_division_or_an_event_added_creates_no_class(monkeypatch):
    """The owner, 2026-12-28. For a day each came with its classes."""
    amateur, trail = named("Amateur"), named("Trail", default_score_type="pattern")
    body = ListsIn(
        divisions=[ListDivisionIn(id=amateur.id, name="Amateur"), ListDivisionIn(name="Open", association="APHA")],
        disciplines=[
            ListDisciplineIn(id=trail.id, name="Trail"),
            ListDisciplineIn(name="Reining", default_score_type="pattern"),
        ],
    )
    assert [(type(row), row.name, row.association_id) for row in save_lists(monkeypatch, [amateur], [trail], body)] == [
        (CompanyDivision, "Open", APHA_ID),
        (CompanyDiscipline, "Reining", None),
    ]


def test_a_division_added_counts_ages_as_its_association_does(monkeypatch):
    """AQHA's Select Amateur comes counted on the show's own day. A division on the
    list already keeps what the organization chose on Entry Requirements."""
    youth = named("Youth", age_as_of="calendar_year", sort_order=10)
    body = ListsIn(divisions=[
        ListDivisionIn(id=youth.id, name="Youth", age_max=18, age_as_of="date"),
        ListDivisionIn(name="Select Amateur", age_min=50, age_as_of="show_day", association="AQHA"),
        ListDivisionIn(name="Small Fry", age_max=9, association="AQHA"),
    ])
    select, small_fry = save_lists(monkeypatch, [youth], [], body)
    assert (select.age_as_of, small_fry.age_as_of, youth.age_as_of) == ("show_day", None, "calendar_year")
    with pytest.raises(ValueError):
        ListDivisionIn(name="Select Amateur", age_as_of="birthday")


def test_a_name_is_on_a_list_once_for_each_association_and_once_as_its_own(monkeypatch):
    """The owner, 2026-12-29: "Amateur Division added by APHA and AQHA divisions
    should show two records in Divisions", and an Open show needs its own."""
    aqha = AQHA.association_id
    paint, quarter, typed = named("Amateur", APHA_ID), named("Open", aqha), named("Jr. Amateur")
    kept = lambda row, name: ListDivisionIn(id=row.id, name=name)  # noqa: E731

    def added(*divisions):
        held = [row for row in (paint, quarter, typed) if row.id in {d.id for d in divisions}]
        rows = save_lists(monkeypatch, held, [], ListsIn(divisions=divisions))
        return [(row.name, row.association_id) for row in rows]

    assert added(kept(paint, "Amateur"), ListDivisionIn(name="Amateur", association="AQHA")) == [("Amateur", aqha)]
    assert added(kept(paint, "Amateur"), kept(quarter, "Amateur"), kept(typed, "Amateur")) == []
    assert added(kept(paint, "Amateur"), ListDivisionIn(name="Amateur")) == [("Amateur", None)]
    assert added(*(ListDivisionIn(name="Youth", association=code) for code in ("APHA", "AQHA"))) == [
        ("Youth", APHA_ID), ("Youth", aqha),
    ]
    for twice in (
        [kept(paint, "Amateur"), ListDivisionIn(name="AMATEUR", association="APHA")],
        [kept(typed, "Jr. Amateur"), ListDivisionIn(name="Jr Amateur")],
    ):
        with pytest.raises(HTTPException) as refused:
            added(*twice)
        assert refused.value.detail["code"] == "DUPLICATE_NAME"


def test_a_class_name_is_too(monkeypatch):
    """APHA's list and AQHA's share five, and no show takes the other's."""
    [paint, quarter] = [next(row for row in catalog.rows if row.name == name) for catalog, name in (
        (APHA, "A Trail All Ages"), (AQHA, "TRAIL 13 AND UNDER"),
    )]
    monkeypatch.setitem(AQHA.names, quarter.id, APHA.names[paint.id])
    amateur, trail = named("Amateur", sort_order=10), named("Trail", sort_order=10)
    added = save_classes(monkeypatch, [amateur], [trail])

    off_the_lists = [ClassItemIn(catalog_id=row.id) for row in (paint, quarter)]
    own = ClassItemIn(name="A Trail All Ages", division_id=amateur.id, discipline_id=trail.id)
    assert added(*off_the_lists, own) == [
        ("A Trail All Ages", APHA_ID, "AT1"),
        ("A Trail All Ages", AQHA.association_id, "438700"),
        ("A Trail All Ages", None, None),
    ]
    with pytest.raises(HTTPException) as refused:
        added(own, own)
    assert refused.value.detail["code"] == "DUPLICATE_NAME"


def save_classes(monkeypatch, divisions, disciplines):
    """Adds classes to that organization's list; answers each one's name, whose it is
    and its code."""
    puts_on_both(monkeypatch, divisions, disciplines)

    def added(*classes):
        db = Added()
        asyncio.run(show_rules.put_classes(uuid4(), ClassesIn(classes=list(classes)), "me", "SHOW_MANAGER", db))
        return [(c.name, c.association_id, c.association_class_code) for c in db.rows if isinstance(c, CompanyClass)]

    return added


def test_a_class_typed_is_whose_its_division_and_event_are(monkeypatch):
    """The owner, 2026-12-30: "all classes either have the association code or none (for
    open classes)"."""
    paint, paints_trail = named("Amateur", APHA_ID, sort_order=10), named("Trail", APHA_ID, sort_order=10)
    own, own_trail = named("Small Fry", sort_order=20), named("Trail", sort_order=20)
    added = save_classes(monkeypatch, [paint, own], [paints_trail, own_trail])

    def typed(name, **where):
        return ClassItemIn(name=name, **where)

    # The one class on APHA's list that says the same gives it its code.
    assert added(typed("Amateur Trail", division_id=paint.id, discipline_id=paints_trail.id)) == [
        ("Amateur Trail", APHA_ID, "AT1"),
    ]
    assert added(typed("Twilight Trail", division_id=paint.id, discipline_id=paints_trail.id)) == [
        ("Twilight Trail", APHA_ID, None),
    ]
    assert added(typed("Small Fry Trail", division_id=own.id, discipline_id=own_trail.id)) == [
        ("Small Fry Trail", None, None),
    ]
    # In a new event of the division's own association, or two new names of whoever's it says.
    assert added(typed("Amateur Halter", division_id=paint.id, discipline_name="Halter")) == [
        ("Amateur Halter", APHA_ID, None),
    ]
    new = {"division_name": "Novice", "discipline_name": "Halter"}
    assert added(typed("Novice Halter", **new, association="AQHA")) == [("Novice Halter", AQHA.association_id, None)]
    assert added(typed("Novice Halter", **new)) == [("Novice Halter", None, None)]


def test_a_class_is_never_in_two_associations_or_on_the_list_twice(monkeypatch):
    paint, trail = named("Amateur", APHA_ID, sort_order=10), named("Trail", APHA_ID, sort_order=10)
    own = named("Trail", sort_order=20)
    added = save_classes(monkeypatch, [paint], [trail, own])
    for body, code in (
        ([ClassItemIn(name="Odd Trail", division_id=paint.id, discipline_id=own.id)], "TWO_ASSOCIATIONS"),
        ([ClassItemIn(name="Odd Trail", division_id=paint.id, discipline_name="Halter", association="AQHA")],
         "TWO_ASSOCIATIONS"),
        ([ClassItemIn(name="Odd Trail", division_id=paint.id, discipline_name="Halter", association="WSCA")],
         "NOT_OFFERED"),
        # Off APHA's list, and typed as well.
        ([ClassItemIn(catalog_id=next(row.id for row in APHA.rows if row.code == "AT1")),
          ClassItemIn(name="Amateur Trail", division_id=paint.id, discipline_id=trail.id)], "DUPLICATE_CODE"),
    ):
        with pytest.raises(HTTPException) as refused:
            added(*body)
        assert refused.value.detail["code"] == code


# ── A class added brings its division and event ──────────────────────────────


def brought(codes, divisions=(), events=(), of=APHA):
    """Adds these classes of an association's to an organization with these lists:
    where each went, and the rows its lists were given."""
    db = Added()
    lists = OrganizationLists(
        db, uuid4(),
        [named(n, of.association_id, sort_order=10) for n in divisions],
        [named(n, of.association_id, sort_order=10) for n in events],
    )
    ids = {row.id: row.code for row in of.rows if row.code in codes}
    places = places_for(of, set(ids), lists)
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
    """Its own association's. The organization's own of the name stay its own."""
    assert brought(["TRL1", "TRL2"], ["open"], ["Trail"]) == (
        {"TRL1": ("open", "Trail"), "TRL2": ("open", "Trail")}, [],
    )
    where, new = brought(["YR2"], ["Youth"], ["Reining"])
    assert where == {"YR2": ("Youth", "Reining")} and new == []


def test_a_class_goes_in_its_own_associations_division_and_event():
    paint, trail = named("Amateur", APHA_ID, sort_order=10), named("Trail", APHA_ID, sort_order=10)
    youth = named("Youth 18 & Under", APHA_ID, sort_order=20)
    offered = {c.code: c for c in offered_classes(AQHA, [paint, youth], [trail])}
    assert {(c.division_id, c.discipline_id) for c in offered.values()} == {(None, None)}
    # APHA's Youth is split by age, which says nothing of AQHA's.
    assert offered["438000"].division.name == "Youth"

    db = Added()
    lists = OrganizationLists(db, uuid4(), [paint, youth], [trail])
    of = {row.code: row.id for catalog in (APHA, AQHA) for row in catalog.rows}
    quarter = places_for(AQHA, {of["238000"], of["238003"]}, lists)
    division, event = quarter[of["238000"]]
    assert quarter[of["238003"]] == (division, event) and db.rows == [division, event]
    assert [(r.name, r.association_id) for r in db.rows] == [
        ("Amateur", AQHA.association_id), ("Trail", AQHA.association_id),
    ]
    # And APHA's next one in APHA's, which are there.
    assert places_for(APHA, {of["AT1"]}, lists) == {of["AT1"]: (paint, trail)} and len(db.rows) == 2


def test_an_associations_classes_never_go_in_the_organizations_own_division():
    typed, trail = named("Amateur", sort_order=10), named("Trail", sort_order=10)
    db = Added()
    lists = OrganizationLists(db, uuid4(), [typed], [trail])
    row = next(r for r in APHA.rows if r.code == "AT1")
    division, event = places_for(APHA, {row.id}, lists)[row.id]
    assert db.rows == [division, event] and typed is not division and trail is not event
    assert [(r.name, r.association_id) for r in db.rows] == [("Amateur", APHA_ID), ("Trail", APHA_ID)]
    assert [c.division_id for c in offered_classes(APHA, [typed, division], [trail])][0] == division.id


def test_a_class_of_the_organizations_own_brings_a_division_of_its_own():
    """Typed as new, with only APHA's of that name on the list."""
    db = Added()
    lists = OrganizationLists(db, uuid4(), [named("Amateur", APHA_ID, sort_order=10)], [])
    own = lists.division(NameWithAges("Amateur"))
    assert db.rows == [own] and own.association_id is None
    assert lists.division(NameWithAges("amateur")) is own


def test_classes_added_together_never_bring_a_division_both_whole_and_split():
    # The one printing no ages is first on the list; it follows the split.
    where, new = brought(["YC1", "YT2"])
    assert where == {"YT2": ("Youth 13 & Under", "Trail"), "YC1": ("Youth 18 & Under", "Ranch Conformation")}
    assert sorted(r.name for r in new) == ["Ranch Conformation", "Trail", "Youth 13 & Under", "Youth 18 & Under"]
    assert brought(["YC1"])[0] == {"YC1": ("Youth", "Ranch Conformation")}


def test_a_division_a_class_brings_counts_ages_as_its_association_does():
    # AQHA's Select is from the 50th birthday on; everybody else's age is January 1's.
    _, new = brought(["238800", "438700"], events=["Trail"], of=AQHA)
    assert [(d.name, d.age_min, d.age_max, d.age_as_of) for d in new] == [
        ("Select Amateur", 50, None, "show_day"), ("Youth 13 & Under", None, 13, "date"),
    ]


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
    # A name only APHA's has is not in the way.
    clash.association_id = APHA_ID
    assert rename_built_classes(
        [blocked, clash], {open_.id: "Open"}, events, {open_.id: "Open All Ages"}, events
    ) == {blocked.id: "Reining Open All Ages"}


def test_a_class_whose_division_is_going_is_left_to_go_with_it():
    open_, trail = named("Open"), named("Trail")
    built = org_class("Trail Open", open_, trail)
    assert rename_built_classes([built], {open_.id: "Open"}, {trail.id: "Trail"}, {}, {trail.id: "Trails"}) == {}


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


def test_a_name_can_be_any_associations_the_organization_puts_on(monkeypatch):
    """PtHA's too, which GaitDesk has no names of to offer. Never one it does not put on."""
    def added(association):
        body = ListsIn(divisions=[ListDivisionIn(name="Small Fry", association=association)])
        return [(row.name, row.association_id) for row in save_lists(monkeypatch, [], [], body)]

    assert added("AQHA") == [("Small Fry", AQHA.association_id)] and added(None) == [("Small Fry", None)]
    with pytest.raises(HTTPException) as refused:
        added("WSCA")
    assert refused.value.detail["code"] == "NOT_OFFERED"


def test_a_move_to_a_day_never_leaves_two_of_a_name_on_it():
    friday, saturday = date(2027, 5, 7), date(2027, 5, 8)
    on = lambda name, day: SimpleNamespace(class_name=name, class_date=day)  # noqa: E731
    assert day_move_conflicts([on("Trail Open", friday)], [on("Reining Open", saturday)], saturday) == []
    assert day_move_conflicts([on("Trail Open", friday)], [on("trail open ", saturday)], saturday) == ["Trail Open"]
    assert day_move_conflicts([on("Trail Open", friday), on("Trail Open", date(2027, 5, 9))], [], saturday) == [
        "Trail Open"
    ]
