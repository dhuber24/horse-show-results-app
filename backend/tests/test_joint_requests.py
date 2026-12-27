"""Asking to be put on somebody's joint membership (migration 247): the number
has to be on GaitDesk, its holder answers signed in as themselves, and nothing
changes until they accept."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import joint_requests as rules
import routers.joint_requests as router
from horse_relationships import member_key
from models import JointMembershipRequest
from schemas import JointRequestCreate
from tests.test_membership_cards import AMATEUR, APHA, INDIVIDUAL, JUNE, THIS_YEAR, WALK_TROT, a_membership

ANN, BO = uuid4(), uuid4()
ANN_USER, BO_USER = str(uuid4()), str(uuid4())
PEOPLE = {
    ANN: SimpleNamespace(id=ANN, user_id=ANN_USER, full_name="Ann Rider"),
    BO: SimpleNamespace(id=BO, user_id=BO_USER, full_name="Bo Rider"),
}


def a_request(**over):
    row = dict(
        id=uuid4(), requester_exhibitor_id=BO, association_id=APHA.id, member_number="123-456", member_key="123456",
        card=None, card_id=None, card_name=None, card_expires_at=None, email_sent=None,
        accepted_at=None, declined_at=None, withdrawn_at=None, answered_by_exhibitor_id=None,
    )
    return SimpleNamespace(**{**row, **over})


class _Db:
    """The rows a request touches, kept in memory."""

    def __init__(self, request=None, sent_today=0, earlier=()):
        self.request, self.sent_today, self.earlier = request, sent_today, list(earlier)
        self.added, self.commits = [], 0

    async def get(self, model, key, with_for_update=False):
        if model is JointMembershipRequest:
            return self.request if self.request and self.request.id == key else None
        return PEOPLE.get(key)

    async def scalar(self, _query):
        return self.sent_today

    async def execute(self, _query):
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: self.earlier))

    async def refresh(self, row, _names):
        row.association = SimpleNamespace(code="APHA")

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        pass

    async def commit(self):
        self.commits += 1


# ── What accepting does ───────────────────────────────────────────────────────

def test_accepting_makes_one_a_joint_member_and_the_other_the_primary():
    hers, his = a_membership(number="123456", kind=INDIVIDUAL), a_membership(AMATEUR, number="999", kind=INDIVIDUAL)
    rules.accept(a_request(), hers, his)
    assert (hers.is_joint, hers.is_joint_primary, hers.member_number) == (False, True, "123456")
    # Her number and her date; his card is his own, and stays.
    assert (his.is_joint, his.is_joint_primary, his.member_number, his.expires_at) == (True, False, "123456", JUNE)
    assert (his.membership_type, his.card) == (None, AMATEUR)


def test_the_card_sent_with_the_request_goes_on_the_membership():
    his = a_membership(AMATEUR)
    rules.accept(a_request(card=WALK_TROT, card_id=WALK_TROT.id, card_expires_at=THIS_YEAR), a_membership(life=True), his)
    assert (his.card, his.card_expires_at) == (WALK_TROT, THIS_YEAR)
    assert (his.is_life, his.expires_at) == (True, None)


# ── Asking ────────────────────────────────────────────────────────────────────

def _send(monkeypatch, state="found", db=None, email_answers=(None,), number="123-456", as_user=BO_USER):
    mail = []
    answers = list(email_answers)

    async def the_state(*_args):
        return state

    async def holders(*_args):
        return [(None, f"holder{i}@example.com") for i in range(len(email_answers))]

    async def send(to, subject, body):
        mail.append((to, subject, body))
        return answers.pop(0)

    async def access(exhibitor_id, user_id, role, _db):
        if role != "ADMIN" and PEOPLE[exhibitor_id].user_id != user_id:
            raise HTTPException(403, "Access denied")

    async def fine(*_args):
        return True

    for name, fake in {
        "_state": the_state, "holders_of": holders, "send_email": send, "_check_exhibitor_access": access,
        "joint_or_refuse": fine,
    }.items():
        monkeypatch.setattr(router, name, fake)
    db = db or _Db()
    body = JointRequestCreate(association_id=APHA.id, member_number=number)
    out = asyncio.run(router.send_joint_request(BO, body, user_id=as_user, x_user_role="EXHIBITOR", db=db))
    return out, db, mail


def test_the_holder_is_emailed_a_link_to_their_memberships(monkeypatch):
    out, db, mail = _send(monkeypatch, email_answers=(True,))
    (request,) = db.added
    assert (request.member_key, request.requester_exhibitor_id) == ("123456", BO)
    (to, subject, body), = mail
    assert to == "holder0@example.com"
    assert subject == "Bo Rider asks to join your APHA membership on GaitDesk"
    assert f"/profile?tab=memberships&request={request.id}" in body and "Sign in to accept or deny it" in body
    # The number is not repeated in the mail.
    assert "123" not in body.replace(str(request.id), "")
    assert (out["state"], out["email_sent"]) == ("open", True)


@pytest.mark.parametrize("answers, said", [((None,), None), ((False,), False), ((False, True), True)])
def test_the_asker_is_told_when_no_email_went(monkeypatch, answers, said):
    out, _, mail = _send(monkeypatch, email_answers=answers)
    assert out["email_sent"] is said and len(mail) == len(answers)


@pytest.mark.parametrize("state, status", [("missing", 422), ("own", 422), ("pending", 409), ("accepted", 409)])
def test_only_a_number_somebody_else_has_can_be_asked(monkeypatch, state, status):
    db = _Db()
    with pytest.raises(HTTPException) as refused:
        _send(monkeypatch, state, db)
    assert refused.value.status_code == status and not db.added and not db.commits


def test_asking_again_takes_the_earlier_one_off(monkeypatch):
    earlier = [a_request(member_key="777"), a_request(declined_at="then")]
    _send(monkeypatch, db=_Db(earlier=earlier))
    assert all(r.withdrawn_at is not None for r in earlier)


def test_a_day_has_a_limit_and_nobody_asks_for_somebody_else(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        _send(monkeypatch, db=_Db(sent_today=rules.MAX_REQUESTS_PER_DAY))
    assert refused.value.status_code == 429
    with pytest.raises(HTTPException) as refused:
        _send(monkeypatch, as_user=ANN_USER)
    assert refused.value.status_code == 403


# ── Answering ─────────────────────────────────────────────────────────────────

def _answer(monkeypatch, request, action="accept", *, who=ANN, user=ANN_USER, rows=None):
    rows = rows if rows is not None else {ANN: a_membership(number="123456")}

    async def membership(_db, exhibitor_id, _association_id):
        return rows.get(exhibitor_id)

    async def nobody(*_args):
        return {}

    monkeypatch.setattr(router, "their_membership", membership)
    monkeypatch.setattr(router, "joint_people", nobody)
    db = _Db(request)
    out = asyncio.run(router.answer_joint_request(who, request.id, action, user_id=user, db=db))
    return out, db, rows


def test_accepting_writes_both_memberships(monkeypatch):
    request = a_request()
    out, db, rows = _answer(monkeypatch, request)
    (his,) = db.added
    assert (his.exhibitor_id, his.is_joint, his.member_number, his.expires_at) == (BO, True, "123456", JUNE)
    assert out["registration"].is_joint_primary and rows[ANN].is_joint_primary
    assert request.accepted_at and request.answered_by_exhibitor_id == ANN and db.commits == 1


def test_denying_changes_neither(monkeypatch):
    request = a_request()
    out, db, rows = _answer(monkeypatch, request, "decline")
    assert out == {"state": "declined"} and request.declined_at and not db.added
    assert not rows[ANN].is_joint_primary


@pytest.mark.parametrize("who, user, status", [
    (ANN, BO_USER, 403),      # signed in as somebody else, an admin included
    (BO, BO_USER, 404),       # the asker cannot answer their own
])
def test_only_the_holder_answers(monkeypatch, who, user, status):
    request = a_request()
    with pytest.raises(HTTPException) as refused:
        _answer(monkeypatch, request, who=who, user=user,
                rows={ANN: a_membership(number="123456"), BO: a_membership(number="123456")})
    assert refused.value.status_code == status and request.accepted_at is None


@pytest.mark.parametrize("row", [None, a_membership(number="999"), a_membership(number="123456", joint=True)])
def test_somebody_without_the_number_as_their_own_does_not_find_it(monkeypatch, row):
    with pytest.raises(HTTPException) as refused:
        _answer(monkeypatch, a_request(), rows={ANN: row})
    assert refused.value.status_code == 404


@pytest.mark.parametrize("closed", ["accepted_at", "declined_at", "withdrawn_at"])
def test_an_answered_or_withdrawn_request_is_closed(monkeypatch, closed):
    with pytest.raises(HTTPException) as refused:
        _answer(monkeypatch, a_request(**{closed: "then"}))
    assert refused.value.status_code == 409


# ── Saving one ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("agreed", [True, False])
def test_a_joint_membership_is_saved_only_once_accepted(monkeypatch, agreed):
    async def accepted(*_args):
        return agreed

    async def holders(*_args):
        return [(a_membership(number="123456"), "ann@example.com")]

    monkeypatch.setattr(rules, "is_accepted", accepted)
    monkeypatch.setattr(rules, "holders_of", holders)
    saving = rules.require_accepted(None, BO, APHA.id, "123456")
    if agreed:
        assert asyncio.run(saving) == (False, JUNE)
        return
    with pytest.raises(HTTPException) as refused:
        asyncio.run(saving)
    assert refused.value.status_code == 409


def test_the_key_is_the_one_the_table_takes():
    assert member_key("123-456") == a_request().member_key
