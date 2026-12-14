"""Inviting somebody to one show by email, when the address has an account already.

The staff pickers list an office's own people and nobody else (2026-12-13), and an
invite used to refuse an address that had an account and point at the picker. So a
secretary from outside with an account could not be brought to a show at all.

Pinned without a database:

* a show manager or secretary goes on the show at once, as a guest, in the table
  their own role names, and no link is made;
* somebody who works the show already is not added twice;
* nobody else's account is changed or added from here. They accept for themselves,
  from My Organizations;
* an address with no account still gets a link.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import routers.user_invites as user_invites
from models import ShowManager, ShowSecretary, UserInvite
from schemas import UserInviteAddedOut, UserInviteCreate, UserInviteCreateResult


class FakeDb:
    """Nothing is pending, the show exists, and what is added is kept."""

    def __init__(self):
        self.added = []
        self.commits = 0

    async def get(self, _model, _id):
        return object()

    async def execute(self, _query):
        return SimpleNamespace(scalar_one_or_none=lambda: None)

    def add(self, row):
        self.added.append(row)

    async def commit(self):
        self.commits += 1

    async def refresh(self, row):
        row.id = uuid4()
        row.status = "pending"
        row.created_at = user_invites._now()


def _invite(monkeypatch, role, account=None, works=False):
    async def allowed(*_args):
        return None

    async def found(_db, _email):
        return account

    async def working(_db, _show_id, _user_id, _role):
        return works

    monkeypatch.setattr(user_invites, "_assert_show_access", allowed)
    monkeypatch.setattr(user_invites, "_account_for", found)
    monkeypatch.setattr(user_invites, "works_show", working)
    db = FakeDb()
    show_id = uuid4()
    body = UserInviteCreate(first_name="Jane", last_name="Outside", email="Jane@Example.com", role=role, show_id=show_id)
    caller = str(uuid4())
    result = asyncio.run(
        user_invites.create_invite(body, x_api_key="k", x_user_id=caller, x_user_role="SHOW_MANAGER", db=db)
    )
    return db, show_id, result


def _account(role):
    return SimpleNamespace(id=uuid4(), role=role, full_name="Jane Outside")


@pytest.mark.parametrize("role,table", [("SHOW_SECRETARY", ShowSecretary), ("SHOW_MANAGER", ShowManager)])
def test_office_staff_with_an_account_go_on_the_show(monkeypatch, role, table):
    account = _account(role)
    db, show_id, result = _invite(monkeypatch, "SHOW_SECRETARY", account)
    assert result == {"added_name": "Jane Outside"}
    [row] = db.added
    assert isinstance(row, table)
    assert (row.show_id, row.user_id) == (show_id, account.id)
    assert db.commits == 1


def test_nobody_is_added_twice(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        _invite(monkeypatch, "SHOW_SECRETARY", _account("SHOW_SECRETARY"), works=True)
    assert refused.value.status_code == 409
    assert "already works this show" in refused.value.detail


@pytest.mark.parametrize("role", ["EXHIBITOR", "TRAINER", "JUDGE", "SCRIBE", "GATE_STEWARD", "ADMIN"])
def test_nobody_elses_account_becomes_show_office(monkeypatch, role):
    with pytest.raises(HTTPException) as refused:
        _invite(monkeypatch, "SHOW_SECRETARY", _account(role))
    assert refused.value.status_code == 409
    assert "My Organizations" in refused.value.detail


@pytest.mark.parametrize("invited", ["SCRIBE", "GATE_STEWARD"])
@pytest.mark.parametrize("role", ["SCRIBE", "GATE_STEWARD", "EXHIBITOR", "SHOW_SECRETARY"])
def test_a_scribe_with_an_account_comes_through_the_crew(monkeypatch, invited, role):
    with pytest.raises(HTTPException) as refused:
        _invite(monkeypatch, invited, _account(role))
    assert refused.value.status_code == 409
    assert "My Organizations" in refused.value.detail


def test_an_address_with_no_account_still_gets_a_link(monkeypatch):
    db, show_id, result = _invite(monkeypatch, "SHOW_SECRETARY")
    [invite] = db.added
    assert isinstance(invite, UserInvite)
    assert (invite.email, invite.show_id) == ("jane@example.com", show_id)
    assert result["accept_url"].endswith(f"/invite/{invite.token}")


def test_the_two_answers_are_told_apart():
    """The form reads `added_name`, so the response model must not drop it."""
    [route] = [r for r in user_invites.router.routes if r.endpoint is user_invites.create_invite]
    assert route.response_model == UserInviteCreateResult | UserInviteAddedOut
