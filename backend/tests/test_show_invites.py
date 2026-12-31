"""*Create new* on a show's staff: a name, a role and an email (`routers/user_invites.py`).

Until 2026-12-30 an address with no account got a link that made one when it was
opened, and nobody was on the show until then. The owner asked for the record at once,
and an email that asks the person to confirm it (`account_setup.py`, migration 258).

Pinned without a database:

* somebody new has an account with no password, is on the show, and is emailed a link;
* a secretary joins the organization's staff instead where the office ticks that, and a
  scribe or gate steward goes on its crew as well;
* a show manager or secretary with an account goes on the show at once, in the table
  their own role names, and no link is made;
* somebody who works the show already is not added twice;
* nobody else's account is changed or added from here. They accept for themselves,
  from My Organizations;
* the office sees the link only while the account works nowhere else.

What needs one -- confirming, sending it again, and an account taken off before it is
confirmed -- is checked against a real database (docs/design/accounts.md).
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import account_setup
import routers.user_invites as user_invites
from models import ShowCompanyCrew, ShowGateSteward, ShowManager, ShowScribe, ShowSecretary, User, UserInvite
from schemas import StaffAddedOut, UserInviteCreate


class FakeDb:
    """The show exists, nothing is on file, and what is added is kept."""

    def __init__(self, show):
        self.show = show
        self.added = []
        self.commits = 0

    async def get(self, _model, _id):
        return self.show

    async def execute(self, _query):
        return SimpleNamespace(scalar_one_or_none=lambda: None)

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        for row in self.added:
            if isinstance(row, User) and row.id is None:
                row.id = uuid4()
                row.full_name = f"{row.first_name} {row.last_name}"

    async def commit(self):
        self.commits += 1


def _add(monkeypatch, role, account=None, works=False, join=False, everywhere=True, sent=True):
    """What pressing Create does. Answers with the database, the emails and the reply."""
    emails, joined = [], []
    organization = SimpleNamespace(id=uuid4(), name="Paint Club")

    async def allowed(*_args):
        return None

    async def found(_db, _email):
        return account

    async def working(_db, _show_id, _user_id, _role):
        return works

    async def managed(*_args):
        return organization

    async def onto_staff(company, user, _by, _db):
        joined.append((company, user))

    async def own_company(user, _db):
        joined.append((None, user))

    async def send(_db, invite):
        emails.append(invite)
        return sent

    async def reach(*_args):
        return True, everywhere

    monkeypatch.setattr(user_invites, "_assert_show_access", allowed)
    monkeypatch.setattr(user_invites, "_account_for", found)
    monkeypatch.setattr(user_invites, "works_show", working)
    monkeypatch.setattr(user_invites, "_managed_company", managed)
    monkeypatch.setattr(user_invites, "add_company_member", onto_staff)
    monkeypatch.setattr(user_invites, "place_in_company", own_company)
    monkeypatch.setattr(user_invites, "send_confirmation", send)
    monkeypatch.setattr(user_invites, "reach", reach)
    show = SimpleNamespace(id=uuid4(), company_id=organization.id)
    db = FakeDb(show)
    body = UserInviteCreate(
        first_name=" Jane ",
        last_name="Outside",
        email="Jane@Example.com",
        role=role,
        show_id=show.id,
        join_organization=join,
    )
    out = asyncio.run(
        user_invites.create_invite(body, x_api_key="k", x_user_id=str(uuid4()), x_user_role="SHOW_MANAGER", db=db)
    )
    return SimpleNamespace(db=db, show=show, organization=organization, emails=emails, joined=joined, out=out)


def _account(role, password="x"):
    return SimpleNamespace(
        id=uuid4(),
        role=role,
        full_name="Jane Outside",
        first_name="Jane",
        last_name="Outside",
        email="jane@example.com",
        hashed_password=password,
    )


def _of(db, kind):
    return [row for row in db.added if isinstance(row, kind)]


def test_somebody_new_is_on_the_show_at_once_and_asked_to_confirm(monkeypatch):
    done = _add(monkeypatch, "SHOW_SECRETARY")
    [account] = _of(done.db, User)
    assert (account.email, account.first_name, account.role) == ("jane@example.com", "Jane", "SHOW_SECRETARY")
    # Nobody signs in to it until they have chosen a password.
    assert account.hashed_password is None and account.is_approved
    [row] = _of(done.db, ShowSecretary)
    assert (row.show_id, row.user_id) == (done.show.id, account.id)
    # A guest on this show, in a company of their own.
    assert done.joined == [(None, account)]

    [invite] = _of(done.db, UserInvite)
    assert invite.confirms_user_id == account.id and invite.show_id == done.show.id
    assert done.emails == [invite]
    assert done.out.unconfirmed and done.out.email_sent is True
    assert done.out.accept_url.endswith(f"/invite/{invite.token}")
    assert done.out.joined is None


def test_a_secretary_can_join_the_organization_instead_of_one_show(monkeypatch):
    done = _add(monkeypatch, "SHOW_SECRETARY", join=True)
    [account] = _of(done.db, User)
    assert done.joined == [(done.organization, account)]
    # Its staff work every show it runs, with no row on each.
    assert _of(done.db, ShowSecretary) == []
    assert done.out.joined == "Paint Club"
    assert len(done.emails) == 1


@pytest.mark.parametrize("role,table", [("SCRIBE", ShowScribe), ("GATE_STEWARD", ShowGateSteward)])
def test_a_scribe_or_gate_steward_goes_on_the_crew_as_well(monkeypatch, role, table):
    done = _add(monkeypatch, role, join=True)
    [account] = _of(done.db, User)
    assert [r.user_id for r in _of(done.db, table)] == [account.id]
    [crew] = _of(done.db, ShowCompanyCrew)
    assert (crew.company_id, crew.user_id) == (done.organization.id, account.id)
    assert done.joined == [] and done.out.joined is None


def test_an_email_that_does_not_go_leaves_them_on_the_show_with_the_link(monkeypatch):
    done = _add(monkeypatch, "SHOW_SECRETARY", sent=False)
    assert len(_of(done.db, ShowSecretary)) == 1
    assert done.out.email_sent is False and done.out.accept_url


@pytest.mark.parametrize("role,table", [("SHOW_SECRETARY", ShowSecretary), ("SHOW_MANAGER", ShowManager)])
def test_office_staff_with_an_account_go_on_the_show(monkeypatch, role, table):
    account = _account(role)
    done = _add(monkeypatch, "SHOW_SECRETARY", account)
    [row] = done.db.added
    assert isinstance(row, table)
    assert (row.show_id, row.user_id) == (done.show.id, account.id)
    assert done.db.commits == 1
    assert (done.out.added_name, done.out.role) == ("Jane Outside", role)
    # Nothing to confirm, so nothing sent and no link.
    assert done.emails == []
    assert (done.out.unconfirmed, done.out.accept_url) == (False, None)


def test_an_account_another_office_made_is_emailed_and_its_link_not_shown(monkeypatch):
    """Whoever opened it would see that office's exhibitors, and this one's."""
    account = _account("SHOW_SECRETARY", password=None)
    done = _add(monkeypatch, "SHOW_SECRETARY", account, everywhere=False)
    assert len(done.emails) == 1
    assert done.out.unconfirmed and done.out.email_sent is True
    assert done.out.accept_url is None


def test_nobody_is_added_twice(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        _add(monkeypatch, "SHOW_SECRETARY", _account("SHOW_SECRETARY"), works=True)
    assert refused.value.status_code == 409
    assert "already works this show" in refused.value.detail


@pytest.mark.parametrize("role", ["EXHIBITOR", "TRAINER", "JUDGE", "SCRIBE", "GATE_STEWARD", "ADMIN"])
def test_nobody_elses_account_becomes_show_office(monkeypatch, role):
    with pytest.raises(HTTPException) as refused:
        _add(monkeypatch, "SHOW_SECRETARY", _account(role))
    assert refused.value.status_code == 409
    assert "My Organizations" in refused.value.detail


@pytest.mark.parametrize("invited", ["SCRIBE", "GATE_STEWARD"])
@pytest.mark.parametrize("role", ["SCRIBE", "GATE_STEWARD", "EXHIBITOR", "SHOW_SECRETARY"])
def test_a_scribe_with_an_account_comes_through_the_crew(monkeypatch, invited, role):
    with pytest.raises(HTTPException) as refused:
        _add(monkeypatch, invited, _account(role))
    assert refused.value.status_code == 409
    assert "My Organizations" in refused.value.detail


def test_the_answer_says_whether_there_is_anything_to_confirm():
    """The form reads these, so the response model must not drop them."""
    [route] = [r for r in user_invites.router.routes if r.endpoint is user_invites.create_invite]
    assert route.response_model is StaffAddedOut
    assert {"unconfirmed", "email_sent", "accept_url", "joined"} <= set(StaffAddedOut.model_fields)


def test_the_email_names_the_organization_or_the_one_show():
    def body(**kw):
        return account_setup.confirm_email(
            first_name="Jane", inviter="Dana Office", url="https://x/invite/t", **{"company_name": None, **kw}
        )

    subject, text = body(role="SHOW_SECRETARY", show_name="Spring Show", company_name="Paint Club")
    assert subject == "Confirm your GaitDesk account for Paint Club"
    assert "as a show secretary for Paint Club. You work every show Paint Club runs." in text
    assert "https://x/invite/t" in text

    subject, text = body(role="SCRIBE", show_name="Spring Show")
    assert subject == "Confirm your GaitDesk account for Spring Show"
    assert "as a scribe for Spring Show." in text and "every show" not in text


def test_an_account_somebody_has_confirmed_is_never_deleted():
    class Db:
        async def get(self, _model, _id):
            return _account("SHOW_SECRETARY")

    assert asyncio.run(account_setup.discard_unconfirmed(Db(), uuid4())) is False
