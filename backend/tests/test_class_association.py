"""A class's code is its own association's, and changing whose a class is
(`class_association.py`; the owner, 2026-12-30: "all classes either have the association
code or none (for open classes)")."""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError

import class_association
import standard_classes
from class_association import ClassLists, give_to
from models import ClassAssociation, ClassSanctioning, Discipline, Division
from schemas import ClassBulkAssociation
from tests.factories import make_association, show_under

APHA, AQHA = make_association("APHA"), make_association("AQHA")
NSBA, WSCA = make_association("NSBA", "club"), make_association("WSCA", "club")
SAT, SUN = date(2027, 6, 5), date(2027, 6, 6)


def listed(code, name, division):
    return SimpleNamespace(id=uuid4(), code=code, name=name, division=division, sort_order=0)


@pytest.fixture(autouse=True)
def lists(monkeypatch):
    rows = {
        APHA.id: [listed("AT1", "A Trail All Ages", "Amateur"), listed("AWP1", "A Western Pleasure", "Amateur")],
        AQHA.id: [listed("260000", "TRAIL", "Amateur"), listed("460000", "TRAIL", "Youth")],
        NSBA.id: [listed(None, "Amateur Trail", "Amateur")],
    }

    async def list_classes(_db, association_id):
        return rows.get(association_id, [])

    async def no_rules(*_, **__):
        return None

    monkeypatch.setattr(standard_classes, "list_classes", list_classes)
    monkeypatch.setattr(class_association, "adopt_company_rules", no_rules)


# ── What a class carries ─────────────────────────────────────────────────────


def test_a_class_takes_its_own_associations_code_and_no_others():
    show = show_under(APHA, AQHA, clubs=[NSBA])

    async def codes():
        lists = ClassLists(None, show)
        return [
            await lists.code_of(APHA.id, "Trail", "Amateur"),
            await lists.code_of(AQHA.id, "Trail (AQHA)", "Amateur (AQHA)"),
            # Neither says which TRAIL it is; an open class and a club's have no code.
            await lists.code_of(AQHA.id, "Trail", "Unassigned (AQHA)"),
            await lists.code_of(None, "Trail", "Amateur"),
            await lists.code_of(NSBA.id, "Amateur Trail", None),
            await lists.as_listed(APHA.id, " at1 "),
            await lists.as_listed(AQHA.id, "AT1"),
        ]

    assert asyncio.run(codes()) == ["AT1", "260000", None, None, None, "AT1", None]


def carries(rows):
    return [getattr(r, "association_class_code", None) or r.association_id for r in rows]


def test_a_clubs_class_is_approved_by_its_club_at_a_show_under_a_breed_association():
    lists = ClassLists(None, show_under(AQHA, clubs=[NSBA, WSCA]))
    assert carries(lists.new_rows(uuid4(), AQHA.id, "260000", approved_by=[WSCA.id])) == ["260000", WSCA.id]
    # Said twice, it is once.
    assert carries(lists.new_rows(uuid4(), NSBA.id, None, approved_by=[NSBA.id])) == [NSBA.id]
    assert lists.new_rows(uuid4(), None, None) == []
    # Under the club alone every class is the club's, and an approved one is left out of
    # the show's own charges: there the office says which.
    assert ClassLists(None, show_under(clubs=[NSBA])).new_rows(uuid4(), NSBA.id, None) == []


# ── Changing whose a class is ────────────────────────────────────────────────


class Show:
    """A show's divisions, events and classes, answering what `give_to` asks in turn."""

    def __init__(self, *associations, clubs=()):
        self.row = show_under(*associations, clubs=clubs)
        self.divisions, self.events, self.classes, self.added = [], [], [], []

    def _one(self, model, rows, association, name, **rest):
        made = model(id=uuid4(), show_id=self.row.id, name=name, association_id=association and association.id, **rest)
        rows.append(made)
        return made

    def division(self, association, name, **rest):
        return self._one(Division, self.divisions, association, name, sort_order=len(self.divisions), **rest)

    def event(self, association, name):
        return self._one(Discipline, self.events, association, name, sort_order=len(self.events))

    def cls(self, event, division, name, day=SAT, code=None, approved_by=()):
        codes = [ClassAssociation(breed_association_id=division.association_id, association_class_code=code)]
        made = SimpleNamespace(
            id=uuid4(), class_date=day, class_name=name, discipline_id=event.id, division_id=division.id,
            associations=codes if code else [], sanctioning=[ClassSanctioning(association_id=c.id) for c in approved_by],
        )
        self.classes.append(made)
        return made

    def give(self, classes, association, **code):
        schedule = [(c.id, c.class_date, c.class_name, c.division_id, c.discipline_id) for c in self.classes]
        columns = ("id", "class_date", "class_name", "division_id", "discipline_id")

        class Row(tuple):
            __getattr__ = lambda row, name: row[columns.index(name)]  # noqa: E731

        answers = iter([list(self.divisions), list(self.events), [Row(row) for row in schedule], []])

        async def execute(_statement):
            rows = next(answers)
            return SimpleNamespace(all=lambda: rows, scalars=lambda: SimpleNamespace(all=lambda: rows))

        async def flush():
            return None

        db = SimpleNamespace(execute=execute, add_all=self.added.extend, flush=flush)
        asyncio.run(give_to(db, self.row, classes, association and association.id, **code))

    def of(self, cls):
        """A class's event, division, whose they are, its code and the clubs approving it."""
        rows = {row.id: row for row in [*self.divisions, *self.events, *self.added]}
        event, division = rows[cls.discipline_id], rows[cls.division_id]
        assert event.association_id == division.association_id
        codes = {a.id: a.code for a in (APHA, AQHA, NSBA, WSCA)}
        return (
            cls.class_name, event.name, division.name, codes.get(division.association_id, "open"),
            [a.association_class_code for a in cls.associations], [codes[s.association_id] for s in cls.sanctioning],
        )


def test_an_open_shows_classes_become_the_associations_it_turns_out_to_be_under():
    """Every class in the division and the event is moving, so those are what changes:
    their ages, rules and places stay as the office set them."""
    show = Show(AQHA)
    trail, amateur = show.event(None, "Trail"), show.division(None, "Amateur", age_min=19)
    classes = [show.cls(trail, amateur, "Trail Amateur"), show.cls(trail, amateur, "Trail Amateur", day=SUN)]
    show.give(classes, AQHA)
    assert [show.of(c) for c in classes] == [("Trail Amateur", "Trail", "Amateur", "AQHA", ["260000"], [])] * 2
    assert show.added == [] and (amateur.association_id, amateur.age_min) == (AQHA.id, 19)


def test_one_class_given_to_nobody_leaves_the_rest_where_they_are():
    """An All Breed class a bill's read had down as AQHA's."""
    show = Show(AQHA)
    trail, amateur = show.event(AQHA, "Trail"), show.division(AQHA, "Amateur", age_min=19)
    theirs = show.cls(trail, amateur, "Amateur Trail", code="260000")
    open_one = show.cls(trail, amateur, "All Breed Amateur Trail", code="260000")
    show.give([open_one], None)
    assert show.of(open_one) == ("All Breed Amateur Trail", "Trail (Open)", "Amateur (Open)", "open", [], [])
    assert show.of(theirs) == ("Amateur Trail", "Trail", "Amateur", "AQHA", ["260000"], [])
    # The open division starts as the one it left had it.
    assert sorted(type(row).__name__ for row in show.added) == ["Discipline", "Division"]
    assert next(row for row in show.added if isinstance(row, Division)).age_min == 19


def test_a_class_goes_in_the_ones_that_association_has_already():
    show = Show(AQHA, clubs=[NSBA, WSCA])
    trail, amateur = show.event(AQHA, "Trail"), show.division(AQHA, "Amateur")
    its_trail, its_amateur = show.event(NSBA, "Trail (NSBA)"), show.division(NSBA, "Amateur (NSBA)")
    show.cls(trail, amateur, "Amateur Trail", code="260000")
    moving = show.cls(trail, amateur, "Amateur Trail (AQHA)", day=SUN, code="260000", approved_by=[WSCA])
    show.give([moving], NSBA)
    # Its name says whose it is where it did, it has no code there, its club approves it
    # and the other club goes on doing so.
    assert show.of(moving) == (
        "Amateur Trail (NSBA)", "Trail (NSBA)", "Amateur (NSBA)", "NSBA", [], ["WSCA", "NSBA"],
    )
    assert (moving.discipline_id, moving.division_id) == (its_trail.id, its_amateur.id) and show.added == []
    # And back: the club's approval was its own, and goes with it.
    show.give([moving], AQHA)
    assert show.of(moving) == ("Amateur Trail (AQHA)", "Trail", "Amateur", "AQHA", ["260000"], ["WSCA"])


def test_a_code_the_office_types_is_the_one_it_takes_and_clearing_it_leaves_none():
    show = Show(APHA)
    trail, amateur = show.event(APHA, "Trail"), show.division(APHA, "Amateur")
    cls = show.cls(trail, amateur, "Trail Amateur", code="AT1")
    show.give([cls], APHA, code="AWP1")
    assert show.of(cls)[4] == ["AWP1"]
    show.give([cls], APHA, code=None)
    assert show.of(cls)[4] == []
    # Told nothing about the code, it looks for the one its list has.
    show.give([cls], APHA)
    assert show.of(cls)[4] == ["AT1"]


def test_a_class_keeps_its_name_where_another_that_day_has_the_new_one():
    show = Show(APHA, AQHA)
    trail, amateur = show.event(APHA, "Trail"), show.division(APHA, "Amateur")
    its_trail, its_amateur = show.event(AQHA, "Trail (AQHA)"), show.division(AQHA, "Amateur (AQHA)")
    show.cls(its_trail, its_amateur, "Trail (AQHA)")
    cls = show.cls(trail, amateur, "Trail (APHA)")
    show.give([cls], AQHA)
    assert show.of(cls)[:4] == ("Trail (APHA)", "Trail (AQHA)", "Amateur (AQHA)", "AQHA")


def test_the_page_says_whose_even_where_that_is_nobodys():
    """Leaving it out is a mistake, not an open class."""
    with pytest.raises(ValidationError):
        ClassBulkAssociation(class_ids=[uuid4()])
    assert ClassBulkAssociation(class_ids=[uuid4()], association_id=None).association_id is None
