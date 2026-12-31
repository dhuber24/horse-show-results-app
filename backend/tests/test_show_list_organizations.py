"""Whose show each one is, on the office's own list of shows: what My Shows
picks by (the owner's request, 2026-12-29).

* a show manager's or secretary's list carries each show's company and its name,
  with nothing for a show no company runs;
* no other list does.
"""
import asyncio
import uuid
from datetime import date
from types import SimpleNamespace

import pytest

import testing_visibility
from models import Show
from routers import shows as shows_router
from schemas import ShowOut

KEY = "test-key"
USER = str(uuid.uuid4())
CLUB, HIRING_CLUB = uuid.uuid4(), uuid.uuid4()
NAMES = {CLUB: "Paint Club", HIRING_CLUB: "Reining Club"}


@pytest.fixture(autouse=True)
def api_key(monkeypatch):
    monkeypatch.setattr(testing_visibility, "INTERNAL_API_KEY", KEY)
    monkeypatch.setattr(shows_router, "INTERNAL_API_KEY", KEY)

    # Whether each takes sign-ups is `test_signups_at_a_locked_show.py`'s.
    async def none_paused(_db, _shows):
        return set()

    monkeypatch.setattr(shows_router, "signup_paused", none_paused)


def a_show(company_id=None) -> Show:
    return Show(
        id=uuid.uuid4(),
        name="Spring Show",
        start_date=date(2027, 5, 15),
        end_date=date(2027, 5, 17),
        status="PUBLISHED",
        back_number_per="exhibitor",
        company_id=company_id,
    )


class FakeDb:
    """Answers the list query with `shows`, and any later one with the names."""

    def __init__(self, shows):
        self.shows = shows
        self.queries = 0

    async def scalar(self, query):
        return False

    async def execute(self, query):
        self.queries += 1
        if self.queries == 1:
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: self.shows))
        return SimpleNamespace(all=lambda: list(NAMES.items()))


def list_shows(db, role, scope=None):
    return asyncio.run(shows_router.list_shows(scope=scope, x_api_key=KEY, x_user_id=USER, x_user_role=role, db=db))


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY"])
def test_the_offices_list_says_whose_each_show_is(role):
    db = FakeDb([a_show(CLUB), a_show(CLUB), a_show(HIRING_CLUB), a_show()])
    assert [(row["company_id"], row["company_name"]) for row in list_shows(db, role)] == [
        (CLUB, "Paint Club"),
        (CLUB, "Paint Club"),
        (HIRING_CLUB, "Reining Club"),
        (None, None),
    ]
    # The names in one read, however many shows there are.
    assert db.queries == 2


def test_shows_no_company_runs_need_no_names():
    db = FakeDb([a_show()])
    [row] = list_shows(db, "SHOW_MANAGER")
    assert (row["company_id"], row["company_name"]) == (None, None)
    assert db.queries == 1


@pytest.mark.parametrize(
    "role, scope",
    [("SHOW_MANAGER", "public"), ("EXHIBITOR", None), ("SCRIBE", None), ("GATE_STEWARD", None), ("ADMIN", None)],
)
def test_no_other_list_says(role, scope):
    [row] = list_shows(FakeDb([a_show(CLUB)]), role, scope)
    assert not {"company_id", "company_name"} & row.keys()


def test_nor_does_a_show_on_its_own():
    assert not {"company_id", "company_name"} & ShowOut.model_fields.keys()
