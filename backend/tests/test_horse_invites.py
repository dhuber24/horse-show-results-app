"""An owner invites a rider, or a new owner, by email, and only the account under
that address may accept (migration 235)."""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import routers.horse_invites as router
from horse_invites import (
    ACCEPTED,
    DECLINED,
    EXPIRED,
    OPEN,
    SUPERSEDED,
    WITHDRAWN,
    addressed_to,
    invite_email,
    invite_state,
    token_hash,
)
from routers.horse_access import HorseAccessRequestCreate
from routers.people import add_horse_rider, exhibitors_router
from schemas import HorseRiderCreate

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
OWNER = uuid4()


def _invite(**changes):
    values = dict(
        id=uuid4(),
        kind="rider",
        horse_id=uuid4(),
        email="jane@example.com",
        invited_by_exhibitor_id=OWNER,
        invited_by_name="Pat Owner",
        message=None,
        expires_at=NOW + timedelta(days=30),
        accepted_at=None,
        accepted_exhibitor_id=None,
        declined_at=None,
        withdrawn_at=None,
    )
    values.update(changes)
    invite = SimpleNamespace(**values)
    invite.horse = SimpleNamespace(id=invite.horse_id, name="Dun It Right", owner_exhibitor_id=OWNER)
    return invite


# ── The rules ─────────────────────────────────────────────────────────────────


def test_an_invite_is_open_until_it_is_answered_withdrawn_or_runs_out():
    assert invite_state(_invite(), OWNER, NOW) == OPEN
    assert invite_state(_invite(accepted_at=NOW), OWNER, NOW) == ACCEPTED
    assert invite_state(_invite(declined_at=NOW), OWNER, NOW) == DECLINED
    assert invite_state(_invite(withdrawn_at=NOW), OWNER, NOW) == WITHDRAWN
    assert invite_state(_invite(expires_at=NOW - timedelta(seconds=1)), OWNER, NOW) == EXPIRED


def test_once_the_horse_has_another_owner_the_former_owners_invites_stop():
    assert invite_state(_invite(), uuid4(), NOW) == SUPERSEDED
    assert invite_state(_invite(), None, NOW) == SUPERSEDED
    assert invite_state(_invite(invited_by_exhibitor_id=None), OWNER, NOW) == SUPERSEDED


def test_an_accepted_invite_stays_accepted_after_the_horse_is_sold():
    assert invite_state(_invite(accepted_at=NOW), uuid4(), NOW) == ACCEPTED


def test_the_invite_is_for_the_account_under_its_address_whatever_its_case():
    invite = _invite()
    assert addressed_to(invite, "Jane@Example.com ")
    assert not addressed_to(invite, "jane@example.org")
    assert not addressed_to(invite, None)


def test_the_rider_email_says_who_invited_them_to_ride_what_and_for_whom_the_link_is():
    subject, body = invite_email(
        kind="rider", inviter="Pat Owner", horse_name="Dun It Right", url="https://x/horse-invites/t"
    )
    assert subject == "Pat Owner invited you to ride Dun It Right on GaitDesk"
    assert "https://x/horse-invites/t" in body
    assert "this address only" in body
    assert "making one first" in body


def test_the_transfer_email_says_they_would_become_the_owner_and_carries_the_note():
    subject, body = invite_email(
        kind="transfer", inviter="Pat Owner", horse_name="Dun It Right", url="u", note="Sold in June"
    )
    assert subject == "Pat Owner is transferring Dun It Right to you on GaitDesk"
    assert "owner of record" in body
    assert "Sold in June" in body


# ── No list of everybody ──────────────────────────────────────────────────────


def test_no_signed_in_account_can_list_every_exhibitors_name():
    assert not any(route.path == "/exhibitors/names" for route in exhibitors_router.routes)


@pytest.mark.parametrize("role", ["EXHIBITOR", "TRAINER", "SHOW_MANAGER", "SHOW_SECRETARY"])
def test_only_an_admin_adds_a_rider_without_asking_them(role):
    with pytest.raises(HTTPException) as refused:
        asyncio.run(
            add_horse_rider(
                horse_id=uuid4(),
                body=HorseRiderCreate(exhibitor_id=uuid4()),
                user_id=str(uuid4()),
                x_user_role=role,
                db=None,
            )
        )
    assert refused.value.status_code == 403
    assert refused.value.detail["code"] == "RIDERS_ARE_INVITED"


def test_a_transfer_is_no_longer_opened_as_a_horse_request():
    with pytest.raises(ValidationError):
        HorseAccessRequestCreate(horse_id=uuid4(), kind="transfer")
    assert HorseAccessRequestCreate(horse_id=uuid4(), kind="link").kind == "link"


# ── Answering ─────────────────────────────────────────────────────────────────


class _Db:
    def __init__(self, horse=None):
        self.horse = horse
        self.commits = 0
        self.added = []

    async def get(self, _model, _id):
        return self.horse

    async def execute(self, _query):
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: []), first=lambda: None)

    def add(self, row):
        self.added.append(row)

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        pass

    async def refresh(self, _row):
        pass


def _signed_in(monkeypatch, email, exhibitor=SimpleNamespace(id=uuid4(), full_name="Jane Rider")):
    user = SimpleNamespace(id=uuid4(), email=email)

    async def caller(_user_id, _db):
        return user, exhibitor

    monkeypatch.setattr(router, "_caller", caller)
    monkeypatch.setattr(router, "_now", lambda: NOW)
    linked = []

    async def ensure_link(exhibitor_id, horse_id, _db):
        linked.append((exhibitor_id, horse_id))

    monkeypatch.setattr(router, "_ensure_profile_link", ensure_link)
    return exhibitor, linked


def _answer(invite, action, db=None):
    return asyncio.run(router._answer(db or _Db(), invite, str(uuid4()), action))


def _refusal(invite, action, db=None):
    with pytest.raises(HTTPException) as refused:
        _answer(invite, action, db)
    return refused.value.status_code, refused.value.detail["code"]


def test_somebody_else_signed_in_cannot_accept_or_decline_it(monkeypatch):
    _signed_in(monkeypatch, "someone@example.com")
    db = _Db()
    invite = _invite()
    assert _refusal(invite, "accept", db) == (403, "NOT_YOUR_INVITE")
    assert _refusal(invite, "decline", db) == (403, "NOT_YOUR_INVITE")
    assert db.commits == 0 and invite.accepted_at is None and invite.declined_at is None


def test_accepting_a_rider_invite_puts_the_horse_on_their_profile(monkeypatch):
    exhibitor, linked = _signed_in(monkeypatch, "JANE@example.com")
    invite = _invite()
    out = _answer(invite, "accept")
    assert out["state"] == ACCEPTED
    assert linked == [(exhibitor.id, invite.horse_id)]
    assert invite.accepted_exhibitor_id == exhibitor.id
    assert invite.horse.owner_exhibitor_id == OWNER


def test_accepting_a_transfer_makes_them_the_owner(monkeypatch):
    exhibitor, linked = _signed_in(monkeypatch, "jane@example.com")
    invite = _invite(kind="transfer")
    _answer(invite, "accept")
    assert invite.horse.owner_exhibitor_id == exhibitor.id
    assert linked == [(exhibitor.id, invite.horse_id)]


def test_declining_changes_nothing_but_the_invite(monkeypatch):
    _exhibitor, linked = _signed_in(monkeypatch, "jane@example.com")
    invite = _invite(kind="transfer")
    assert _answer(invite, "decline")["state"] == DECLINED
    assert invite.declined_at == NOW
    assert invite.horse.owner_exhibitor_id == OWNER and linked == []


def test_an_account_with_no_exhibitor_profile_can_decline_but_not_accept(monkeypatch):
    _signed_in(monkeypatch, "jane@example.com", exhibitor=None)
    assert _refusal(_invite(), "accept") == (403, "NOT_AN_EXHIBITOR")
    assert _answer(_invite(), "decline")["state"] == DECLINED


@pytest.mark.parametrize(
    "changes, refusal",
    [
        ({"accepted_at": NOW}, (410, "INVITE_USED")),
        ({"declined_at": NOW}, (410, "INVITE_DECLINED")),
        ({"withdrawn_at": NOW}, (410, "INVITE_WITHDRAWN")),
        ({"expires_at": NOW - timedelta(days=1)}, (410, "INVITE_EXPIRED")),
        ({"invited_by_exhibitor_id": uuid4()}, (409, "HORSE_CHANGED_HANDS")),
    ],
)
def test_a_closed_invite_cannot_be_answered(monkeypatch, changes, refusal):
    _signed_in(monkeypatch, "jane@example.com")
    assert _refusal(_invite(**changes), "accept") == refusal


# ── Sending ───────────────────────────────────────────────────────────────────


def _send(monkeypatch, horse, email="jane@example.com", kind="rider", caller_email="pat@example.com"):
    owner = SimpleNamespace(id=OWNER, full_name="Pat Owner")
    _signed_in(monkeypatch, caller_email, exhibitor=owner)
    sent = []

    async def send_email(to, subject, body):
        sent.append((to, subject, body))
        return True

    monkeypatch.setattr(router, "send_email", send_email)
    db = _Db(horse=horse)
    body = router.InviteCreate(horse_id=horse.id, kind=kind, email=email)
    return asyncio.run(router.send_invite(body=body, user_id=str(uuid4()), db=db)), db, sent


def _horse(owner=OWNER):
    return SimpleNamespace(id=uuid4(), name="Dun It Right", owner_exhibitor_id=owner)


def test_the_owner_invites_by_address_and_the_email_carries_the_link(monkeypatch):
    out, db, sent = _send(monkeypatch, _horse(), email=" Jane@Example.com ")
    [invite] = db.added
    assert invite.email == "jane@example.com" and invite.kind == "rider"
    assert out["invite"]["state"] == OPEN and out["email_sent"] is True
    [(to, _subject, body)] = sent
    assert to == "jane@example.com" and out["invite_url"] in body
    # Only the hash of the link's token is kept.
    token = out["invite_url"].rsplit("/", 1)[1]
    assert invite.token_hash == token_hash(token) != token


def test_only_the_owner_invites_people_to_a_horse(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        _send(monkeypatch, _horse(owner=uuid4()))
    assert refused.value.detail["code"] == "NOT_YOUR_HORSE"


@pytest.mark.parametrize("email, code", [("not an address", "INVITE_EMAIL"), ("PAT@example.com", "OWN_EMAIL")])
def test_an_address_that_is_not_one_or_is_the_owners_own_is_refused(monkeypatch, email, code):
    with pytest.raises(HTTPException) as refused:
        _send(monkeypatch, _horse(), email=email)
    assert refused.value.detail["code"] == code
