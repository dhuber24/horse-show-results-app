"""What the registration wizard narrows, warns about, and refuses.

Each is a place where being wrong is quiet rather than loud:

* `horse_registration_flags` warns about papers. A warning nobody can clear is
  one people learn to scroll past, so the empty cases matter as much as the
  full ones.
* The profile checklist now carries a `step`. A row landing on the wrong step
  puts an item behind a screen that never asks for it.
"""
from types import SimpleNamespace

import pytest

from exhibitor_profile import STEP_DETAILS, STEP_HORSES, missing_blocking, profile_checklist
from horse_eligibility import (
    effective_relationship,
    horse_registration_flags,
    owns_horse,
    registration_codes,
)
from routers.my_shows import resume_step
from schemas import StaffWaiverSignatureCreate, WaiverSignatureCreate


# ── Signing a release at the desk ────────────────────────────────────────────

def test_the_desk_may_mark_a_release_on_file_without_a_name():
    """A futurity release is one tick at the desk; the endpoint puts the
    exhibitor's name on it. The schema lets the name be left out so that tick
    has something to send — the endpoint still refuses it on any other waiver."""
    assert StaffWaiverSignatureCreate().signed_name is None


def test_an_exhibitor_signing_for_themselves_still_types_their_name():
    with pytest.raises(ValueError):
        WaiverSignatureCreate(signed_name="")


# ── The horse's papers ───────────────────────────────────────────────────────

def _horse(**kw):
    return SimpleNamespace(registrations=[], **kw)


def test_no_affiliation_means_no_warning():
    """An Open show with no clubs is not waiting on anybody's papers."""
    assert horse_registration_flags(_horse(), associations=[]) == []


def test_a_horse_with_no_papers_at_all_is_told_which_body_asks():
    flags = horse_registration_flags(_horse(), [("aid-1", "APHA")], set())

    assert len(flags) == 1
    assert flags[0]["code"] == "HORSE_NOT_REGISTERED"
    assert flags[0]["association_code"] == "APHA"
    assert flags[0]["message"] == "No APHA registration number on file."


def test_papers_with_the_wrong_body_read_differently_from_no_papers():
    """A horse carrying an AQHA number at an APHA show is a different
    conversation from one carrying nothing -- its owner knows exactly which
    number is missing."""
    flags = horse_registration_flags(_horse(), [("apha", "APHA")], {"aqha"})

    # The situation differs; the sentence does not. One paragraph per body at a
    # dual-sanctioned show is what the screen collapses into a single line.
    assert flags[0]["code"] == "HORSE_REGISTRATION_MISSING"
    assert flags[0]["message"] == "No APHA registration number on file."


def test_a_registered_horse_raises_nothing():
    assert horse_registration_flags(_horse(), [("apha", "APHA")], {"apha"}) == []


def test_every_body_the_show_runs_under_is_checked_separately():
    """A dual-sanctioned show asks for both, and holding one is not holding
    the other."""
    flags = horse_registration_flags(
        _horse(), [("apha", "APHA"), ("nsba", "NSBA")], {"apha"}
    )

    assert [f["association_code"] for f in flags] == ["NSBA"]


def test_registration_codes_are_sorted_and_deduplicated():
    rows = [
        SimpleNamespace(association=SimpleNamespace(code="NSBA")),
        SimpleNamespace(association=SimpleNamespace(code="APHA")),
        SimpleNamespace(association=SimpleNamespace(code="APHA")),
        SimpleNamespace(association=None),
    ]
    assert registration_codes(rows) == ["APHA", "NSBA"]


# ── How this exhibitor may show this horse ───────────────────────────────────
#
# The relationship to the owner is the question the entry form used to ask on
# every class. Most of the time it does not need asking at all: the exhibitor
# owns the horse, and the horse's own record says so.

def test_owning_the_horse_answers_the_question():
    """The common case, and the whole point: almost every entry ever made is
    somebody showing their own horse."""
    horse = SimpleNamespace(owner_exhibitor_id="ex-1")

    assert owns_horse(horse, "ex-1") is True
    assert effective_relationship(horse, "ex-1") == "Self"


def test_somebody_elses_horse_still_has_to_be_asked():
    """No record anywhere says whether the owner is your mother, your aunt or
    your neighbour -- `exhibitors` holds contact details and a guardian's name,
    not a family tree. None means "ask", never "no relationship"."""
    horse = SimpleNamespace(owner_exhibitor_id="ex-2")

    assert owns_horse(horse, "ex-1") is False
    assert effective_relationship(horse, "ex-1") is None
    assert effective_relationship(horse, "ex-1", "Mother") == "Mother"


def test_an_unowned_horse_is_nobodys():
    """`owner_exhibitor_id` NULL is a horse with only a free-text owner name.
    That is not the caller's horse, and guessing from the text would put a
    statement of eligibility on an entry an association reads."""
    horse = SimpleNamespace(owner_exhibitor_id=None)

    assert owns_horse(horse, "ex-1") is False
    assert effective_relationship(horse, "ex-1") is None


def test_a_recorded_answer_beats_the_derivation():
    """A co-owner who wrote down something more precise than "Self" should not
    have it quietly overwritten. The derivation only fills a blank."""
    horse = SimpleNamespace(owner_exhibitor_id="ex-1")

    assert effective_relationship(horse, "ex-1", "Family-owned farm or ranch") == (
        "Family-owned farm or ranch"
    )


def test_whitespace_is_not_a_recorded_answer():
    horse = SimpleNamespace(owner_exhibitor_id="ex-1")

    assert effective_relationship(horse, "ex-1", "   ") == "Self"


def test_every_derived_value_is_one_the_picker_offers():
    """A derived relationship goes onto an entry beside hand-picked ones and is
    reported to the association in the same column; a value outside the list would be a
    local invention."""
    from division_requirements import RELATIONSHIP_OPTIONS

    assert effective_relationship(SimpleNamespace(owner_exhibitor_id="ex-1"), "ex-1") in (
        RELATIONSHIP_OPTIONS
    )


# ── Which step asks for what ─────────────────────────────────────────────────

def _exhibitor(**kw):
    base = dict(
        full_name="Pat Rider",
        date_of_birth=None,
        phone=None,
        address=None,
        city=None,
        state=None,
        zip=None,
        emergency_contact_name=None,
        emergency_contact_phone=None,
    )
    base.update(kw)
    return SimpleNamespace(**base)


def test_the_horse_row_is_the_only_thing_on_the_horses_step():
    """Everything else is the person, and the person is step one.

    A row on the wrong step is an item behind a screen that never asks for it,
    which reads to the exhibitor as a step that refuses to go green for no
    stated reason.
    """
    checklist = profile_checklist(_exhibitor(), horse_count=0)

    by_step: dict[str, list[str]] = {}
    for item in checklist:
        by_step.setdefault(item["step"], []).append(item["key"])

    assert by_step[STEP_HORSES] == ["horses"]
    assert "horses" not in by_step[STEP_DETAILS]


def test_the_membership_prompt_sits_with_the_person():
    """It is the exhibitor's own card. A *horse's* registration with the same
    association is a different fact and is checked on the horses step."""
    checklist = profile_checklist(
        _exhibitor(), horse_count=1, associations=[("apha", "APHA")]
    )
    membership = next(i for i in checklist if i["key"] == "memberships")

    assert membership["step"] == STEP_DETAILS
    assert membership["blocking"] is False


def test_narrowing_to_a_step_hides_what_the_other_step_owes():
    """Step one must not complain about a horse two steps away -- and finishing
    step one must not be mistaken for finishing the profile, which is what
    `PUT /signup` refuses on."""
    checklist = profile_checklist(_exhibitor(), horse_count=0)

    assert missing_blocking(checklist, STEP_HORSES) == ["At least one horse"]
    assert "At least one horse" not in missing_blocking(checklist, STEP_DETAILS)
    assert "At least one horse" in missing_blocking(checklist)


def test_a_finished_person_still_owes_a_horse():
    checklist = profile_checklist(
        _exhibitor(
            date_of_birth="1988-04-02",
            phone="555-0100",
            address="1 Barn Lane",
            city="Anoka",
            state="MN",
            zip="55303",
            emergency_contact_name="Sam",
            emergency_contact_phone="555-0101",
        ),
        horse_count=0,
    )

    assert missing_blocking(checklist, STEP_DETAILS) == []
    assert missing_blocking(checklist) == ["At least one horse"]


# ── Where an unfinished registration picks up ────────────────────────────────

def _exhibitor(**over):
    """Somebody whose details are all on file, unless a test knocks one out."""
    fields = {
        "full_name": "Dana Rivera",
        "date_of_birth": "1990-04-02",
        "phone": "555-0100",
        "address": "12 Arena Way",
        "city": "Owatonna",
        "state": "MN",
        "zip": "55060",
        "emergency_contact_name": "Sam Rivera",
        "emergency_contact_phone": "555-0101",
        "registrations": [],
    }
    fields.update(over)
    return SimpleNamespace(**fields)


def test_a_draft_resumes_at_the_details_while_any_are_missing():
    checklist = profile_checklist(_exhibitor(phone=None), horse_count=0)
    assert resume_step(checklist, horse_count=0) == "details"


def test_the_details_come_first_even_with_a_horse_already_on_file():
    # Order matters: the wizard locks the horses step behind the details, so a
    # card sending somebody to the horses would point at a shut box.
    checklist = profile_checklist(_exhibitor(date_of_birth=None), horse_count=2)
    assert resume_step(checklist, horse_count=2) == "details"


def test_a_finished_profile_with_no_horse_resumes_at_the_horses():
    checklist = profile_checklist(_exhibitor(), horse_count=0)
    assert resume_step(checklist, horse_count=0) == "horses"


def test_a_finished_profile_with_a_horse_resumes_at_the_stalls():
    checklist = profile_checklist(_exhibitor(), horse_count=1)
    assert resume_step(checklist, horse_count=1) == "stalls"


def test_a_show_with_no_lodging_resumes_at_the_sign_up():
    """No stalls, shavings or camping means no stalls step -- the horses step's
    own button is the sign-up, so a card naming the stalls would point at a
    step that is not there."""
    checklist = profile_checklist(_exhibitor(), horse_count=1)
    assert resume_step(checklist, horse_count=1, lodging=False) == "signup"
    # Nothing earlier moves: the details and the horses still come first.
    assert resume_step(checklist, horse_count=0, lodging=False) == "horses"


def test_an_outstanding_membership_never_becomes_the_step_to_resume_at():
    """The membership row is advisory, and naming it would make it look required.

    `PUT /signup` does not refuse over a missing membership -- a number typed in
    is a claim the desk verifies against a card, and one can be bought at the
    counter -- so a card reading "next up: your memberships" would send somebody
    back for something nothing is waiting on. Mirrors `initialStep` in
    `RegisterShowForm`, which skips the step for the same reason.
    """
    checklist = profile_checklist(
        _exhibitor(),
        horse_count=1,
        associations=[("11111111-1111-1111-1111-111111111111", "APHA")],
        registered_association_ids=set(),
    )
    membership = next(i for i in checklist if i["key"] == "memberships")
    assert membership["complete"] is False
    assert membership["blocking"] is False
    assert resume_step(checklist, horse_count=1) == "stalls"
