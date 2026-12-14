"""Invites from My Organizations by email alone (migration 218, `company_invites.py`).

Pinned without a database:

* an account of the right kind keeps its own role -- a secretary invited as a
  manager joins as a secretary;
* an exhibitor takes the role invited (and keeps their exhibitor record, in
  the endpoint), which is how one account runs shows and enters them;
* nothing else changes a role: a show manager is not made a scribe, and a
  trainer, judge or scribe invited to the staff is told to ask GaitDesk;
* the email says who invited them to what, and that the link handles both
  having an account and not;
* an invite is an address and a role -- the company types no name.
"""
import pytest
from pydantic import ValidationError

import routers.my_company as my_company
from company_invites import acceptance, invite_email, is_staff_invite


def test_staff_and_crew_keep_their_own_role():
    assert acceptance("SHOW_MANAGER", "SHOW_SECRETARY", "Club") == acceptance("SHOW_SECRETARY", "SHOW_MANAGER", "Club")
    assert acceptance("SHOW_MANAGER", "SHOW_SECRETARY", "Club").becomes is None
    assert acceptance("SCRIBE", "GATE_STEWARD", "Club").becomes is None
    assert acceptance("SCRIBE", "SCRIBE", "Club").refusal is None


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD"])
def test_an_exhibitor_takes_the_role_invited(role):
    verdict = acceptance(role, "EXHIBITOR", "Club")
    assert verdict.becomes == role and verdict.refusal is None


def test_a_show_manager_is_never_made_crew():
    verdict = acceptance("SCRIBE", "SHOW_MANAGER", "Minnesota Paint Club")
    assert verdict.becomes is None
    assert "invite you to their staff instead" in verdict.refusal
    assert "a show manager account" in verdict.refusal


@pytest.mark.parametrize("account", ["TRAINER", "JUDGE", "SCRIBE", "GATE_STEWARD", "ADMIN"])
def test_any_other_account_asks_gaitdesk(account):
    verdict = acceptance("SHOW_SECRETARY", account, "Club")
    assert verdict.becomes is None
    assert "Contact GaitDesk" in verdict.refusal


def test_the_article_reads_right():
    assert "an exhibitor" not in acceptance("SCRIBE", "SHOW_SECRETARY", "Club").refusal
    assert "a show secretary account" in acceptance("SCRIBE", "SHOW_SECRETARY", "Club").refusal
    assert "an ADMIN" not in acceptance("SHOW_MANAGER", "ADMIN", "Club").refusal


def test_who_joins_the_staff():
    assert is_staff_invite("SHOW_MANAGER") and is_staff_invite("SHOW_SECRETARY")
    assert not is_staff_invite("SCRIBE") and not is_staff_invite("GATE_STEWARD")


def test_the_invite_email():
    subject, body = invite_email(
        company_name="Minnesota Paint Club", inviter="Pat Lee", role="SHOW_SECRETARY", url="https://x/invite/abc"
    )
    assert subject == "Pat Lee invited you to work for Minnesota Paint Club on GaitDesk"
    assert "as a show secretary" in body
    assert "Staff work every show Minnesota Paint Club runs." in body
    assert "https://x/invite/abc" in body
    assert "already have a GaitDesk account" in body and "making one" in body
    _subject, crew = invite_email(company_name="Club", inviter="Pat Lee", role="GATE_STEWARD", url="u")
    assert "as a gate steward" in crew and "assigns its crew" in crew


def test_an_invite_is_an_address_and_a_role():
    body = my_company.CompanyInviteCreate(email="Pat@Example.com", role="SCRIBE")
    assert set(my_company.CompanyInviteCreate.model_fields) == {"email", "role"}
    assert body.role == "SCRIBE"
    with pytest.raises(ValidationError):
        my_company.CompanyInviteCreate(email="not an address", role="SCRIBE")
    with pytest.raises(ValidationError):
        my_company.CompanyInviteCreate(email="pat@example.com", role="EXHIBITOR")
