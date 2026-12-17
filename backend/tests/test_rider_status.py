"""A rider's status, and the divisions that let in only some (`rider_status.py`,
migration 229).

Every rider is Youth, Amateur/Non-Pro or Open. Which may enter a division is the
organizer's choice; an Open rider is kept out of a division that lets in
Amateur/Non-Pro riders only, refused as a division's ages refuse.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import rider_status
from exhibitor_merge import field_conflicts
from exhibitor_profile import profile_checklist
from rider_status import (
    AMATEUR,
    LABELS,
    OPEN,
    RIDER_STATUS,
    RIDER_STATUSES,
    YOUTH,
    allowed_statuses,
    desk_status_breach,
    for_statuses,
    limits_status,
    normalize_statuses,
    status_breach,
    status_label,
    status_limits,
    status_reason,
)
from routers import entries
from routers.company_show_rules import DivisionRequirementsIn, age_rule_out, set_age_rule
from schemas import ExhibitorContactUpdate, ExhibitorUpdate, ShowDeskClassOut, ShowDeskExhibitorCreate

MARCH_SHOW = date(2027, 3, 5)


def division(name="Amateur", statuses=("amateur",), age_min=None, age_max=None):
    return SimpleNamespace(
        name=name,
        age_min=age_min,
        age_max=age_max,
        age_as_of="date",
        age_date_month=1,
        age_date_day=1,
        age_date_year_before=False,
        required_card=None,
        rider_statuses=list(statuses) if statuses is not None else None,
    )


def breach(div, status, *, you=True, rider_name=""):
    return status_breach(div, status, class_label="Class 12 (Amateur Trail)", you=you, rider_name=rider_name)


# ── The three, and what a division lets in ───────────────────────────────────


def test_the_three_statuses_in_the_page_s_order_and_their_words():
    assert RIDER_STATUSES == (YOUTH, AMATEUR, OPEN) == ("youth", "amateur", "open")
    assert LABELS == {"youth": "Youth", "amateur": "Amateur/Non-Pro", "open": "Open"}
    assert status_label("amateur") == "Amateur/Non-Pro"
    assert status_label(None) is None
    assert status_label("pro") is None


def test_a_save_is_stored_in_order_once_and_all_three_is_no_limit():
    assert normalize_statuses(["open", "youth", "open"]) == ["youth", "open"]
    assert normalize_statuses(["amateur"]) == ["amateur"]
    assert normalize_statuses(["open", "amateur", "youth"]) is None
    assert normalize_statuses(None) is None


def test_a_division_open_to_nobody_or_an_unknown_status_is_refused():
    with pytest.raises(ValueError):
        normalize_statuses([])
    with pytest.raises(ValueError):
        normalize_statuses(["professional"])


def test_a_division_lets_in_what_it_lists_and_every_status_otherwise():
    assert allowed_statuses(division(statuses=("amateur",))) == ("amateur",)
    assert allowed_statuses(division(statuses=("open", "youth"))) == ("youth", "open")
    # No answer, all three, or an empty list (which the CHECK refuses): no limit.
    for statuses in (None, (), ("youth", "amateur", "open")):
        assert allowed_statuses(division(statuses=statuses)) is None
    # Saved before the column, or no division at all.
    assert allowed_statuses(SimpleNamespace(name="Open")) is None
    assert allowed_statuses(None) is None
    assert limits_status(division()) is True
    assert limits_status(division(statuses=None)) is False


def test_who_a_division_is_for_in_words():
    assert for_statuses(["amateur"]) == "for Amateur/Non-Pro riders"
    assert for_statuses(["open", "youth"]) == "for Youth or Open riders"


# ── The refusal ───────────────────────────────────────────────────────────────


def test_an_open_rider_is_kept_out_of_an_amateur_division_and_told_why_online():
    refused = breach(division(), OPEN)
    assert refused.rule == RIDER_STATUS
    assert refused.overridable is True
    assert refused.message == (
        "Class 12 (Amateur Trail) is in the Amateur division, for Amateur/Non-Pro riders. "
        "Your rider status is Open."
    )


def test_a_rider_the_division_lets_in_may_enter():
    assert breach(division(), AMATEUR) is None
    assert breach(division(statuses=("youth", "amateur")), YOUTH) is None


def test_a_division_open_to_every_status_checks_nothing_even_with_no_status():
    assert breach(division(statuses=None), None) is None
    assert breach(None, None) is None


def test_no_status_on_file_refuses_with_what_to_do():
    assert breach(division(), None).message.endswith("Add your rider status to your registration to enter it.")
    desk = breach(division(), None, you=False, rider_name="Sam Reed")
    assert desk.message.endswith("Sam Reed has no rider status on file at this show.")


def test_the_desk_is_told_the_rider_s_name_and_status():
    desk = breach(division(), OPEN, you=False, rider_name="Sam Reed")
    assert desk.message.endswith("Sam Reed's rider status is Open.")
    assert breach(division(), OPEN, you=False).message.endswith("This exhibitor's rider status is Open.")


def test_a_division_s_ages_are_part_of_its_name_in_the_refusal():
    youth = division("Youth", statuses=("youth",), age_min=14, age_max=18)
    assert breach(youth, AMATEUR).message.startswith(
        "Class 12 (Amateur Trail) is in the Youth (14-18) division, for Youth riders."
    )


def test_the_online_list_is_told_why_a_class_is_closed_to_this_rider():
    assert status_reason(division(), OPEN) == (
        "The Amateur division is for Amateur/Non-Pro riders. Your rider status is Open."
    )
    assert status_reason(division(), None) == (
        "The Amateur division is for Amateur/Non-Pro riders. "
        "Add your rider status to your registration to enter it."
    )
    assert status_reason(division(), AMATEUR) is None
    assert status_reason(division(statuses=None), OPEN) is None


def test_the_desk_is_sent_the_statuses_a_division_lets_in():
    assert status_limits(division()) == {"allowed": ["amateur"], "words": "for Amateur/Non-Pro riders"}
    assert status_limits(division(statuses=None)) is None
    assert status_limits(None) is None


def test_the_desk_class_schema_carries_the_status_rule():
    """The desk's class list is served through `ShowDeskClassOut`, which drops
    any key it does not name."""
    row = ShowDeskClassOut.model_validate(
        {
            "id": "00000000-0000-0000-0000-000000000001",
            "class_number": "12",
            "class_name": "Amateur Trail",
            "class_date": date(2027, 3, 5),
            "status": "OPEN",
            "score_type": "pattern",
            "status_rule": status_limits(division()),
        }
    )
    assert row.model_dump(mode="json")["status_rule"] == {
        "allowed": ["amateur"],
        "words": "for Amateur/Non-Pro riders",
    }


# ── Where it is set ───────────────────────────────────────────────────────────


def test_a_requirements_save_names_the_statuses_or_leaves_them_alone():
    left_out = DivisionRequirementsIn(id=uuid4())
    assert "rider_statuses" not in left_out.model_fields_set
    every = DivisionRequirementsIn(id=uuid4(), rider_statuses=["open", "youth", "amateur"])
    assert every.rider_statuses is None and "rider_statuses" in every.model_fields_set
    assert DivisionRequirementsIn(id=uuid4(), rider_statuses=["open", "amateur", "open"]).rider_statuses == [
        "amateur",
        "open",
    ]
    with pytest.raises(ValidationError):
        DivisionRequirementsIn(id=uuid4(), rider_statuses=[])
    with pytest.raises(ValidationError):
        DivisionRequirementsIn(id=uuid4(), rider_statuses=["pro"])


def test_a_save_writes_the_statuses_only_when_it_sends_them():
    mine = division(statuses=("amateur",))
    set_age_rule(mine, DivisionRequirementsIn(id=uuid4()))
    assert mine.rider_statuses == ["amateur"]
    set_age_rule(mine, DivisionRequirementsIn(id=uuid4(), rider_statuses=["youth", "amateur", "open"]))
    assert mine.rider_statuses is None
    assert age_rule_out(mine)["rider_statuses"] is None
    set_age_rule(mine, DivisionRequirementsIn(id=uuid4(), rider_statuses=["open"]))
    assert age_rule_out(mine)["rider_statuses"] == ["open"]


def test_the_rider_s_own_answer_is_one_of_the_three_and_a_blank_is_none():
    assert ExhibitorUpdate(rider_status="open").rider_status == "open"
    assert ExhibitorUpdate(rider_status="").rider_status is None
    assert ExhibitorUpdate(rider_status=None).model_dump(exclude_unset=True) == {"rider_status": None}
    with pytest.raises(ValidationError):
        ExhibitorUpdate(rider_status="professional")
    # The desk takes it over the counter, and with a walk-up.
    assert ExhibitorContactUpdate(rider_status="").model_dump(exclude_unset=True) == {"rider_status": None}
    walk_up = ShowDeskExhibitorCreate(first_name="Sam", last_name="Reed", rider_status="youth")
    assert walk_up.rider_status == "youth"


def test_the_details_step_asks_for_it_and_requires_it_only_where_a_division_limits_it():
    rider = SimpleNamespace(
        full_name="Sam Reed", date_of_birth=date(1990, 1, 1), rider_status=None, phone="555-0100",
        address="1 Barn Rd", city="Fargo", state="ND", zip="58102",
        emergency_contact_name="Pat Reed", emergency_contact_phone="555-0199",
    )

    def row(**kwargs):
        return next(i for i in profile_checklist(rider, horse_count=1, **kwargs) if i["key"] == "rider_status")

    assert row()["step"] == "details"
    assert row()["complete"] is False
    assert row()["blocking"] is False
    assert row(rider_status_required=True)["blocking"] is True
    rider.rider_status = "amateur"
    assert row(rider_status_required=True)["complete"] is True


def test_a_merge_shows_the_status_in_words():
    kept = SimpleNamespace(rider_status="amateur")
    other = SimpleNamespace(rider_status="open")
    [conflict] = field_conflicts(kept, other, {"rider_status": "Rider status"}, "profile.")
    assert (conflict["kept_value"], conflict["other_value"]) == ("Amateur/Non-Pro", "Open")


# ── The desk's door ───────────────────────────────────────────────────────────

SHOW = uuid4()
CLASS = uuid4()
EXHIBITOR = uuid4()


class _Passed(Exception):
    """The entry got past every rule: the test stops it there."""


async def _nothing(*_args, **_kwargs):
    return None


def _loader(row):
    async def load(*_args, **_kwargs):
        return row

    return load


def _desk(monkeypatch, *, div, status, hidden=False, copy=None):
    show = SimpleNamespace(id=SHOW, start_date=MARCH_SHOW)
    cls = SimpleNamespace(
        id=CLASS, show_id=SHOW, status="OPEN", class_number="12", class_name="Amateur Trail",
        division=div, discipline_id=None, score_type="pattern",
    )
    rider = SimpleNamespace(
        id=EXHIBITOR, full_name="Sam Reed", date_of_birth=date(1990, 1, 1), rider_status=status, user_id=uuid4(),
    )
    horse = SimpleNamespace(id=uuid4(), name="Dun It")

    monkeypatch.setattr(entries, "_assert_show_access", _nothing)
    monkeypatch.setattr(entries, "_get_show_or_404", _loader(show))
    monkeypatch.setattr(entries, "_get_class_or_404", _loader(cls))
    monkeypatch.setattr(entries, "_get_horse_or_404", _loader(horse))
    monkeypatch.setattr(entries, "_get_exhibitor_or_404", _loader(rider))
    monkeypatch.setattr(entries, "assert_may_enter", _nothing)
    monkeypatch.setattr(entries, "discipline_names", _loader({}))
    monkeypatch.setattr(entries, "rides_several_horses", lambda *_args: True)
    no_rules = SimpleNamespace(new_entry=lambda *_args, **_kwargs: None, check=lambda *_args, **_kwargs: [])
    monkeypatch.setattr(entries, "EntryRules", SimpleNamespace(load=_loader(no_rules)))
    monkeypatch.setattr(rider_status, "hidden_at_show", _loader(frozenset({EXHIBITOR}) if hidden else frozenset()))
    monkeypatch.setattr(rider_status, "load_copy", _loader(copy))

    def passed(*_args, **_kwargs):
        raise _Passed

    monkeypatch.setattr(entries, "is_team_class", passed)


def _enter(override=False):
    body = entries.EntryCreate(horse_id=uuid4(), exhibitor_id=EXHIBITOR, override_horse_rules=override)
    return entries.create_entry(
        SHOW, CLASS, body, x_api_key="key", x_user_id=str(uuid4()), x_user_role="SHOW_SECRETARY", db=None
    )


def test_the_desk_is_refused_an_open_rider_in_an_amateur_division_and_may_enter_anyway(monkeypatch):
    _desk(monkeypatch, div=division(), status=OPEN)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_enter())
    detail = refused.value.detail
    assert refused.value.status_code == 409
    assert detail["code"] == "HORSE_RIDER_RULE"
    assert detail["rule"] == RIDER_STATUS
    assert detail["overridable"] is True
    assert detail["message"].endswith("Sam Reed's rider status is Open.")

    with pytest.raises(_Passed):
        asyncio.run(_enter(override=True))


def test_the_desk_enters_a_rider_the_division_lets_in(monkeypatch):
    _desk(monkeypatch, div=division(), status=AMATEUR)
    with pytest.raises(_Passed):
        asyncio.run(_enter())


def test_the_desk_reads_the_registration_s_status_over_the_profile(monkeypatch):
    """They turned professional, and said so for this show."""
    copy = SimpleNamespace(details_saved_at=date(2026, 12, 1), rider_status=OPEN)
    _desk(monkeypatch, div=division(), status=AMATEUR, copy=copy)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_enter())
    assert refused.value.detail["message"].endswith("Sam Reed's rider status is Open.")


def test_the_desk_is_never_told_a_status_it_may_not_read(monkeypatch):
    _desk(monkeypatch, div=division(), status=OPEN, hidden=True)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_enter())
    assert refused.value.detail["message"].endswith("Sam Reed has no rider status on file at this show.")


def test_a_division_open_to_every_status_reads_nothing(monkeypatch):
    _desk(monkeypatch, div=division(statuses=None), status=None)

    async def must_not_ask(*_args, **_kwargs):
        raise AssertionError("read the rider's details for a division open to every status")

    monkeypatch.setattr(rider_status, "hidden_at_show", must_not_ask)
    monkeypatch.setattr(rider_status, "load_copy", must_not_ask)
    with pytest.raises(_Passed):
        asyncio.run(_enter())
    assert asyncio.run(desk_status_breach(None, SimpleNamespace(id=SHOW), SimpleNamespace(), None, "ADMIN")) is None


# ── The exhibitor's own door ──────────────────────────────────────────────────

HORSE = uuid4()


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def all(self):
        return list(self._rows)


class _QueueDb:
    """Answers the door's queries in the order it asks them: the classes, the
    horses, then this exhibitor's entries already in those classes."""

    def __init__(self, *answers):
        self.answers = list(answers)

    async def execute(self, _query):
        return _Result(self.answers.pop(0))


def _online(monkeypatch, *, div, status, copy=None):
    from routers import show_registration as door

    show = SimpleNamespace(id=SHOW, start_date=MARCH_SHOW, status="PUBLISHED")
    cls = SimpleNamespace(
        id=CLASS, show_id=SHOW, status="OPEN", class_number="12", class_name="Amateur Trail",
        division=div, discipline_id=None, entered_by_qualification=False,
    )
    rider = SimpleNamespace(id=EXHIBITOR, full_name="Sam Reed", date_of_birth=date(1990, 1, 1), rider_status=status)

    def passed(*_args, **_kwargs):
        raise _Passed

    monkeypatch.setattr(door, "INTERNAL_API_KEY", "key")
    monkeypatch.setattr(door, "_load_entry_window_show_or_403", _loader(show))
    monkeypatch.setattr(door, "_load_exhibitor_for_user", _loader(rider))
    monkeypatch.setattr(door, "load_copy", _loader(copy))
    monkeypatch.setattr(door, "_registration_horses", _loader(({HORSE: "Self"}, {})))
    monkeypatch.setattr(door, "entry_refusal", lambda _cls: None)
    monkeypatch.setattr(door, "_load_show_entry", _loader(SimpleNamespace(id=uuid4())))
    monkeypatch.setattr(door, "is_on_roster", lambda _row: True)
    monkeypatch.setattr(door, "discipline_names", _loader({}))
    monkeypatch.setattr(door, "rides_several_horses", lambda *_args: True)
    no_rules = SimpleNamespace(new_entry=lambda *_args, **_kwargs: None, check=lambda *_args, **_kwargs: [])
    monkeypatch.setattr(door, "EntryRules", SimpleNamespace(load=_loader(no_rules)))
    monkeypatch.setattr(door, "load_show_pots", _loader([]))
    monkeypatch.setattr(door, "is_team_class", passed)

    body = door.ShowRegistrationCreate(entries=[door.ShowRegistrationItem(class_id=CLASS, horse_id=HORSE)])
    db = _QueueDb([cls], [SimpleNamespace(id=HORSE, name="Dun It", registrations=[])], [])
    return door.register_for_show(SHOW, body, x_api_key="key", x_user_id=str(uuid4()), db=db)


def test_an_open_rider_is_refused_online_and_may_not_override(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_online(monkeypatch, div=division(), status=OPEN))
    detail = refused.value.detail
    assert refused.value.status_code == 409
    assert detail["code"] == "HORSE_RIDER_RULE"
    assert detail["rule"] == RIDER_STATUS
    assert detail["overridable"] is False
    assert detail["message"] == (
        "Class 12 (Amateur Trail) is in the Amateur division, for Amateur/Non-Pro riders. "
        "Your rider status is Open."
    )


def test_an_amateur_rider_enters_online(monkeypatch):
    with pytest.raises(_Passed):
        asyncio.run(_online(monkeypatch, div=division(), status=AMATEUR))


def test_online_the_registration_s_status_is_the_one_read(monkeypatch):
    copy = SimpleNamespace(details_saved_at=date(2026, 12, 1), date_of_birth=date(1990, 1, 1), rider_status=None)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_online(monkeypatch, div=division(), status=AMATEUR, copy=copy))
    assert refused.value.detail["message"].endswith("Add your rider status to your registration to enter it.")
