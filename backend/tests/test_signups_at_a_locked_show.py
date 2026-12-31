"""Nobody new at a show its office can't work: one locked until its organization is on Pro
again (the owner, 2026-12-30: "block sign ups on locked shows"), or frozen by an unpaid Pro+
renewal that no GaitDesk admin has extended (2026-12-31).

Which shows those are is `locked_without_pro` and `frozen_since`, pinned in
`test_plan_moves.py` and `test_plan_tiers.py`. These pin that a show's sign-up reads them,
and which of the exhibitor's doors ask.
"""
import asyncio
from datetime import date, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import show_companies
from routers import show_registration as door
from routers import shows
from self_entry import signup_paused_refusal
from show_companies import BASIC, PRO, PRO_PLUS, extend_pro_plus, signup_paused

TODAY = date.today()
SOON = TODAY + timedelta(days=30)
TRIAL_OVER = SimpleNamespace(plan=PRO, kind="trial", starts_on=TODAY - timedelta(60), ends_on=TODAY - timedelta(5))


def organization(plan=BASIC, *, renews=False, years=(), grants=(TRIAL_OVER,)):
    return SimpleNamespace(
        name="River City", plan=plan, renews_pro_plus=renews, subscriptions=list(years), grants=list(grants)
    )


def a_show(**rest):
    return SimpleNamespace(
        **{
            "id": uuid4(),
            "company_id": uuid4(),
            "status": "PUBLISHED",
            "made_on_pro": True,
            "is_testing": False,
            "start_date": SOON,
            "end_date": SOON,
            "entry_deadline": SOON,
            "self_entry_closes": "class_start",
            "self_entry_closes_on": None,
            **rest,
        }
    )


class Organizations:
    """Answers the one query `signup_paused` makes itself: which of them could be short of a
    plan. Every one it is given, so that the answer is never the query's."""

    def __init__(self, by_id):
        self.by_id, self.asked = by_id, 0

    async def execute(self, _statement):
        self.asked += 1
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: list(self.by_id)))


def paused(monkeypatch, org, *asked):
    async def plans_as_read(_db, ids):
        return {i: org for i in ids}

    monkeypatch.setattr(show_companies, "plans_as_read", plans_as_read)
    db = Organizations({s.company_id: org for s in asked})
    return asyncio.run(signup_paused(db, asked)), db.asked


def test_a_published_show_pro_ended_before_takes_nobody_new(monkeypatch):
    waiting = a_show()
    ran = a_show(start_date=TODAY - timedelta(6))
    on_basic, over = a_show(made_on_pro=False), a_show(status="COMPLETED")
    testing, nobodys = a_show(is_testing=True), a_show(company_id=None)
    assert paused(monkeypatch, organization(), waiting, ran, on_basic, over, testing, nobodys)[0] == {waiting.id}


YEAR = SimpleNamespace(starts_on=TODAY, ends_on=TODAY + timedelta(364))


@pytest.mark.parametrize("org", [organization(PRO), organization(renews=True, years=[YEAR])])
@pytest.mark.parametrize("starts", [SOON, TODAY - timedelta(1)])
def test_choosing_pro_or_pro_plus_opens_it_at_once_its_first_day_past_or_not(monkeypatch, org, starts):
    assert paused(monkeypatch, org, a_show(start_date=starts))[0] == set()


LAPSED = SimpleNamespace(starts_on=TODAY - timedelta(400), ends_on=TODAY - timedelta(36))


def test_one_frozen_by_an_unpaid_renewal_takes_nobody_new_whatever_it_was_made_on(monkeypatch):
    unpaid = organization(renews=True, years=[LAPSED], grants=())
    to_come, on_basic, testing = a_show(), a_show(made_on_pro=False), a_show(is_testing=True)
    running = a_show(status="ACTIVE", start_date=TODAY - timedelta(37), end_date=TODAY)
    ran_inside_the_year = a_show(status="ACTIVE", start_date=TODAY - timedelta(38), end_date=TODAY - timedelta(37))
    shut = paused(monkeypatch, unpaid, to_come, on_basic, testing, running, ran_inside_the_year)[0]
    assert shut == {to_come.id, on_basic.id, testing.id, running.id}


def test_a_year_a_gaitdesk_admin_extends_opens_it_for_as_long_as_the_days_last(monkeypatch):
    year = SimpleNamespace(**{**vars(LAPSED), "extended_from": None, "renewal_reminder_sent_at": None})
    unpaid = organization(renews=True, years=[year], grants=())
    extend_pro_plus(unpaid, year, 14, TODAY)
    show = a_show()
    assert paused(monkeypatch, unpaid, show)[0] == set()
    monkeypatch.setattr(show_companies, "utc_today", lambda: TODAY + timedelta(14))
    assert paused(monkeypatch, unpaid, show)[0] == {show.id}


def test_a_free_basic_trial_leaves_the_plan_it_chose_open(monkeypatch):
    trial = SimpleNamespace(plan=BASIC, kind="trial", starts_on=TODAY, ends_on=TODAY + timedelta(9))
    assert paused(monkeypatch, organization(PRO, grants=[TRIAL_OVER, trial]), a_show())[0] == set()


def test_a_list_of_shows_that_is_nobodys_or_over_costs_no_query(monkeypatch):
    assert paused(monkeypatch, organization(), a_show(status="COMPLETED"), a_show(company_id=None)) == (set(), 0)


@pytest.mark.parametrize("is_paused", [True, False])
def test_every_show_as_it_is_sent_says_so(monkeypatch, is_paused):
    show = a_show()

    async def which(_db, _shows):
        return {show.id} if is_paused else set()

    monkeypatch.setattr(shows, "signup_paused", which)
    monkeypatch.setattr(shows, "_serialize", lambda s, p: {"id": s.id, "signup_paused": p})
    assert asyncio.run(shows._payloads(None, [show])) == [{"id": show.id, "signup_paused": is_paused}]


# ── The exhibitor's doors ─────────────────────────────────────────────────────


class LetIn(Exception):
    """Raised by the first thing past the check."""


@pytest.fixture
def at_a_locked_show(monkeypatch):
    show = a_show()

    async def load_show(*_args, **_kwargs):
        return show

    async def locked(_db, asked):
        return {s.id for s in asked}

    async def let_in(*_args, **_kwargs):
        raise LetIn

    monkeypatch.setattr(door, "INTERNAL_API_KEY", "key")
    monkeypatch.setattr(door, "_load_published_show_or_403", load_show)
    monkeypatch.setattr(door, "signup_paused", locked)
    monkeypatch.setattr(door, "_load_exhibitor_for_user", let_in)
    return show


CALLER = {"x_api_key": "key", "x_user_id": str(uuid4()), "db": None}


def refused(call):
    with pytest.raises(HTTPException) as stopped:
        asyncio.run(call)
    assert (stopped.value.status_code, stopped.value.detail) == (403, signup_paused_refusal())


def test_no_class_and_no_futurity_can_be_entered(at_a_locked_show):
    body = door.ShowRegistrationCreate(entries=[door.ShowRegistrationItem(class_id=uuid4(), horse_id=uuid4())])
    refused(door.register_for_show(at_a_locked_show.id, body, **CALLER))
    futurity = door.FuturityEnrollRequest(futurity_id=uuid4(), horse_id=uuid4())
    refused(door.enroll_in_futurity(at_a_locked_show.id, futurity, **CALLER))


def test_an_entry_can_still_be_scratched_or_withdrawn_and_the_registration_cancelled(at_a_locked_show):
    for leaving in (
        door.withdraw_entry(at_a_locked_show.id, uuid4(), **CALLER),
        door.withdraw_from_futurity(at_a_locked_show.id, uuid4(), **CALLER),
        door.cancel_signup(at_a_locked_show.id, **CALLER),
    ):
        with pytest.raises(LetIn):
            asyncio.run(leaving)


@pytest.mark.parametrize("standing, let_in", [(None, False), ("cancelled", False), ("signed up", True)])
def test_nobody_new_signs_up_and_somebody_in_keeps_their_booking_to_change(
    monkeypatch, at_a_locked_show, standing, let_in
):
    row = standing and SimpleNamespace(
        registered_at="2026-06-01", cancelled_at="2026-06-02" if standing == "cancelled" else None
    )

    async def exhibitor(*_args):
        return SimpleNamespace(id=uuid4())

    async def entry(*_args):
        return row

    async def past_it(*_args):
        raise LetIn

    monkeypatch.setattr(door, "_load_exhibitor_for_user", exhibitor)
    monkeypatch.setattr(door, "_load_show_entry", entry)
    monkeypatch.setattr(door, "load_copy", past_it)
    call = door.save_signup(at_a_locked_show.id, door.ShowSignupBody(), **CALLER)
    if let_in:
        with pytest.raises(LetIn):
            asyncio.run(call)
    else:
        refused(call)


def test_a_registration_is_not_started_either(at_a_locked_show):
    class Db:
        async def get(self, _model, _id):
            return at_a_locked_show

        async def execute(self, _statement):
            raise LetIn

    asyncio.run(door.start_registration_draft(at_a_locked_show.id, user_id=str(uuid4()), db=Db()))


def test_the_reason_is_not_a_day_gone_by_nor_the_organizations_plan():
    said = signup_paused_refusal()["message"]
    assert "show office" in said
    assert not any(word in said for word in ("Pro", "plan", "closed after", "locked"))
