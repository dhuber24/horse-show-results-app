"""My Organizations' tabs (migration 217): the company's details, its card on each
of its people, and what every new show of its starts with.

Pinned without a database:

* a default is **copied onto a new show** -- every field, by hand -- and what
  a show bill read stands over it, while what a bill never says is filled;
* Step 1's own answers win over the defaults for the questions it asks;
* the details form stores blanks as NULL, keeps no billing address when the
  bill goes to the mailing address, and checks the emails; invoices go to its
  billing email, or its main contact's while that is blank;
* a company renaming itself is tidied and refused blank, a name left off the
  form stays as it is, and only a change of capitals skips the name check;
* only somebody already on the company's staff or crew can be opened.
"""
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import routers.my_company as my_company
from company_show_defaults import (
    BILL_READS,
    NEVER_READ_OFF_A_BILL,
    apply_to_new_show,
    entry_deadline_for,
    self_entry_for,
)
from models import Show, ShowCompanyShowDefaults

START, END = date(2027, 6, 11), date(2027, 6, 13)


def _defaults(**overrides):
    """A company that turned every switch away from the app's own default."""
    values = dict(
        back_number_per="horse",
        self_entry_closes="office_only",
        self_entry_days_before=None,
        entry_deadline_days_before=14,
        requires_coggins=False,
        requires_health_certificate=True,
        health_certificate_valid_days=10,
        requires_vaccination=True,
        vaccination_valid_days=180,
        vaccination_notes="Flu/rhino within 6 months",
        requires_physical_document_check=False,
        requires_membership_card_check=False,
        requires_horse_age_check=False,
        requires_registration_papers_check=False,
        requires_class_eligibility_check=True,
        shavings_ban_outside=True,
        stall_per_horse_required=True,
        stall_inspection_required=True,
        stall_inspection_fee_cents=2500,
        stall_groups_enabled=True,
        public_notes="No dogs off leash.",
    )
    values.update(overrides)
    return ShowCompanyShowDefaults(company_id=uuid4(), **values)


def _show(**fields):
    return Show(name="Spring Fling", start_date=START, end_date=END, **fields)


# ── Copied onto a new show ──────────────────────────────────────────────────


def test_no_defaults_leaves_the_app_defaults_and_one_number_per_exhibitor():
    show = _show()
    apply_to_new_show(show, None)
    assert show.back_number_per == "exhibitor"
    assert show.entry_deadline is None and show.self_entry_closes is None


def test_a_hand_built_show_takes_every_default():
    defaults = _defaults()
    show = _show()
    apply_to_new_show(show, defaults)
    for name in BILL_READS + NEVER_READ_OFF_A_BILL:
        assert getattr(show, name) == getattr(defaults, name), name
    assert show.back_number_per == "horse"
    assert show.public_notes == "No dogs off leash."
    assert show.entry_deadline == date(2027, 5, 28)
    assert (show.self_entry_closes, show.self_entry_closes_on) == ("office_only", None)


def test_what_step_1_sent_wins():
    show = _show(entry_deadline=date(2027, 6, 1), self_entry_closes="class_start")
    apply_to_new_show(show, _defaults(), back_number_per="pair")
    assert show.back_number_per == "pair"
    assert show.entry_deadline == date(2027, 6, 1)
    assert show.self_entry_closes == "class_start"


def test_what_a_bill_says_stands_and_the_rest_is_the_organizations():
    """The owner, 2026-12-30: "the uploaded bill supersedes what is on the
    organization's global settings". What a bill is silent on is not a "no"."""
    said = {"shavings_ban_outside": False, "requires_coggins": True}
    show = _show(**said, public_notes="Read off the bill.")
    defaults = _defaults()
    assert (defaults.shavings_ban_outside, defaults.requires_coggins) == (True, False)
    apply_to_new_show(show, defaults, said_on_bill=said)
    assert {name: getattr(show, name) for name in said} == said
    assert show.public_notes == "Read off the bill."
    for name in {*BILL_READS, *NEVER_READ_OFF_A_BILL} - said.keys():
        assert getattr(show, name) == getattr(defaults, name), name
    assert show.back_number_per == "horse"


def test_a_bill_with_no_notes_takes_the_company_notes():
    show = _show(public_notes=None)
    apply_to_new_show(show, _defaults(), said_on_bill=BILL_READS)
    assert show.public_notes == "No dogs off leash."


def test_an_on_date_default_counts_back_from_the_first_day():
    defaults = _defaults(self_entry_closes="on_date", self_entry_days_before=3)
    assert self_entry_for(defaults, START, END) == ("on_date", date(2027, 6, 8))


def test_an_on_date_default_is_never_after_the_last_day():
    defaults = _defaults(self_entry_closes="on_date", self_entry_days_before=0)
    assert self_entry_for(defaults, START, START) == ("on_date", START)


def test_ask_each_time_prefills_nothing():
    defaults = _defaults(self_entry_closes=None, entry_deadline_days_before=None)
    assert self_entry_for(defaults, START, END) == (None, None)
    assert entry_deadline_for(defaults, START) is None


# ── The forms ────────────────────────────────────────────────────────────────


def test_details_store_blanks_as_null():
    body = my_company.CompanyDetailsIn(contact_name="  ", phone=" 555-0100 ", email="")
    assert body.contact_name is None and body.email is None
    assert body.phone == "555-0100"


def test_a_bill_to_the_mailing_address_keeps_no_second_address():
    body = my_company.CompanyDetailsIn(billing_same_as_mailing=True, billing_address="PO Box 9", billing_city="Austin")
    assert body.billing_address is None and body.billing_city is None
    kept = my_company.CompanyDetailsIn(billing_same_as_mailing=False, billing_address="PO Box 9")
    assert kept.billing_address == "PO Box 9"


def test_a_details_email_must_be_an_email():
    with pytest.raises(ValidationError):
        my_company.CompanyDetailsIn(billing_email="treasurer at club")


def test_the_details_form_and_its_output_name_the_same_columns():
    """`_details_out` copies `CompanyDetailsIn`'s fields off the company row --
    all but the name and what shows it puts on, which are at the top of
    `MyCompanyOut`."""
    out = set(my_company.CompanyDetailsOut.model_fields) - {"updated_at"}
    assert out == set(my_company.CompanyDetailsIn.model_fields) - {"name", "association_ids"}
    assert out == set(my_company.DETAIL_COLUMNS)


def test_picking_none_is_an_answer_and_leaving_the_question_out_is_not():
    assert my_company.CompanyDetailsIn(association_ids=[]).association_ids == []
    assert my_company.CompanyDetailsIn(phone="555-0100").association_ids is None


# ── Renaming itself ─────────────────────────────────────────────────────────


def test_a_rename_is_tidied_like_the_admins():
    company = SimpleNamespace(name="Minnesota Paint Club")
    assert my_company._renaming(company, "  North Star   Paint Club ") == "North Star Paint Club"


def test_a_rename_to_the_same_name_changes_nothing():
    company = SimpleNamespace(name="Minnesota Paint Club")
    assert my_company._renaming(company, " Minnesota  Paint Club") is None


def test_a_company_cannot_be_renamed_to_nothing():
    body = my_company.CompanyDetailsIn(name="   ")
    assert "name" in body.model_fields_set and body.name is None
    with pytest.raises(HTTPException) as refused:
        my_company._renaming(SimpleNamespace(name="Minnesota Paint Club"), body.name)
    assert refused.value.status_code == 422


def test_a_form_without_the_name_leaves_it():
    assert "name" not in my_company.CompanyDetailsIn(phone="555-0100").model_fields_set


def test_only_a_change_of_capitals_skips_the_name_check():
    assert not my_company._needs_a_free_name("minnesota paint club", "Minnesota Paint Club")
    assert my_company._needs_a_free_name("Minnesota Paint Club", "North Star Paint Club")


def test_the_admins_hear_of_a_rename():
    from show_companies import company_renamed_email

    subject, body = company_renamed_email(
        "Minnesota Paint Club", "North Star Paint Club", uuid4(), "Pat Lee", "pat@example.com"
    )
    assert subject == "Minnesota Paint Club is now North Star Paint Club"
    assert "Pat Lee (pat@example.com) renamed Minnesota Paint Club to North Star Paint Club" in body


def test_invoices_go_to_the_billing_email_or_else_the_main_contact():
    from show_companies import billing_address

    assert billing_address("treasurer@club.org", "president@club.org") == "treasurer@club.org"
    assert billing_address(None, "president@club.org") == "president@club.org"
    assert billing_address(None, None) is None


def test_an_on_date_default_needs_its_days():
    with pytest.raises(ValidationError):
        my_company.ShowDefaultsBody(self_entry_closes="on_date")
    assert my_company.ShowDefaultsBody(self_entry_closes="on_date", self_entry_days_before=2).self_entry_days_before == 2


def test_days_are_dropped_from_any_other_answer():
    body = my_company.ShowDefaultsBody(self_entry_closes="class_start", self_entry_days_before=5)
    assert body.self_entry_days_before is None


def test_no_inspection_charges_no_inspection_fee():
    body = my_company.ShowDefaultsBody(stall_inspection_required=False, stall_inspection_fee_cents=2500)
    assert body.stall_inspection_fee_cents is None


def test_every_default_is_a_column():
    for name in my_company.SHOW_DEFAULT_FIELDS:
        assert hasattr(ShowCompanyShowDefaults, name), name


# ── Who can be opened ───────────────────────────────────────────────────────


def _company():
    staff, crew = uuid4(), uuid4()
    company = SimpleNamespace(
        members=[SimpleNamespace(user_id=staff, user=SimpleNamespace(id=staff))],
        crew=[SimpleNamespace(user_id=crew, user=SimpleNamespace(id=crew))],
    )
    return company, staff, crew


def test_staff_and_crew_can_be_opened():
    company, staff, crew = _company()
    assert my_company._on_company(company, staff)[1] == "staff"
    assert my_company._on_company(company, crew)[1] == "crew"


def test_anybody_else_is_not_found():
    company, _staff, _crew = _company()
    with pytest.raises(HTTPException) as refused:
        my_company._on_company(company, uuid4())
    assert refused.value.status_code == 404
