"""How exhibitors, their memberships and their horses are tied together
(migrations 246 and 247; asking to join one is `test_joint_requests.py`). The owner's four cases, 2026-12-27, are the first section:
what GaitDesk can say of each, and that it refuses none of them."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import routers.people as people_router
from horse_relationships import (
    CO_OWNER,
    OWNER,
    RIDER,
    HorseTies,
    JointMemberships,
    joint_people,
    member_key,
    members_of,
)
from exhibitor_merge import OTHER, fill_membership, membership_choice
from membership_terms import lapsed
from schemas import ExhibitorRegistrationCreate, ExhibitorRegistrationUpdate, HorseRiderUpdate
from tests.test_membership_cards import (
    AMATEUR,
    APHA,
    INDIVIDUAL,
    JUNE,
    THIS_YEAR,
    WSCA,
    _CardsDb,
    _ShowCopy,
    _update,
    a_membership,
)

WIFE, HUSBAND, FRIEND = uuid4(), uuid4(), uuid4()
NAMES = {WIFE: "Ann Rider", HUSBAND: "Bo Rider", FRIEND: "Cy Friend"}
HERS = a_membership(number="123456", kind=INDIVIDUAL, primary=True)
ON_HERS = a_membership(number="123456", joint=True, expires=None)


@pytest.fixture
def accepted(monkeypatch):
    """The primary member has accepted, and their membership runs to June."""
    import routers.show_registration as show_router

    async def agreed(*_args):
        return False, JUNE

    monkeypatch.setattr(people_router, "require_accepted", agreed)
    monkeypatch.setattr(show_router, "require_accepted", agreed)


def a_horse(owner=WIFE, owner_name=None):
    return SimpleNamespace(id=uuid4(), owner_exhibitor_id=owner, owner_name=owner_name)


def a_link(horse, exhibitor_id, *, co_owner=False, relationship=None):
    return SimpleNamespace(
        horse_id=horse.id, exhibitor_id=exhibitor_id, is_co_owner=co_owner, relationship_to_owner=relationship,
    )


def ties(links, memberships):
    members = [m for who, rows in memberships.items() for m in members_of(who, NAMES[who], rows)]
    return HorseTies(links, NAMES, JointMemberships(members))


# ── The owner's four cases ────────────────────────────────────────────────────

def test_a_husband_on_his_wifes_membership_rides_her_horse():
    horse = a_horse()
    found = ties(
        [a_link(horse, HUSBAND, relationship="Spouse")], {WIFE: [HERS], HUSBAND: [ON_HERS]},
    )
    assert found.tie(horse, HUSBAND) == {
        "role": RIDER, "other_owners": ["Ann Rider"], "joint_codes": ["APHA"], "relationship_to_owner": "Spouse",
    }


def test_a_husband_who_co_owns_the_horse_with_a_membership_and_card_of_his_own():
    horse = a_horse()
    his = a_membership(AMATEUR, THIS_YEAR, number="999", kind=INDIVIDUAL)
    found = ties([a_link(horse, HUSBAND, co_owner=True)], {WIFE: [HERS], HUSBAND: [his]})
    tie = found.tie(horse, HUSBAND)
    # Two numbers, so no shared membership: only the co-owner mark says it.
    assert (tie["role"], tie["other_owners"], tie["joint_codes"]) == (CO_OWNER, ["Ann Rider"], [])
    hers = found.tie(horse, WIFE)
    assert (hers["role"], hers["other_owners"]) == (OWNER, ["Bo Rider"])


def test_an_unrelated_rider_on_a_joint_membership_of_their_own_family_may_hold_a_card():
    horse = a_horse()
    holder = uuid4()
    theirs = a_membership(AMATEUR, THIS_YEAR, number="555", joint=True)
    found = ties([a_link(horse, FRIEND)], {WIFE: [HERS], FRIEND: [theirs]})
    tie = found.tie(horse, FRIEND)
    # On somebody's membership, but not the owner's.
    assert (tie["role"], tie["joint_codes"]) == (RIDER, [])
    other = JointMemberships(members_of(FRIEND, "Cy Friend", [theirs]) + members_of(
        holder, "Di Holder", [a_membership(number="555")]))
    assert [(m.name, m.is_joint) for m in other.others(FRIEND, APHA.id, "555", True)] == [("Di Holder", False)]


# ── The number is the tie, and never the card's ───────────────────────────────

def test_a_number_is_matched_however_it_was_typed():
    assert member_key(" 12-34 a") == member_key("1234A") == "1234A"
    assert member_key(None) == member_key(" - ") == ""


def test_the_primary_holder_is_tied_to_everybody_joined_to_them():
    joint = JointMemberships(
        members_of(WIFE, "Ann Rider", [HERS]) + members_of(HUSBAND, "Bo Rider", [ON_HERS])
        + members_of(FRIEND, "Cy Friend", [a_membership(number="123-456", joint=True)])
    )
    assert [m.name for m in joint.others(WIFE, APHA.id, "123456", False)] == ["Bo Rider", "Cy Friend"]
    assert [m.name for m in joint.others(HUSBAND, APHA.id, "123456", True)] == ["Ann Rider", "Cy Friend"]


def test_two_records_with_one_number_and_no_joint_membership_are_not_tied():
    joint = JointMemberships(members_of(WIFE, "Ann", [HERS]) + members_of(FRIEND, "Cy", [HERS]))
    assert joint.others(WIFE, APHA.id, "123456", False) == []
    assert joint.shared_codes(WIFE, FRIEND) == []


def test_the_same_number_with_two_associations_is_two_memberships():
    joint = JointMemberships(
        members_of(WIFE, "Ann", [HERS])
        + members_of(HUSBAND, "Bo", [a_membership(association=WSCA, number="123456", joint=True)])
    )
    assert joint.shared_codes(WIFE, HUSBAND) == []


def test_an_owner_with_no_account_is_still_named():
    horse = a_horse(owner=None, owner_name="Old Farm LLC")
    tie = ties([a_link(horse, HUSBAND)], {}).tie(horse, HUSBAND)
    assert (tie["role"], tie["other_owners"]) == (RIDER, ["Old Farm LLC"])


class _PeopleDb:
    """`joint_people`'s reads: the numbers, who shares a horse, who agreed."""

    def __init__(self, members, riders=(), agreed=()):
        self.answers = [members, [(r,) for r in riders], [], list(agreed)]

    async def execute(self, _query):
        rows = self.answers.pop(0)
        return SimpleNamespace(all=lambda: rows)


def _row(who, reg):
    return SimpleNamespace(
        id=who, full_name=NAMES[who], association_id=reg.association_id, code="APHA",
        member_number=reg.member_number, is_joint=reg.is_joint, is_joint_primary=reg.is_joint_primary,
    )


@pytest.mark.parametrize("shares_a_horse, name", [(True, "Ann Rider"), (False, None)])
def test_a_number_names_its_holder_only_to_somebody_who_shares_a_horse(shares_a_horse, name):
    db = _PeopleDb([_row(WIFE, HERS), _row(HUSBAND, ON_HERS)], [WIFE] if shares_a_horse else [])
    assert asyncio.run(joint_people(db, HUSBAND, [ON_HERS])) == {APHA.id: [{"name": name, "is_holder": True}]}


def test_the_two_who_agreed_see_each_others_names():
    db = _PeopleDb([_row(WIFE, HERS), _row(HUSBAND, ON_HERS)], agreed=[(HUSBAND, WIFE)])
    assert asyncio.run(joint_people(db, HUSBAND, [ON_HERS])) == {APHA.id: [{"name": "Ann Rider", "is_holder": True}]}


def test_a_holder_who_switches_joint_off_shows_nobody_on_it():
    off = a_membership(number="123456")
    for who, reg in ((WIFE, off), (HUSBAND, ON_HERS)):
        db = _PeopleDb([_row(WIFE, off), _row(HUSBAND, ON_HERS)], agreed=[(HUSBAND, WIFE)])
        assert asyncio.run(joint_people(db, who, [reg])) == {}


def test_nobody_is_looked_for_without_a_number():
    assert asyncio.run(joint_people(None, HUSBAND, [a_membership(association=WSCA, number=None)])) == {}


# ── Saying so on a membership ─────────────────────────────────────────────────

def test_joint_takes_the_holders_number_and_date_and_drops_the_type(accepted):
    row = a_membership(AMATEUR, THIS_YEAR, kind=INDIVIDUAL, expires=None)
    out, db = _update(row, is_joint=True, member_number="123456", expires_at=THIS_YEAR)
    assert (out.is_joint, out.member_number, out.membership_type, out.expires_at) == (True, "123456", None, JUNE)
    # The rider card is theirs, and stays.
    assert out.rider_card.name == "Amateur" and db.committed


@pytest.mark.parametrize("sent, says", [
    ({}, "Send the primary member's membership number."),
    ({"member_number": " "}, "Enter the primary member's APHA membership number."),
])
def test_joint_needs_the_primary_holders_number(sent, says):
    row = a_membership()
    with pytest.raises(HTTPException) as refused:
        _update(row, is_joint=True, **sent)
    assert (refused.value.status_code, refused.value.detail) == (422, says)
    assert (row.is_joint, row.member_number) == (False, "A-1")


def test_going_back_to_their_own_needs_their_own_number():
    row = a_membership(joint=True, number="123456")
    with pytest.raises(HTTPException):
        _update(row, is_joint=False)
    out, _ = _update(row, is_joint=False, member_number="777", expires_at=JUNE)
    assert (out.is_joint, out.member_number) == (False, "777")


def test_their_own_breed_membership_needs_its_date_again(monkeypatch):
    asked = []

    async def ask(_association_id, expires_at, _db, is_life=False):
        asked.append(expires_at)

    monkeypatch.setattr(people_router, "_require_expiry_for_breed", ask)
    row = a_membership(joint=True, number="123456", expires=None)
    _update(row, member_number="123-456", expires_at=None)
    assert asked == []  # still joint: the date is the holder's to know
    _update(row, is_joint=False, member_number="777")
    assert asked == [None]


def test_an_association_that_numbers_nobody_has_no_joint_membership():
    with pytest.raises(HTTPException) as refused:
        asyncio.run(people_router.joint_or_refuse(WSCA.id, True, _CardsDb(association=WSCA)))
    assert refused.value.status_code == 422 and "WSCA" in refused.value.detail
    assert asyncio.run(people_router.joint_or_refuse(WSCA.id, False, None)) is False


def test_a_show_takes_one_on_the_same_terms(monkeypatch, accepted):
    show = _ShowCopy(monkeypatch)
    out = show.add(is_joint=True, member_number="123456", membership_type_id=INDIVIDUAL.id,
                   rider_card={"card_id": AMATEUR.id})
    assert (out["is_joint"], out["membership_type"], out["rider_card"]["name"]) == (True, None, "Amateur")

    mine = a_membership(kind=INDIVIDUAL)
    show = _ShowCopy(monkeypatch, profile=[mine])
    with pytest.raises(HTTPException):
        show.update(mine.id, is_joint=True)
    assert not show.committed
    out = show.update(mine.id, is_joint=True, member_number="123456")
    assert out["is_joint"] and out["member_number"] == "123456"
    assert (mine.is_joint, mine.member_number) == (False, "A-1")  # the profile's is theirs to change


def test_the_primary_holder_gives_a_number_and_a_date(monkeypatch):
    row = a_membership(expires=None)
    with pytest.raises(HTTPException) as refused:
        _update(row, is_joint_primary=True)
    assert refused.value.status_code == 422 and "expiration date" in refused.value.detail
    with pytest.raises(HTTPException) as refused:
        _update(row, is_joint_primary=True, member_number="", expires_at=JUNE)
    assert refused.value.detail == "Enter the APHA membership ID."
    out, _ = _update(row, is_joint_primary=True, member_number="5", expires_at=JUNE)
    assert (out.is_joint, out.is_joint_primary, out.member_number, out.expires_at) == (False, True, "5", JUNE)
    # Life is a date too, and a show's copy says the same.
    show = _ShowCopy(monkeypatch)
    with pytest.raises(HTTPException):
        show.add(is_joint_primary=True, expires_at=None)
    show.add(is_joint_primary=True, is_life=True)
    assert show.copy.memberships[0].is_joint_primary


def test_a_membership_is_not_both_sides_of_a_joint_one(accepted, monkeypatch):
    async def nobody(*_args):
        return []

    monkeypatch.setattr(people_router, "joined_members", nobody)
    monkeypatch.setattr(people_router, "end_joint_membership", nobody)
    with pytest.raises(HTTPException) as refused:
        _update(a_membership(), is_joint=True, is_joint_primary=True, member_number="1")
    assert refused.value.status_code == 422
    out, _ = _update(a_membership(primary=True), is_joint=True, member_number="1")
    assert (out.is_joint, out.is_joint_primary) == (True, False)


def test_a_holders_renewal_reaches_the_people_on_it_and_a_type_does_not(monkeypatch):
    carried = []

    async def carry(_db, holder, old_number):
        carried.append((holder.member_number, holder.expires_at, old_number))

    monkeypatch.setattr(people_router, "carry_to_members", carry)
    row = a_membership(primary=True)
    _update(row, membership_type_id=INDIVIDUAL.id)
    assert carried == []
    _update(row, member_number="A-2", expires_at=THIS_YEAR)
    assert carried == [("A-2", THIS_YEAR, "A-1")]
    _update(a_membership(), expires_at=THIS_YEAR)
    assert len(carried) == 1


def test_a_shows_copy_stays_joint(monkeypatch):
    mine = a_membership(joint=True, number="123456")
    show = _ShowCopy(monkeypatch, profile=[mine])
    assert show.update(mine.id, rider_card={"card_id": AMATEUR.id})["is_joint"] is True


def test_the_bodies_leave_it_out_as_not_joint_and_as_standing():
    assert ExhibitorRegistrationCreate(association_id=uuid4(), member_number="1").is_joint is False
    assert "is_joint_primary" not in ExhibitorRegistrationUpdate(member_number="1").model_dump(exclude_unset=True)
    assert "is_joint" not in ExhibitorRegistrationUpdate(member_number="1").model_dump(exclude_unset=True)


def test_a_joint_membership_with_no_date_is_not_lapsed():
    assert lapsed(None, False, JUNE) is None


# ── Two records made one ──────────────────────────────────────────────────────

def test_a_merge_asks_whose_number_it_is():
    own, joint = a_membership(number="1"), a_membership(number="1", joint=True)
    assert membership_choice(own, joint) == "conflict"
    assert membership_choice(joint, joint) is None
    blank = a_membership(number=None, expires=None)
    assert membership_choice(blank, joint) == OTHER
    fill_membership(blank, joint)
    assert (blank.member_number, blank.is_joint) == ("1", True)


# ── The horse's People tab ────────────────────────────────────────────────────

class _RiderDb:
    def __init__(self, horse, link):
        self.horse, self.link, self.committed = horse, link, False

    async def get(self, _model, _id):
        return self.horse

    async def execute(self, _query):
        return SimpleNamespace(scalar_one_or_none=lambda: self.link)

    async def flush(self):
        pass

    async def commit(self):
        self.committed = True


def _say(monkeypatch, body, *, rider=HUSBAND, user="wife"):
    horse = a_horse()
    link = a_link(horse, rider)
    link.exhibitor = SimpleNamespace(full_name=NAMES[rider])

    async def access(_horse, user_id, _role, _db):
        if user_id != "wife":
            raise HTTPException(403, "Not your horse")

    async def loaded(_db, _horses):
        return ties([link], {WIFE: [HERS], HUSBAND: [ON_HERS]})

    monkeypatch.setattr(people_router, "_check_horse_access", access)
    monkeypatch.setattr(people_router, "load_horse_ties", loaded)
    db = _RiderDb(horse, link)
    out = asyncio.run(people_router.update_horse_rider(
        horse.id, rider, HorseRiderUpdate(**body), user_id=user, x_user_role="EXHIBITOR", db=db,
    ))
    return out, db


def test_the_owner_says_a_rider_co_owns_the_horse(monkeypatch):
    out, db = _say(monkeypatch, {"is_co_owner": True, "relationship_to_owner": "Spouse"})
    assert (out.is_co_owner, out.relationship_to_owner, out.joint_codes) == (True, "Spouse", ["APHA"])
    assert db.committed and db.horse.owner_exhibitor_id == WIFE
    out, db = _say(monkeypatch, {"relationship_to_owner": None})
    assert db.link.relationship_to_owner is None


@pytest.mark.parametrize("body, rider, user, status", [
    ({"is_co_owner": True}, HUSBAND, "husband", 403),
    ({"is_co_owner": True}, WIFE, "wife", 422),
    ({"relationship_to_owner": "Best friend"}, HUSBAND, "wife", 422),
])
def test_only_the_owner_says_it_and_only_of_somebody_else(monkeypatch, body, rider, user, status):
    with pytest.raises(HTTPException) as refused:
        _say(monkeypatch, body, rider=rider, user=user)
    assert refused.value.status_code == status


def test_a_merge_keeps_a_co_owner_said_only_on_the_record_that_goes():
    from exhibitor_merge import _keep_co_ownership

    horse, other = a_horse(), a_horse()
    kept, going = a_link(horse, HUSBAND), a_link(horse, FRIEND, co_owner=True, relationship="Spouse")
    alone = a_link(other, FRIEND, co_owner=True)

    class Db:
        async def execute(self, _query):
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [kept, going, alone]))

        async def flush(self):
            pass

    asyncio.run(_keep_co_ownership(Db(), HUSBAND, FRIEND))
    assert (kept.is_co_owner, kept.relationship_to_owner) == (True, "Spouse")
