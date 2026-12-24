"""The admin's Horse, Trainer, Exhibitor Records, Venues and Users pages,
searched as the Judge Registry is (`test_judge_search.py`)."""

import asyncio
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from dependencies import require_admin
from models import Exhibitor, Horse, Trainer, User
from registry_search import registry_db
from routers import judges, trainers, venues
from routers.people import (
    _exhibitor_registry_conditions,
    _horse_registry_conditions,
    _user_search_conditions,
    exhibitors_router,
    horses_router,
    search_exhibitor_registry,
    search_horse_registry,
    search_users,
    users_router,
)

HORSES = {"q": "", "sex": "", "breed_id": None}
TRAINERS = {"q": "", "state": "", "listing": "", "plan": "", "account": ""}
EXHIBITORS = {"q": "", "scope": ""}
VENUES = {"q": "", "state": ""}
USERS = {"q": "", "role": "", "status": ""}


def _sql(model, conditions) -> str:
    return str(
        select(model.id)
        .where(*conditions)
        .compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})
    )


class _Db:
    """Answers the count, then the rows, keeping what it was asked."""

    def __init__(self):
        self.asked = []

    async def execute(self, query):
        self.asked.append(str(query.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})))
        return self

    def scalar_one(self):
        return 0

    def scalars(self):
        return self

    def all(self):
        return []


@pytest.mark.parametrize("q", ["", "   "])
@pytest.mark.parametrize(
    "search, filters",
    [
        (search_horse_registry, HORSES),
        (trainers.search_trainers, TRAINERS),
        (search_exhibitor_registry, EXHIBITORS),
        (venues.search_venues, VENUES),
        (search_users, USERS),
    ],
)
def test_nothing_asked_for_reads_the_top_of_the_list_and_never_all_of_it(search, filters, q):
    db = _Db()
    asyncio.run(search(db=db, limit=50, **{**filters, "q": q}))
    count, rows = db.asked[:2]
    assert "WHERE" not in count and "WHERE" not in rows
    assert "LIMIT 50" in rows


@pytest.mark.parametrize(
    "router, path",
    [
        (judges.router, "/judges/search"),
        (horses_router, "/horses/registry"),
        (trainers.router, "/trainers/search"),
        (exhibitors_router, "/exhibitors/registry"),
        (venues.router, "/venues/search"),
        (users_router, "/users/search"),
        (users_router, "/users/export"),
    ],
)
def test_every_search_runs_with_jit_off(router, path):
    route = next(r for r in router.routes if r.path == path)
    assert registry_db in [d.call for d in route.dependant.dependencies]


def test_jit_is_off_for_the_search_alone():
    """`LOCAL`: the connection goes back to the pool as it came."""
    db = _Db()
    assert asyncio.run(registry_db(db)) is db
    assert db.asked == ["SET LOCAL jit = off"]


@pytest.mark.parametrize(
    "router, path",
    [
        (horses_router, "/horses/registry"),
        (horses_router, "/horses/registry/options"),
        (trainers.router, "/trainers/search"),
        (trainers.router, "/trainers/search/options"),
        (exhibitors_router, "/exhibitors/registry"),
        (exhibitors_router, "/exhibitors/registry/options"),
        (venues.router, "/venues/search"),
        (venues.router, "/venues/search/options"),
        (users_router, "/users/search"),
        (users_router, "/users/search/options"),
        (users_router, "/users/export"),
    ],
)
def test_the_search_is_an_admins(router, path):
    route = next(r for r in router.routes if r.path == path)
    assert require_admin in [d.dependency for d in route.dependencies]


@pytest.mark.parametrize(
    "conditions, filters",
    [
        (_horse_registry_conditions, {"q": "bay"}),
        (_horse_registry_conditions, {"sex": "Mare"}),
        (_horse_registry_conditions, {"breed_id": uuid4()}),
        (trainers._search_conditions, {"q": "lane"}),
        (trainers._search_conditions, {"state": "Ohio"}),
        (trainers._search_conditions, {"listing": "not_listed"}),
        (trainers._search_conditions, {"plan": "basic"}),
        (trainers._search_conditions, {"plan": "pro"}),
        (trainers._search_conditions, {"plan": "requested"}),
        (trainers._search_conditions, {"account": "not_linked"}),
        (_exhibitor_registry_conditions, {"q": "lane"}),
        (_exhibitor_registry_conditions, {"scope": "office"}),
        (_exhibitor_registry_conditions, {"scope": "no_account"}),
        (_exhibitor_registry_conditions, {"scope": "accounts"}),
        (venues._search_conditions, {"q": "expo"}),
        (venues._search_conditions, {"state": "Ohio"}),
        (_user_search_conditions, {"q": "lane"}),
        (_user_search_conditions, {"role": "JUDGE"}),
        (_user_search_conditions, {"status": "pending"}),
        (_user_search_conditions, {"status": "tester"}),
    ],
)
def test_each_filter_is_enough_on_its_own(conditions, filters):
    assert len(conditions(**filters)) == 1


def test_every_word_and_every_filter_has_to_match():
    assert len(_horse_registry_conditions(q=" bay  lane ", sex="Mare")) == 3
    assert len(trainers._search_conditions(q="pat ohio", state="Ohio", plan="pro")) == 4
    assert len(_exhibitor_registry_conditions(q="pat lane", scope="accounts")) == 3


def test_a_horse_is_found_by_what_its_card_prints():
    sql = _sql(Horse, _horse_registry_conditions(q="lane"))
    for column in (
        "horses.barn_name",
        "horses.owner_name",
        "exhibitors.full_name",
        "trainers.name",
        "breeds.name",
        "horse_colors.name",
        "horse_patterns.name",
    ):
        assert column in sql


def test_a_horse_of_two_breeds_is_found_by_either():
    sql = _sql(Horse, _horse_registry_conditions(breed_id=uuid4()))
    assert "horse_breeds" in sql and "horses.breed_id" in sql


def test_a_trainers_phone_is_found_however_it_is_punctuated():
    assert "'2195550110'" in _sql(Trainer, trainers._search_conditions(q="219-555-0110"))


def test_an_exhibitor_is_found_by_their_login_too():
    sql = _sql(Exhibitor, _exhibitor_registry_conditions(q="pat@example.com"))
    assert "exhibitors.email" in sql and "users.email" in sql


@pytest.mark.parametrize("router, prefix", [(venues.router, "/venues"), (users_router, "/users")])
def test_the_search_is_read_before_one_record_is(router, prefix):
    """`/{id}` would answer first, and refuse "search" as an id."""
    paths = [r.path for r in router.routes if "GET" in r.methods]
    by_id = next(i for i, path in enumerate(paths) if path.startswith(prefix + "/{"))
    assert paths.index(f"{prefix}/search") < by_id


def test_pending_is_an_office_account_not_yet_approved():
    sql = _sql(User, _user_search_conditions(status="pending"))
    assert "'SHOW_SECRETARY'" in sql and "'SHOW_MANAGER'" in sql and "is_approved IS false" in sql
