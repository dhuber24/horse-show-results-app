"""Each association's own list, kept by GaitDesk's admins (2026-12-22).

The types of base membership an association sells and the rider cards it issues
are edited on the admin's Breed Associations and Clubs pages, not by a
migration. These cover the names, the order the admin drags them to, and
removing a row: one nobody holds just goes, and one riders hold moves them
first -- the profile's membership and every show's copy -- as migration 233
moved ApHC's novice levels.

What a rider picks on a membership goes by the association's own name (the
owner, 2026-12-25: AQHA's Skill Level, APHA's Rider Card), which the admin gives
on the Exhibitor Eligibility tab and every message here uses.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.dialects import postgresql

import routers.associations as associations
from association_lists import (
    appended,
    check_ends,
    check_name_free,
    check_rider_status,
    clean_eligibility_name,
    clean_name,
    held_counts,
    move_statements,
    move_target,
    reordered,
)
from models import Association, AssociationCard
from schemas import AssociationListOrder, AssociationRowCreate, AssociationRowUpdate, AssociationUpdate

APHA = Association(
    id=uuid4(), code="APHA", name="American Paint Horse Association", association_type="breed",
    is_active=True, issues_member_numbers=True, membership_term="from_purchase", eligibility_name="Rider Card",
)


def an_aqha(**changes):
    return Association(**{
        "id": uuid4(), "code": "AQHA", "name": "American Quarter Horse Association", "association_type": "breed",
        "is_active": True, "issues_member_numbers": True, "eligibility_name": "Skill Level", **changes,
    })


def a_row(name, kind="card", order=0, status="amateur", ends="december_31"):
    return AssociationCard(
        id=uuid4(), association_id=APHA.id, name=name, kind=kind, rider_status=status,
        ends=ends if kind == "card" else None, sort_order=order, is_active=True,
    )


def the_list():
    return [
        a_row("Individual", "membership", 10, None),
        a_row("Youth", "membership", 20, None),
        a_row("Amateur", order=30),
        a_row("Novice Amateur", order=40),
        a_row("Amateur Walk-Trot", order=50),
    ]


def names(rows):
    return [(r.name, r.sort_order) for r in sorted(rows, key=lambda r: r.sort_order)]


def sql(statement):
    return str(statement.compile(dialect=postgresql.dialect()))


# ── Names ─────────────────────────────────────────────────────────────────────

def test_a_name_is_kept_with_its_spaces_tidied():
    assert clean_name("  Amateur   Walk-Trot ") == "Amateur Walk-Trot"


@pytest.mark.parametrize("name", ["", "   ", "x" * 61])
def test_a_name_is_never_empty_or_longer_than_a_card_name_may_be(name):
    with pytest.raises(HTTPException) as refused:
        clean_name(name)
    assert refused.value.status_code == 422


def test_an_association_lists_each_name_once_among_its_kind_case_and_spacing_aside():
    rows = the_list()
    with pytest.raises(HTTPException) as refused:
        check_name_free(rows, "AMATEUR WALK-TROT", "card", APHA)
    assert (refused.value.status_code, refused.value.detail) == (
        409, "Amateur Walk-Trot is already on APHA's Rider Card list.",
    )
    with pytest.raises(HTTPException) as refused:
        check_name_free(rows, "individual", "membership", APHA)
    assert refused.value.detail == "Individual is already one of APHA's membership types."
    # Its own name is no clash: renaming a row to itself in another case.
    check_name_free(rows, "AMATEUR", "card", APHA, other_than=rows[2].id)


def test_a_membership_type_and_a_rider_card_may_share_a_name():
    """The owner, 2026-12-22: a base membership of Amateur as well as a rider
    card of Amateur. Each picker offers one kind, so they are never mixed up."""
    rows = the_list()
    check_name_free(rows, "Amateur", "membership", APHA)
    check_name_free(rows, "Youth", "card", APHA)
    # Renaming a type to a card's name, and a card to a type's.
    check_name_free(rows, "Novice Amateur", "membership", APHA, other_than=rows[1].id)
    check_name_free(rows, "Individual", "card", APHA, other_than=rows[4].id)


# ── What the association calls them (migration 245) ───────────────────────────

def test_the_association_s_own_name_is_kept_with_its_spaces_tidied_and_blank_is_none():
    assert clean_eligibility_name("  Skill   Level ") == "Skill Level"
    assert [clean_eligibility_name(name) for name in (None, "", "   ")] == [None, None, None]
    assert clean_eligibility_name("x" * 40) == "x" * 40
    with pytest.raises(HTTPException) as refused:
        clean_eligibility_name("x" * 41)
    assert (refused.value.status_code, refused.value.detail) == (422, "The name can be at most 40 characters.")


def test_the_admin_names_it_and_leaving_it_blank_takes_the_name_off():
    aqha = an_aqha(eligibility_name=None)
    db = FakeDb(association=aqha)
    named = asyncio.run(associations.update_association(aqha.id, AssociationUpdate(eligibility_name=" Skill  Level"), db=db))
    assert (aqha.eligibility_name, named.eligibility_name) == ("Skill Level", "Skill Level")
    # Saving something else leaves it.
    asyncio.run(associations.update_association(aqha.id, AssociationUpdate(is_active=True), db=db))
    assert aqha.eligibility_name == "Skill Level"
    # Blank or null, the page's box is blank again; the pickers read Rider Card.
    for blank in ("", None):
        aqha.eligibility_name = "Skill Level"
        out = asyncio.run(associations.update_association(aqha.id, AssociationUpdate(eligibility_name=blank), db=db))
        assert (aqha.eligibility_name, out.eligibility_name) == (None, None)


def test_a_name_too_long_changes_nothing():
    aqha = an_aqha()
    db = FakeDb(association=aqha)
    body = AssociationUpdate(eligibility_name="x" * 41, name="Something else")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.update_association(aqha.id, body, db=db))
    assert (refused.value.status_code, db.commits) == (422, 0)
    assert (aqha.eligibility_name, aqha.name) == ("Skill Level", "American Quarter Horse Association")


def test_the_page_shows_the_levels_an_association_s_classes_ask():
    """AQHA's Rookie, Level 1 and Level 2 come from its class codes (migration
    240), so the page lists them beside the rows it can change."""
    aqha = an_aqha()
    out = asyncio.run(associations.update_association(aqha.id, AssociationUpdate(), db=FakeDb(association=aqha)))
    assert out.class_levels == ["Rookie", "Level 1", "Level 2"]
    out = asyncio.run(associations.update_association(APHA.id, AssociationUpdate(), db=FakeDb()))
    assert out.class_levels == []


def test_the_pickers_get_a_name_for_every_association():
    aqha, unnamed = an_aqha(), Association(
        id=uuid4(), code="NRHA", name="National Reining Horse Association", association_type="club", is_active=True,
    )
    for association in (aqha, unnamed):
        association.cards = []
    listed = asyncio.run(associations.list_associations(
        association_type=None, include_inactive=False, db=FakeDb([aqha, unnamed]),
    ))
    assert [(a.code, a.eligibility_name, a.class_levels) for a in listed] == [
        ("AQHA", "Skill Level", ["Rookie", "Level 1", "Level 2"]),
        ("NRHA", "Rider Card", []),
    ]


def test_a_membership_type_takes_no_end_of_its_own_and_a_card_may_leave_it_unsaid():
    with pytest.raises(HTTPException) as refused:
        check_ends("membership", "december_31")
    assert refused.value.status_code == 422
    assert check_ends("card", "own_date") == "own_date"
    assert check_ends("card", None) is None


# ── Order ─────────────────────────────────────────────────────────────────────

def test_a_new_row_goes_last_of_its_kind_and_types_stay_ahead_of_cards():
    rows = appended(the_list(), a_row("Youth Walk-Trot", status="youth"))
    rows = appended(rows, a_row("Joint", "membership", 0, "open"))
    assert names(rows) == [
        ("Individual", 10), ("Youth", 20), ("Joint", 30),
        ("Amateur", 40), ("Novice Amateur", 50), ("Amateur Walk-Trot", 60), ("Youth Walk-Trot", 70),
    ]


def test_a_dropped_card_takes_its_new_place_and_the_types_stay_ahead():
    rows = the_list()
    reordered(rows, "card", [rows[4].id, rows[2].id, rows[3].id])
    assert names(rows) == [
        ("Individual", 10), ("Youth", 20), ("Amateur Walk-Trot", 30), ("Amateur", 40), ("Novice Amateur", 50),
    ]


def test_a_dropped_type_moves_only_among_the_types():
    rows = the_list()
    reordered(rows, "membership", [rows[1].id, rows[0].id])
    assert [n for n, _ in names(rows)] == ["Youth", "Individual", "Amateur", "Novice Amateur", "Amateur Walk-Trot"]


@pytest.mark.parametrize("ids", [
    lambda rows: [rows[2].id, rows[3].id],                              # one left out: added since
    lambda rows: [rows[2].id, rows[3].id, rows[4].id, uuid4()],         # one not listed: removed since
    lambda rows: [rows[2].id, rows[3].id, rows[3].id],                  # one twice
    lambda rows: [rows[0].id, rows[2].id, rows[3].id, rows[4].id],      # a type among the cards
])
def test_an_order_that_is_not_every_card_once_is_refused_and_changes_nothing(ids):
    rows = the_list()
    before = names(rows)
    with pytest.raises(HTTPException) as refused:
        reordered(rows, "card", ids(rows))
    assert (refused.value.status_code, refused.value.detail) == (
        409, "This list has changed since the page was opened. Reload it and drag again.",
    )
    assert names(rows) == before


# ── A type's rider status ─────────────────────────────────────────────────────

def test_a_type_has_no_rider_status():
    # The owner, 2026-12-22: the Individual membership needs no Open,
    # Amateur/Non-Pro, Youth or none, and nothing is validated with a Youth one.
    # A card still counts as any of the three.
    for status in ("open", "amateur", "youth"):
        with pytest.raises(HTTPException) as refused:
            check_rider_status("membership", status)
        assert refused.value.status_code == 422
    assert check_rider_status("membership", None) is None
    assert [check_rider_status("card", s) for s in ("open", "amateur", "youth", None)] == [
        "open", "amateur", "youth", None,
    ]


def test_a_type_filed_as_open_is_refused_when_added_or_changed():
    rows = the_list()
    db = FakeDb(rows)
    with pytest.raises(HTTPException) as refused:
        body = AssociationRowCreate(name="Joint", kind="membership", rider_status="open")
        asyncio.run(associations.add_list_row(APHA.id, body, db=db))
    assert refused.value.status_code == 422
    assert (db.added, db.commits) == ([], 0)
    db = FakeDb(rows)
    with pytest.raises(HTTPException):
        asyncio.run(associations.update_list_row(APHA.id, rows[0].id, AssociationRowUpdate(rider_status="amateur"), db=db))
    assert (rows[0].rider_status, db.commits) == (None, 0)
    with pytest.raises(HTTPException):
        asyncio.run(associations.update_list_row(APHA.id, rows[0].id, AssociationRowUpdate(rider_status="youth"), db=FakeDb(rows)))
    assert rows[0].rider_status is None


# ── Removing a row ────────────────────────────────────────────────────────────

def test_a_row_nobody_holds_is_removed_with_nothing_to_move():
    rows = the_list()
    assert move_target(rows, rows[3], None, 0, APHA) == (False, None)


def test_a_row_riders_hold_is_not_removed_until_it_is_said_where_they_go():
    rows = the_list()
    with pytest.raises(HTTPException) as refused:
        move_target(rows, rows[3], None, 3, APHA)
    assert refused.value.status_code == 409
    # That riders hold it, not how many (the owner, 2026-12-22).
    assert refused.value.detail == "Riders hold Novice Amateur. Say which Rider Card they move to, or none."
    with pytest.raises(HTTPException) as refused:
        move_target(rows, rows[3], None, 3, an_aqha())
    assert refused.value.detail == "Riders hold Novice Amateur. Say which Skill Level they move to, or none."
    with pytest.raises(HTTPException) as refused:
        move_target(rows, rows[0], None, 3, APHA)
    assert refused.value.detail == "Riders hold Individual. Say which membership type they move to, or none."


def test_riders_move_to_another_of_the_same_kind_or_to_none():
    rows = the_list()
    assert move_target(rows, rows[3], str(rows[2].id), 3, APHA) == (True, rows[2])
    assert move_target(rows, rows[3], "none", 3, APHA) == (True, None)


@pytest.mark.parametrize("pick", ["itself", "a type", "another association's", "not an id"])
def test_riders_never_move_to_the_row_itself_a_row_of_the_other_kind_or_elsewhere(pick):
    rows = the_list()
    move_to = {
        "itself": str(rows[3].id), "a type": str(rows[0].id), "another association's": str(uuid4()),
        "not an id": "Amateur",
    }[pick]
    with pytest.raises(HTTPException) as refused:
        move_target(rows, rows[3], move_to, 1, APHA)
    assert refused.value.status_code == 422


def test_a_card_moved_keeps_its_date_on_the_profile_and_every_show_copy():
    rows = the_list()
    profile, show = move_statements(rows[3], rows[2])
    assert sql(profile).startswith("UPDATE exhibitor_registrations SET card_id=")
    assert sql(show).startswith("UPDATE show_registration_memberships SET card_id=")
    for statement in (profile, show):
        assert "card_expires_at" not in sql(statement)
        params = statement.compile().params
        assert (params["card_id"], params["card_id_1"]) == (rows[2].id, rows[3].id)


def test_a_card_taken_off_takes_its_date_with_it():
    rows = the_list()
    for statement in move_statements(rows[3], None):
        assert "card_expires_at" in sql(statement)
        params = statement.compile().params
        assert (params["card_id"], params["card_expires_at"]) == (None, None)


def test_a_type_removed_moves_the_memberships_of_that_type():
    rows = the_list()
    for statement in move_statements(rows[0], rows[1]):
        assert "SET membership_type_id=" in sql(statement)
        assert "card_id" not in sql(statement)
        assert statement.compile().params["membership_type_id"] == rows[1].id


def test_riders_are_counted_once_on_their_profile_or_at_any_show():
    db = FakeDb([(ROW_ID, 2)])
    assert asyncio.run(held_counts(db, [ROW_ID])) == {ROW_ID: 2}
    query = sql(db.executed[0])
    assert "count(DISTINCT" in query and "UNION ALL" in query
    assert "JOIN show_registration_profiles" in query
    assert asyncio.run(held_counts(FakeDb(), [])) == {}


# ── The routes ────────────────────────────────────────────────────────────────

ROW_ID = uuid4()


class FakeDb:
    """Answers each `execute` with the next list of rows it was given."""

    def __init__(self, *answers, association=APHA):
        self.answers = list(answers)
        self.association = association
        self.executed, self.added, self.deleted, self.commits = [], [], [], 0

    async def get(self, _model, _id):
        return self.association

    async def execute(self, query):
        self.executed.append(query)
        rows = self.answers.pop(0) if self.answers else []
        return SimpleNamespace(all=lambda: rows, scalars=lambda: SimpleNamespace(all=lambda: rows))

    def add(self, row):
        self.added.append(row)

    async def delete(self, row):
        self.deleted.append(row)

    async def commit(self):
        self.commits += 1

    async def refresh(self, _row):
        pass


def test_removing_a_held_card_without_saying_where_its_riders_go_changes_nothing():
    rows = the_list()
    db = FakeDb(rows, [(rows[3].id, 2)])
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.remove_list_row(APHA.id, rows[3].id, move_to=None, db=db))
    assert refused.value.status_code == 409
    assert (db.deleted, db.commits) == ([], 0)


def test_removing_a_held_card_moves_its_riders_then_removes_it():
    rows = the_list()
    kept = [r for r in rows if r is not rows[3]]
    db = FakeDb(rows, [(rows[3].id, 2)], [], [], kept, [(rows[2].id, 2)])
    out = asyncio.run(associations.remove_list_row(APHA.id, rows[3].id, move_to=str(rows[2].id), db=db))
    moves = [sql(q) for q in db.executed[2:4]]
    assert [m.split(" SET")[0] for m in moves] == [
        "UPDATE exhibitor_registrations", "UPDATE show_registration_memberships",
    ]
    assert (db.deleted, db.commits) == ([rows[3]], 1)
    assert [r.name for r in out.cards] == ["Amateur", "Amateur Walk-Trot"]
    assert out.cards[0].held == 2


def test_a_card_is_added_last_and_answered_with_the_whole_list():
    rows = the_list()
    db = FakeDb(rows)
    body = AssociationRowCreate(name=" Youth  Walk-Trot", kind="card", rider_status="youth", ends="december_31")
    asyncio.run(associations.add_list_row(APHA.id, body, db=db))
    [new] = db.added
    assert (new.name, new.kind, new.ends, new.sort_order, new.is_active) == (
        "Youth Walk-Trot", "card", "december_31", 60, True,
    )
    assert db.commits == 1


def test_a_card_may_be_added_under_a_type_s_name_but_not_under_another_card_s():
    rows = the_list()
    db = FakeDb(rows)
    asyncio.run(associations.add_list_row(APHA.id, AssociationRowCreate(name="youth", kind="card"), db=db))
    assert [(r.name, r.kind) for r in db.added] == [("youth", "card")]
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.add_list_row(APHA.id, AssociationRowCreate(name="Amateur", kind="card"), db=FakeDb(rows)))
    assert refused.value.detail == "Amateur is already on APHA's Rider Card list."


def test_a_type_is_renamed_to_a_card_s_name_by_its_own_kind():
    rows = the_list()
    asyncio.run(associations.update_list_row(APHA.id, rows[1].id, AssociationRowUpdate(name="Amateur"), db=FakeDb(rows)))
    assert (rows[1].name, rows[1].kind) == ("Amateur", "membership")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.update_list_row(
            APHA.id, rows[1].id, AssociationRowUpdate(name="Individual"), db=FakeDb(rows),
        ))
    assert refused.value.detail == "Individual is already one of APHA's membership types."


def test_a_card_is_renamed_and_its_end_changed_but_its_kind_stays():
    rows = the_list()
    db = FakeDb(rows)
    body = AssociationRowUpdate(name="Novice Amateur ", ends=None)
    asyncio.run(associations.update_list_row(APHA.id, rows[3].id, body, db=db))
    assert (rows[3].name, rows[3].ends, rows[3].kind, rows[3].rider_status) == (
        "Novice Amateur", None, "card", "amateur",
    )


def test_a_dropped_order_is_saved_and_the_list_comes_back_in_it():
    rows = the_list()
    db = FakeDb(rows, rows)
    body = AssociationListOrder(kind="card", row_ids=[rows[2].id, rows[4].id, rows[3].id])
    out = asyncio.run(associations.order_list(APHA.id, body, db=db))
    assert [r.name for r in out.cards] == ["Amateur", "Amateur Walk-Trot", "Novice Amateur"]
    assert [r.name for r in out.membership_types] == ["Individual", "Youth"]
    assert db.commits == 1


def test_a_stale_order_is_refused_before_anything_is_saved():
    rows = the_list()
    db = FakeDb(rows)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.order_list(APHA.id, AssociationListOrder(kind="card", row_ids=[rows[2].id]), db=db))
    assert (refused.value.status_code, db.commits) == (409, 0)


def test_a_saddle_club_is_not_kept_here():
    club = Association(id=uuid4(), code="LSC", name="Lakes Saddle Club", association_type="saddle_club")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(associations.add_list_row(club.id, AssociationRowCreate(name="X", kind="card"), db=FakeDb(association=club)))
    assert refused.value.status_code == 404


def test_an_association_says_how_its_memberships_run_and_whether_it_numbers_members():
    association = Association(
        id=uuid4(), code="NSBA", name="National Snaffle Bit Association", association_type="club",
        is_active=True, issues_member_numbers=True, membership_term="calendar_year",
    )
    db = FakeDb(association=association)
    body = AssociationUpdate(name=" National  Snaffle Bit Association", membership_term=None, issues_member_numbers=False)
    out = asyncio.run(associations.update_association(association.id, body, db=db))
    assert (association.name, association.membership_term, association.issues_member_numbers) == (
        "National Snaffle Bit Association", None, False,
    )
    assert out.issues_member_numbers is False
    # A null for a column that is never null leaves it as it was.
    asyncio.run(associations.update_association(association.id, AssociationUpdate(name=None, is_active=None), db=db))
    assert (association.name, association.is_active) == ("National Snaffle Bit Association", True)


def test_an_association_s_memberships_may_all_be_for_life():
    """Migration 238: 'life' is a term like the other two, and nothing else is."""
    association = Association(
        id=uuid4(), code="LIFE", name="Life Members Club", association_type="club",
        is_active=True, issues_member_numbers=False, membership_term=None,
    )
    out = asyncio.run(associations.update_association(
        association.id, AssociationUpdate(membership_term="life"), db=FakeDb(association=association),
    ))
    assert association.membership_term == "life"
    assert out.membership_term == "life"
    with pytest.raises(ValidationError):
        AssociationUpdate(membership_term="forever")
