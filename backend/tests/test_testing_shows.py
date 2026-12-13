"""Testing-only shows (migration 221).

* a testing show is left out of the public list of shows and of a circuit's
  shows and standings, unless the caller is a GaitDesk admin or a tester;
* working a show does not list it: the office, scribes and gate stewards see
  a testing show only as testers;
* both flags are an admin's alone: set only behind `require_admin`, and on no
  payload anybody else reads.
"""
import asyncio
import uuid
from datetime import date
from types import SimpleNamespace

import pytest

import testing_visibility
from dependencies import require_admin
from models import Show
from routers import high_point as high_point_router
from routers import people as people_router
from routers import shows as shows_router
from schemas import AdminUserOut, ShowOut, UserOut

KEY = "test-key"
USER = str(uuid.uuid4())


@pytest.fixture(autouse=True)
def api_key(monkeypatch):
    monkeypatch.setattr(testing_visibility, "INTERNAL_API_KEY", KEY)
    monkeypatch.setattr(shows_router, "INTERNAL_API_KEY", KEY)


def a_show(**kwargs) -> Show:
    return Show(
        id=uuid.uuid4(),
        name="Demo Classic",
        show_type_id=uuid.uuid4(),
        start_date=date(2027, 5, 15),
        end_date=date(2027, 5, 17),
        status="PUBLISHED",
        back_number_per="exhibitor",
        **kwargs,
    )


class FakeDb:
    """Records the list query; answers the tester lookup with `is_tester`."""

    def __init__(self, is_tester=False, shows=()):
        self.is_tester = is_tester
        self.shows = list(shows)
        self.queries = []
        self.lookups = 0

    async def scalar(self, query):
        self.lookups += 1
        return self.is_tester

    async def execute(self, query):
        self.queries.append(query)
        shows = self.shows
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: shows))


def hides_testing(query) -> bool:
    return "is_testing" in str(query.whereclause)


def list_shows(db, role=None, key=KEY, user=USER, scope=None):
    return asyncio.run(
        shows_router.list_shows(scope=scope, x_api_key=key, x_user_id=user, x_user_role=role, db=db)
    )


# -- The public list ----------------------------------------------------------

def test_an_anonymous_visitor_never_sees_a_testing_show_and_costs_no_lookup():
    db = FakeDb(is_tester=True)
    list_shows(db, role=None, key=None, user=None, scope="public")
    assert hides_testing(db.queries[0])
    assert db.lookups == 0


@pytest.mark.parametrize("role", ["EXHIBITOR", "TRAINER", None])
def test_a_signed_in_account_that_is_not_a_tester_does_not_see_one(role):
    db = FakeDb(is_tester=False)
    list_shows(db, role=role, scope="public")
    assert hides_testing(db.queries[0])


@pytest.mark.parametrize("role", ["EXHIBITOR", "SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE"])
def test_a_tester_sees_testing_shows_on_the_public_list(role):
    db = FakeDb(is_tester=True)
    list_shows(db, role=role, scope="public")
    assert not hides_testing(db.queries[0])


@pytest.mark.parametrize("scope", [None, "public"])
def test_an_admin_sees_every_testing_show_without_a_lookup(scope):
    db = FakeDb(is_tester=False)
    list_shows(db, role="ADMIN", scope=scope)
    assert not hides_testing(db.queries[0])
    assert db.lookups == 0


def test_the_public_scope_gives_a_show_manager_the_whole_public_list():
    # Not only the shows they work: the home page is the same for everybody.
    db = FakeDb(is_tester=False)
    list_shows(db, role="SHOW_MANAGER", scope="public")
    where = str(db.queries[0].whereclause)
    assert "status" in where and "is_testing" in where
    assert "show_managers" not in str(db.queries[0])


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD"])
def test_working_a_testing_show_does_not_list_it_to_a_non_tester(role):
    # The owner's call: a show manager in the company that runs a demo saw it
    # on their Shows list without being a tester. Working a show is not enough.
    db = FakeDb(is_tester=False)
    list_shows(db, role=role)
    assert hides_testing(db.queries[0])


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD"])
def test_staff_who_are_testers_list_the_testing_shows_they_work(role):
    db = FakeDb(is_tester=True)
    list_shows(db, role=role)
    assert not hides_testing(db.queries[0])


def test_a_bad_user_id_is_simply_not_a_tester():
    db = FakeDb(is_tester=True)
    list_shows(db, role="EXHIBITOR", user="not-a-uuid", scope="public")
    assert hides_testing(db.queries[0])
    assert db.lookups == 0


# -- Who reads the flags --------------------------------------------------------

def test_the_flag_is_on_the_admins_list_only():
    show = a_show(is_testing=True)
    [admin_row] = list_shows(FakeDb(shows=[show]), role="ADMIN")
    assert admin_row["is_testing"] is True
    [tester_row] = list_shows(FakeDb(is_tester=True, shows=[show]), role="EXHIBITOR", scope="public")
    assert "is_testing" not in tester_row


def test_no_public_schema_names_either_flag():
    assert "is_testing" not in ShowOut.model_fields
    assert "is_testing" not in shows_router._serialize(a_show(is_testing=True))
    assert "is_tester" not in UserOut.model_fields
    assert "is_tester" in AdminUserOut.model_fields


@pytest.mark.parametrize(
    "router, path, method",
    [
        (shows_router.router, "/shows/{show_id}/testing", "GET"),
        (shows_router.router, "/shows/{show_id}/testing", "PUT"),
        (people_router.users_router, "/users/{user_id}/tester", "GET"),
        (people_router.users_router, "/users/{user_id}/tester", "PUT"),
    ],
)
def test_both_flags_are_read_and_set_by_an_admin_only(router, path, method):
    [route] = [r for r in router.routes if r.path == path and method in r.methods]
    assert any(d.dependency is require_admin for d in route.dependencies)


def test_the_admins_user_list_carries_the_tester_flag():
    [route] = [r for r in people_router.users_router.routes if r.path == "/users/" and "GET" in r.methods]
    assert route.response_model == list[AdminUserOut]


# -- Circuits -------------------------------------------------------------------

def circuit_with(show_id):
    return SimpleNamespace(circuit_shows=[SimpleNamespace(show_id=show_id)])


def test_a_circuit_leaves_a_testing_show_out_of_its_standings():
    db = FakeDb()
    asyncio.run(high_point_router._shows_by_id([circuit_with(uuid.uuid4())], db, False, include_testing=False))
    assert hides_testing(db.queries[0])


def test_a_circuit_counts_a_testing_show_for_an_admin_or_tester():
    db = FakeDb()
    asyncio.run(high_point_router._shows_by_id([circuit_with(uuid.uuid4())], db, False, include_testing=True))
    assert not hides_testing(db.queries[0])
