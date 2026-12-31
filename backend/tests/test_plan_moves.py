"""Moving down from GaitDesk Pro (the owner, 2026-12-30): a show made on Pro can't be kept
on Basic. The move waits while a show is published or in progress, and deletes the drafts
made on Pro once they have been named and confirmed. Where Pro ends on its own, a show
made on it that hasn't started is locked until the organization is on Pro again; a draft
can be deleted instead."""
import asyncio
from datetime import date, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from models import Show
import show_companies
from plan_moves import PlanMove, plan_move, refuse_move
from show_companies import (
    BASIC,
    FREE,
    PRO,
    PRO_PLUS,
    grant_email,
    grant_reminder_email,
    includes_pro,
    locked_without_pro,
    plan_confirmation_email,
    pro_ended_on,
    pro_ends_on,
    renewal_reminder_email,
    show_needs_pro,
    shows_made_on_pro,
)
from subscription_prices import STARTING_PRICES

TODAY = date(2027, 3, 1)


def show(name, status="DRAFT", *, on_pro=True, starts=date(2027, 5, 7), days=2, is_testing=False):
    return SimpleNamespace(
        id=uuid4(),
        name=name,
        status=status,
        made_on_pro=on_pro,
        start_date=starts,
        end_date=starts + timedelta(days=days - 1),
        is_testing=is_testing,
    )


def company(plan=PRO, *, renews=False, years=(), grants=()):
    return SimpleNamespace(
        plan=plan,
        renews_pro_plus=renews,
        subscriptions=[SimpleNamespace(starts_on=a, ends_on=b) for a, b in years],
        grants=[SimpleNamespace(plan=p, kind=k, starts_on=a, ends_on=b) for p, k, a, b in grants],
    )


def moved(org, plan, *shows):
    move = plan_move(org, plan, shows, TODAY)
    return [s.name for s in move.held_by], [s.name for s in move.deletes]


# ── What a move holds for, and what it deletes ───────────────────────────────

def test_a_draft_made_on_pro_goes_and_one_made_on_basic_stays():
    assert moved(company(), BASIC, show("Made on Pro"), show("Made on Basic", on_pro=False)) == ([], ["Made on Pro"])


@pytest.mark.parametrize("status", ["PUBLISHED", "ACTIVE"])
def test_it_waits_for_a_show_published_or_in_progress_whatever_it_was_made_on(status):
    assert moved(company(), BASIC, show("One", status), show("Two", status, on_pro=False)) == (["One", "Two"], [])


def test_a_show_that_is_over_is_left_alone():
    past = date(2027, 2, 20)
    finished = [show("Done", "COMPLETED"), show("Ran", "PUBLISHED", starts=past)]
    assert moved(company(), BASIC, *finished) == ([], [])
    # A draft whose dates have gone by was never run, and is still a draft.
    assert moved(company(), BASIC, show("Never run", starts=past)) == ([], ["Never run"])


def test_a_show_on_its_last_day_is_not_over():
    assert moved(company(), BASIC, show("Today", "ACTIVE", starts=TODAY - timedelta(days=1))) == (["Today"], [])


def test_moving_up_or_staying_put_touches_nothing():
    """In the middle of a show as well (the owner, 2026-12-30: "let them upgrade to Pro or
    Pro+ mid-show, they just can't downgrade")."""
    running = show("Running", "ACTIVE", on_pro=False, starts=TODAY - timedelta(days=1), days=3)
    assert moved(company(BASIC), PRO, running) == ([], [])
    assert moved(company(PRO), BASIC, running) == (["Running"], [])
    shows = [show("Draft"), show("Published", "PUBLISHED")]
    assert moved(company(BASIC), PRO, *shows) == ([], [])
    assert moved(company(PRO), PRO, *shows) == ([], [])
    assert moved(company(BASIC), BASIC, *shows) == ([], [])
    # Free, which only GaitDesk puts one on, is down too. From Basic nothing published is
    # held, and a draft made on Pro can be kept on neither.
    assert moved(company(PRO), FREE, *shows) == (["Published"], ["Draft"])
    assert moved(company(BASIC), FREE, *shows) == ([], ["Draft"])


def test_a_testing_only_show_is_neither_named_nor_deleted():
    demo = [show("Demo", is_testing=True), show("Demo 2", "PUBLISHED", is_testing=True)]
    assert moved(company(), BASIC, *demo) == ([], [])


# ── During a Pro+ year, and while GaitDesk is giving them Pro ────────────────

YEAR = [(date(2026, 7, 1), date(2027, 6, 30))]


@pytest.mark.parametrize("renews, plan", [(True, BASIC), (False, PRO)])
def test_following_a_pro_plus_year_with_basic_counts_the_shows_after_it(renews, plan):
    org = company(plan, renews=renews, years=YEAR)
    inside = [show("In May"), show("In June", "PUBLISHED", starts=date(2027, 6, 30))]
    after = [show("In July", starts=date(2027, 7, 1)), show("In August", "PUBLISHED", starts=date(2027, 8, 1))]
    assert moved(org, BASIC, *inside, *after) == (["In August"], ["In July"])
    assert moved(org, PRO, *inside, *after) == ([], [])


def test_with_the_renewal_unpaid_basic_is_a_move_down_and_pro_is_the_way_out():
    org = company(BASIC, renews=True, years=[(date(2026, 1, 1), date(2026, 12, 31))])
    frozen = [show("Frozen", "PUBLISHED"), show("Draft")]
    assert moved(org, BASIC, *frozen) == (["Frozen"], ["Draft"])
    assert moved(org, PRO, *frozen) == ([], [])


def test_pro_given_by_gaitdesk_keeps_the_shows_it_covers():
    shows = [show("In May"), show("In July", starts=date(2027, 7, 1))]
    upgrade = company(PRO, grants=[(PRO, "upgrade", date(2027, 1, 1), date(2027, 6, 30))])
    assert moved(upgrade, BASIC, *shows) == ([], ["In July"])
    comp = company(PRO, grants=[(PRO, "comp", date(2027, 1, 1), None)])
    assert moved(comp, BASIC, *shows) == ([], [])


def test_choosing_basic_to_follow_a_trial_of_pro_deletes_the_drafts_after_it():
    """As it does to follow a Pro+ year. It never chose Pro, so nothing published waits."""
    trial = company(FREE, grants=[(PRO, "trial", date(2027, 2, 1), date(2027, 3, 31))])
    shows = [show("In May"), show("In May 2", "PUBLISHED"), show("In March", starts=date(2027, 3, 20))]
    assert moved(trial, BASIC, *shows) == ([], ["In May"])
    assert moved(trial, PRO, *shows) == ([], [])
    # And once the trial is over, when it is on Free with them locked.
    assert moved(company(FREE), BASIC, *shows) == ([], ["In March", "In May"])


# ── Pro ending on its own ────────────────────────────────────────────────────

TRIAL = (PRO, "trial", date(2027, 2, 1), date(2027, 3, 31))


@pytest.mark.parametrize(
    "org, ends",
    [
        (company(BASIC, grants=[TRIAL]), date(2027, 3, 31)),
        (company(BASIC, grants=[(PRO, "upgrade", *TRIAL[2:])]), date(2027, 3, 31)),
        (company(BASIC, years=YEAR), date(2027, 6, 30)),
        # The later of two, where one takes over from the other.
        (company(BASIC, years=YEAR, grants=[TRIAL]), date(2027, 6, 30)),
        (company(BASIC, grants=[TRIAL, (PRO, "comp", date(2027, 4, 1), date(2027, 4, 30))]), date(2027, 4, 30)),
        # It does not end on its own: they chose Pro, renew Pro+, or have it for good.
        (company(PRO, years=YEAR, grants=[TRIAL]), None),
        (company(BASIC, renews=True, years=YEAR), None),
        (company(BASIC, grants=[(PRO, "comp", date(2027, 1, 1), None)]), None),
        # It is not on Pro, or not any more.
        (company(BASIC), None),
        (company(FREE, grants=[(PRO, "trial", date(2027, 1, 1), date(2027, 2, 28))]), None),
    ],
)
def test_the_day_pro_ends_on_its_own(org, ends):
    assert pro_ends_on(org, TODAY) == ends


ENDED = company(BASIC, grants=[(PRO, "trial", date(2027, 1, 1), date(2027, 2, 28))])


@pytest.mark.parametrize(
    "org, ended",
    [
        (ENDED, date(2027, 2, 28)),
        (company(FREE, grants=[(PRO, "trial", date(2027, 1, 1), date(2027, 2, 28))]), date(2027, 2, 28)),
        # The last of them, and not a trial of Basic since.
        (company(BASIC, years=[(date(2025, 7, 1), date(2026, 6, 30))]), date(2026, 6, 30)),
        (
            company(FREE, years=[(date(2025, 7, 1), date(2026, 6, 30))], grants=[(BASIC, "trial", *TRIAL[2:])]),
            date(2026, 6, 30),
        ),
        (company(BASIC), None),
    ],
)
def test_the_day_a_pro_that_is_over_ended(org, ended):
    assert pro_ended_on(org, TODAY) == ended


@pytest.mark.parametrize("status", ["DRAFT", "PUBLISHED", "ACTIVE"])
def test_a_show_that_has_not_started_when_pro_ends_is_locked_published_or_not(status):
    later, last_day = date(2027, 5, 7), date(2027, 2, 28)
    assert locked_without_pro(ENDED, status, later, TODAY)
    # The day after is after; Pro's last day is not. A draft was never run, whatever its dates.
    assert locked_without_pro(ENDED, status, date(2027, 3, 1), TODAY)
    assert locked_without_pro(ENDED, status, last_day, TODAY) == (status == "DRAFT")
    assert not locked_without_pro(ENDED, "COMPLETED", later, TODAY)
    # And it stays locked once its first day has come.
    assert locked_without_pro(ENDED, status, later, later + timedelta(days=1))
    # On Pro again: chosen, given, or a year.
    for back in (company(PRO), company(BASIC, grants=[TRIAL]), company(BASIC, years=YEAR)):
        assert not locked_without_pro(back, status, later, TODAY)
    # Its Pro+ renewal unpaid, it is frozen instead, and hasn't moved to another plan.
    lapsed = company(BASIC, renews=True, years=[(date(2026, 1, 1), date(2026, 12, 31))])
    assert not locked_without_pro(lapsed, status, later, TODAY)


def test_a_published_show_is_not_locked_where_no_pro_ended_on_its_own():
    """Choosing Basic over Pro waits for the published ones, so none is left behind."""
    assert not locked_without_pro(company(BASIC), "PUBLISHED", date(2027, 5, 7), TODAY)
    assert locked_without_pro(company(BASIC), "DRAFT", date(2027, 5, 7), TODAY)


def why_locked(status, org=ENDED, found=True):
    company_id = uuid4()
    org.name = "River City"

    async def plans_as_read(_db, ids):
        return {i: org for i in ids}

    row = SimpleNamespace(name="Spring Show", status=status, start_date=date(2027, 5, 7), company_id=company_id)

    class _Db:
        async def execute(self, _statement):
            return SimpleNamespace(first=lambda: row if found else None)

    was = show_companies.plans_as_read, show_companies.utc_today
    show_companies.plans_as_read, show_companies.utc_today = plans_as_read, lambda: TODAY
    try:
        return asyncio.run(show_needs_pro(_Db(), uuid4()))
    finally:
        show_companies.plans_as_read, show_companies.utc_today = was


def test_a_locked_draft_says_the_two_ways_out():
    assert why_locked("DRAFT") == (
        "Spring Show was set up on GaitDesk Pro, and River City is on GaitDesk Basic now. A draft set up on Pro "
        "can't be kept without it. Choose GaitDesk Pro or Pro+ on My Organizations to go on with it, or delete it."
    )
    assert "River City is on GaitDesk Free now" in why_locked("DRAFT", company(FREE))
    assert [why_locked("DRAFT", company(PRO)), why_locked("DRAFT", found=False)] == [None, None]


def test_a_locked_published_show_says_pro_is_the_way_out_and_its_entries_are_kept():
    assert why_locked("PUBLISHED") == (
        "Spring Show was set up on GaitDesk Pro, and River City is on GaitDesk Basic now. Its Pro ended on "
        "February 28, 2027, before the show started, so the show is locked. Choose GaitDesk Pro or Pro+ on My "
        "Organizations to go on with it. Its entries are kept, but nobody can sign up or enter a class until you do."
    )
    assert "delete" not in why_locked("PUBLISHED")


def test_only_a_show_made_on_pro_that_is_not_over_can_be():
    asked = " ".join(str(shows_made_on_pro().compile(compile_kwargs={"literal_binds": True})).split())
    assert "shows.status IN ('DRAFT', 'PUBLISHED', 'ACTIVE') AND shows.made_on_pro AND NOT shows.is_testing" in asked


def _given(kind):
    return SimpleNamespace(plan=PRO, kind=kind, starts_on=TODAY, ends_on=date(2027, 3, 31), note=None)


@pytest.mark.parametrize("kind", ["trial", "comp", "upgrade"])
def test_the_managers_are_told_before_it_ends_which_shows_it_locks(kind):
    given = _given(kind)
    _s, first = grant_email("River City", given, BASIC, prices=STARTING_PRICES)
    assert "hasn't started by then can't be kept on GaitDesk Basic, published or not. Choose GaitDesk Pro" in first
    _s, reminder = grant_reminder_email("River City", given, BASIC, prices=STARTING_PRICES, shows=["Spring", "Fall"])
    assert "The ones you have now:\n  - Spring\n  - Fall\n\n" in reminder and "Nothing is lost" not in reminder
    _s, none = grant_reminder_email("River City", given, BASIC, prices=STARTING_PRICES)
    assert "hasn't started by then" in none and "you have now" not in none
    # Pro follows it: nothing goes.
    _s, kept = grant_reminder_email("River City", given, PRO, prices=STARTING_PRICES, shows=["Spring"])
    assert "locked" not in kept and "Nothing is lost" in kept


def test_a_trial_of_basic_ending_says_nothing_of_pro():
    given = _given("trial")
    given.plan = BASIC
    _s, body = grant_reminder_email("River City", given, FREE, prices=STARTING_PRICES, shows=["Spring"])
    assert "locked" not in body and "Nothing is lost" in body


def test_so_is_a_pro_plus_year_that_basic_follows():
    year = dict(prices=STARTING_PRICES, shows=["Spring"])
    _s, body = renewal_reminder_email("River City", date(2027, 3, 31), BASIC, **year)
    assert "The ones you have now:\n  - Spring" in body and "Nothing is lost" not in body
    for keeps in (dict(returns_to=PRO), dict(returns_to=BASIC, renews=True)):
        _s, body = renewal_reminder_email("River City", date(2027, 3, 31), **keeps, **year)
        assert "locked" not in body and "Nothing is lost" in body
    _s, body = plan_confirmation_email(
        "River City", PRO_PLUS, prices=STARTING_PRICES, term=(TODAY, date(2028, 2, 29)), returns_to=BASIC
    )
    assert "hasn't started by then can't be kept on GaitDesk Basic" in body


# ── Being told, and confirming ───────────────────────────────────────────────

def refusal(move, confirmed=()):
    with pytest.raises(HTTPException) as refused:
        refuse_move("River City", BASIC, move, confirmed)
    assert refused.value.status_code == 409
    return refused.value.detail


def test_it_is_refused_naming_the_shows_it_waits_for():
    a, b = show("Spring Show", "PUBLISHED"), show("Fall Show", "ACTIVE")
    assert refusal(PlanMove([a], [show("Draft")])) == (
        "River City can't move to GaitDesk Basic while Spring Show is published or in progress. "
        "It can once that show is over."
    )
    assert "Spring Show and Fall Show are published or in progress" in refusal(PlanMove([a, b], []))


def test_nothing_is_deleted_that_was_not_named_and_confirmed():
    a, b = show("Spring Show"), show("Fall Show")
    move = PlanMove([], [a, b])
    assert refusal(move) == (
        "Moving to GaitDesk Basic deletes Spring Show and Fall Show, draft shows set up on GaitDesk Pro. "
        "Look at them again, then confirm."
    )
    # One made since, and one that has been published since.
    assert "deletes Spring Show and Fall Show" in refusal(move, [a.id])
    assert "have changed" in refusal(PlanMove([], []), [a.id])
    refuse_move("River City", BASIC, move, [b.id, a.id])
    refuse_move("River City", BASIC, PlanMove([], []), [])


def test_the_managers_are_emailed_which_shows_went():
    _subject, body = plan_confirmation_email("River City", BASIC, prices=STARTING_PRICES, deleted=["Spring Show"])
    assert "  - Spring Show" in body and "were deleted by the move" in body
    assert "deleted" not in plan_confirmation_email("River City", BASIC, prices=STARTING_PRICES)[1]


def test_a_show_is_made_on_pro_only_when_said():
    assert includes_pro(PRO) and includes_pro(PRO_PLUS) and not includes_pro(BASIC) and not includes_pro(FREE)
    column = Show.__table__.c.made_on_pro
    assert not column.nullable and column.default.arg is False
