"""Horse and Exhibitor Class Eligibility, the desk's check that an exhibitor and
their horse are eligible for the classes they entered (migration 252)."""
import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import class_eligibility
import routers.show_office as show_office
from class_eligibility import build_check, classes_entered, value_to_sign
from schemas import ClassEligibilityOut, ShowVerificationCreate, VerificationHorseOut

SHOW, RIDER, HORSE = uuid4(), uuid4(), uuid4()


def entered_in(number, name):
    return {"class_id": uuid4(), "class_number": number, "class_name": name}


HALTER, TRAIL, REINING = (
    entered_in("1", "Amateur Halter Mares"),
    entered_in("14", "Amateur Trail"),
    entered_in("22", "Junior Reining"),
)


def signed_for(*classes):
    """The sign-off the desk records with these classes on screen."""
    return SimpleNamespace(
        id=uuid4(),
        verified_value=value_to_sign(list(classes), [c["class_id"] for c in classes]),
        verified_by_name="Pat Ames",
        created_at=datetime(2026, 12, 28, tzinfo=timezone.utc),
        note=None,
    )


# ── Where the check stands ──────────────────────────────────────────────────


def test_a_horse_in_no_class_has_nothing_to_check():
    assert build_check([], None) is None
    # Every class scratched since it was signed off.
    assert build_check([], signed_for(HALTER)) is None


def test_it_is_owed_until_somebody_signs_it_off():
    check = build_check([HALTER, TRAIL], None)
    assert check["status"] == "unverified"
    # Nothing is "added since" a check nobody has made.
    assert [c["added"] for c in check["classes"]] == [False, False]
    assert check["verification_id"] is None


def test_one_sign_off_covers_every_class_it_was_shown():
    done = signed_for(HALTER, TRAIL)
    check = build_check([HALTER, TRAIL], done)
    assert check["status"] == "verified"
    assert (check["verification_id"], check["verified_by_name"]) == (done.id, "Pat Ames")


def test_a_class_entered_later_brings_it_back_and_is_the_one_marked():
    check = build_check([HALTER, TRAIL, REINING], signed_for(HALTER, TRAIL))
    assert check["status"] == "stale"
    assert [(c["class_number"], c["added"]) for c in check["classes"]] == [("1", False), ("14", False), ("22", True)]


def test_a_class_scratched_later_brings_nothing_back():
    assert build_check([TRAIL], signed_for(HALTER, TRAIL))["status"] == "verified"


def test_the_screen_is_sent_all_of_it():
    # The desk drops any key its response model does not name, without a word.
    check = build_check([HALTER, REINING], signed_for(HALTER))
    assert ClassEligibilityOut(**check).model_dump() == check
    horse = VerificationHorseOut(horse_id=HORSE, horse_name="Sadie", class_eligibility=check)
    assert horse.model_dump()["class_eligibility"] == check


# ── The classes it is about ─────────────────────────────────────────────────


def test_classes_are_grouped_by_exhibitor_and_horse_and_named_once():
    other_rider = uuid4()
    rows = [
        (RIDER, HORSE, *HALTER.values()),
        (other_rider, HORSE, *HALTER.values()),
        # Some classes take the same pair more than once.
        (RIDER, HORSE, *TRAIL.values()),
        (RIDER, HORSE, *TRAIL.values()),
    ]

    class Db:
        async def execute(self, _query):
            return SimpleNamespace(all=lambda: rows)

    assert asyncio.run(classes_entered(Db(), SHOW)) == {
        (RIDER, HORSE): [HALTER, TRAIL],
        (other_rider, HORSE): [HALTER],
    }


# ── Signing it off ──────────────────────────────────────────────────────────


def sign(monkeypatch, entered, shown, **body):
    """What `verified_value` a sign-off gets, with these classes entered and
    those on the desk's screen."""
    asked = []

    async def on_roster(_show_id, exhibitor_id, _db):
        asked.append(("roster", exhibitor_id))

    async def shared(_db, _show_id, exhibitor_id, role):
        asked.append(("shared", exhibitor_id, role))

    async def their_classes(_db, show_id, exhibitor_id, horse_id):
        assert (show_id, exhibitor_id, horse_id) == (SHOW, RIDER, HORSE)
        return {(RIDER, HORSE): entered} if entered else {}

    monkeypatch.setattr(show_office, "_assert_exhibitor_on_roster", on_roster)
    monkeypatch.setattr(show_office, "assert_details_shared", shared)
    monkeypatch.setattr(class_eligibility, "classes_entered", their_classes)
    request = ShowVerificationCreate(**{
        "kind": "class_eligibility",
        "exhibitor_id": RIDER,
        "horse_id": HORSE,
        "class_ids": [c["class_id"] for c in shown],
        **body,
    })
    value = asyncio.run(show_office._current_value_for(SimpleNamespace(id=SHOW), request, None, "SHOW_SECRETARY"))
    assert asked == [("roster", RIDER), ("shared", RIDER, "SHOW_SECRETARY")]
    return value


def test_a_class_entered_while_the_page_was_open_is_not_signed_off_unseen(monkeypatch):
    value = sign(monkeypatch, entered=[HALTER, TRAIL, REINING], shown=[HALTER, TRAIL])
    check = build_check([HALTER, TRAIL, REINING], SimpleNamespace(**{**vars(signed_for()), "verified_value": value}))
    assert check["status"] == "stale"
    assert [c["class_number"] for c in check["classes"] if c["added"]] == ["22"]


def test_a_class_not_entered_cannot_be_signed_off(monkeypatch):
    assert sign(monkeypatch, entered=[HALTER], shown=[HALTER, TRAIL]) == str(HALTER["class_id"])


def test_with_none_of_them_left_the_desk_is_told_to_look_again(monkeypatch):
    with pytest.raises(HTTPException) as refused:
        sign(monkeypatch, entered=[TRAIL], shown=[HALTER])
    assert refused.value.status_code == 409


@pytest.mark.parametrize("missing", ["exhibitor_id", "horse_id", "class_ids"])
def test_a_sign_off_names_the_exhibitor_the_horse_and_the_classes(monkeypatch, missing):
    with pytest.raises(HTTPException) as refused:
        sign(monkeypatch, entered=[HALTER], shown=[HALTER], **{missing: None})
    assert refused.value.status_code == 422
    assert missing in refused.value.detail


def test_no_other_check_takes_classes():
    body = ShowVerificationCreate(kind="horse_age", horse_id=HORSE, class_ids=[uuid4()])
    with pytest.raises(HTTPException) as refused:
        show_office._assert_subject_shape(body)
    assert refused.value.status_code == 422
