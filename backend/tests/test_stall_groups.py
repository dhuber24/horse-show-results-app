"""Stalling groups: a group is one booking for every stall check (migration 216).

Modelled on WSCA's 2026 Championship Show stalling instructions: a full-show
tack stall needs 3 horses, a games tack stall 4, "the horses sharing MUST all
be the same stalling option", and a group pays either as a group or as
individuals. Jane leads; Kim and Lee are her friends, one horse each.
"""
from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from stabling import (
    HORSE_STALLS_SHORT,
    PASS_WITHOUT_STALL,
    TACK,
    TACK_STALL_HORSES,
    pass_refusal,
    stall_checks,
)
from stall_groups import (
    EACH,
    GROUP_LEADER_PAYS,
    INVITE_ACCEPTED,
    INVITE_CLOSED,
    INVITE_OPEN,
    INVITE_REVOKED,
    clean_email,
    clean_name,
    closes_text,
    invite_email,
    invite_state,
    new_invite_token,
    token_hash,
    LEADER,
    GroupView,
    build_views,
    groups_on,
    groups_open,
    labelled,
    leader_pays_refusal,
    next_leader,
    pool_for,
    pooled_booking,
    pooled_horse_days,
)

WED, THU, FRI, SAT, SUN, MON = (date(2026, 9, d) for d in range(23, 29))


def period(name, move_in, move_out):
    return SimpleNamespace(id=uuid4(), name=name, move_in_date=move_in, move_in_time=None, move_out_date=move_out)


FULL = period("Full show", WED, MON)
GAMES = period("Games", FRI, MON)
PERIODS = (FULL, GAMES)


def stall(label, *, period, kind=None, per_tack=None, code="stall", unit="per_stall"):
    return SimpleNamespace(
        id=uuid4(), unit=unit, code=code, label=label, stall_kind=kind,
        stall_period_id=period.id if period else None, horses_per_tack_stall=per_tack,
        one_per_exhibitor=False,
    )


BOX_FULL = stall("Box stall", period=FULL)
TACK_FULL = stall("Tack stall", period=FULL, kind=TACK, per_tack=3)
BOX_GAMES = stall("Box stall", period=GAMES)
PASS_FULL = stall("Early Move-In Pass", period=FULL, code="early_move_in")
SHAVINGS = stall("Shavings", period=None, code="shavings", unit="per_bag")
FEES = [BOX_FULL, TACK_FULL, BOX_GAMES, PASS_FULL]

JANE, KIM, LEE = uuid4(), uuid4(), uuid4()


def horse(name, *days):
    return {uuid4(): (name, set(days))}


HORSES = {JANE: horse("Dusty", THU, SAT), KIM: horse("Pepper", THU, SUN), LEE: horse("Rio", FRI, MON)}


def group(pays=EACH, *, at_show=(JANE, KIM, LEE), leader=JANE):
    return GroupView(
        id=uuid4(), name="Smith Barn", pays=pays, leader_id=leader, leader_name="Jane Smith",
        member_ids=(JANE, KIM, LEE), at_show_ids=tuple(at_show),
    )


def checks_for(exhibitor, booked_by, *, grp=None, required=True, own=None):
    booked, horses = pool_for(grp, exhibitor, booked_by, HORSES, own=own)
    return labelled(
        stall_checks(
            show=SimpleNamespace(stall_per_horse_required=required),
            fees=FEES, periods=PERIODS, booked=booked, horse_days=horses,
        ),
        grp,
    )


def codes(checks):
    return [c["code"] for c in checks]


# -- The question that started it -------------------------------------------

EACH_PAYS = {JANE: {BOX_FULL.id: 1, TACK_FULL.id: 1}, KIM: {BOX_FULL.id: 1}, LEE: {BOX_FULL.id: 1}}


def test_on_her_own_janes_tack_stall_is_short_of_horses():
    """Today: one horse stall for a tack stall that needs three."""
    short = checks_for(JANE, EACH_PAYS)
    assert codes(short) == [TACK_STALL_HORSES]
    assert short[0]["horse_stalls"] == 1 and "group" not in short[0]


def test_in_a_group_her_friends_stalls_meet_the_tack_stall_minimum():
    assert checks_for(JANE, EACH_PAYS, grp=group()) == []


def test_every_member_reads_the_groups_count_not_just_the_leader():
    for member in (KIM, LEE):
        assert checks_for(member, EACH_PAYS, grp=group()) == []


def test_the_leader_paying_for_every_stall_covers_horses_the_others_show():
    """Jane books all three box stalls; Kim and Lee book none. Alone, each
    friend is told their horse has no stall; together nobody is."""
    leader_pays = {JANE: {BOX_FULL.id: 3, TACK_FULL.id: 1}}
    assert codes(checks_for(KIM, leader_pays)) == [HORSE_STALLS_SHORT]
    assert checks_for(KIM, leader_pays, grp=group(LEADER)) == []
    assert checks_for(JANE, leader_pays, grp=group(LEADER)) == []


def test_horses_sharing_a_tack_stall_must_hold_the_same_stall_option():
    """Lee's games stall does not count toward a full-show tack stall."""
    mixed = {JANE: {BOX_FULL.id: 1, TACK_FULL.id: 1}, KIM: {BOX_FULL.id: 1}, LEE: {BOX_GAMES.id: 1}}
    short = checks_for(JANE, mixed, grp=group())
    assert codes(short) == [TACK_STALL_HORSES]
    assert short[0]["horse_stalls"] == 2


def test_a_check_in_a_group_names_the_group():
    short = checks_for(JANE, {JANE: {TACK_FULL.id: 1}}, grp=group(), required=False)
    assert codes(short) == [TACK_STALL_HORSES]
    assert short[0]["group"] == "Smith Barn"


# -- Who counts ---------------------------------------------------------------


def test_a_member_not_at_the_show_brings_no_stalls():
    """Lee accepted the invite but has not signed up (or cancelled): his stall
    is not counted, and Jane's tack stall is short again."""
    short = checks_for(JANE, EACH_PAYS, grp=group(at_show=(JANE, KIM)), required=False)
    assert codes(short) == [TACK_STALL_HORSES]
    assert short[0]["horse_stalls"] == 2


def test_the_unsaved_booking_on_the_form_counts_before_they_are_at_the_show():
    """Lee is signing up now: what he is about to book is in the count."""
    saved = {JANE: {BOX_FULL.id: 1, TACK_FULL.id: 1}, KIM: {BOX_FULL.id: 1}}
    grp = group(at_show=(JANE, KIM))
    assert codes(checks_for(LEE, saved, grp=grp, required=False)) == [TACK_STALL_HORSES]
    assert checks_for(LEE, saved, grp=grp, required=False, own={BOX_FULL.id: 1}) == []


def test_the_form_replaces_only_its_own_line_in_the_groups_booking():
    """Kim lowering her own stall to nought takes hers out, not anybody else's."""
    booked, _ = pool_for(group(), KIM, EACH_PAYS, HORSES, own={})
    assert booked == {BOX_FULL.id: 2, TACK_FULL.id: 1}


def test_a_horse_two_members_show_needs_one_stall():
    """Siblings on the family horse: one horse, on every day either shows it."""
    shared = uuid4()
    pooled = pooled_horse_days([{shared: ("Biscuit", {THU})}, {shared: ("Biscuit", {SAT})}])
    assert pooled == {shared: ("Biscuit", {THU, SAT})}


def test_pooled_bookings_add_up_line_by_line():
    a, b = uuid4(), uuid4()
    assert pooled_booking([{a: 1}, {a: 2, b: 1}, {b: 0}]) == {a: 3, b: 1}


# -- The pass refusal counts the group's stalls --------------------------------


def test_a_pass_may_move_in_a_group_mates_stall():
    """Each pays: Kim holds the stall, Jane buys its Early Move-In Pass."""
    periods = {p.id: p for p in PERIODS}
    others = {BOX_FULL.id: 1}
    mine = {PASS_FULL.id: 1}
    assert pass_refusal(FEES, mine, {}, periods)["code"] == PASS_WITHOUT_STALL
    assert pass_refusal(FEES, pooled_booking([others, mine]), pooled_booking([others, {}]), periods) is None


# -- Leader pays ----------------------------------------------------------------


def test_a_member_of_a_leader_pays_group_cannot_book_their_own_stall():
    refusal = leader_pays_refusal(group(LEADER), KIM, FEES, {BOX_FULL.id: 1}, {})
    assert refusal["code"] == GROUP_LEADER_PAYS
    assert "Jane Smith" in refusal["message"] and "Smith Barn" in refusal["message"]


def test_nor_a_tack_stall_or_a_pass():
    for fee in (TACK_FULL, PASS_FULL):
        assert leader_pays_refusal(group(LEADER), KIM, FEES, {fee.id: 1}, {})["code"] == GROUP_LEADER_PAYS


def test_a_stall_booked_before_joining_can_be_kept_or_taken_off():
    saved = {BOX_FULL.id: 1}
    assert leader_pays_refusal(group(LEADER), KIM, FEES, saved, saved) is None
    assert leader_pays_refusal(group(LEADER), KIM, FEES, {}, saved) is None
    assert leader_pays_refusal(group(LEADER), KIM, FEES, {BOX_FULL.id: 2}, saved) is not None


def test_the_leader_books_freely_and_so_does_everybody_where_each_pays():
    assert leader_pays_refusal(group(LEADER), JANE, FEES, {BOX_FULL.id: 3}, {}) is None
    assert leader_pays_refusal(group(EACH), KIM, FEES, {BOX_FULL.id: 1}, {}) is None
    assert leader_pays_refusal(None, KIM, FEES, {BOX_FULL.id: 1}, {}) is None


def test_lines_not_priced_per_stall_are_theirs_to_book():
    assert leader_pays_refusal(group(LEADER), KIM, [SHAVINGS], {SHAVINGS.id: 4}, {}) is None


# -- The office's switches -------------------------------------------------------


def test_groups_count_only_where_the_office_offers_them():
    assert groups_on(SimpleNamespace(stall_groups_enabled=True))
    assert not groups_on(SimpleNamespace(stall_groups_enabled=False))
    assert not groups_on(SimpleNamespace())


def test_exhibitors_change_groups_through_the_close_date():
    show = SimpleNamespace(stall_groups_close_on=date(2026, 8, 31), start_date=WED)
    assert groups_open(show, date(2026, 8, 31))
    assert not groups_open(show, date(2026, 9, 1))


def test_with_no_close_date_until_the_show_starts():
    show = SimpleNamespace(stall_groups_close_on=None, start_date=WED)
    assert groups_open(show, date(2026, 9, 22))
    assert not groups_open(show, WED)


# -- Reading groups ---------------------------------------------------------------


def test_views_keep_stall_order_the_leader_and_who_is_at_the_show():
    gid = uuid4()
    rows = [
        (gid, "Smith Barn", LEADER, JANE, True, "Jane Smith", True),
        (gid, "Smith Barn", LEADER, KIM, False, "Kim Ross", True),
        (gid, "Smith Barn", LEADER, LEE, False, "Lee Park", False),
    ]
    view = build_views(rows)[gid]
    assert view.member_ids == (JANE, KIM, LEE)
    assert view.at_show_ids == (JANE, KIM)
    assert (view.leader_id, view.leader_name, view.pays) == (JANE, "Jane Smith", LEADER)


def test_a_group_that_loses_its_leader_is_led_by_the_next_in_stall_order():
    t = datetime(2026, 8, 1, tzinfo=timezone.utc)
    later = datetime(2026, 8, 2, tzinfo=timezone.utc)
    first = SimpleNamespace(sort_order=0, joined_at=later)
    tied_but_earlier = SimpleNamespace(sort_order=0, joined_at=t)
    back = SimpleNamespace(sort_order=1, joined_at=t)
    assert next_leader([back, first, tied_but_earlier]) is tied_but_earlier
    assert next_leader([]) is None


# -- Invites ------------------------------------------------------------------------


def test_an_invite_address_is_stored_trimmed_and_lowercased():
    assert clean_email("  Kim.Ross@Example.COM ") == "kim.ross@example.com"
    for bad in ("", "kim", "kim@", "@example.com", "kim@example", "kim ross@example.com"):
        assert clean_email(bad) is None


def test_a_group_name_is_tidied_and_held_to_eighty_characters():
    assert clean_name("  Smith   Barn ") == "Smith Barn"
    assert clean_name("   ") is None
    assert clean_name("x" * 81) is None


def test_only_the_hash_of_the_link_is_kept_and_each_link_is_new():
    token, hashed = new_invite_token()
    assert hashed == token_hash(token) and token not in hashed
    assert new_invite_token()[0] != token


OPEN_SHOW = SimpleNamespace(stall_groups_enabled=True, stall_groups_close_on=date(2026, 8, 31), start_date=WED)


def invite(**kw):
    return SimpleNamespace(accepted_at=None, revoked_at=None, **kw)


def test_an_invite_works_until_it_is_used_withdrawn_or_groups_close():
    on = date(2026, 8, 20)
    assert invite_state(invite(), OPEN_SHOW, on) == INVITE_OPEN
    assert invite_state(SimpleNamespace(accepted_at=1, revoked_at=None), OPEN_SHOW, on) == INVITE_ACCEPTED
    assert invite_state(SimpleNamespace(accepted_at=None, revoked_at=1), OPEN_SHOW, on) == INVITE_REVOKED
    assert invite_state(invite(), OPEN_SHOW, date(2026, 9, 1)) == INVITE_CLOSED
    off = SimpleNamespace(stall_groups_enabled=False, stall_groups_close_on=None, start_date=WED)
    assert invite_state(invite(), off, on) == INVITE_CLOSED


def test_the_close_is_said_as_a_day():
    assert closes_text(OPEN_SHOW) == "through August 31, 2026"
    assert closes_text(SimpleNamespace(stall_groups_close_on=None, start_date=WED)) == (
        "until the show starts on September 23"
    )


def test_the_email_says_who_invited_them_to_what_and_who_pays():
    subject, body = invite_email(
        show_name="WSCA Champ Show", group_name="Smith Barn", inviter="Jane Smith",
        pays=LEADER, url="https://gaitdesk.com/shows/x/stall-group/join/t", closes="through August 31, 2026",
    )
    assert subject == "Jane Smith invited you to stall with Smith Barn at WSCA Champ Show"
    assert "Jane Smith is booking and paying for the group's stalls" in body
    assert "https://gaitdesk.com/shows/x/stall-group/join/t" in body
    assert "making one first" in body
    _, each = invite_email(
        show_name="S", group_name="G", inviter="J", pays=EACH, url="u", closes="c",
    )
    assert "books and pays for their own stalls" in each
