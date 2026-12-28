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
import routers.people as people
from horse_relationships import member_key
from models import JointMembershipRequest
from schemas import JointRequestCreate
from tests.test_membership_cards import (
    AMATEUR, APHA, INDIVIDUAL, JUNE, THIS_YEAR, WALK_TROT, _MembershipDb, _update, a_membership,
)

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

def _send(monkeypatch, state="found", db=None, email_answers=(None,), number="123-456", as_user=BO_USER,
          own=None, on_theirs=()):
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

    async def my_own(*_args):
        return own

    async def members(*_args):
        return list(on_theirs)

    for name, fake in {
        "_state": the_state, "holders_of": holders, "send_email": send, "_check_exhibitor_access": access,
        "joint_or_refuse": fine, "their_membership": my_own, "joined_members": members,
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


def test_a_primary_member_with_people_on_theirs_cannot_ask_to_join_another(monkeypatch):
    primary, db = a_membership(primary=True), _Db()
    with pytest.raises(HTTPException) as refused:
        _send(monkeypatch, db=db, own=primary, on_theirs=[a_membership(joint=True)])
    assert refused.value.status_code == 409 and not db.added
    _send(monkeypatch, own=primary)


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


def test_somebody_with_people_on_their_own_is_not_put_on_another(monkeypatch):
    async def on_his(*_args):
        return [a_membership(joint=True)]

    monkeypatch.setattr(router, "joined_members", on_his)
    request, his = a_request(), a_membership(number="999", primary=True)
    rows = {ANN: a_membership(number="123456"), BO: his}
    with pytest.raises(HTTPException) as refused:
        _answer(monkeypatch, request, rows=rows)
    assert refused.value.status_code == 409 and request.accepted_at is None and not his.is_joint
    # Denying it is still theirs to do.
    assert _answer(monkeypatch, request, "decline", rows=rows)[0] == {"state": "declined"}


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


# ── The primary member ends it ────────────────────────────────────────────────

def _ending(monkeypatch, members):
    """What the endpoints do to the people on a membership, in order. Bo's email
    does not go out."""
    log = []

    async def on_it(_db, holder):
        assert holder.member_number == "123456"  # looked for before anything changes
        return members

    async def end(_db, _holder, gone, _now):
        log.append(("end", *gone))
        return ["a notice"]

    async def mail(notices):
        log.append(("mail", *notices))
        return ["Bo Rider"] if notices else []

    for name, fake in {"joined_members": on_it, "end_joint_membership": end, "email_removed": mail}.items():
        monkeypatch.setattr(people, name, fake)
    return log


def _stop(monkeypatch, members, **body):
    log = _ending(monkeypatch, members)

    async def commit(_self):
        log.append("commit")

    monkeypatch.setattr(_MembershipDb, "commit", commit)
    row = a_membership(number="123456", primary=True)
    out, _ = _update(row, **body)
    return row, log, out


def _remove(monkeypatch, row, members=()):
    log = _ending(monkeypatch, list(members))

    class _Row:
        async def get(self, _model, _id):
            return row

        async def delete(self, gone):
            log.append(("delete", gone))

        async def commit(self):
            log.append("commit")

    out = asyncio.run(people.delete_exhibitor_registration(
        row.exhibitor_id, row.id, db=_Row(), x_user_id="admin", x_user_role="ADMIN", x_api_key="key",
    ))
    return log, out


OFF = {"is_joint": False, "is_joint_primary": False}


def test_a_primary_member_is_warned_before_the_others_are_taken_off(monkeypatch):
    members = [a_membership(joint=True)]
    with pytest.raises(HTTPException) as refused:
        _stop(monkeypatch, members, **OFF)
    assert refused.value.status_code == 409
    row, log, out = _stop(monkeypatch, members, **OFF, remove_joint_members=True)
    # Nobody is told of a removal that was not saved.
    assert log == [("end", *members), "commit", ("mail", "a notice")]
    assert not row.is_joint_primary and row.member_number == "123456" and out.not_emailed == ["Bo Rider"]


def test_with_nobody_on_it_there_is_nothing_to_confirm(monkeypatch):
    row, _, _ = _stop(monkeypatch, [], **OFF)
    assert not row.is_joint_primary


def test_the_flag_alone_removes_and_emails_nobody(monkeypatch):
    row, log, out = _stop(monkeypatch, [a_membership(joint=True)], remove_joint_members=True)
    assert row.is_joint_primary and log == ["commit", ("mail",)] and out.not_emailed == []


def test_removing_a_primary_members_leaves_the_others_nothing(monkeypatch):
    hers, his = a_membership(number="123456", primary=True), a_membership(joint=True)
    log, out = _remove(monkeypatch, hers, [his])
    assert log == [("end", his), ("delete", hers), "commit", ("mail", "a notice")]
    assert out.not_emailed == ["Bo Rider"]


@pytest.mark.parametrize("joint", [True, False])
def test_removing_any_other_membership_reaches_nobody_else(monkeypatch, joint):
    row = a_membership(number="123456", joint=joint)
    log, out = _remove(monkeypatch, row, [a_membership(joint=True)])
    assert log == [("delete", row), "commit", ("mail",)] and out.not_emailed == []


def test_somebody_taken_off_is_told_who_ended_it_and_what_went():
    url = "https://gaitdesk.example/profile?tab=memberships"
    said = dict(primary="Ann Rider", code="AQHA", called="Skill Level", url=url)
    subject, body = rules.removal_email(**said, card="Amateur")
    assert subject == "Ann Rider is no longer sharing their AQHA membership with you on GaitDesk"
    # The association's own name for the card, and never a number.
    assert "Your Skill Level on it, Amateur, was removed too." in body and url in body
    assert "Skill Level" not in rules.removal_email(**said, card=None)[1]


def test_the_primary_member_hears_who_no_email_reached(monkeypatch):
    went = {"ann@example.com": True, "bo@example.com": False, None: None}

    async def send(to, _subject, _body):
        return went[to]

    monkeypatch.setattr(rules, "send_email", send)
    notices = [rules.RemovalNotice(name, to, "subject", "body") for name, to in zip(("Ann", "Bo", "Cy"), went)]
    assert asyncio.run(rules.email_removed(notices)) == ["Bo", "Cy"]
    assert asyncio.run(rules.email_removed([])) == []


def test_the_key_is_the_one_the_table_takes():
    assert member_key("123-456") == a_request().member_key
