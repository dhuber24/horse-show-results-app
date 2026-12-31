"""An organization's Show Rules reaching its shows (migration 225).

Copied, never read live: these pin what `apply_company_rules` puts on a show's
divisions and events that were just made, matched by name and whose each is -- and
what it leaves alone.
"""
from types import SimpleNamespace
from uuid import uuid4

import pytest

from company_show_rules import blank_to_none
from models import ClassConflictRule, HorseRiderLimit, HorseRiderRules
from routers.company_show_rules import (
    CompanyLimitIn,
    DivisionRequirementsIn,
    HorsesRidersIn,
    ListDivisionIn,
    ListsIn,
    _missing_number,
    age_rule_out,
    set_age_rule,
)

from tests.factories import adopt_rules as adopt
from tests.factories import make_association, show_under

PAINT, QUARTER = make_association("APHA"), make_association("AQHA")
APHA, AQHA = PAINT.id, QUARTER.id


def company_division(name, **over):
    values = dict(
        id=uuid4(),
        name=name,
        association_id=None,
        age_min=None,
        age_max=None,
        age_as_of="date",
        age_date_month=1,
        age_date_day=1,
        age_date_year_before=False,
        requires_relationship_to_owner=False,
        attestation_text=None,
        required_card=None,
    )
    values.update(over)
    return SimpleNamespace(**values)


def company_discipline(name, association_id=None):
    return SimpleNamespace(id=uuid4(), name=name, association_id=association_id)


def show_division(name, **over):
    values = dict(
        id=uuid4(),
        name=name,
        association_id=None,
        age_min=None,
        age_max=None,
        age_as_of="date",
        age_date_month=1,
        age_date_day=1,
        age_date_year_before=False,
        requires_relationship_to_owner=False,
        attestation_text=None,
        required_card=None,
    )
    values.update(over)
    return SimpleNamespace(**values)


def show_discipline(name, association_id=None):
    return SimpleNamespace(id=uuid4(), name=name, association_id=association_id)


def company_limit(rule, division=None, discipline=None, max_count=2):
    return SimpleNamespace(
        rule=rule,
        company_division_id=division.id if division else None,
        company_discipline_id=discipline.id if discipline else None,
        max_count=max_count,
    )


def company_rules(**over):
    values = dict(
        horses_per_rider="discipline",
        riders_per_horse="none",
        horses_per_rider_each=True,
        horses_per_rider_count=None,
        riders_per_horse_each=False,
        riders_per_horse_count=None,
        horse_more_than_once=True,
        classes_per_horse_day=None,
        classes_per_horse_show=None,
    )
    values.update(over)
    return SimpleNamespace(**values)


# ── A division just made takes the organization's requirements ──────────────

def test_a_new_division_of_the_same_name_takes_its_requirements_and_ages():
    org = company_division(
        "Amateur", age_min=19, requires_relationship_to_owner=True,
        attestation_text="I am an amateur.", required_card="Amateur",
    )
    mine = show_division("amateur")
    adopt(company_divisions=[org], show_divisions=[mine], new_division_ids=[mine.id])
    assert mine.age_min == 19
    assert mine.requires_relationship_to_owner is True
    assert mine.attestation_text == "I am an amateur."
    assert mine.required_card == "Amateur"


def test_how_ages_are_counted_comes_with_it_even_onto_ages_from_a_bill():
    """December 1 of the year before: the date travels as a month and day, so
    each show reads it in its own year."""
    org = company_division(
        "Youth", age_min=5, age_max=18, age_as_of="date",
        age_date_month=12, age_date_day=1, age_date_year_before=True,
    )
    mine = show_division("Youth", age_min=13, age_max=18)
    adopt(company_divisions=[org], show_divisions=[mine], new_division_ids=[mine.id])
    assert (mine.age_min, mine.age_max) == (13, 18)
    assert (mine.age_as_of, mine.age_date_month, mine.age_date_day, mine.age_date_year_before) == (
        "date", 12, 1, True,
    )


def test_names_match_as_the_importer_folds_them():
    org = company_division("Jr. Youth", required_card="Youth")
    mine = show_division("jr  youth")
    adopt(company_divisions=[org], show_divisions=[mine], new_division_ids=[mine.id])
    assert mine.required_card == "Youth"


def test_ages_the_show_already_has_are_kept():
    org = company_division("Youth", age_min=5, age_max=18)
    mine = show_division("Youth", age_min=13, age_max=18)
    adopt(company_divisions=[org], show_divisions=[mine], new_division_ids=[mine.id])
    assert (mine.age_min, mine.age_max) == (13, 18)


def test_a_division_that_was_not_just_made_is_left_alone():
    """The office may have cleared an option on it; adding another division
    must not put it back."""
    org = company_division("Amateur", requires_relationship_to_owner=True)
    old = show_division("Amateur")
    added = show_division("Youth")
    adopt(company_divisions=[org], show_divisions=[old, added], new_division_ids=[added.id])
    assert old.requires_relationship_to_owner is False


def test_a_division_with_no_namesake_gets_nothing():
    org = company_division("Amateur", required_card="Amateur")
    mine = show_division("Open")
    adopt(company_divisions=[org], show_divisions=[mine], new_division_ids=[mine.id])
    assert mine.required_card is None


# ── Horses & Riders ──────────────────────────────────────────────────────────

def test_the_answers_are_copied_onto_a_show_with_none():
    show = show_under()
    [rules] = adopt(show, company_rules=company_rules(), rules_too=True)
    assert isinstance(rules, HorseRiderRules)
    assert rules.show_id == show.id
    assert rules.horses_per_rider == "discipline"
    assert rules.horses_per_rider_each is True
    assert rules.horse_more_than_once is True


def test_a_show_with_its_own_answers_keeps_them():
    assert adopt(company_rules=company_rules(), rules_too=True, show_has_rules=True) == []


def test_adding_a_division_later_does_not_copy_the_answers():
    assert adopt(company_rules=company_rules(), rules_too=False) == []


def test_numbers_follow_the_id_map_onto_the_shows_own_rows():
    org_trail, org_pleasure = company_discipline("Trail"), company_discipline("Western Pleasure")
    org_amateur = company_division("Amateur")
    trail, pleasure = show_discipline("Trail"), show_discipline("western pleasure")
    amateur = show_division("Amateur")
    added = adopt(
        company_divisions=[org_amateur],
        company_disciplines=[org_trail, org_pleasure],
        company_limits=[
            company_limit("horses_per_rider", discipline=org_trail, max_count=2),
            company_limit("horses_per_rider", discipline=org_pleasure, max_count=3),
            company_limit("riders_per_horse", division=org_amateur, discipline=org_trail, max_count=1),
        ],
        show_divisions=[amateur],
        show_disciplines=[trail, pleasure],
        new_division_ids=[amateur.id],
        new_discipline_ids=[trail.id, pleasure.id],
    )
    limits = {(l.rule, l.division_id, l.discipline_id): l.max_count for l in added}
    assert all(isinstance(l, HorseRiderLimit) for l in added)
    assert limits == {
        ("horses_per_rider", None, trail.id): 2,
        ("horses_per_rider", None, pleasure.id): 3,
        ("riders_per_horse", amateur.id, trail.id): 1,
    }


def test_a_number_the_show_already_has_is_not_doubled():
    org_trail = company_discipline("Trail")
    trail = show_discipline("Trail")
    existing = SimpleNamespace(rule="horses_per_rider", division_id=None, discipline_id=trail.id)
    added = adopt(
        company_disciplines=[org_trail],
        company_limits=[company_limit("horses_per_rider", discipline=org_trail)],
        show_disciplines=[trail],
        existing_limits=[existing],
        new_discipline_ids=[trail.id],
    )
    assert added == []


def test_a_number_on_an_event_the_show_lacks_is_dropped():
    org_trail = company_discipline("Trail")
    assert adopt(
        company_disciplines=[org_trail],
        company_limits=[company_limit("horses_per_rider", discipline=org_trail)],
        show_disciplines=[show_discipline("Reining")],
        new_discipline_ids=[uuid4()],
    ) == []


def test_a_pair_is_numbered_once_either_half_is_new():
    org_amateur, org_trail = company_division("Amateur"), company_discipline("Trail")
    amateur, trail = show_division("Amateur"), show_discipline("Trail")
    added = adopt(
        company_divisions=[org_amateur],
        company_disciplines=[org_trail],
        company_limits=[company_limit("horses_per_rider", division=org_amateur, discipline=org_trail)],
        show_divisions=[amateur],
        show_disciplines=[trail],
        new_discipline_ids=[trail.id],
    )
    assert [(l.division_id, l.discipline_id) for l in added] == [(amateur.id, trail.id)]


# ── Each one's rules on its own rows (the owner, 2026-12-30) ────────────────


def test_a_rule_for_a_division_that_is_not_for_the_show_is_left():
    """APHA's Amateur and AQHA's are two records. An AQHA show has AQHA's, and the
    rules of the other are not lent to it."""
    paint = company_division("Amateur", association_id=APHA, age_min=19)
    quarter = company_division("Amateur", association_id=AQHA, age_as_of="show_day")
    paint_trail, quarter_trail = company_discipline("Trail", APHA), company_discipline("Trail", AQHA)
    amateur, trail = show_division("Amateur", association_id=AQHA), show_discipline("Trail", AQHA)
    added = adopt(
        show=show_under(QUARTER),
        company_divisions=[paint, quarter],
        company_disciplines=[paint_trail, quarter_trail],
        company_limits=[
            company_limit("horses_per_rider", division=paint, max_count=1),
            company_limit("horses_per_rider", division=quarter, max_count=2),
            company_limit("riders_per_horse", division=paint, discipline=paint_trail, max_count=3),
            company_limit("riders_per_horse", division=quarter, discipline=paint_trail, max_count=4),
        ],
        show_divisions=[amateur],
        show_disciplines=[trail],
        new_division_ids=[amateur.id],
        new_discipline_ids=[trail.id],
    )
    assert (amateur.age_min, amateur.age_as_of) == (None, "show_day")
    assert [(l.rule, l.discipline_id, l.max_count) for l in added] == [("horses_per_rider", None, 2)]


def _apart(make, name):
    """A show's rows of one name: APHA's, AQHA's and the open one."""
    return [make(f"{name} ({code})", association_id=a) for code, a in (("APHA", APHA), ("AQHA", AQHA))] + [make(name)]


def test_each_ones_division_and_event_of_a_name_takes_its_own_rules():
    """APHA's Amateur starts at 19, AQHA's at 18 and the open one at 16; and "no events
    are shared", so neither are the numbers on them."""
    three = (APHA, AQHA, None)
    amateurs = [company_division("Amateur", association_id=a, age_min=age) for a, age in zip(three, (19, 18, 16))]
    trails = [company_discipline("Trail", a) for a in three]
    divisions, events = _apart(show_division, "Amateur"), _apart(show_discipline, "Trail")
    limits = [company_limit("horses_per_rider", discipline=t, max_count=n) for n, t in enumerate(trails, start=1)]
    limits += [
        company_limit("riders_per_horse", division=amateurs[1], discipline=trails[1], max_count=4),
        # A number on a pair no class can be in.
        company_limit("riders_per_horse", division=amateurs[1], discipline=trails[2], max_count=5),
    ]
    added = adopt(
        show=show_under(PAINT, QUARTER),
        company_divisions=amateurs, company_disciplines=trails, company_limits=limits,
        show_divisions=divisions, show_disciplines=events,
        new_division_ids=[d.id for d in divisions], new_discipline_ids=[e.id for e in events],
    )
    assert [d.age_min for d in divisions] == [19, 18, 16]
    assert [(l.division_id, l.discipline_id, l.max_count) for l in added] == [
        *((None, e.id, n) for n, e in enumerate(events, start=1)), (divisions[1].id, events[1].id, 4),
    ]


def test_a_conflict_names_each_event_as_its_own_on_the_show():
    trails = [company_discipline("Trail", a) for a in (APHA, AQHA, None)]
    halter, events, shown = company_discipline("Halter"), _apart(show_discipline, "Trail"), show_discipline("Halter")

    def member(side, event):
        return SimpleNamespace(side=side, company_division_id=None, company_discipline_id=event.id)

    conflict = SimpleNamespace(
        applies_to="rider", b_every_other=False, members=[*(member("a", t) for t in trails[:2]), member("b", halter)]
    )
    added = adopt(
        show=show_under(PAINT, QUARTER),
        company_disciplines=[*trails, halter], show_disciplines=[*events, shown],
        company_conflicts=[conflict], rules_too=True,
    )
    (rule,) = [row for row in added if isinstance(row, ClassConflictRule)]
    assert [(m.side, m.discipline_id) for m in rule.members] == [
        ("a", events[0].id), ("a", events[1].id), ("b", shown.id),
    ]


# ── The page's own checks ────────────────────────────────────────────────────


def test_every_division_needs_its_number_when_numbered_each():
    a, b = uuid4(), uuid4()
    body = HorsesRidersIn(
        horses_per_rider="division",
        horses_per_rider_each=True,
        limits=[CompanyLimitIn(rule="horses_per_rider", division_id=a, max_count=2)],
    )
    assert _missing_number(body, [a, b], []) is not None
    body.limits.append(CompanyLimitIn(rule="horses_per_rider", division_id=b, max_count=2))
    assert _missing_number(body, [a, b], []) is None


def test_one_number_for_all_needs_the_number():
    assert _missing_number(HorsesRidersIn(horses_per_rider="discipline"), [], []) is not None
    assert _missing_number(
        HorsesRidersIn(horses_per_rider="discipline", horses_per_rider_count=2), [], []
    ) is None


def test_no_rules_needs_no_number():
    assert _missing_number(HorsesRidersIn(), [uuid4()], [uuid4()]) is None


def test_list_names_are_tidied_and_ages_checked():
    assert ListDivisionIn(name="  Youth   13 & Under ").name == "Youth 13 & Under"
    with pytest.raises(ValueError):
        ListDivisionIn(name="Youth", age_min=18, age_max=5)
    assert ListsIn().divisions == []


def test_how_ages_are_counted_is_one_of_the_three_and_left_out_keeps_the_division_s_own():
    assert DivisionRequirementsIn(id=uuid4()).age_as_of is None
    for basis in ("date", "calendar_year", "show_day"):
        assert DivisionRequirementsIn(id=uuid4(), age_as_of=basis).age_as_of == basis
    for gone in ("birthday", "january_1", "december_1"):
        with pytest.raises(ValueError):
            DivisionRequirementsIn(id=uuid4(), age_as_of=gone)


def test_an_age_date_is_a_real_day_with_both_its_parts():
    sent = DivisionRequirementsIn(id=uuid4(), age_as_of="date", age_date_month=2, age_date_day=29)
    assert (sent.age_date_month, sent.age_date_day) == (2, 29)
    for month, day in ((2, 30), (4, 31), (13, 1), (0, 5), (6, 0)):
        with pytest.raises(ValueError):
            DivisionRequirementsIn(id=uuid4(), age_date_month=month, age_date_day=day)
    with pytest.raises(ValueError):
        DivisionRequirementsIn(id=uuid4(), age_date_month=12)
    with pytest.raises(ValueError):
        DivisionRequirementsIn(id=uuid4(), age_date_day=1)


def test_a_save_writes_only_the_parts_of_the_age_rule_it_sends():
    mine = show_division("Youth", age_as_of="show_day", age_date_month=6, age_date_day=30)
    set_age_rule(mine, DivisionRequirementsIn(id=mine.id))
    assert age_rule_out(mine) == {
        "age_as_of": "show_day", "age_date_month": 6, "age_date_day": 30, "age_date_year_before": False,
    }
    sent = DivisionRequirementsIn(
        id=mine.id, age_as_of="date", age_date_month=12, age_date_day=1, age_date_year_before=True,
    )
    set_age_rule(mine, sent)
    assert age_rule_out(mine) == {
        "age_as_of": "date", "age_date_month": 12, "age_date_day": 1, "age_date_year_before": True,
    }


def test_a_blank_statement_is_no_statement():
    assert blank_to_none("   ") is None
    assert blank_to_none(" I am  an amateur. ") == "I am an amateur."
    assert blank_to_none(None) is None


# ── An event's score type ───────────────────────────────────────────────────


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _StandardList:
    """Answers the one query `_fill_score_types` makes: the standard list's
    score types for the names asked about."""

    def __init__(self, rows):
        self.rows = rows
        self.queries = 0

    async def execute(self, _statement):
        self.queries += 1
        return _Rows(self.rows)


def test_a_new_event_takes_the_standard_lists_score_type_or_a_guess_and_an_old_one_keeps_its_own():
    import asyncio

    from routers.company_show_rules import ListDisciplineIn, _fill_score_types

    trail = SimpleNamespace(id=uuid4(), default_score_type="pattern")
    sent = [
        ListDisciplineIn(id=trail.id, name="Trail"),
        ListDisciplineIn(name="western pleasure"),
        ListDisciplineIn(name="Barrel Racing"),
        ListDisciplineIn(name="Costume Class", default_score_type="time"),
    ]
    db = _StandardList([("Western Pleasure", "placement")])
    asyncio.run(_fill_score_types(db, [trail], sent))
    assert [item.default_score_type for item in sent] == ["pattern", "placement", "time", "time"]
    assert db.queries == 1


def test_no_query_when_every_event_is_known():
    import asyncio

    from routers.company_show_rules import ListDisciplineIn, _fill_score_types

    trail = SimpleNamespace(id=uuid4(), default_score_type="pattern")
    sent = [ListDisciplineIn(id=trail.id, name="Trail")]
    db = _StandardList([])
    asyncio.run(_fill_score_types(db, [trail], sent))
    assert sent[0].default_score_type == "pattern"
    assert db.queries == 0


# ── The names a show's Divisions & Events step offers ───────────────────────


class _OneShow:
    """Answers `db.get(Show, id)` for one show, and the associations' codes."""

    def __init__(self, show):
        self.show = show

    async def get(self, _model, ident):
        return self.show if ident == self.show.id else None

    async def execute(self, _query):
        return SimpleNamespace(all=lambda: [(APHA, "APHA"), (AQHA, "AQHA")])


def _offers(*names):
    """What the step is offered, from (name, whose code) pairs."""
    return [{"name": name, "association_code": code} for name, code in names]


def _organization_lists(monkeypatch, show, lists):
    """`GET /shows/{id}/organization-lists` for a user the access check lets
    in; `lists` stands in for the organization's two lists."""
    import asyncio

    from routers import show_entry_requirements as module

    asked = []

    async def access(*_args):
        return None

    async def company_lists(_db, company_id):
        asked.append(company_id)
        return lists

    monkeypatch.setattr(module, "_assert_show_access", access)
    monkeypatch.setattr(module, "company_lists", company_lists)
    out = asyncio.run(module.get_organization_lists(show.id, "key", "user", "SHOW_MANAGER", _OneShow(show)))
    return out, asked


def test_a_show_is_offered_the_names_that_are_for_it_in_the_organizations_order(monkeypatch):
    company = uuid4()
    show = show_under(PAINT, company_id=company)
    lists = (
        [company_division("Open", association_id=APHA), company_division("Jr.")],
        [company_discipline("Trail", AQHA), company_discipline("Halter"), company_discipline("Trail", APHA)],
    )
    out, asked = _organization_lists(monkeypatch, show, lists)
    assert out == {
        "divisions": _offers(("Open", "APHA"), ("Jr.", None)),
        "disciplines": _offers(("Halter", None), ("Trail", "APHA")),
        "left_out": {"divisions": [], "disciplines": ["AQHA"]},
        "picked_from": ["APHA"],
    }
    assert asked == [company]


def test_an_open_show_is_told_whose_names_are_left_out(monkeypatch):
    show = show_under(company_id=uuid4())
    lists = (
        [company_division("Level 1 Amateur", association_id=AQHA), company_division("Open", association_id=APHA)],
        [company_discipline("Halter")],
    )
    out, _ = _organization_lists(monkeypatch, show, lists)
    assert out == {
        "divisions": [],
        "disciplines": _offers(("Halter", None)),
        "left_out": {"divisions": ["APHA", "AQHA"], "disciplines": []},
        # An Open show picks from nobody's list, and adds its own.
        "picked_from": [],
    }


def test_a_show_under_two_is_offered_each_ones_division_and_event_of_a_name(monkeypatch):
    both = ((APHA, "APHA"), (AQHA, "AQHA"))
    lists = (
        [company_division("Amateur", association_id=a) for a, _ in both],
        [company_discipline("Trail", a) for a, _ in both],
    )
    show = show_under(PAINT, QUARTER, company_id=uuid4())
    out, _ = _organization_lists(monkeypatch, show, lists)
    assert out["divisions"] == _offers(("Amateur", "APHA"), ("Amateur", "AQHA"))
    assert out["disciplines"] == _offers(("Trail", "APHA"), ("Trail", "AQHA"))
    # And everything else either association has (the owner, 2026-12-30).
    assert out["picked_from"] == ["APHA", "AQHA"]


def test_a_show_with_no_organization_still_picks_from_its_associations(monkeypatch):
    out, asked = _organization_lists(monkeypatch, show_under(PAINT, company_id=None), ([], []))
    assert out == {
        "divisions": [],
        "disciplines": [],
        "left_out": {"divisions": [], "disciplines": []},
        "picked_from": ["APHA"],
    }
    assert asked == []


def test_a_name_picked_off_an_associations_list_brings_its_ages():
    from pydantic import ValidationError

    from schemas import DisciplineBulkCreate, DivisionBulkCreate

    picked = DivisionBulkCreate(rows=[{"name": "Amateur Select", "age_min": 50, "age_as_of": "calendar_year"}])
    assert (picked.rows[0].age_min, picked.rows[0].age_max, picked.rows[0].age_as_of) == (50, None, "calendar_year")
    assert DisciplineBulkCreate(rows=[{"name": "Trail", "default_score_type": "pattern"}]).names == []
    # A page from before the pickers still sends names alone.
    assert DivisionBulkCreate(names=["Open"]).rows == []
    for model in (DivisionBulkCreate, DisciplineBulkCreate):
        with pytest.raises(ValidationError):
            model()


def test_organization_lists_for_a_show_that_is_gone(monkeypatch):
    from fastapi import HTTPException

    from routers import show_entry_requirements as module

    async def access(*_args):
        return None

    monkeypatch.setattr(module, "_assert_show_access", access)
    import asyncio

    other = SimpleNamespace(id=uuid4(), company_id=None)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(module.get_organization_lists(uuid4(), "key", "user", "SHOW_MANAGER", _OneShow(other)))
    assert refused.value.status_code == 404
