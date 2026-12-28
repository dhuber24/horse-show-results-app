"""Log In As: who may switch, and to which accounts.

Any signed-in browser can ask the session to switch, so the refusals here are
the whole of what keeps one account out of another.
"""
import uuid
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import dependencies
from database import get_db
from models import User
from routers import login_as

KEY = "test-key"


def account(role, *, tester=False, approved=True, name="Somebody"):
    return User(
        id=uuid.uuid4(), role=role, full_name=name, first_name=name, last_name="Test",
        email=f"{uuid.uuid4().hex}@example.com", is_tester=tester, is_approved=approved,
    )


ADMIN = account("ADMIN")
LOCKED_ADMIN = account("ADMIN", approved=False)
OTHER_ADMIN = account("ADMIN", tester=True)
TESTER = account("EXHIBITOR", tester=True, name="Test Rider")
LOCKED_TESTER = account("SCRIBE", tester=True, approved=False)
CUSTOMER = account("SHOW_MANAGER")
EVERYBODY = {u.id: u for u in (ADMIN, LOCKED_ADMIN, OTHER_ADMIN, TESTER, LOCKED_TESTER, CUSTOMER)}


class FakeDb:
    def __init__(self):
        self.queries = []

    async def get(self, _model, key):
        return EVERYBODY.get(key)

    async def execute(self, query):
        self.queries.append(str(query))
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [TESTER]))


@pytest.fixture
def db():
    return FakeDb()


@pytest.fixture
def client(monkeypatch, db):
    monkeypatch.setattr(dependencies, "INTERNAL_API_KEY", KEY)
    app = FastAPI()
    app.include_router(login_as.router)
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app)


def headers(caller, key=KEY):
    # The role header always claims ADMIN: it must not be what decides.
    return {"X-API-Key": key, "X-User-Id": str(caller.id), "X-User-Role": "ADMIN"}


def switch(client, caller, target_id, **kw):
    return client.post("/login-as", headers=headers(caller, **kw), json={"user_id": str(target_id)})


def test_an_admin_opens_a_test_account(client):
    res = switch(client, ADMIN, TESTER.id)
    assert res.status_code == 200
    assert res.json() == {
        "id": str(TESTER.id), "full_name": "Test Rider", "email": TESTER.email, "role": "EXHIBITOR",
    }


@pytest.mark.parametrize("caller", [TESTER, CUSTOMER, LOCKED_ADMIN, account("ADMIN")])
def test_nobody_but_an_admin_on_file_may_switch_or_list(client, caller):
    # The last is an ADMIN whose account is gone from the database.
    assert switch(client, caller, TESTER.id).status_code == 403
    assert client.get("/login-as", headers=headers(caller)).status_code == 403


@pytest.mark.parametrize("target", [CUSTOMER, OTHER_ADMIN, ADMIN, LOCKED_TESTER])
def test_only_an_unlocked_tester_who_is_no_admin_can_be_opened(client, target):
    res = switch(client, ADMIN, target.id)
    assert res.status_code == 404
    assert res.json() == switch(client, ADMIN, uuid.uuid4()).json()


def test_the_web_servers_key_is_required(client):
    assert switch(client, ADMIN, TESTER.id, key="wrong").status_code == 401
    assert client.get("/login-as", headers=headers(ADMIN, key="wrong")).status_code == 401


def test_the_list_asks_for_the_accounts_that_can_be_opened(client, db):
    res = client.get("/login-as", headers=headers(ADMIN))
    assert [a["full_name"] for a in res.json()] == ["Test Rider"]
    where = db.queries[0].split("WHERE")[1]
    assert "is_tester" in where and "is_approved" in where and "role !=" in where
