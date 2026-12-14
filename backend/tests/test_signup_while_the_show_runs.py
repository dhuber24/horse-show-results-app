"""Signing up online at a show that is already running (the owner's call, 2026-12-14).

An office may take sign-ups on any day of its show, up to its last. Somebody's first
sign-up books what is still on offer; once they are signed up, what they booked is the
office's to change. When each is open is `self_entry.signup_open`, pinned in
`test_self_entry.py`; these pin who asks it, and the days an office may name.
"""
import asyncio
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from routers import show_registration, shows
from schemas import SIGNUP_DEADLINE_AFTER_END, ShowCreate, ShowUpdate
from stabling import still_bookable

TODAY = date.today()
YESTERDAY, TOMORROW = TODAY - timedelta(days=1), TODAY + timedelta(days=1)


class PastTheGate(Exception):
    """Raised by the first thing `save_signup` does once it has let somebody in."""


def sign_up(monkeypatch, *, status, deadline, entry):
    show = SimpleNamespace(id=uuid4(), status=status, entry_deadline=deadline)
    asked_for = {}

    async def load_show(_show_id, _db, allowed=frozenset({"PUBLISHED"})):
        asked_for["allowed"] = allowed
        return show

    async def load_exhibitor(_user_id, _db):
        return SimpleNamespace(id=uuid4())

    async def load_entry(*_args):
        return entry

    async def let_in(*_args):
        raise PastTheGate

    monkeypatch.setattr(show_registration, "INTERNAL_API_KEY", "key")
    monkeypatch.setattr(show_registration, "_load_published_show_or_403", load_show)
    monkeypatch.setattr(show_registration, "_load_exhibitor_for_user", load_exhibitor)
    monkeypatch.setattr(show_registration, "_load_show_entry", load_entry)
    monkeypatch.setattr(show_registration, "load_copy", let_in)
    try:
        asyncio.run(
            show_registration.save_signup(
                show.id, show_registration.ShowSignupBody(), x_api_key="key", x_user_id=str(uuid4()), db=None
            )
        )
    finally:
        assert "ACTIVE" in asked_for["allowed"]


def signed_up(cancelled=False):
    return SimpleNamespace(registered_at="2026-06-01", cancelled_at="2026-06-02" if cancelled else None)


def put_on_by_the_office():
    return SimpleNamespace(registered_at=None, cancelled_at=None)


@pytest.mark.parametrize("entry", [None, put_on_by_the_office(), signed_up(cancelled=True)])
@pytest.mark.parametrize("deadline", [TODAY, TOMORROW])
def test_somebody_new_may_sign_up_at_a_running_show_through_its_last_day_to(monkeypatch, entry, deadline):
    with pytest.raises(PastTheGate):
        sign_up(monkeypatch, status="ACTIVE", deadline=deadline, entry=entry)


@pytest.mark.parametrize("deadline", [YESTERDAY, None])
def test_nobody_new_signs_up_at_a_running_show_after_that_or_where_no_day_was_named(monkeypatch, deadline):
    with pytest.raises(HTTPException) as refused:
        sign_up(monkeypatch, status="ACTIVE", deadline=deadline, entry=None)
    assert refused.value.status_code == 403
    assert refused.value.detail["code"] == "SIGNUP_CLOSED"


def test_somebody_signed_up_leaves_their_bookings_to_the_office_once_the_show_runs(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        sign_up(monkeypatch, status="ACTIVE", deadline=TOMORROW, entry=signed_up())
    assert refused.value.status_code == 409
    assert refused.value.detail["code"] == "BOOKINGS_CLOSED"


def test_and_changes_them_until_then_whatever_the_last_day_to_sign_up_was(monkeypatch):
    with pytest.raises(PastTheGate):
        sign_up(monkeypatch, status="PUBLISHED", deadline=YESTERDAY, entry=signed_up())


# ── What is left to book ──────────────────────────────────────────────────


def period(move_in, move_out):
    return SimpleNamespace(id=uuid4(), name="Weekend", move_in_date=move_in, move_out_date=move_out)


def line(of=None, *, unit="per_stall", stall_kind="box", code=None):
    return SimpleNamespace(
        id=uuid4(),
        code=code,
        unit=unit,
        label=unit,
        stall_kind=stall_kind,
        stall_period_id=of.id if of else None,
    )


def left(*fees, periods=()):
    return still_bookable(fees, {p.id: p for p in periods}, TODAY)


def test_a_stall_for_the_whole_show_shavings_and_camping_are_still_on_offer():
    fees = [line(), line(unit="per_bag", stall_kind=None), line(unit="per_night", stall_kind=None)]
    assert left(*fees) == fees


def test_a_stall_period_is_on_offer_through_its_last_day():
    over, ending, ahead = (
        period(TODAY - timedelta(days=4), YESTERDAY),
        period(TODAY - timedelta(days=4), TODAY),
        period(TOMORROW, TOMORROW),
    )
    fees = [line(over), line(ending), line(ahead)]
    assert left(*fees, periods=(over, ending, ahead)) == fees[1:]


def test_moving_in_early_is_off_once_the_stall_is_open_anyway():
    here, ahead = period(TODAY, TOMORROW), period(TOMORROW, TOMORROW)
    early = {"stall_kind": None, "code": "early_move_in"}
    whole_show, for_this_one, for_the_next = line(**early), line(here, **early), line(ahead, **early)
    assert left(whole_show, for_this_one, for_the_next, periods=(here, ahead)) == [for_the_next]


# ── The day an office may name ────────────────────────────────────────────


def new_show(deadline):
    return ShowCreate(
        name="S",
        show_type_id=uuid4(),
        start_date=date(2027, 8, 20),
        end_date=date(2027, 8, 22),
        entry_deadline=deadline,
    )


@pytest.mark.parametrize("deadline", [date(2027, 8, 1), date(2027, 8, 20), date(2027, 8, 22)])
def test_a_new_show_may_take_sign_ups_through_its_last_day(deadline):
    assert new_show(deadline).entry_deadline == deadline


def test_and_not_after_it():
    with pytest.raises(ValidationError, match="no later than the show's last day"):
        new_show(date(2027, 8, 23))


class Saved(Exception):
    """Raised by the first thing `update_show` asks the database after its checks."""


class _Db:
    def __init__(self, show):
        self.show = show

    async def get(self, _model, _id):
        return self.show

    async def _asked(self, *_args, **_kwargs):
        raise Saved

    execute = scalar = flush = commit = _asked


def move(monkeypatch, *, ends=date(2027, 8, 22), status="ACTIVE", **changes):
    async def nothing(*_args, **_kwargs):
        return None

    monkeypatch.setattr(shows, "_assert_show_access", nothing)
    show = MagicMock(
        status=status, start_date=date(2027, 8, 20), end_date=ends, entry_deadline=date(2027, 8, 21)
    )
    asyncio.run(
        shows.update_show(
            uuid4(), ShowUpdate(**changes), x_api_key="k", x_user_id="u", x_user_role="SHOW_MANAGER", db=_Db(show)
        )
    )


@pytest.mark.parametrize("status", ["PUBLISHED", "ACTIVE"])
def test_an_office_may_move_the_day_up_to_the_shows_last_even_while_it_runs(monkeypatch, status):
    with pytest.raises(Saved):
        move(monkeypatch, status=status, entry_deadline=date(2027, 8, 22))


@pytest.mark.parametrize(
    "changes",
    [{"entry_deadline": date(2027, 8, 23)}, {"end_date": date(2027, 8, 20)}],
    ids=["the day moved past the end", "the end moved before the day"],
)
def test_the_day_is_never_left_after_the_show_is_over(monkeypatch, changes):
    with pytest.raises(HTTPException) as refused:
        move(monkeypatch, **changes)
    assert refused.value.status_code == 422
    assert refused.value.detail == SIGNUP_DEADLINE_AFTER_END


@pytest.mark.parametrize(
    "status, says", [("ACTIVE", "under way"), ("COMPLETED", "open for registration")]
)
def test_a_change_only_the_office_makes_says_so_at_a_running_show(status, says):
    """A back number, a futurity or a cancellation: refused, but not as if nobody
    could register, since a running show may still be taking sign-ups."""
    db = MagicMock()

    async def execute(_query):
        return SimpleNamespace(scalar_one_or_none=lambda: SimpleNamespace(status=status))

    db.execute = execute
    with pytest.raises(HTTPException) as refused:
        asyncio.run(show_registration._load_published_show_or_403(uuid4(), db))
    assert refused.value.status_code == 403
    assert says in refused.value.detail
