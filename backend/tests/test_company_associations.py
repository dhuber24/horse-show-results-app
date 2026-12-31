"""What shows an organization puts on (migration 251): saving its answers on My
Organizations, and being offered the lists of the associations it picked and of
no other."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import company_associations
import company_classes
import routers.company_show_rules as show_rules
from company_associations import set_associations
from company_classes import catalogs_of
from routers.company_show_rules import ListDisciplineIn, ListDivisionIn, ListsIn

COMPANY = uuid4()


def association(code, kind="breed"):
    return SimpleNamespace(id=uuid4(), code=code, name=f"{code} Association", association_type=kind)


APHA, PTHA, NSBA, WSCA = association("APHA"), association("PtHA"), association("NSBA", "club"), association("WSCA", "club")


class FakeDb:
    """Answers each `execute` with the next list of rows it was given."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.executed = []
        self.info = {}

    async def execute(self, query):
        self.executed.append(query)
        rows = self.answers.pop(0) if self.answers else []
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: rows))

    @property
    def writes(self):
        return [q for q in self.executed if not q.is_select]


def saved(held, wanted, listed=()):
    """The associations a save adds, and the ones it takes off."""
    db = FakeDb(held, [a.id for a in listed])
    asyncio.run(set_associations(db, COMPANY, [a.id for a in wanted]))
    added, dropped = set(), set()
    for query in db.writes:
        params = query.compile().params
        assert all(value == COMPANY for key, value in params.items() if key.startswith("company_id"))
        ids = {i for key, v in params.items() if key.startswith("association_id") for i in (v if isinstance(v, list) else [v])}
        (added if query.is_insert else dropped).update(ids)
    return added, dropped


def test_the_answers_are_written_whole():
    assert saved([APHA, WSCA], [APHA, NSBA], listed=[NSBA]) == ({NSBA.id}, {WSCA.id})
    assert saved([], [APHA, NSBA], listed=[APHA, NSBA]) == ({APHA.id, NSBA.id}, set())
    assert saved([APHA, NSBA], []) == (set(), {APHA.id, NSBA.id})


def test_the_same_answers_write_nothing():
    assert saved([APHA, NSBA], [NSBA, APHA, APHA]) == (set(), set())


def test_one_the_question_does_not_list_is_refused():
    db = FakeDb([APHA], [])
    with pytest.raises(HTTPException) as refused:
        asyncio.run(set_associations(db, COMPANY, [association("A saddle club", "saddle_club").id]))
    assert refused.value.status_code == 422 and "no longer listed" in refused.value.detail
    assert db.writes == []
    # Only a breed association or a club is ever looked for, and only one in use.
    asked = str(db.executed[-1].compile(compile_kwargs={"literal_binds": True}))
    assert "association_type IN ('breed', 'club')" in asked and "is_active IS true" in asked


def test_one_retired_since_it_was_picked_may_stay():
    db = FakeDb([WSCA])
    asyncio.run(set_associations(db, COMPANY, [WSCA.id]))
    assert db.writes == [] and len(db.executed) == 1


# ── Whose lists it is offered ───────────────────────────────────────────────

LISTS = {
    APHA.id: [("Open", "Trail All Ages", "TRL1")],
    NSBA.id: [("Amateur", "Amateur Trail", None)],
    PTHA.id: [("Open", "OP - Trail", "1000")],
}


@pytest.fixture
def class_lists(monkeypatch):
    """Each association's class list as loaded; the reads made of them."""
    reads = []

    async def list_classes(_db, association_id):
        reads.append(association_id)
        return [
            SimpleNamespace(id=uuid4(), division=d, name=n, code=c, notes=None, sort_order=0, source_year=2027)
            for d, n, c in LISTS.get(association_id, [])
        ]

    monkeypatch.setattr(company_classes.standard_classes, "list_classes", list_classes)
    return reads


def test_the_lists_offered_are_those_gaitdesk_has_ready_in_the_order_picked(class_lists):
    db = FakeDb()
    codes = lambda *picked: [c.code for c in asyncio.run(catalogs_of(db, picked))]  # noqa: E731
    # PtHA has a list, and it is not ready to be offered; WSCA has none.
    assert codes(APHA, PTHA, NSBA, WSCA) == ["APHA", "NSBA"]
    assert codes(NSBA, APHA) == ["NSBA", "APHA"]
    assert codes() == []
    assert class_lists == [APHA.id, NSBA.id]


def test_one_whose_list_is_not_loaded_offers_nothing(class_lists):
    nrha = association("NRHA", "club")
    assert asyncio.run(catalogs_of(FakeDb(), [nrha])) == []


def an_organization_that_picked(monkeypatch, *picked):
    async def mine(*_):
        return uuid4()

    async def lists(*_):
        return [], []

    async def answers(_db, company_id):
        assert company_id == COMPANY
        return list(picked)

    monkeypatch.setattr(show_rules, "_mine", mine)
    monkeypatch.setattr(show_rules, "company_lists", lists)
    monkeypatch.setattr(show_rules, "associations_of", answers)


def test_an_organization_is_offered_the_classes_of_the_ones_it_picked_only(monkeypatch, class_lists):
    an_organization_that_picked(monkeypatch, APHA, PTHA)

    def classes(code):
        return asyncio.run(show_rules.get_association_classes(COMPANY, code, "me", "SHOW_MANAGER", FakeDb()))

    assert [c["code"] for c in classes("APHA")["classes"]] == ["TRL1"]
    for code in ("NSBA", "PtHA", "nobody"):
        with pytest.raises(HTTPException) as refused:
            classes(code)
        assert refused.value.status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        ListsIn(divisions=[ListDivisionIn(name="Open", association="APHA")]),
        ListsIn(disciplines=[ListDisciplineIn(name="Trail", association="APHA")]),
    ],
)
def test_a_name_off_a_list_it_is_not_offered_is_refused(monkeypatch, body):
    """Somebody unticked APHA while this page was open."""
    an_organization_that_picked(monkeypatch, NSBA)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(show_rules.put_lists(COMPANY, body, "me", "SHOW_MANAGER", FakeDb()))
    assert refused.value.status_code == 422 and refused.value.detail["code"] == "NOT_OFFERED"
    assert "APHA" in refused.value.detail["message"]


def test_the_question_lists_breed_associations_and_clubs():
    assert company_associations.ASKED == ("breed", "club")
