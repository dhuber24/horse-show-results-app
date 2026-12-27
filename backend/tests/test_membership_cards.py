"""A base membership's type and the rider card on it (migrations 230, 233).

Every association sells a base membership and, on top of it, a card for the
division a rider shows in, and the two run out on days of their own. A rider
holds one card with an association at a time. These cover when that card runs
out by its association's rule, what the profile and a show's copy store, and
where the office reads it: the desk, the export, and a merge of two records.
The membership's own number and date are `test_membership_terms`.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import inspect

from data_export import build_data_export
from exhibitor_merge import OTHER, _membership_text, fill_membership, membership_choice
from membership_cards import (
    CardPick,
    card_at,
    card_end,
    card_fields,
    card_label,
    copy_card,
    eligibility_name,
    resolve_card,
    resolve_type,
    set_card,
    set_type,
)
from models import Association, AssociationCard, Exhibitor, ExhibitorRegistration, ShowRegistrationMembership
from registration_profile import take_memberships
from routers.associations import list_associations
from routers.people import _exhibitor_reg_out, update_exhibitor_registration
from routers.show_office import _build_check
from schemas import ExhibitorRegistrationCreate, ExhibitorRegistrationUpdate, RiderCardIn, VerificationCheckOut

APHA = Association(
    id=uuid4(), code="APHA", name="American Paint Horse Association", association_type="breed",
    issues_member_numbers=True, eligibility_name="Rider Card",
)
AQHA = Association(
    id=uuid4(), code="AQHA", name="American Quarter Horse Association", association_type="breed",
    issues_member_numbers=True, eligibility_name="Skill Level",
)
WSCA = Association(
    id=uuid4(), code="WSCA", name="Western Saddle Clubs Association", association_type="club",
    issues_member_numbers=False,
)
TODAY = date(2026, 12, 21)
JUNE = date(2027, 6, 14)
THIS_YEAR, NEXT_YEAR = date(2026, 12, 31), date(2027, 12, 31)


def a_card(name, association=APHA, *, ends="december_31", order=0, active=True, status="amateur", kind="card"):
    return AssociationCard(
        id=uuid4(), association_id=association.id, name=name, is_active=active, rider_status=status,
        kind=kind, ends=ends if kind == "card" else None, sort_order=order,
    )


INDIVIDUAL = a_card("Individual", kind="membership", order=10, status="open")
YOUTH = a_card("Youth", kind="membership", order=20, status="youth")
AMATEUR = a_card("Amateur", order=30)
WALK_TROT = a_card("Amateur Walk-Trot", order=50)
LIST = (INDIVIDUAL, YOUTH, AMATEUR, WALK_TROT)

# One card for each rule, whichever association they belong to.
YEARLY = AMATEUR
WITH_MEMBERSHIP = a_card("Non Pro", ends="with_membership")
WITH_DATED = a_card("Professional", ends="with_dated_membership")
OWN_DATE = a_card("Novice Amateur", ends="own_date")
NOT_SAID = a_card("Non Pro (NSBA)", ends=None)


def a_membership(
    card=None, card_expires=None, *, typed=None, kind=None, association=APHA, number="A-1", expires=JUNE, life=False,
    joint=False, primary=False,
):
    return SimpleNamespace(
        id=uuid4(),
        exhibitor_id=uuid4(),
        association_id=association.id,
        association=association,
        member_number=number,
        expires_at=None if life else expires,
        is_life=life,
        is_joint=joint,
        is_joint_primary=primary,
        membership_type=kind,
        membership_type_id=kind.id if kind else None,
        card=card,
        card_id=card.id if card else None,
        card_name=typed,
        card_expires_at=card_expires,
    )


# ── When a card runs out ──────────────────────────────────────────────────────

@pytest.mark.parametrize("card, membership, ends_on, is_life", [
    # Goes with the membership, for life too.
    (WITH_MEMBERSHIP, {}, JUNE, False),
    (WITH_MEMBERSHIP, {"life": True}, None, True),
    (WITH_MEMBERSHIP, {"expires": None}, None, False),
    # Goes with it, but is sold for a set time: a life member's has its own date.
    (WITH_DATED, {}, JUNE, False),
    (WITH_DATED, {"life": True}, None, False),
    # Any other card says nothing until it has a date of its own.
    (YEARLY, {}, None, False),
    (OWN_DATE, {}, None, False),
    (NOT_SAID, {"life": True}, None, False),
])
def test_a_card_with_no_date_of_its_own_ends_by_its_associations_rule(card, membership, ends_on, is_life):
    end = card_end(a_membership(card, **membership))
    assert (end.ends_on, end.is_life) == (ends_on, is_life)
    assert end.with_membership == (ends_on is not None or is_life)


@pytest.mark.parametrize("card", [YEARLY, WITH_MEMBERSHIP, WITH_DATED, OWN_DATE, NOT_SAID])
@pytest.mark.parametrize("membership", [{}, {"life": True}, {"expires": None}])
def test_a_cards_own_date_is_its_date_whatever_the_membership_says(card, membership):
    end = card_end(a_membership(card, THIS_YEAR, **membership))
    assert (end.ends_on, end.is_life, end.with_membership) == (THIS_YEAR, False, False)


def test_the_membership_and_its_card_each_say_their_own_date():
    # An APHA membership bought in June is good for a year; its Amateur card
    # ended in December.
    out = _exhibitor_reg_out(a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL))
    assert (out.membership_type, out.expires_at) == ("Individual", JUNE)
    assert (out.rider_card.name, out.rider_card.ends_on) == ("Amateur", THIS_YEAR)


def test_a_membership_says_what_its_association_calls_the_card():
    # Sent with or without a card, for the box that adds one.
    for association, called in ((AQHA, "Skill Level"), (APHA, "Rider Card"), (WSCA, "Rider Card")):
        assert _exhibitor_reg_out(a_membership(association=association)).eligibility_name == called


# ── Reading it ────────────────────────────────────────────────────────────────

def test_the_payload_says_which_card_it_is_and_how_its_date_came_about():
    assert card_fields(a_membership(WITH_MEMBERSHIP, kind=INDIVIDUAL)) == {
        "membership_type_id": INDIVIDUAL.id,
        "membership_type": "Individual",
        "rider_card": {
            "card_id": WITH_MEMBERSHIP.id, "name": "Non Pro", "expires_at": None,
            "ends_on": JUNE, "is_life": False, "with_membership": True,
        },
    }
    assert card_fields(a_membership(typed=" Ranch ", card_expires=THIS_YEAR))["rider_card"] == {
        "card_id": None, "name": "Ranch", "expires_at": THIS_YEAR,
        "ends_on": THIS_YEAR, "is_life": False, "with_membership": False,
    }


def test_no_card_is_none_and_not_a_card_with_no_name():
    assert card_fields(a_membership()) == {"membership_type_id": None, "membership_type": None, "rider_card": None}
    assert card_at(a_membership(), JUNE) is None
    # A row loaded without its card says nothing, rather than failing.
    assert card_fields(SimpleNamespace(member_number="A-1"))["rider_card"] is None


def an_association(**over):
    return SimpleNamespace(**{
        "id": uuid4(), "code": "APHA", "name": APHA.name, "association_type": "breed", "is_active": True,
        "created_at": None, "membership_term": "from_purchase", "issues_member_numbers": True, "cards": [], **over,
    })


def _listed(*associations):
    class _Db:
        async def execute(self, _query):
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: list(associations)))

    return asyncio.run(list_associations(association_type=None, include_inactive=False, db=_Db()))


def test_the_association_list_gives_its_types_and_cards_apart_and_leaves_retired_ones_off():
    [out] = _listed(an_association(cards=[INDIVIDUAL, YOUTH, AMATEUR, a_card("Retired", active=False), WALK_TROT]))
    assert [row.name for row in out.membership_types] == ["Individual", "Youth"]
    assert [(row.name, row.ends) for row in out.cards] == [
        ("Amateur", "december_31"), ("Amateur Walk-Trot", "december_31"),
    ]


# ── Storing it ────────────────────────────────────────────────────────────────

def test_a_new_card_takes_the_place_of_the_one_held():
    # One card at a time: neither the old name nor the old date is left behind.
    row = a_membership(AMATEUR, THIS_YEAR)
    set_card(row, CardPick(WALK_TROT, None, None))
    assert (row.card, row.card_id, row.card_expires_at) == (WALK_TROT, WALK_TROT.id, None)
    typed = a_membership(typed="Ranch", card_expires=THIS_YEAR)
    set_card(typed, CardPick(AMATEUR, None, NEXT_YEAR))
    assert (typed.card, typed.card_name, typed.card_expires_at) == (AMATEUR, None, NEXT_YEAR)
    set_card(typed, CardPick(None, "Ranch", None))
    assert (typed.card, typed.card_id, typed.card_name, typed.card_expires_at) == (None, None, "Ranch", None)


def test_taking_the_card_off_takes_its_date_too():
    row = a_membership(AMATEUR, THIS_YEAR)
    set_card(row, None)
    assert (row.card, row.card_id, row.card_name, row.card_expires_at) == (None, None, None, None)


def test_the_type_is_set_and_cleared():
    row = a_membership()
    set_type(row, YOUTH)
    assert (row.membership_type, row.membership_type_id) == (YOUTH, YOUTH.id)
    set_type(row, None)
    assert (row.membership_type, row.membership_type_id) == (None, None)


def test_a_shows_copy_takes_the_type_and_the_card_with_its_date():
    copy = SimpleNamespace(memberships=[], memberships_saved_at=None)
    take_memberships(copy, [
        a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL, life=True),
        a_membership(typed="Ranch", association=WSCA, number=None),
    ])
    listed, typed = copy.memberships
    assert (listed.membership_type, listed.membership_type_id) == (INDIVIDUAL, INDIVIDUAL.id)
    assert (listed.card_id, card_label(listed), listed.card_expires_at) == (AMATEUR.id, "Amateur", THIS_YEAR)
    assert (listed.is_life, listed.expires_at) == (True, None)
    assert (card_label(typed), typed.card_expires_at, typed.member_number) == ("Ranch", None, None)


def test_a_card_copied_by_its_id_alone_is_not_cleared_again_at_the_flush():
    # On a real row the flush syncs `card_id` from a changed `card`
    # relationship, so setting the relationship to None beside the id would
    # write NULL. Copying by id must leave the relationship untouched.
    copied = ShowRegistrationMembership()
    copy_card(copied, SimpleNamespace(card=None, card_id=WALK_TROT.id, card_name=None, card_expires_at=JUNE))
    assert (copied.card_id, copied.card_name, copied.card_expires_at) == (WALK_TROT.id, None, JUNE)
    assert not inspect(copied).attrs.card.history.has_changes()


# ── Refusing the wrong one ────────────────────────────────────────────────────

class _CardsDb:
    """Answers the two questions these checks ask: the association's list, and
    the association itself."""

    def __init__(self, cards=LIST, association=APHA):
        self.cards = list(cards)
        self.association = association

    async def execute(self, _query):
        cards = self.cards
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: cards))

    async def get(self, _model, _id):
        return self.association


def _resolve(db=None, **sent):
    return asyncio.run(resolve_card(db or _CardsDb(), APHA.id, RiderCardIn(**sent), today=TODAY))


def _refused(db=None, **sent):
    with pytest.raises(HTTPException) as refused:
        _resolve(db, **sent)
    assert refused.value.status_code == 422
    return refused.value.detail


def test_no_card_is_an_answer():
    assert asyncio.run(resolve_card(_CardsDb(), APHA.id, None)) is None


def test_one_of_the_associations_cards_is_taken_with_its_date():
    assert _resolve(card_id=AMATEUR.id, expires_at=THIS_YEAR) == CardPick(AMATEUR, None, THIS_YEAR)
    assert _resolve(card_id=WALK_TROT.id) == CardPick(WALK_TROT, None, None)


def test_a_membership_type_is_not_a_rider_card_nor_the_other_way_round():
    assert _refused(card_id=INDIVIDUAL.id) == "That Rider Card is not on APHA's list."
    with pytest.raises(HTTPException) as refused:
        asyncio.run(resolve_type(_CardsDb(), APHA.id, AMATEUR.id))
    assert "not a type of APHA membership" in refused.value.detail
    assert asyncio.run(resolve_type(_CardsDb(), APHA.id, YOUTH.id)) is YOUTH
    assert asyncio.run(resolve_type(_CardsDb(), APHA.id, None)) is None


def test_another_associations_card_is_refused():
    assert _refused(card_id=uuid4()) == "That Rider Card is not on APHA's list."


def test_a_typed_card_is_refused_where_the_association_has_a_list():
    # The office needs the exact card: an Amateur from an Amateur Walk-Trot.
    assert _refused(card_name="Amateur") == "Pick the Rider Card from APHA's list."


def test_every_refusal_uses_the_associations_own_name():
    """The owner, 2026-12-25: AQHA calls them a Skill Level, APHA a Rider Card."""
    aqha = _CardsDb([AMATEUR], AQHA)
    assert _refused(aqha, card_id=uuid4()) == "That Skill Level is not on AQHA's list."
    assert _refused(aqha, card_name="Amateur") == "Pick the Skill Level from AQHA's list."
    assert _refused(aqha, card_id=AMATEUR.id, card_name="Amateur") == (
        "Pick the Skill Level from the list or type it, one or the other."
    )
    # Named by nobody, it reads as it always did.
    assert [eligibility_name(a) for a in (AQHA, APHA, WSCA, None)] == [
        "Skill Level", "Rider Card", "Rider Card", "Rider Card",
    ]
    assert eligibility_name(SimpleNamespace(eligibility_name="  ")) == "Rider Card"


def test_a_typed_card_is_kept_where_the_association_has_no_list():
    assert _resolve(_CardsDb([], WSCA), card_name="  Ranch ", expires_at=JUNE) == CardPick(None, "Ranch", JUNE)
    # Neither a list of retired cards nor one of types alone is a list of cards.
    for cards in ([a_card("Old", active=False)], [INDIVIDUAL, YOUTH]):
        assert _resolve(_CardsDb(cards), card_name="Ranch") == CardPick(None, "Ranch", None)


def test_a_card_is_picked_or_typed_and_not_both():
    assert "one or the other" in _refused(card_id=AMATEUR.id, card_name="Amateur")
    # A date with no card has nothing to be the date of.
    assert "one or the other" in _refused(card_name="  ", expires_at=JUNE)


def test_a_card_that_ends_december_31_takes_no_other_day():
    assert _refused(card_id=AMATEUR.id, expires_at=JUNE) == (
        "Amateur ends December 31. Pick the year it is for."
    )
    # An older one saves again as it stands; one past next year is a slip.
    assert _resolve(card_id=AMATEUR.id, expires_at=date(2019, 12, 31)).expires_at.year == 2019
    assert _refused(card_id=AMATEUR.id, expires_at=date(2028, 12, 31)) == "The year for Amateur is 1990 to 2027."


def test_a_card_that_goes_with_the_membership_may_have_a_date_of_its_own():
    # NRHA's Professional is also a one-year upgrade on a longer membership.
    assert _resolve(_CardsDb([WITH_DATED]), card_id=WITH_DATED.id, expires_at=JUNE) == CardPick(WITH_DATED, None, JUNE)


def test_a_cards_name_is_at_most_sixty_characters():
    body = {"association_id": uuid4(), "member_number": "1"}
    assert ExhibitorRegistrationCreate(**body, rider_card={"card_name": "x" * 60}).rider_card
    with pytest.raises(ValueError):
        ExhibitorRegistrationCreate(**body, rider_card={"card_name": "x" * 61})


# ── The profile's endpoint ────────────────────────────────────────────────────

class _MembershipDb:
    """Enough of a session for `update_exhibitor_registration`: the row, its
    association and that one's list, and the read after the commit."""

    def __init__(self, row, cards):
        self.row = row
        self.cards = cards
        self.committed = False

    async def get(self, model, _id):
        return self.row if model is ExhibitorRegistration else self.row.association

    async def execute(self, query):
        entity = query.column_descriptions[0]["entity"]
        if entity is Exhibitor:  # who else is on the membership: nobody here
            return SimpleNamespace(all=lambda: [])
        rows = list(self.cards) if entity is AssociationCard else [self.row]
        return SimpleNamespace(
            scalars=lambda: SimpleNamespace(all=lambda: rows),
            scalar_one=lambda: rows[0],
        )

    async def commit(self):
        self.committed = True


def _update(row, **body):
    db = _MembershipDb(row, LIST)
    out = asyncio.run(update_exhibitor_registration(
        row.exhibitor_id, row.id, ExhibitorRegistrationUpdate(**body),
        db=db, x_user_id="admin", x_user_role="ADMIN", x_api_key="key",
    ))
    return out, db


def test_an_edit_that_leaves_the_type_and_card_out_leaves_them_alone():
    out, _ = _update(a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL), member_number="A-2")
    assert (out.member_number, out.membership_type) == ("A-2", "Individual")
    assert (out.rider_card.name, out.rider_card.expires_at) == ("Amateur", THIS_YEAR)


def test_an_edit_puts_one_card_in_place_of_another_and_null_takes_it_off():
    row = a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL)
    out, _ = _update(row, rider_card={"card_id": WALK_TROT.id, "expires_at": "2027-12-31"})
    assert (out.rider_card.name, out.rider_card.ends_on) == ("Amateur Walk-Trot", NEXT_YEAR)
    # The membership's own date and type are another matter.
    assert (out.expires_at, out.membership_type) == (JUNE, "Individual")
    out, _ = _update(row, rider_card=None)
    assert out.rider_card is None and (row.card_id, row.card_expires_at) == (None, None)


def test_an_edit_changes_the_type_and_null_clears_it():
    row = a_membership(kind=INDIVIDUAL)
    out, _ = _update(row, membership_type_id=YOUTH.id)
    assert out.membership_type == "Youth"
    out, _ = _update(row, membership_type_id=None)
    assert out.membership_type is None


def test_a_refused_card_changes_nothing():
    row = a_membership(AMATEUR)
    db = _MembershipDb(row, LIST)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(update_exhibitor_registration(
            row.exhibitor_id, row.id, ExhibitorRegistrationUpdate(rider_card={"card_id": uuid4()}),
            db=db, x_user_id="admin", x_user_role="ADMIN", x_api_key="key",
        ))
    assert refused.value.status_code == 422
    assert row.card is AMATEUR and not db.committed


# ── A show's registration (its own copy, migration 145) ───────────────────────

class _ShowCopy:
    """One show's registration and the exhibitor behind it, with the router's
    loaders swapped for these: the membership is what is under test, not the
    loading."""

    def __init__(self, monkeypatch, profile=(), cards=LIST, association=APHA):
        import routers.show_registration as router

        self.router = router
        self.exhibitor = SimpleNamespace(id=uuid4(), registrations=list(profile))
        self.copy = SimpleNamespace(memberships=[], memberships_saved_at=None)
        self.db = _CardsDb(cards, association)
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

        async def out(_show_id, _exhibitor_id, association_id, _db):
            row = next(m for m in self.copy.memberships if m.association_id == association_id)
            return {"member_number": row.member_number, "is_joint": row.is_joint, **card_fields(row)}

        monkeypatch.setattr(router, "_check_internal_key", lambda _key: None)
        monkeypatch.setattr(router, "_load_registration_show_or_403", show)
        monkeypatch.setattr(router, "_load_exhibitor_for_user", exhibitor)
        monkeypatch.setattr(router, "get_or_create_copy", copy)
        monkeypatch.setattr(router, "load_copy", no_copy_yet)
        monkeypatch.setattr(router, "_require_expiry_for_breed", nothing)
        monkeypatch.setattr(router, "_membership_out", out)

    async def _commit(self):
        self.committed = True

    def add(self, **body):
        body = {"association_id": self.db.association.id, "member_number": "A-1", **body}
        return asyncio.run(self.router.add_registration_membership(
            uuid4(), ExhibitorRegistrationCreate(**body), x_api_key="key", x_user_id=str(uuid4()), db=self.db,
        ))

    def update(self, membership_id, **body):
        return asyncio.run(self.router.update_registration_membership(
            uuid4(), membership_id, ExhibitorRegistrationUpdate(**body),
            x_api_key="key", x_user_id=str(uuid4()), db=self.db,
        ))


def test_a_membership_added_at_a_show_carries_its_type_and_card_on_that_shows_copy(monkeypatch):
    show = _ShowCopy(monkeypatch)
    out = show.add(membership_type_id=INDIVIDUAL.id, rider_card={"card_id": AMATEUR.id, "expires_at": "2026-12-31"})
    assert (out["membership_type"], out["rider_card"]["name"]) == ("Individual", "Amateur")
    assert out["rider_card"]["ends_on"] == THIS_YEAR
    assert show.exhibitor.registrations == [] and show.committed


def test_a_typed_card_is_refused_at_a_show_too_and_nothing_is_added(monkeypatch):
    show = _ShowCopy(monkeypatch)
    with pytest.raises(HTTPException) as refused:
        show.add(rider_card={"card_name": "Amateur Walk Trot"})
    assert refused.value.status_code == 422
    assert show.copy.memberships == [] and not show.committed


def test_changing_a_card_at_a_show_changes_that_shows_copy_and_not_the_profile(monkeypatch):
    mine = a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL)
    show = _ShowCopy(monkeypatch, profile=[mine])
    out = show.update(mine.id, rider_card={"card_id": WALK_TROT.id, "expires_at": "2027-12-31"}, membership_type_id=None)
    assert (out["rider_card"]["name"], out["rider_card"]["ends_on"]) == ("Amateur Walk-Trot", NEXT_YEAR)
    assert (out["membership_type"], out["member_number"]) == (None, mine.member_number)
    assert (mine.card, mine.card_expires_at, mine.membership_type) == (AMATEUR, THIS_YEAR, INDIVIDUAL)
    assert show.update(mine.id, rider_card=None)["rider_card"] is None and mine.card is AMATEUR


def test_an_edit_at_a_show_that_leaves_the_card_out_keeps_the_profiles(monkeypatch):
    mine = a_membership(WALK_TROT, kind=INDIVIDUAL)
    show = _ShowCopy(monkeypatch, profile=[mine])
    out = show.update(mine.id, expires_at=NEXT_YEAR)
    assert (out["membership_type"], out["rider_card"]["name"]) == ("Individual", "Amateur Walk-Trot")
    (row,) = show.copy.memberships
    assert row.expires_at == NEXT_YEAR and mine.expires_at == JUNE


# ── Where the office reads it ─────────────────────────────────────────────────

SHOW_ENDS = date(2027, 3, 7)


def _desk_check(membership):
    return _build_check(
        "exhibitor_membership", membership.member_number, None, APHA,
        expires_at=membership.expires_at, as_of=SHOW_ENDS, is_life=membership.is_life,
        membership_type=membership.membership_type.name if membership.membership_type else None,
        rider_card=card_at(membership, SHOW_ENDS),
    )


def test_everything_the_desk_check_works_out_reaches_the_screen():
    # The response model drops what it does not name. It did not name the
    # expiry or `lapsed`, and the desk said "No expiry on file" of everybody.
    check = _desk_check(a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL, expires=date(2027, 2, 1)))
    assert set(check) <= set(VerificationCheckOut.model_fields)
    sent = VerificationCheckOut(**check)
    assert (sent.lapsed, sent.expires_at, sent.membership_type) == (True, date(2027, 2, 1), "Individual")
    assert sent.rider_card.model_dump() == {"name": "Amateur", "ends_on": THIS_YEAR, "is_life": False, "ended": True}
    # Under the association's own name for it, where there is one to name.
    assert sent.eligibility_name == "Rider Card"
    assert _desk_check(a_membership(kind=INDIVIDUAL))["eligibility_name"] is None


@pytest.mark.parametrize("card, ended", [
    ({"card": AMATEUR, "card_expires": THIS_YEAR}, True),
    ({"card": AMATEUR, "card_expires": NEXT_YEAR}, False),
    ({"typed": "Ranch"}, None),
])
def test_the_desk_says_whether_the_card_ended_before_the_show(card, ended):
    check = _desk_check(a_membership(**card))
    assert check["rider_card"]["ended"] is ended
    # Shown, never a flag: the membership is current and nothing else changes.
    assert (check["lapsed"], check["status"]) == (False, "unverified")


def test_a_check_that_is_no_membership_has_no_card():
    assert _build_check("horse_age", "2019", None)["rider_card"] is None


def _export(**membership):
    from tests.test_data_export import APHA as EXPORT_APHA, EXHIBITOR_ONE, a_person, a_record, fields_by_key

    person = a_person(memberships={EXPORT_APHA: {"number": "M-900", "expires_at": JUNE, **membership}})
    export = build_data_export(a_record(people={EXHIBITOR_ONE: person}))
    return fields_by_key(export), export["placings"][0]


def test_the_export_gives_the_type_and_the_card_with_its_own_date():
    fields, row = _export(type="Individual", card=card_at(a_membership(AMATEUR, THIS_YEAR), None))
    assert (row["member_type:APHA"], row["member_expires:APHA"]) == ("Individual", "2027-06-14")
    assert (row["member_card:APHA"], row["member_card_expires:APHA"]) == ("Amateur", "2026-12-31")
    added = ("member_type", "member_card", "member_card_expires")
    assert [fields[f"{key}:APHA"]["label"] for key in added] == [
        "APHA membership type", "APHA Rider Card", "APHA Rider Card expires",
    ]
    assert all(fields[f"{key}:APHA"]["default"] for key in added)
    assert not fields["member_card:WSCA"]["default"]


def test_the_export_says_a_card_is_for_life_and_leaves_an_unknown_date_empty():
    _, row = _export(card=card_at(a_membership(WITH_MEMBERSHIP, life=True), None))
    assert (row["member_card:APHA"], row["member_card_expires:APHA"]) == ("Non Pro", "Life")
    fields, row = _export(card=card_at(a_membership(AMATEUR), None))
    assert (row["member_card:APHA"], row["member_card_expires:APHA"]) == ("Amateur", None)
    assert not fields["member_card_expires:APHA"]["default"]
    _, row = _export()
    assert (row["member_type:APHA"], row["member_card:APHA"]) == (None, None)


# ── Two records, one person ───────────────────────────────────────────────────

def test_two_different_cards_are_a_conflict_because_a_rider_holds_one():
    assert membership_choice(a_membership(AMATEUR), a_membership(WALK_TROT)) == "conflict"
    assert membership_choice(a_membership(AMATEUR), a_membership(AMATEUR)) is None
    # Typed at the office and picked on the profile, in any case and spacing.
    assert membership_choice(a_membership(AMATEUR), a_membership(typed=" amateur ")) is None


def test_a_type_or_card_only_one_record_has_is_filled_in():
    kept, other = a_membership(), a_membership(WALK_TROT, THIS_YEAR, kind=INDIVIDUAL)
    assert membership_choice(kept, other) is None
    fill_membership(kept, other)
    assert (kept.membership_type, card_label(kept), kept.card_expires_at) == (INDIVIDUAL, "Amateur Walk-Trot", THIS_YEAR)


def test_the_same_card_with_two_dates_is_a_conflict_and_a_missing_date_is_filled():
    assert membership_choice(a_membership(AMATEUR, THIS_YEAR), a_membership(AMATEUR, NEXT_YEAR)) == "conflict"
    kept, other = a_membership(AMATEUR), a_membership(AMATEUR, NEXT_YEAR)
    assert membership_choice(kept, other) is None
    fill_membership(kept, other)
    assert kept.card_expires_at == NEXT_YEAR


def test_the_card_the_office_picks_does_not_take_the_others_date():
    kept = a_membership(AMATEUR)
    fill_membership(kept, a_membership(WALK_TROT, THIS_YEAR))
    assert (kept.card, kept.card_expires_at) == (AMATEUR, None)


def test_a_card_that_goes_with_the_membership_has_an_answer_not_a_blank():
    # "With the membership" to June, against a date of its own: the office says.
    kept, other = a_membership(WITH_DATED), a_membership(WITH_DATED, THIS_YEAR)
    assert membership_choice(kept, other) == "conflict"
    # And having said it, their answer is not overwritten by the other's date.
    fill_membership(kept, other)
    assert kept.card_expires_at is None


def test_two_types_are_a_conflict_for_the_office():
    assert membership_choice(a_membership(kind=INDIVIDUAL), a_membership(kind=YOUTH)) == "conflict"
    assert membership_choice(a_membership(), a_membership(kind=YOUTH)) is None
    assert membership_choice(a_membership(kind=YOUTH), a_membership(kind=YOUTH)) is None


def test_the_other_records_membership_keeps_what_only_the_kept_one_said():
    # The other has the number, so it stands; the date and card come with it.
    kept, other = a_membership(AMATEUR, number=None), a_membership(expires=None)
    assert membership_choice(kept, other) == OTHER
    fill_membership(other, kept)
    assert (other.member_number, other.expires_at, card_label(other)) == ("A-1", JUNE, "Amateur")


def test_the_office_reads_the_card_and_its_date_when_it_chooses():
    assert _membership_text(a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL), APHA) == (
        "A-1 · Individual · expires 2027-06-14 · Rider Card: Amateur to 2026-12-31"
    )
    assert _membership_text(a_membership(WITH_MEMBERSHIP, life=True), AQHA) == (
        "A-1 · life membership · Skill Level: Non Pro for life"
    )
    assert _membership_text(a_membership(WALK_TROT, number=None, association=WSCA, expires=None)) == (
        "no number · Rider Card: Amateur Walk-Trot"
    )
