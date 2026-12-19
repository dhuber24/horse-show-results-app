"""The card on a membership (migration 230): an exhibitor picks the card they
hold when they add a membership -- one of the association's own where it has a
list, a typed name where it has none -- and the office sees it at the desk, in
the export and when two records are merged.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from data_export import build_data_export
from exhibitor_merge import OTHER, _membership_text, card_choice, membership_choice
from membership_cards import card_fields, card_label, copy_card, resolve_card, set_card
from models import AssociationCard, ExhibitorRegistration
from registration_profile import take_memberships
from routers.associations import list_associations
from routers.people import _exhibitor_reg_out, update_exhibitor_registration
from routers.show_office import _build_check
from schemas import ExhibitorRegistrationCreate, ExhibitorRegistrationUpdate

APHA = SimpleNamespace(id=uuid4(), code="APHA", name="American Paint Horse Association", association_type="breed")
NSBA = SimpleNamespace(id=uuid4(), code="NSBA", name="National Snaffle Bit Association", association_type="club")


def a_card(name, association=APHA, *, active=True, status="amateur"):
    return SimpleNamespace(
        id=uuid4(), association_id=association.id, name=name, is_active=active, rider_status=status,
    )


WALK_TROT = a_card("Amateur Walk-Trot")
AMATEUR = a_card("Amateur")


def a_membership(card=None, card_name=None, association=APHA, number="A-1"):
    return SimpleNamespace(
        id=uuid4(),
        association_id=association.id,
        association=association,
        member_number=number,
        expires_at=date(2026, 12, 31),
        card=card,
        card_id=card.id if card else None,
        card_name=card_name,
    )


# ── Reading it ────────────────────────────────────────────────────────────────

def test_a_listed_card_reads_by_its_name_and_a_typed_one_as_typed():
    assert card_label(a_membership(WALK_TROT)) == "Amateur Walk-Trot"
    assert card_label(a_membership(card_name="  Amateur ", association=NSBA)) == "Amateur"
    assert card_label(a_membership()) is None
    assert card_label(a_membership(card_name="   ", association=NSBA)) is None
    # A row from before migration 230 has no card attributes at all.
    assert card_label(SimpleNamespace(member_number="A-1")) is None


def test_the_payload_says_which_listed_card_it_is_and_its_name_either_way():
    assert card_fields(a_membership(WALK_TROT)) == {
        "card_id": WALK_TROT.id, "card_name": "Amateur Walk-Trot", "card_year": None,
    }
    assert card_fields(a_membership(card_name="Amateur", association=NSBA)) == {
        "card_id": None, "card_name": "Amateur", "card_year": None,
    }


def test_the_membership_payload_carries_the_card():
    out = _exhibitor_reg_out(a_membership(WALK_TROT))
    assert (out.card_id, out.card_name) == (WALK_TROT.id, "Amateur Walk-Trot")
    out = _exhibitor_reg_out(a_membership())
    assert (out.card_id, out.card_name) == (None, None)


# ── Setting it ────────────────────────────────────────────────────────────────

def test_setting_a_listed_card_clears_a_typed_name_and_the_other_way_round():
    row = a_membership(card_name="Amateur", association=NSBA)
    set_card(row, AMATEUR, None)
    assert (row.card, row.card_id, row.card_name) == (AMATEUR, AMATEUR.id, None)
    set_card(row, None, "Novice")
    assert (row.card, row.card_id, row.card_name) == (None, None, "Novice")
    set_card(row, None, None)
    assert card_label(row) is None


def test_a_shows_copy_takes_the_profiles_card():
    copy = SimpleNamespace(card=None, card_id=None, card_name=None)
    copy_card(copy, a_membership(WALK_TROT))
    assert (copy.card, copy.card_id, copy.card_name) == (WALK_TROT, WALK_TROT.id, None)
    # A card not loaded with the source still goes across by its id.
    unloaded = SimpleNamespace(card=None, card_id=WALK_TROT.id, card_name=None)
    copy_card(copy, unloaded)
    assert copy.card_id == WALK_TROT.id


def test_a_card_copied_by_its_id_alone_is_not_cleared_again_at_the_flush():
    # On a real row the flush syncs `card_id` from a changed `card`
    # relationship, so setting the relationship to None beside the id would
    # write NULL. Copying by id must leave the relationship untouched.
    from sqlalchemy import inspect

    from models import ShowRegistrationMembership

    target = ShowRegistrationMembership(id=uuid4())
    copy_card(target, SimpleNamespace(card=None, card_id=WALK_TROT.id, card_name=None))
    assert (target.card_id, target.card_name) == (WALK_TROT.id, None)
    assert not inspect(target).attrs.card.history.has_changes()


def test_taking_the_profiles_memberships_takes_their_cards():
    copy = SimpleNamespace(memberships=[], memberships_saved_at=None)
    take_memberships(copy, [a_membership(WALK_TROT), a_membership(card_name="Amateur", association=NSBA)])
    listed, typed = copy.memberships
    assert (listed.card_id, card_label(listed)) == (WALK_TROT.id, "Amateur Walk-Trot")
    assert (typed.card_id, card_label(typed)) == (None, "Amateur")


# ── Refusing the wrong card ───────────────────────────────────────────────────

class _CardsDb:
    """Answers `resolve_card`'s two questions: the association's cards, and
    (for the message) the association itself."""

    def __init__(self, cards, association=APHA):
        self.cards = cards
        self.association = association

    async def execute(self, _query):
        cards = self.cards
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: cards))

    async def get(self, _model, _id):
        return self.association


def _resolve(db, card_id=None, card_name=None, association=APHA):
    return asyncio.run(resolve_card(db, association.id, card_id, card_name))


def test_nothing_sent_is_no_card():
    assert _resolve(_CardsDb([AMATEUR])) == (None, None)
    assert _resolve(_CardsDb([AMATEUR]), card_name="  ") == (None, None)


def test_one_of_the_associations_own_cards_is_taken():
    assert _resolve(_CardsDb([AMATEUR, WALK_TROT]), card_id=WALK_TROT.id) == (WALK_TROT, None)


def test_a_card_the_association_does_not_issue_is_refused():
    with pytest.raises(HTTPException) as refused:
        _resolve(_CardsDb([AMATEUR]), card_id=uuid4())
    assert refused.value.status_code == 422


def test_a_typed_card_is_refused_where_the_association_has_a_list():
    # The office needs the exact card: an Amateur from an Amateur Walk-Trot.
    with pytest.raises(HTTPException) as refused:
        _resolve(_CardsDb([AMATEUR]), card_name="Amateur")
    assert refused.value.status_code == 422
    assert "APHA's list" in refused.value.detail


def test_a_typed_card_is_kept_where_the_association_has_no_list():
    db = _CardsDb([], NSBA)
    assert _resolve(db, card_name="  Non Pro ", association=NSBA) == (None, "Non Pro")
    # A list of only retired cards is no list.
    assert _resolve(_CardsDb([a_card("Old", NSBA, active=False)], NSBA), card_name="Non Pro", association=NSBA) == (
        None, "Non Pro",
    )


def test_picking_and_typing_at_once_is_refused():
    with pytest.raises(HTTPException) as refused:
        _resolve(_CardsDb([AMATEUR]), card_id=AMATEUR.id, card_name="Amateur")
    assert refused.value.status_code == 422


def test_a_typed_name_is_at_most_sixty_characters():
    with pytest.raises(HTTPException):
        _resolve(_CardsDb([], NSBA), card_name="x" * 61, association=NSBA)
    with pytest.raises(ValueError):
        ExhibitorRegistrationCreate(association_id=uuid4(), member_number="1", card_name="x" * 61)


# ── The profile's endpoint ────────────────────────────────────────────────────

class _MembershipDb:
    """Enough of a session for `update_exhibitor_registration`: the row, its
    association's cards, and the read after the commit."""

    def __init__(self, row, cards):
        self.row = row
        self.cards = cards
        self.committed = False

    async def get(self, model, _id):
        return self.row if model is ExhibitorRegistration else APHA

    async def execute(self, query):
        entity = query.column_descriptions[0]["entity"]
        rows = self.cards if entity is AssociationCard else [self.row]
        return SimpleNamespace(
            scalars=lambda: SimpleNamespace(all=lambda: rows),
            scalar_one=lambda: rows[0],
        )

    async def commit(self):
        self.committed = True


def _update(row, cards, **body):
    db = _MembershipDb(row, cards)
    out = asyncio.run(update_exhibitor_registration(
        row.exhibitor_id, row.id, ExhibitorRegistrationUpdate(**body),
        db=db, x_user_id="admin", x_user_role="ADMIN", x_api_key="key",
    ))
    return out, db


def test_an_edit_that_leaves_the_card_out_leaves_it_alone():
    row = a_membership(WALK_TROT)
    row.exhibitor_id = uuid4()
    out, _ = _update(row, [AMATEUR, WALK_TROT], member_number="A-2")
    assert (out.member_number, out.card_name) == ("A-2", "Amateur Walk-Trot")


def test_an_edit_that_sends_the_card_replaces_it_and_null_clears_it():
    row = a_membership(WALK_TROT)
    row.exhibitor_id = uuid4()
    out, _ = _update(row, [AMATEUR, WALK_TROT], card_id=AMATEUR.id)
    assert (out.card_id, out.card_name) == (AMATEUR.id, "Amateur")
    out, _ = _update(row, [AMATEUR, WALK_TROT], card_id=None, card_name=None)
    assert (out.card_id, out.card_name) == (None, None)


def test_an_edit_to_another_associations_card_is_refused():
    row = a_membership(WALK_TROT)
    row.exhibitor_id = uuid4()
    with pytest.raises(HTTPException) as refused:
        _update(row, [AMATEUR, WALK_TROT], card_id=uuid4())
    assert refused.value.status_code == 422
    assert row.card is WALK_TROT


# ── A show's registration (its own copy, migration 145) ───────────────────────

class _ShowCopy:
    """One show's registration and the exhibitor behind it, with the router's
    loaders swapped for these: the card is what is under test, not the loading."""

    def __init__(self, monkeypatch, profile=(), cards=(AMATEUR, WALK_TROT)):
        import routers.show_registration as router

        self.router = router
        self.exhibitor = SimpleNamespace(id=uuid4(), registrations=list(profile))
        self.copy = SimpleNamespace(memberships=[], memberships_saved_at=None)
        self.db = _CardsDb(list(cards))
        self.db.commit = self._commit
        self.committed = False

        async def show(show_id, _db):
            return SimpleNamespace(id=show_id)

        async def exhibitor(_user_id, _db):
            return self.exhibitor

        async def copy(*_args):
            return self.copy

        async def no_copy_yet(*_args):
            return None

        async def nothing(*_args):
            return None

        async def number(_association_id, member_number, _db):
            return member_number

        async def out(_show_id, _exhibitor_id, association_id, _db):
            row = next(m for m in self.copy.memberships if m.association_id == association_id)
            return {"member_number": row.member_number, **card_fields(row)}

        monkeypatch.setattr(router, "_check_internal_key", lambda _key: None)
        monkeypatch.setattr(router, "_load_registration_show_or_403", show)
        monkeypatch.setattr(router, "_load_exhibitor_for_user", exhibitor)
        monkeypatch.setattr(router, "get_or_create_copy", copy)
        monkeypatch.setattr(router, "load_copy", no_copy_yet)
        monkeypatch.setattr(router, "_require_expiry_for_breed", nothing)
        monkeypatch.setattr(router, "_member_number", number)
        monkeypatch.setattr(router, "_membership_out", out)

    async def _commit(self):
        self.committed = True

    def add(self, **body):
        return asyncio.run(self.router.add_registration_membership(
            uuid4(), ExhibitorRegistrationCreate(association_id=APHA.id, member_number="A-1", **body),
            x_api_key="key", x_user_id=str(uuid4()), db=self.db,
        ))

    def update(self, membership_id, **body):
        return asyncio.run(self.router.update_registration_membership(
            uuid4(), membership_id, ExhibitorRegistrationUpdate(**body),
            x_api_key="key", x_user_id=str(uuid4()), db=self.db,
        ))


def test_a_membership_added_at_a_show_carries_its_card_on_that_shows_copy(monkeypatch):
    show = _ShowCopy(monkeypatch)
    out = show.add(card_id=WALK_TROT.id)
    assert (out["card_id"], out["card_name"]) == (WALK_TROT.id, "Amateur Walk-Trot")
    (row,) = show.copy.memberships
    assert (row.card, row.card_name) == (WALK_TROT, None)
    assert show.exhibitor.registrations == [] and show.committed


def test_a_typed_card_is_refused_at_a_show_too_and_nothing_is_added(monkeypatch):
    show = _ShowCopy(monkeypatch)
    with pytest.raises(HTTPException) as refused:
        show.add(card_name="Amateur Walk Trot")
    assert refused.value.status_code == 422
    assert show.copy.memberships == [] and not show.committed


def test_changing_the_card_at_a_show_changes_that_shows_copy_and_not_the_profile(monkeypatch):
    held = a_membership(AMATEUR)
    show = _ShowCopy(monkeypatch, profile=[held])
    out = show.update(held.id, card_id=WALK_TROT.id)
    assert out["card_name"] == "Amateur Walk-Trot"
    (row,) = show.copy.memberships
    assert row.card is WALK_TROT and row.member_number == held.member_number
    assert held.card is AMATEUR and held.card_id == AMATEUR.id


def test_an_edit_at_a_show_that_leaves_the_card_out_keeps_the_profiles(monkeypatch):
    held = a_membership(WALK_TROT)
    show = _ShowCopy(monkeypatch, profile=[held])
    out = show.update(held.id, expires_at=date(2027, 12, 31))
    assert out["card_name"] == "Amateur Walk-Trot"
    (row,) = show.copy.memberships
    assert (row.card, row.expires_at) == (WALK_TROT, date(2027, 12, 31))


# ── Where the office reads it ─────────────────────────────────────────────────

def test_the_desk_check_shows_the_card_beside_the_number():
    check = _build_check("exhibitor_membership", "A-1", None, APHA, card="Amateur Walk-Trot")
    assert check["card"] == "Amateur Walk-Trot"
    assert check["status"] == "unverified"
    # Not part of what is signed off: a check with no card reads the same.
    assert _build_check("exhibitor_membership", "A-1", None, APHA)["card"] is None


def test_the_export_has_a_card_column_for_each_body():
    from tests.test_data_export import APHA as EXPORT_APHA, EXHIBITOR_ONE, a_person, a_record, fields_by_key

    person = a_person(memberships={
        EXPORT_APHA: {"number": "M-900", "expires_at": date(2026, 12, 31), "card": "Novice Amateur"},
    })
    export = build_data_export(a_record(people={EXHIBITOR_ONE: person}))
    fields = fields_by_key(export)
    assert fields["member_card:APHA"]["label"] == "APHA card"
    assert fields["member_card:APHA"]["default"]
    assert not fields["member_card:WSCA"]["default"]
    assert "competition_cards" not in fields
    assert export["placings"][0]["member_card:APHA"] == "Novice Amateur"


def test_the_association_list_carries_its_cards_and_leaves_retired_ones_off():
    association = SimpleNamespace(
        id=APHA.id, code="APHA", name=APHA.name, association_type="breed", is_active=True,
        created_at=None, cards=[AMATEUR, a_card("Retired", active=False), WALK_TROT],
    )

    class _Db:
        async def execute(self, _query):
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [association]))

    [out] = asyncio.run(list_associations(association_type=None, include_inactive=False, db=_Db()))
    assert [card.name for card in out.cards] == ["Amateur", "Amateur Walk-Trot"]
    assert out.cards[0].rider_status == "amateur"


# ── Two records, one person ───────────────────────────────────────────────────

def test_a_card_only_the_other_record_names_fills_the_blank():
    assert card_choice(a_membership(), a_membership(WALK_TROT)) == OTHER
    assert card_choice(a_membership(WALK_TROT), a_membership()) is None
    assert card_choice(a_membership(WALK_TROT), a_membership(WALK_TROT)) is None
    # The same name typed two ways is one card.
    assert card_choice(
        a_membership(card_name="non pro", association=NSBA), a_membership(card_name="Non  Pro", association=NSBA),
    ) is None


def test_two_different_cards_are_a_conflict_for_the_office():
    kept, other = a_membership(AMATEUR), a_membership(WALK_TROT)
    assert card_choice(kept, other) == "conflict"
    assert membership_choice(kept, other) == "conflict"
    assert _membership_text(other) == "A-1 · Amateur Walk-Trot card · expires 2026-12-31"
