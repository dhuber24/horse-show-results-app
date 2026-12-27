"""Levels (migration 240): what a leveled class asks, and where the answers go.

The owner's rules, 2026-12-23:

* exhibitors and horses report their own levels, as AQHA's Find Your Level
  shows them, and GaitDesk never checks;
* the profile is home and registration fills what it lacks;
* the horse's owner reports on the horse's profile, and registration asks
  about a horse only where its profile does not answer what the class needs --
  a rider who is not the owner must answer, and that answer stays on the
  show's copy.

AQHA's own list says which classes are leveled and how: the code's last two
digits. These cover reading it, and the answers' round trip.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest

from class_levels import (
    Question,
    answer_key,
    aqha_class_key,
    display_name,
    level_names,
    leveling_out,
    missing_horse_answers,
    questions_for,
    read_aqha,
    record_entry_answers,
)
from models import ExhibitorLevel, HorseLevel, ShowRegistrationLevel

AQHA_ID = uuid4()


# ── Reading AQHA's codes ──────────────────────────────────────────────────────

@pytest.mark.parametrize(
    "code, name, level, division, exhibitor, horse",
    [
        ("242001", "WESTERN PLEASURE - Rookie", "rookie", "Amateur", True, True),
        ("242002", "WESTERN PLEASURE - Level 1", "level_1", "Amateur", True, False),
        ("442803", "WESTERN PLEASURE 14-18 - Level 2", "level_2", "Youth", True, False),
        # Open, by the horse's record (SHW250.2)...
        ("142004", "WESTERN PLEASURE - Level 1", "level_1", "Open", False, True),
        ("142105", "JUNIOR WESTERN PLEASURE - Level 2", "level_2", "Open", False, True),
        # ...but halter and cattle by the exhibitor's (SHW250.1).
        ("107002", "AGED GELDINGS - Level 1", "level_1", "Open", True, False),
        ("114003", "CUTTING - Level 2", "level_2", "Open", True, False),
        # Level 1 Horse Non-Pro is the horse's (SHW238.2).
        ("112004", "LEVEL 1 HORSE NON-PRO SHOWMANSHIP", "level_1", "Open", False, True),
        # Seven-digit codes, and an abbreviated level.
        ("2109002", "RANCH TRAIL LEVEL 1", "level_1", "Amateur", True, False),
        ("222801", "SELECT DALLY TEAM ROPING (HEADING) - ROK", "rookie", "Amateur", True, True),
    ],
)
def test_the_code_says_the_level_and_whose_record(code, name, level, division, exhibitor, horse):
    leveling = read_aqha(code, name)
    assert (leveling.level, leveling.division, leveling.asks_exhibitor, leveling.asks_horse) == (
        level, division, exhibitor, horse,
    )


@pytest.mark.parametrize(
    "code, name",
    [
        ("242000", "WESTERN PLEASURE"),  # the open class, anybody
        ("242006", "WESTERN PLEASURE - Level 3"),  # shown above, never below (SHW251.1)
        ("240000", "WESTERN DRESSAGE LEVEL 1 TEST 1"),  # a dressage test, coded 00
        ("212000", "RHC ROOKIE AMATEUR BOXING"),
        ("442402", "SMALL FRY WESTERN PLEASURE"),  # coded 02, not leveled (SHW756)
        ("612000", "WALK ONLY SHOWMANSHIP AT HALTER"),  # EWD
        ("", "WESTERN PLEASURE - Level 1"),
        ("WP1", "WESTERN PLEASURE - Level 1"),
    ],
)
def test_classes_that_ask_nothing(code, name):
    assert read_aqha(code, name) is None


def test_vrh_and_over_fence_rookies_ask_only_the_exhibitor():
    """SHW252: the horse's limit does not apply to VRH, nor to over fences."""
    for code, name in [("282301", "VRH ROOKIE RANCH CUTTING"), ("453001", "EQUITATION OVER FENCES - Rookie")]:
        leveling = read_aqha(code, name)
        assert leveling.asks_exhibitor and not leveling.asks_horse


@pytest.mark.parametrize(
    "name, key",
    [
        ("SELECT WESTERN PLEASURE - Level 1", "WESTERN PLEASURE"),
        ("WESTERN PLEASURE 13 AND UNDER - Level 1", "WESTERN PLEASURE"),
        ("WORKING WESTERN RAIL 14 18 LEVEL 2", "WORKING WESTERN RAIL"),
        ("SR WORKING HUNTER UNDER SADDLE LEVEL 1", "WORKING HUNTER UNDER SADDLE"),
        ("JUNIOR CUTTING - Level 1", "CUTTING"),
        ("HEADING 13 AND UNDER - LV1", "DALLY TEAM ROPING-HEADING"),
        ("SELECT STAKE RACING - Level 2", "STAKE RACE"),
        ("SHOWMANSHIP 14-18 - Level 1", "SHOWMANSHIP AT HALTER"),
        ("LEVEL 1 HORSE NON-PRO SHOWMANSHIP", "SHOWMANSHIP AT HALTER"),
        ("WALK-TROT RANCH RIDING Level 1", "WALK TROT RANCH RIDING"),
        # Halter goes by sex, as AQHA's codes group it.
        ("AGED GELDINGS - Level 1", "HALTER GELDINGS"),
        ("MARES THREE AND OVER - Level 2", "HALTER MARES"),
        ("PERFORMANCE GRAND CHAMPION GELDINGS -LV1", "PERFORMANCE HALTER GELDINGS"),
        ("PERFORMANCE RESERVE CHAMPION GELDINGSLV1", "PERFORMANCE HALTER GELDINGS"),
        ("VRH ROOKIE RANCH RIDING", "VRH RANCH RIDING"),
    ],
)
def test_a_class_is_one_class_across_its_splits(name, key):
    """SHW114.3 calls Select and the age groups splits of one class."""
    assert aqha_class_key(name) == key


def test_names_read_as_aqha_prints_them():
    assert display_name("SHOWMANSHIP AT HALTER") == "Showmanship at Halter"
    assert display_name("HUNTER UNDER SADDLE") == "Hunter Under Saddle"
    assert display_name("DALLY TEAM ROPING-HEADING") == "Dally Team Roping-Heading"
    assert display_name("VRH RANCH RIDING") == "VRH Ranch Riding"


# ── The questions an entry asks ───────────────────────────────────────────────

def test_rookie_asks_both_with_no_division():
    horse = uuid4()
    qs = questions_for(AQHA_ID, read_aqha("242001", "WESTERN PLEASURE - Rookie"), horse)
    assert [(q.subject, q.division, q.level, q.horse_id) for q in qs] == [
        ("exhibitor", None, "rookie", None),
        ("horse", None, "rookie", horse),
    ]


def test_level_one_asks_the_exhibitor_in_the_class_division():
    qs = questions_for(AQHA_ID, read_aqha("442002", "WESTERN PLEASURE - Level 1"), uuid4())
    assert [(q.subject, q.division, q.class_name) for q in qs] == [("exhibitor", "Youth", "Western Pleasure")]


def _q(subject, horse_id=None):
    return Question(AQHA_ID, subject, None, "WESTERN PLEASURE", "Western Pleasure", "rookie", horse_id)


def test_a_horse_question_nobody_answered_is_missing():
    horse = uuid4()
    qs = [_q("exhibitor"), _q("horse", horse)]
    assert missing_horse_answers(qs, given={}, known={}) == [qs[1]]
    # Answered now, on the show's copy, or on the horse's profile: not missing.
    assert missing_horse_answers(qs, given={qs[1].key: True}, known={}) == []
    assert missing_horse_answers(qs, given={}, known={qs[1].key: (False, "profile")}) == []


def test_the_exhibitor_is_never_missing():
    """Asked, never required: SHW250.3 puts an exhibitor who names no level in
    Level 3, and a show may still take the entry."""
    assert missing_horse_answers([_q("exhibitor")], given={}, known={}) == []


# ── Where the answers go ──────────────────────────────────────────────────────

class FakeDb:
    def __init__(self):
        self.added, self.deleted = [], []

    async def execute(self, _query):
        return SimpleNamespace(
            scalars=lambda: SimpleNamespace(all=lambda: []),
            scalar_one_or_none=lambda: None,
        )

    def add(self, row):
        self.added.append(row)

    async def delete(self, row):
        self.deleted.append(row)


def _record(db, questions, *, given, known=None, owned=()):
    return asyncio.run(
        record_entry_answers(
            db,
            copy=SimpleNamespace(id=uuid4()),
            exhibitor_id=uuid4(),
            owned_horse_ids=set(owned),
            questions=questions,
            given=given,
            known=known or {},
            show_year=2027,
            user_id=uuid4(),
            user_name="Pat Rider",
        )
    )


def test_an_owner_answer_reaches_the_horses_profile_and_the_show():
    horse = uuid4()
    q = _q("horse", horse)
    db = FakeDb()
    _record(db, [q], given={q.key: True}, owned={horse})
    assert sorted(type(r).__name__ for r in db.added) == ["HorseLevel", "ShowRegistrationLevel"]
    copy_row = next(r for r in db.added if isinstance(r, ShowRegistrationLevel))
    assert (copy_row.source, copy_row.eligible, copy_row.horse_id) == ("registration", True, horse)


def test_a_rider_who_is_not_the_owner_answers_for_this_show_only():
    q = _q("horse", uuid4())
    db = FakeDb()
    _record(db, [q], given={q.key: False})
    assert [type(r).__name__ for r in db.added] == ["ShowRegistrationLevel"]


def test_an_exhibitor_answer_reaches_their_profile_and_the_show():
    q = _q("exhibitor")
    db = FakeDb()
    _record(db, [q], given={q.key: True})
    assert sorted(type(r).__name__ for r in db.added) == ["ExhibitorLevel", "ShowRegistrationLevel"]
    profile_row = next(r for r in db.added if isinstance(r, ExhibitorLevel))
    assert (profile_row.show_year, profile_row.division, profile_row.level) == (2027, None, "rookie")


def test_a_profile_answer_is_copied_to_the_show_when_a_class_asks_it():
    q = _q("exhibitor")
    db = FakeDb()
    _record(db, [q], given={}, known={q.key: (True, "profile")})
    assert len(db.added) == 1
    assert (db.added[0].source, db.added[0].eligible) == ("profile", True)


def test_an_unanswered_exhibitor_question_writes_nothing():
    db = FakeDb()
    _record(db, [_q("exhibitor")], given={})
    assert db.added == []


def test_one_question_asked_by_two_classes_is_answered_once():
    """Western Pleasure Rookie and Select Western Pleasure Rookie ask the same."""
    q = _q("exhibitor")
    db = FakeDb()
    _record(db, [q, q], given={q.key: True})
    assert len([r for r in db.added if isinstance(r, ShowRegistrationLevel)]) == 1


@pytest.mark.parametrize(
    "show_name, key",
    [
        ("Amateur Western Pleasure Level 1", "WESTERN PLEASURE"),
        ("L1 Amateur Western Pleasure", "WESTERN PLEASURE"),
        ("Select Amateur Hunter Under Saddle L2", "HUNTER UNDER SADDLE"),
        ("Youth 11 & Under Western Horsemanship (Rookie)", "WESTERN HORSEMANSHIP"),
        ("Open Level 1 Horse Non-Pro Showmanship", "SHOWMANSHIP AT HALTER"),
    ],
)
def test_a_shows_own_name_keys_as_the_list_does(show_name, key):
    # Read only when AQHA's list lacks the class's code.
    assert aqha_class_key(show_name) == key


def test_a_code_the_list_no_longer_has_is_read_from_the_class_name():
    from class_levels import class_levelings

    class NoCatalogRows:
        async def execute(self, _query):
            return []

    aqha = SimpleNamespace(id=AQHA_ID, code="AQHA", eligibility_name="Skill Level")
    cls = SimpleNamespace(
        id=uuid4(),
        class_name="Amateur Western Pleasure Level 1",
        associations=[SimpleNamespace(association=aqha, association_class_code="242002")],
    )
    leveled = asyncio.run(class_levelings([cls], NoCatalogRows()))[cls.id]
    leveling = leveled.leveling
    assert (leveling.level, leveling.division, leveling.class_key) == ("level_1", "Amateur", "WESTERN PLEASURE")
    # What the registration screen reads: the question, under AQHA's own name.
    asked = leveling_out(leveled)
    assert (asked["association_id"], asked["association_code"], asked["eligibility_name"]) == (
        str(AQHA_ID), "AQHA", "Skill Level",
    )
    assert (asked["level"], asked["asks_exhibitor"], asked["asks_horse"]) == ("level_1", True, False)


def test_only_an_association_with_a_reader_has_levels():
    assert level_names("AQHA") == ["Rookie", "Level 1", "Level 2"]
    assert level_names("APHA") == []


def test_answer_keys_match_whichever_table_they_come_from():
    horse = uuid4()
    q = _q("horse", horse)
    row = HorseLevel(
        horse_id=horse, association_id=AQHA_ID, show_year=2027, class_key="WESTERN PLEASURE",
        class_name="Western Pleasure", level="rookie", eligible=True,
    )
    from class_levels import key_of

    assert key_of(row) == q.key == answer_key(AQHA_ID, "horse", horse, None, "WESTERN PLEASURE", "rookie")


# ── Where the office reads them ───────────────────────────────────────────────

def test_the_export_lists_the_riders_levels_and_the_entrys_horses():
    from data_export import build_data_export
    from tests.test_data_export import AQHA, EXHIBITOR_ONE, HORSE_ONE, a_person, a_record, fields_by_key

    def answer(subject, horse_id=None, horse_name=None, eligible=True):
        return {
            "association_id": AQHA, "subject": subject, "horse_id": horse_id, "horse_name": horse_name,
            "division": None, "class_key": "WESTERN PLEASURE", "class_name": "Western Pleasure",
            "level": "rookie", "eligible": eligible,
        }

    levels = [
        answer("exhibitor"),
        answer("horse", HORSE_ONE, "Dusty", eligible=False),
        # Another horse of theirs, entered elsewhere: not this row's.
        answer("horse", uuid4(), "Other Horse"),
    ]
    export = build_data_export(
        a_record(people={EXHIBITOR_ONE: a_person(levels=levels)}, show_association_ids=[AQHA])
    )
    fields = fields_by_key(export)
    # Under AQHA's own name for them, told apart from what is picked on the
    # membership (the owner, 2026-12-25).
    assert (fields["member_levels:AQHA"]["label"], fields["member_levels:AQHA"]["default"]) == (
        "AQHA Skill Level by class", True,
    )
    assert fields["member_card:AQHA"]["label"] == "AQHA Skill Level"
    # APHA levels nothing in GaitDesk, and nobody answered for it.
    assert "member_levels:APHA" not in fields
    assert export["placings"][0]["member_levels:AQHA"] == (
        "Western Pleasure Rookie: Yes; Dusty (horse) Western Pleasure Rookie: No"
    )


def test_the_refusal_names_the_horse_and_every_question():
    from routers.show_registration import _level_refusal

    horse = uuid4()
    q = _q("horse", horse)
    detail = _level_refusal([q], {horse: SimpleNamespace(name="Dusty")}, 2027)
    assert detail["code"] == "LEVEL_ANSWER_REQUIRED"
    assert "Dusty" in detail["message"] and "Rookie" in detail["message"]
    # The show's year, not today's: entries for a January show open in December.
    assert "for 2027" in detail["message"]
    assert detail["questions"][0]["horse_id"] == str(horse)


# ── Which year a profile opens on ─────────────────────────────────────────────

def test_a_profile_opens_on_next_year_once_it_has_answers_for_it():
    from datetime import date

    from routers.levels import _year, _years

    december = date(2026, 12, 23)
    assert _year(None, [], december) == 2026
    assert _year(None, [2026, 2027], december) == 2027
    # A year already over is never where it opens...
    assert _year(None, [2025], december) == 2026
    # ...unless it is asked for.
    assert _year(2025, [2025], december) == 2025
    assert _years(2026, [2025, 2028], december) == [2026, 2027, 2028]
