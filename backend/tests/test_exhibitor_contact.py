"""How the desk reads an exhibitor's contact details off their profile.

Almost all of this is reading columns. The part worth pinning down is which
email address wins, because there are two of them and they answer different
questions:

* `users.email` is what somebody signs in with, so it is an address that
  demonstrably reaches them;
* `exhibitors.email` (migration 140) is what the office wrote on a paper entry
  blank, and it is the *only* address there is for a walk-up record with no
  account.

The account wins where there is one — same precedence as the exhibitor
registry — and a *different* office address is reported beside it rather than
dropped, since that is either the better address or a typo and both are worth
seeing before somebody emails a bill into the void.

The other thing pinned here is that none of it is a check: `_build_contact`
runs after `outstanding` is counted, and an exhibitor with nothing on file is
somebody to telephone rather than paperwork anybody owes.
"""
import asyncio
from datetime import date, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest

from models import Exhibitor
from registration_profile import DETAIL_FIELDS
from routers import show_desk, show_office
from routers.show_office import _build_contact
from schemas import ExhibitorContactUpdate, ShowDeskExhibitorCreate


def make_exhibitor(**kwargs):
    """An exhibitor row with every contact column empty unless named."""
    fields = {
        "email": None,
        "phone": None,
        "address": None,
        "city": None,
        "state": None,
        "zip": None,
        "parent_guardian_name": None,
        "parent_guardian_phone": None,
        "date_of_birth": None,
        "user": None,
    }
    fields.update(kwargs)
    return SimpleNamespace(**fields)


def account(email):
    return SimpleNamespace(email=email)


# ── Which email wins ───────────────────────────────────────────────────────────


def test_account_email_wins_over_the_one_the_office_wrote_down():
    contact = _build_contact(
        make_exhibitor(email="desk@example.com", user=account("signin@example.com"))
    )
    assert contact["email"] == "signin@example.com"
    assert contact["email_source"] == "account"


def test_the_office_address_is_still_reported_when_it_differs():
    contact = _build_contact(
        make_exhibitor(email="desk@example.com", user=account("signin@example.com"))
    )
    assert contact["office_email"] == "desk@example.com"


def test_the_same_address_twice_is_not_two_facts():
    """Written down at the desk and later signed up with. One address."""
    contact = _build_contact(
        make_exhibitor(email="Sam@Example.com", user=account("sam@example.com"))
    )
    assert contact["email"] == "sam@example.com"
    assert contact["office_email"] is None


def test_an_office_record_falls_back_to_what_was_written_down():
    """No account at all — the entry blank is the only address there is."""
    contact = _build_contact(make_exhibitor(email="walkup@example.com"))
    assert contact["email"] == "walkup@example.com"
    assert contact["email_source"] == "office"
    # Not a second copy of the one already shown.
    assert contact["office_email"] is None


def test_an_account_with_no_office_address_reports_no_second_one():
    contact = _build_contact(make_exhibitor(user=account("only@example.com")))
    assert contact["email"] == "only@example.com"
    assert contact["email_source"] == "account"
    assert contact["office_email"] is None


def test_no_address_anywhere_names_no_source():
    contact = _build_contact(make_exhibitor())
    assert contact["email"] is None
    assert contact["email_source"] is None


# ── Blank is missing, not a value ──────────────────────────────────────────────


def test_whitespace_is_not_an_email_address():
    """A saved-then-emptied box leaves "" behind, which must read as missing
    rather than as a mailto: link to nowhere."""
    contact = _build_contact(make_exhibitor(email="   ", user=account("  ")))
    assert contact["email"] is None
    assert contact["email_source"] is None
    assert contact["has_any"] is False


def test_whitespace_columns_come_back_as_none():
    contact = _build_contact(make_exhibitor(phone="  ", city=" ", address=""))
    assert contact["phone"] is None
    assert contact["city"] is None
    assert contact["address"] is None


# ── has_any ────────────────────────────────────────────────────────────────────


def test_has_any_is_false_with_an_empty_profile():
    assert _build_contact(make_exhibitor())["has_any"] is False


def test_a_phone_number_alone_is_something():
    assert _build_contact(make_exhibitor(phone="555-0100"))["has_any"] is True


def test_a_guardian_number_alone_is_something():
    """A youth exhibitor is reached through their guardian, so a profile
    carrying only that number is not an empty one."""
    assert _build_contact(make_exhibitor(parent_guardian_phone="555-0199"))["has_any"] is True


def test_a_state_alone_is_not_a_way_to_reach_anybody():
    """Rendering "Contact: MN" over an otherwise empty profile would be worse
    than saying there is nothing on file."""
    assert _build_contact(make_exhibitor(state="MN"))["has_any"] is False


# ── The rest of the block ──────────────────────────────────────────────────────


def test_the_postal_parts_are_passed_through_unjoined():
    """Joined for display in the browser, the way a colour and a pattern are —
    the parts are the stored fact."""
    contact = _build_contact(
        make_exhibitor(address="12 Barn Road", city="Eagan", state="MN", zip="55123")
    )
    assert contact["address"] == "12 Barn Road"
    assert contact["city"] == "Eagan"
    assert contact["state"] == "MN"
    assert contact["zip"] == "55123"


def test_the_guardian_is_carried_separately_from_the_emergency_contact():
    """Who you ring first, as against who you ring if something happens. The
    emergency contact has its own block and its own chase."""
    contact = _build_contact(
        make_exhibitor(parent_guardian_name="Pat Miller", parent_guardian_phone="555-0143")
    )
    assert contact["guardian_name"] == "Pat Miller"
    assert contact["guardian_phone"] == "555-0143"


def test_nothing_here_claims_to_be_a_check():
    """No status, no verification, nothing countable. If a key ever appears
    that looks like a sign-off, `outstanding` is the next thing to check."""
    contact = _build_contact(make_exhibitor(phone="555-0100"))
    assert "status" not in contact
    assert "outstanding" not in contact


def test_the_desk_payload_keeps_the_contact_block():
    """`get_desk` is served through `ShowDeskOut`, which drops any key its
    exhibitor model does not name. `contact` was built and never declared, so
    the Contact section read "nothing on file" for every exhibitor at every
    show. Validating the built block through the response model pins it."""
    from schemas import ShowDeskExhibitorOut

    built = _build_contact(make_exhibitor(phone="555-0100", city="Cambridge"))
    row = ShowDeskExhibitorOut.model_validate(
        {
            "exhibitor_id": "00000000-0000-0000-0000-000000000001",
            "exhibitor_name": "Ava Lindqvist",
            "contact": built,
        }
    )
    dumped = row.model_dump()
    assert dumped["contact"]["phone"] == "555-0100"
    assert dumped["contact"]["city"] == "Cambridge"
    assert dumped["contact"]["has_any"] is True


def test_the_office_edit_never_names_the_sign_in_address():
    """The office's form writes `exhibitors.email`, the address taken at the
    counter. Nothing in the update reaches `users.email`, which is a login."""
    assert set(ExhibitorContactUpdate.model_fields) == {
        "email", "phone", "address", "city", "state", "zip",
        "guardian_name", "guardian_phone", "date_of_birth", "rider_status",
    }
    # Everything optional: the office may save a phone number and nothing else.
    assert ExhibitorContactUpdate.model_validate({"phone": "555-0100"}).model_dump(
        exclude_unset=True
    ) == {"phone": "555-0100"}


# ── The date of birth the desk types in ───────────────────────────────────────
# What a division's rider ages are checked against (`division_ages`). The desk
# could refuse a walk-up for having none on file and give no way to add one.


def test_the_date_of_birth_is_carried_but_is_no_way_to_reach_anybody():
    contact = _build_contact(make_exhibitor(date_of_birth=date(2012, 4, 3)))
    assert contact["date_of_birth"] == date(2012, 4, 3)
    assert contact["has_any"] is False


def test_the_desk_payload_keeps_the_date_of_birth():
    from schemas import ShowDeskExhibitorOut

    row = ShowDeskExhibitorOut.model_validate(
        {
            "exhibitor_id": "00000000-0000-0000-0000-000000000001",
            "exhibitor_name": "Ava Lindqvist",
            "contact": _build_contact(make_exhibitor(date_of_birth=date(2012, 4, 3))),
        }
    )
    assert row.model_dump(mode="json")["contact"]["date_of_birth"] == "2012-04-03"


@pytest.mark.parametrize("form", [ExhibitorContactUpdate, ShowDeskExhibitorCreate])
def test_a_date_of_birth_is_a_real_past_date_and_a_blank_is_none(form):
    names = {"first_name": "Sam", "last_name": "Reed"} if form is ShowDeskExhibitorCreate else {}
    assert form.model_validate({**names, "date_of_birth": "2012-04-03"}).date_of_birth == date(2012, 4, 3)
    blank = form.model_validate({**names, "date_of_birth": ""})
    assert blank.date_of_birth is None
    assert "date_of_birth" in blank.model_fields_set
    for wrong in ((date.today() + timedelta(days=1)).isoformat(), "1899-12-31", "2012-02-30"):
        with pytest.raises(ValueError):
            form.model_validate({**names, "date_of_birth": wrong})


async def _nothing(*_args, **_kwargs):
    return None


def _copy(**kwargs):
    """This show's copy of the exhibitor's details, not yet holding any."""
    fields = {field: None for field in DETAIL_FIELDS}
    fields["details_saved_at"] = None
    fields.update(kwargs)
    return SimpleNamespace(**fields)


class _OneExhibitor:
    def __init__(self, row):
        self.row = row
        self.committed = False

    async def execute(self, _query):
        return SimpleNamespace(scalar_one=lambda: self.row)

    async def commit(self):
        self.committed = True


def _save_contact(monkeypatch, body, *, profile, copy=None):
    """`set_contact` with the checks passed; returns (reply, the show's copy)."""
    made = copy if copy is not None else _copy()

    async def existing(*_args, **_kwargs):
        return copy

    async def created(*_args, **_kwargs):
        return made

    monkeypatch.setattr(show_office, "_assert_show_access", _nothing)
    monkeypatch.setattr(show_office, "_assert_exhibitor_on_roster", _nothing)
    monkeypatch.setattr(show_office, "assert_details_shared", _nothing)
    monkeypatch.setattr(show_office, "load_copy", existing)
    monkeypatch.setattr(show_office, "get_or_create_copy", created)
    db = _OneExhibitor(profile)
    reply = asyncio.run(
        show_office.set_contact(
            uuid4(), uuid4(), body, x_api_key="key", x_user_id=str(uuid4()), x_user_role="SHOW_SECRETARY", db=db
        )
    )
    assert db.committed
    return reply, made


def test_the_office_types_a_date_of_birth_into_this_show_s_copy(monkeypatch):
    """Like the telephone beside it: the show's copy, never the profile -- and
    the first write takes the profile's other details across with it."""
    profile = make_exhibitor(phone="555-0100")
    reply, copy = _save_contact(monkeypatch, ExhibitorContactUpdate(date_of_birth="2012-04-03"), profile=profile)
    assert copy.date_of_birth == date(2012, 4, 3)
    assert copy.phone == "555-0100"
    assert profile.date_of_birth is None
    assert reply["date_of_birth"] == date(2012, 4, 3)


def test_a_blank_clears_the_date_of_birth_and_leaving_it_out_leaves_it(monkeypatch):
    held = _copy(details_saved_at=date(2026, 12, 1), date_of_birth=date(2012, 4, 3))
    _save_contact(monkeypatch, ExhibitorContactUpdate(phone="555-0101"), profile=make_exhibitor(), copy=held)
    assert held.date_of_birth == date(2012, 4, 3)
    assert held.phone == "555-0101"
    reply, _ = _save_contact(monkeypatch, ExhibitorContactUpdate(date_of_birth=""), profile=make_exhibitor(), copy=held)
    assert held.date_of_birth is None
    assert reply["date_of_birth"] is None


class _Desk:
    """Records what the walk-up form writes."""

    def __init__(self):
        self.added = []

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        pass

    async def commit(self):
        pass

    async def refresh(self, _row):
        pass


def test_a_walk_up_is_typed_in_with_their_date_of_birth(monkeypatch):
    monkeypatch.setattr(show_desk, "_assert_show_access", _nothing)
    monkeypatch.setattr(show_desk, "_get_show_or_404", _nothing)
    monkeypatch.setattr(show_desk, "assign_back_number_if_missing", _nothing)
    db = _Desk()
    body = ShowDeskExhibitorCreate(first_name="Sam", last_name="Reed", date_of_birth="2012-04-03")
    asyncio.run(
        show_desk.create_exhibitor_at_desk(
            uuid4(), body, x_api_key="key", x_user_id=str(uuid4()), x_user_role="SHOW_SECRETARY", db=db
        )
    )
    walk_up = next(row for row in db.added if isinstance(row, Exhibitor))
    assert walk_up.full_name == "Sam Reed"
    assert walk_up.date_of_birth == date(2012, 4, 3)
