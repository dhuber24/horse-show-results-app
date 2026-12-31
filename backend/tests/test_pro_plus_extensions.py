"""A GaitDesk admin runs an organization's Pro+ year on by a number of days (migration 264;
the owner, 2026-12-31: "allow the GaitDesk admin to extend their plan by any number of days,
but unless the GaitDesk admin extends, it will refuse sign ups").

That a frozen show refuses sign-ups, and takes them again once extended, is in
`test_signups_at_a_locked_show.py`.
"""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from schemas import ProPlusExtendIn
from show_companies import (
    BASIC,
    PRO_PLUS,
    effective_plan,
    extend_pro_plus,
    extension_email,
    frozen_since,
    next_pro_plus_term,
    pro_plus_lapse,
    show_billing_plan,
    take_back_extension,
)
from subscription_prices import STARTING_PRICES

TODAY = date(2027, 1, 20)
ENDED = date(2026, 12, 31)
REMINDED = datetime(2026, 12, 1, tzinfo=timezone.utc)


def a_year(starts=date(2026, 1, 1), ends=ENDED):
    return SimpleNamespace(starts_on=starts, ends_on=ends, extended_from=None, renewal_reminder_sent_at=REMINDED)


def organization(*years, plan=BASIC, renews=True):
    return SimpleNamespace(name="River City", plan=plan, renews_pro_plus=renews, subscriptions=list(years), grants=[])


def test_a_year_that_ran_out_unpaid_gets_every_day_from_today():
    year = a_year()
    extend_pro_plus(organization(year), year, 14, TODAY)
    assert (year.ends_on, year.extended_from) == (date(2027, 2, 2), ENDED)
    last = year.ends_on
    assert effective_plan(BASIC, [year], last, True) == PRO_PLUS
    assert pro_plus_lapse(True, [year], TODAY) is None
    # Frozen again the day after, if it still isn't renewed.
    assert frozen_since(True, [year], date(2027, 6, 1), last + timedelta(1)) == last + timedelta(1)


def test_one_day_is_today():
    year = a_year()
    extend_pro_plus(organization(year), year, 1, TODAY)
    assert year.ends_on == TODAY


def test_a_year_still_running_is_extended_from_its_own_last_day_and_again_from_there():
    year = a_year(ends=date(2027, 3, 1))
    company = organization(year)
    extend_pro_plus(company, year, 10, TODAY)
    extend_pro_plus(company, year, 5, TODAY)
    assert (year.ends_on, year.extended_from) == (date(2027, 3, 16), date(2027, 3, 1))


def test_a_show_that_starts_in_the_added_days_is_covered_and_the_next_year_starts_after_them():
    year = a_year()
    extend_pro_plus(organization(year), year, 14, TODAY)
    assert show_billing_plan([], [year], date(2027, 2, 1), date(2027, 2, 5)) == PRO_PLUS
    # One that started while it was unpaid is covered too, as a renewal would cover it.
    assert show_billing_plan([], [year], date(2027, 1, 5), date(2027, 1, 6)) == PRO_PLUS
    assert next_pro_plus_term(year.ends_on, TODAY, True)[0] == date(2027, 2, 3)


@pytest.mark.parametrize("days, reminded_again", [(14, False), (30, False), (90, True)])
def test_the_reminder_goes_again_only_where_the_new_end_is_a_while_off(days, reminded_again):
    year = a_year()
    extend_pro_plus(organization(year), year, days, TODAY)
    assert (year.renewal_reminder_sent_at is None) is reminded_again


def refused(call):
    with pytest.raises(HTTPException) as stopped:
        call()
    assert stopped.value.status_code == 409
    return stopped.value.detail


def test_only_the_last_year_is_extended():
    first, second = a_year(), a_year(date(2027, 1, 1), date(2027, 12, 31))
    company = organization(first, second)
    assert "Extend the last one" in refused(lambda: extend_pro_plus(company, first, 5, TODAY))
    extend_pro_plus(company, second, 5, TODAY)
    assert second.ends_on == date(2028, 1, 5)


def test_an_organization_that_moved_to_another_plan_when_it_ended_is_on_that_one():
    year = a_year()
    said = refused(lambda: extend_pro_plus(organization(year, renews=False), year, 5, TODAY))
    assert said == (
        "River City moved to GaitDesk Basic when this year ended. Give it a comp, trial or upgrade instead."
    )
    assert year.ends_on == ENDED
    # Still running, it goes on longer before Basic follows it.
    running = a_year(ends=TODAY)
    extend_pro_plus(organization(running, renews=False), running, 5, TODAY)
    assert running.ends_on == TODAY + timedelta(5)


def test_taking_it_back_ends_the_year_on_its_own_last_day():
    year = a_year()
    company = organization(year)
    extend_pro_plus(company, year, 14, TODAY)
    extend_pro_plus(company, year, 300, TODAY)
    take_back_extension(company, year)
    assert (year.ends_on, year.extended_from) == (ENDED, None)
    assert pro_plus_lapse(True, [year], TODAY) == date(2027, 1, 1)
    refused(lambda: take_back_extension(company, year))


def test_it_is_not_taken_back_from_under_the_year_that_follows():
    year = a_year()
    company = organization(year)
    extend_pro_plus(company, year, 14, TODAY)
    company.subscriptions.append(a_year(date(2027, 2, 3), date(2028, 2, 2)))
    refused(lambda: take_back_extension(company, year))


@pytest.mark.parametrize("days", [0, -3, 3651])
def test_a_number_of_days_is_one_or_more(days):
    with pytest.raises(ValidationError):
        ProPlusExtendIn(days=days)


def email(**rest):
    said = {"was_frozen": True, "prices": STARTING_PRICES, **rest}
    return extension_email("River City", 14, date(2027, 2, 2), BASIC, said.pop("renews", True), **said)


def test_the_organization_is_told_until_when_and_what_follows():
    subject, body = email()
    assert subject == "River City has GaitDesk Pro+ through February 2, 2027"
    assert "14 more days of GaitDesk Pro+ at no charge" in body
    assert "Your shows aren't frozen any more, and exhibitors can sign up for them again." in body
    assert "If it isn't renewed by February 2, 2027: River City can't set up a show" in body
    assert "frozen any more" not in email(was_frozen=False)[1]


def test_one_that_chose_basic_to_follow_it_is_told_of_its_shows_on_pro():
    body = email(was_frozen=False, renews=False, shows=["Spring Classic"])[1]
    assert "River City moves to GaitDesk Basic" in body and "  - Spring Classic" in body
