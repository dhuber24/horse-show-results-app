"""A show is run by a company, and the company's staff work it (migration 156).

Setup Step 1's Staff section is the company's own staff list, so the rules
worth pinning are the ones that decide *which* company and *who may change
it*:

* a new show goes to its creator's company only when that is not a guess;
* the company's staff work the show with no per-show row, and nobody else
  does unless assigned by hand -- a scribe in a company included;
* only the company's own people (or an admin) change who works for it from
  here, and only they may move its show to another company.

The queries are not tested here -- the repo's tests run without a database on
purpose -- so the access check is exercised with its lookups replaced.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest

import show_access
from routers.show_company_staff import may_change_company, may_manage
from show_companies import default_show_company

ME, COLLEAGUE, GUEST = uuid4(), uuid4(), uuid4()
CLUB, OTHER_CLUB, MY_OWN = uuid4(), uuid4(), uuid4()


# ── Which company a new show runs under ──────────────────────────────────────

def test_somebody_in_one_company_gets_it():
    """Nearly everybody: an independent has their own, a club member has the club."""
    assert default_show_company([(CLUB, None)]) == CLUB
    assert default_show_company([(MY_OWN, ME)]) == MY_OWN


def test_the_club_wins_over_a_company_of_their_own():
    """Their own company was kept because it had a feature on or somebody else
    in it; the club is still who they work for."""
    assert default_show_company([(MY_OWN, ME), (CLUB, None)]) == CLUB


def test_two_clubs_is_not_guessed():
    """A freelance secretary could be setting up either club's show, and a guess
    hands it to the wrong club's staff. Step 1 asks."""
    assert default_show_company([(CLUB, None), (OTHER_CLUB, None)]) is None
    assert default_show_company([(CLUB, None), (OTHER_CLUB, None), (MY_OWN, ME)]) is None


def test_nobody_in_a_company_gets_none():
    """An admin creating a show chooses on Step 1."""
    assert default_show_company([]) is None


# ── Who works the show ───────────────────────────────────────────────────────

def _fake_db(assigned: bool):
    class Result:
        def first(self):
            return object() if assigned else None

    async def execute(_query):
        return Result()

    return SimpleNamespace(execute=execute)


def _works(role, *, assigned=False, in_company=False, monkeypatch):
    async def member(_db, _show_id, _user_id):
        return in_company

    monkeypatch.setattr(show_access, "in_show_company", member)
    return asyncio.run(show_access.works_show(_fake_db(assigned), uuid4(), ME, role))


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY"])
def test_the_companys_staff_work_the_show_with_no_row(role, monkeypatch):
    assert _works(role, in_company=True, monkeypatch=monkeypatch)


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY"])
def test_a_guest_works_it_through_a_row(role, monkeypatch):
    assert _works(role, assigned=True, monkeypatch=monkeypatch)


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY"])
def test_neither_is_nobody(role, monkeypatch):
    assert not _works(role, monkeypatch=monkeypatch)


@pytest.mark.parametrize("role", ["SCRIBE", "GATE_STEWARD", "EXHIBITOR", "TRAINER"])
def test_a_company_does_not_make_anybody_else_show_office(role, monkeypatch):
    """Only an admin could put a scribe in a company, and it must not hand them
    the show's setup and money."""
    assert not _works(role, assigned=True, in_company=True, monkeypatch=monkeypatch)


def test_an_admin_works_every_show(monkeypatch):
    assert _works("ADMIN", monkeypatch=monkeypatch)


# ── Who may change the company from Step 1 ───────────────────────────────────

def test_the_companys_own_staff_manage_it():
    assert may_manage("SHOW_SECRETARY", ME, {ME, COLLEAGUE})


def test_a_guest_on_the_show_does_not():
    """Working one show is not working for the club: the My Organizations Staff rule."""
    assert not may_manage("SHOW_SECRETARY", GUEST, {ME, COLLEAGUE})


def test_an_admin_manages_every_company():
    assert may_manage("ADMIN", GUEST, {ME, COLLEAGUE})


# ── Who may put the show under a company, or move it ─────────────────────────

def test_a_show_with_no_company_takes_one_of_the_callers():
    assert may_change_company("SHOW_MANAGER", ME, None, {CLUB})


def test_nobody_with_no_company_can_give_it_one():
    assert not may_change_company("SHOW_MANAGER", ME, None, set())


def test_the_companys_staff_move_it_somewhere_else_they_work():
    assert may_change_company("SHOW_MANAGER", ME, {ME, COLLEAGUE}, {CLUB, OTHER_CLUB})


def test_with_nowhere_else_to_go_there_is_no_move():
    assert not may_change_company("SHOW_MANAGER", ME, {ME, COLLEAGUE}, {CLUB})


def test_a_guest_cannot_take_the_show_to_their_own_club():
    """Moving a show changes who works it: a freelance secretary who also works
    for a rival club must not be able to lock the club out of its own show."""
    assert not may_change_company("SHOW_SECRETARY", GUEST, {ME, COLLEAGUE}, {OTHER_CLUB, MY_OWN})


def test_an_admin_may_always_move_it():
    assert may_change_company("ADMIN", GUEST, {ME}, set())


# ── New Show asks which company the show is for ──────────────────────────────


def _companies(monkeypatch, plans, lapsed=None):
    """The caller works for CLUB, OTHER_CLUB and their own MY_OWN."""
    import show_companies

    rows = [(MY_OWN, ME, "Show Manager"), (OTHER_CLUB, None, "Free Club"), (CLUB, None, "Dan's Show Staff")]

    async def member_companies(db, user_id):
        return rows

    async def plan_states(db, ids, on=None):
        return {cid: (plans[cid], (lapsed or {}).get(cid)) for cid in ids}

    async def clear(db, cid):
        return None

    monkeypatch.setattr(show_companies, "_member_companies", member_companies)
    monkeypatch.setattr(show_companies, "plan_states", plan_states)
    monkeypatch.setattr(show_companies, "settle_up_block", clear)
    return show_companies


def _offered(sc, role="SHOW_MANAGER", db=None):
    return asyncio.run(sc.show_organizations(db, ME, role))


def test_new_show_offers_every_company_and_asks_which(monkeypatch):
    """One on Free used to be left out, so somebody with a single company on a
    plan was never asked: the show went under it without a word."""
    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "free", MY_OWN: "pro"})
    organizations, default = _offered(sc)
    # Organizations first, by name, then their own.
    assert [(o.id, o.personal) for o in organizations] == [(CLUB, False), (OTHER_CLUB, False), (MY_OWN, True)]
    assert default is None


def test_a_company_that_cannot_set_up_a_show_yet_says_why(monkeypatch):
    lapsed = {MY_OWN: date(2026, 12, 1)}
    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "free", MY_OWN: "free"}, lapsed)

    async def owes(db, cid):
        return "owes for Summer Classic" if cid == CLUB else None

    monkeypatch.setattr(sc, "settle_up_block", owes)
    by_id = {o.id: (o.blocked_by, o.blocked_message) for o in _offered(sc)[0]}
    assert by_id[CLUB] == ("settle_up", "owes for Summer Classic")
    assert by_id[OTHER_CLUB][0] == "free" and by_id[OTHER_CLUB][1].startswith("Free Club is on GaitDesk Free")
    # Their own company is named after them, so it is "Your account".
    assert by_id[MY_OWN][0] == "pro_plus_lapsed"
    assert by_id[MY_OWN][1].startswith("Your account's GaitDesk Pro+ year ended on November 30, 2026")


@pytest.mark.parametrize(
    "club_plan, opens_on",
    [("basic", CLUB), ("free", None)],
    ids=["the club they work for", "asks, since the club can't set one up"],
)
def test_the_club_is_picked_over_their_own_only_while_it_can_set_up_a_show(monkeypatch, club_plan, opens_on):
    sc = _companies(monkeypatch, {CLUB: club_plan, MY_OWN: "pro"})

    async def club_and_own(db, user_id):
        return [(CLUB, None, "Dan's Show Staff"), (MY_OWN, ME, "Show Manager")]

    monkeypatch.setattr(sc, "_member_companies", club_and_own)
    assert _offered(sc)[1] == opens_on


def test_somebody_in_one_company_is_not_asked(monkeypatch):
    """Not even while it can't set up a show: there is nothing else to pick."""
    sc = _companies(monkeypatch, {CLUB: "free"})

    async def only_the_club(db, user_id):
        return [(CLUB, None, "Dan's Show Staff")]

    monkeypatch.setattr(sc, "_member_companies", only_the_club)
    organizations, default = _offered(sc)
    assert default == CLUB and organizations[0].blocked_by == "free"


def test_an_admin_is_offered_every_company_and_none_is_picked_for_them(monkeypatch):
    sc = _companies(monkeypatch, {})

    class Every:
        async def execute(self, _statement):
            return SimpleNamespace(
                all=lambda: [(MY_OWN, ME, "Jo Lane"), (OTHER_CLUB, None, "Free Club"), (CLUB, None, "Dan's Show Staff")]
            )

    organizations, default = _offered(sc, "ADMIN", Every())
    assert [o.id for o in organizations] == [CLUB, OTHER_CLUB, MY_OWN]
    # An admin is never refused, whatever plan it is on, and has every feature.
    assert all(o.blocked_by is None and set(o.features) == set(sc.FEATURES) for o in organizations)
    assert default is None


def test_somebody_who_sets_up_no_shows_is_offered_none(monkeypatch):
    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "free", MY_OWN: "pro"})
    assert _offered(sc, "SCRIBE") == ([], None)


def test_the_company_step_1_picked_runs_the_show(monkeypatch):
    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "free", MY_OWN: "pro"})
    assert asyncio.run(sc.show_setup_company_for(None, ME, "SHOW_MANAGER", MY_OWN)) == MY_OWN
    # Nothing picked: the default, as before.
    assert asyncio.run(sc.show_setup_company_for(None, ME, "SHOW_MANAGER")) == CLUB


def test_each_company_says_what_its_own_plan_includes(monkeypatch):
    """What the pages lock by: not what the person's companies have between them."""
    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "pro", MY_OWN: "pro_plus"})
    reads_bills = {o.id: sc.SHOWBILL_IMPORT in o.features for o in _offered(sc)[0]}
    assert reads_bills == {CLUB: False, OTHER_CLUB: True, MY_OWN: True}


def test_a_paid_feature_is_the_plan_of_the_company_the_show_is_for(monkeypatch):
    """Reported 2026-12-29: a Basic club's show bill was read, because the
    person uploading it also worked for a club on Pro."""
    from fastapi import HTTPException

    def gate(chosen=None, role="SHOW_MANAGER"):
        return asyncio.run(sc.show_setup_company_for(None, ME, role, chosen, feature=sc.SHOWBILL_IMPORT))

    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "pro", MY_OWN: "basic"})
    assert gate(OTHER_CLUB) == OTHER_CLUB
    for company, whose in ((CLUB, "Dan's Show Staff"), (MY_OWN, "your account")):
        with pytest.raises(HTTPException) as refused:
            gate(company)
        assert refused.value.status_code == 403
        assert f"{whose} isn't on it yet" in refused.value.detail and "GaitDesk Pro" in refused.value.detail

    # Two clubs and none named: one is on the plan, and it is not guessed.
    with pytest.raises(HTTPException) as unsaid:
        gate()
    assert (unsaid.value.status_code, unsaid.value.detail) == (422, "Say which organization this show is for.")

    # A show set up by hand needs no paid feature, and an admin has every one.
    assert asyncio.run(sc.show_setup_company_for(None, ME, "SHOW_MANAGER", CLUB)) == CLUB
    assert gate(role="ADMIN") is None


@pytest.mark.parametrize("pick", [OTHER_CLUB, uuid4()], ids=["on Free", "not theirs"])
def test_step_1_cannot_pick_a_company_on_free_or_one_they_do_not_work_for(monkeypatch, pick):
    from fastapi import HTTPException

    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "free", MY_OWN: "pro"})
    with pytest.raises(HTTPException) as refused:
        asyncio.run(sc.show_setup_company_for(None, ME, "SHOW_MANAGER", pick))
    assert refused.value.status_code == 403


def test_the_picked_company_still_has_to_have_settled_up(monkeypatch):
    from fastapi import HTTPException

    sc = _companies(monkeypatch, {CLUB: "basic", OTHER_CLUB: "free", MY_OWN: "pro"})

    async def owes(db, cid):
        return "owes for Summer Classic" if cid == MY_OWN else None

    monkeypatch.setattr(sc, "settle_up_block", owes)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(sc.show_setup_company_for(None, ME, "SHOW_MANAGER", MY_OWN))
    assert "Summer Classic" in refused.value.detail
