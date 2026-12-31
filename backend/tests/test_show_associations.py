"""Which memberships and papers a show may ask somebody to produce.

The incident these pin: at the registration desk, an **Open show with no club
sanctioning** listed APHA, WSCA and MNSPHC membership sign-offs for the
exhibitor and four registration sign-offs for the horse, and counted every one
of them in that exhibitor's outstanding total. None of them were that show's
business, and none of them could ever be cleared by anybody working it.

An exhibitor's profile carries every card they hold and a horse carries every
body it is papered with, because both belong to the person and the animal
rather than to a weekend. What the office may ask for is the intersection with
the bodies the show actually runs under -- which `exhibitor_profile` and
`horse_eligibility` had always used, and the desk had not.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest

from models import Association
from horse_eligibility import horse_registration_flags
from show_associations import asked_of, membership_associations, not_held, registration_associations, show_associations
from tests.factories import make_association, make_horse, show_under


def _reg(association_id):
    return SimpleNamespace(association_id=association_id)


# ── What the show may ask about ───────────────────────────────────────────────


def test_a_show_asks_only_about_the_bodies_it_runs_under():
    apha, aqha, nsba = uuid4(), uuid4(), uuid4()
    held = [_reg(apha), _reg(aqha), _reg(nsba)]

    asked = asked_of(held, {apha})

    assert [r.association_id for r in asked] == [apha]


def test_an_open_show_with_no_clubs_asks_about_nothing():
    """There is deliberately no `associations` row for OPEN, so the show's list
    is empty -- and an empty list means *nothing to ask for*, never everything.
    This is the case that put three unclearable sign-offs in front of the desk."""
    assert asked_of([_reg(uuid4()), _reg(uuid4())], set()) == []


def test_a_dual_sanctioned_show_asks_about_each_of_its_bodies():
    """A breed body plus its clubs: the exhibitor produces a card for each."""
    apha, wsca, mnsphc, aqha = uuid4(), uuid4(), uuid4(), uuid4()
    held = [_reg(apha), _reg(aqha), _reg(wsca), _reg(mnsphc)]

    asked = asked_of(held, {apha, wsca, mnsphc})

    assert {r.association_id for r in asked} == {apha, wsca, mnsphc}


def test_a_body_the_show_runs_under_that_nobody_holds_adds_no_row():
    """The list is built from what is on file. A missing APHA card is the
    registration screen's prompt and the horse picker's flag, not a desk
    sign-off against a number nobody has typed in."""
    assert asked_of([], {uuid4()}) == []


# ── A body that numbers nobody ────────────────────────────────────────────────

APHA = Association(id=uuid4(), code="APHA", association_type="breed", issues_member_numbers=True)
WSCA = Association(id=uuid4(), code="WSCA", association_type="club", issues_member_numbers=False)
MNSPHC = Association(id=uuid4(), code="MNSPHC", association_type="club", issues_member_numbers=False)


def _codes(which, **rules):
    """What an APHA show sanctioned by WSCA and MNSPHC asks for."""
    show = SimpleNamespace(
        breed_association=APHA,
        sanctioning=[_reg(WSCA.id), _reg(MNSPHC.id)],
        **rules,
    )
    answers = iter([[WSCA, MNSPHC]])

    class _Db:
        async def execute(self, _query):
            rows = next(answers)
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: rows))

    return [code for _id, code in asyncio.run(which(show, _Db()))]


def test_a_horse_is_not_flagged_for_a_number_its_club_never_gives():
    """Every horse at a WSCA show read "No WSCA registration number on file":
    WSCA and MNSPHC number neither riders nor horses, so nobody could clear it.
    Their riders are still asked for the membership itself."""
    assert _codes(registration_associations) == ["APHA"]
    assert _codes(membership_associations) == ["APHA", "WSCA", "MNSPHC"]


@pytest.mark.parametrize("which, rule", [
    (registration_associations, "requires_registration_papers_check"),
    (membership_associations, "requires_membership_card_check"),
])
def test_a_check_the_show_turned_off_asks_about_nothing(which, rule):
    assert _codes(which, **{rule: False}) == []


# ── A show under two breed associations and a club ───────────────────────────

PAINT, QUARTER, CLUB = make_association("APHA"), make_association("AQHA"), make_association("NSBA", "club")
ASKED = [(a.id, a.code) for a in (PAINT, QUARTER, CLUB)]


def test_a_show_under_two_runs_under_both_and_its_clubs():
    class _Db:
        async def execute(self, _query):
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [CLUB]))

    show = show_under(PAINT, QUARTER, clubs=[CLUB])
    assert [code for _id, code in asyncio.run(show_associations(show, _Db()))] == ["APHA", "AQHA", "NSBA"]


@pytest.mark.parametrize("held, short", [
    ([], ["APHA", "AQHA", "NSBA"]),
    ([PAINT], ["AQHA", "NSBA"]),
    ([QUARTER, CLUB], ["APHA"]),
    ([PAINT, QUARTER, CLUB], []),
])
def test_every_breed_association_and_club_is_asked_for(held, short):
    """The owner, 2026-12-30: "Horses and Riders both need papers and memberships for
    ALL breeds/clubs, not just one." None stands in for another."""
    assert not_held(ASKED, {a.id for a in held}) == short


def test_a_horse_is_flagged_for_each_one_it_has_no_papers_with():
    def flagged(*held):
        return [f["association_code"] for f in horse_registration_flags(make_horse(), ASKED, {a.id for a in held})]

    assert flagged() == ["APHA", "AQHA", "NSBA"]
    assert flagged(QUARTER) == ["APHA", "NSBA"]
    assert flagged(PAINT, QUARTER, CLUB) == []
