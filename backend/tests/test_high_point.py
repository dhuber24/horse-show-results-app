"""High-point standings (migration 147).

The public leaderboard was a placeholder that never added anything up. What it
does now is small and every part of it is a rule somebody will check against a
printed chart, so each is pinned here:

* the chart band is the largest one at or below the class size;
* each judge's card earns its own points;
* only a placed card earns, and a tie shares the place's points;
* standings are per division and per horse-and-rider, ranked 1, 2, 2, 4;
* a division's classes count together whatever discipline they run in.
"""
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from high_point import (
    Card,
    build_chart,
    class_points,
    may_edit_point_system,
    may_use_point_system,
    place_limits,
    points_for,
    range_label,
    rank,
    summarize_class,
    tally,
)
from routers.high_point import AwardIn, Caller, _validated_awards, owner_order, owning_company, template_company

SHOW = uuid4()
ALICE, BOB, CARA = uuid4(), uuid4(), uuid4()
HORSE_A, HORSE_B, HORSE_C, HORSE_A2 = uuid4(), uuid4(), uuid4(), uuid4()

# 6-5-4-3-2-1 whatever the class size. A row can award no more places than its
# class size (migration 150), so a flat scale is a row per size up to 6, each
# paying the same points for the places it has.
FLAT = build_chart([
    {"min_entries": size, "place": place, "points": points}
    for size in range(1, 7)
    for place, points in enumerate([6, 5, 4, 3, 2, 1][:size], start=1)
])

# Scaled by class size: one to two horses, three to five, six or more.
SCALED = build_chart([
    {"min_entries": 1, "place": 1, "points": 0.5},
    {"min_entries": 3, "place": 1, "points": 1},
    {"min_entries": 3, "place": 2, "points": 0.5},
    {"min_entries": 6, "place": 1, "points": 3},
    {"min_entries": 6, "place": 2, "points": 2},
    {"min_entries": 6, "place": 3, "points": 1},
])


def card(exhibitor, horse, place, *, class_id=None, division="Amateur", size=5,
         outcome="placed", show=SHOW, sort=1, name=None, horse_name=None):
    return Card(
        show_id=show,
        class_id=class_id or uuid4(),
        division_name=division,
        division_sort=sort,
        exhibitor_id=exhibitor,
        exhibitor_name=name or {ALICE: "Alice", BOB: "Bob", CARA: "Cara"}[exhibitor],
        horse_id=horse,
        horse_name=horse_name or "Horse",
        place=place,
        outcome=outcome,
        class_size=size,
    )


def test_flat_chart_ignores_class_size():
    assert points_for(FLAT, 1, 1) == 6
    assert points_for(FLAT, 3, 3) == 4
    assert points_for(FLAT, 6, 40) == 1
    assert points_for(FLAT, 7, 40) == 0


def test_a_row_is_a_range_that_ends_where_the_next_begins():
    """Rows starting at 3, 5 and 10 are 3-4, 5-9 and 10 or more (migration 152)."""
    limits = place_limits([10, 3, 5])
    assert limits == {3: 4, 5: 9, 10: 10}
    assert [range_label(m, limits) for m in (3, 5, 10)] == ["3-4", "5-9", "10 or more"]
    assert range_label(2, place_limits([2, 3])) == "2"


def test_a_row_may_pay_down_to_the_largest_class_in_its_range():
    """A 5-9 row is used by a class of nine, which has a 9th place."""
    awards = [AwardIn(min_entries=5, place=p, points=1) for p in range(1, 10)]
    awards.append(AwardIn(min_entries=10, place=1, points=2))
    assert _validated_awards(awards) == awards


def test_a_row_can_pay_no_place_beyond_its_range():
    with pytest.raises(HTTPException) as refused:
        _validated_awards([
            AwardIn(min_entries=3, place=5, points=1),
            AwardIn(min_entries=5, place=1, points=1),
        ])
    assert refused.value.status_code == 422
    assert "Classes of 3-4 can award at most 4 places" in refused.value.detail


def test_the_last_row_pays_at_most_its_first_size():
    """"45 or more" has only its first number to go by."""
    with pytest.raises(HTTPException) as refused:
        _validated_awards([AwardIn(min_entries=3, place=4, points=1)])
    assert refused.value.status_code == 422
    assert "Classes of 3 or more can award at most 3 places" in refused.value.detail


def test_a_flat_scale_is_two_rows():
    """6-5-4-3-2-1 whatever the size: 1-6, then 7 or more."""
    flat = [6, 5, 4, 3, 2, 1]
    chart = build_chart(
        [{"min_entries": 1, "place": p, "points": v} for p, v in enumerate(flat, 1)]
        + [{"min_entries": 7, "place": p, "points": v} for p, v in enumerate(flat, 1)]
    )
    assert points_for(chart, 3, 3) == 4
    assert points_for(chart, 6, 40) == 1


def test_largest_band_at_or_below_the_class_size_applies():
    assert points_for(SCALED, 1, 2) == Decimal("0.5")
    assert points_for(SCALED, 1, 3) == 1
    assert points_for(SCALED, 1, 5) == 1
    assert points_for(SCALED, 1, 6) == 3
    # The top band covers every bigger class, as a printed chart's last row does.
    assert points_for(SCALED, 3, 60) == 1
    # A place the band does not list earns nothing.
    assert points_for(SCALED, 2, 2) == 0


def test_a_class_smaller_than_every_band_earns_nothing():
    chart = build_chart([{"min_entries": 3, "place": 1, "points": 2}])
    assert points_for(chart, 1, 2) == 0
    assert points_for(chart, None, 10) == 0


def test_each_judges_card_counts():
    class_id = uuid4()
    cards = [card(ALICE, HORSE_A, 1, class_id=class_id), card(ALICE, HORSE_A, 2, class_id=class_id)]
    [division] = tally(cards, FLAT)
    [row] = division["standings"]
    assert row["points"] == 11
    assert row["class_count"] == 1


def test_only_a_placed_card_earns():
    cards = [
        card(ALICE, HORSE_A, None, outcome="disqualified"),
        card(BOB, HORSE_B, 3, outcome="eliminated"),
        card(CARA, HORSE_C, 2),
    ]
    [division] = tally(cards, FLAT)
    assert [r["exhibitor_name"] for r in division["standings"]] == ["Cara"]


def test_a_tie_shares_the_places_points():
    class_id = uuid4()
    cards = [card(ALICE, HORSE_A, 2, class_id=class_id), card(BOB, HORSE_B, 2, class_id=class_id)]
    [division] = tally(cards, FLAT)
    assert [r["points"] for r in division["standings"]] == [5, 5]
    assert [r["rank"] for r in division["standings"]] == [1, 1]


def test_standings_are_per_horse_and_rider_and_per_division():
    cards = [
        card(ALICE, HORSE_A, 1),
        card(ALICE, HORSE_A2, 2),
        card(ALICE, HORSE_A, 1, division="Youth 14-18", sort=0),
    ]
    divisions = tally(cards, FLAT)
    # Division order follows the show's own sort order.
    assert [d["name"] for d in divisions] == ["Youth 14-18", "Amateur"]
    amateur = divisions[1]["standings"]
    assert [(r["horse_id"], r["points"]) for r in amateur] == [(str(HORSE_A), 6), (str(HORSE_A2), 5)]


def test_divisions_match_by_name_across_shows():
    other_show = uuid4()
    cards = [
        card(ALICE, HORSE_A, 1, division="Amateur"),
        card(ALICE, HORSE_A, 2, division="  amateur ", show=other_show),
    ]
    [division] = tally(cards, FLAT)
    [row] = division["standings"]
    assert row["points"] == 11
    assert row["show_count"] == 2


def test_a_divisions_classes_count_together_across_disciplines():
    """Amateur Halter and Amateur Western Pleasure are one Amateur standing --
    the cards carry no discipline at all, so nothing can split them."""
    halter, pleasure = uuid4(), uuid4()
    cards = [
        card(ALICE, HORSE_A, 1, class_id=pleasure),
        card(ALICE, HORSE_A, 3, class_id=halter),
        card(BOB, HORSE_B, 2, class_id=halter),
        card(BOB, HORSE_B, 1, division="Youth 14-18", sort=0),
    ]
    divisions = tally(cards, FLAT)
    assert [d["name"] for d in divisions] == ["Youth 14-18", "Amateur"]
    amateur = divisions[1]["standings"]
    # Alice: 6 in Western Pleasure + 4 in Halter.
    assert [(r["exhibitor_name"], r["points"], r["class_count"]) for r in amateur] == [
        ("Alice", 10, 2),
        ("Bob", 5, 1),
    ]
    # Bob's Youth points stay in Youth.
    assert [(r["exhibitor_name"], r["points"]) for r in divisions[0]["standings"]] == [("Bob", 6)]


def test_competition_ranking():
    assert rank([Decimal(10), Decimal(8), Decimal(8), Decimal(5)]) == [1, 2, 2, 4]
    assert rank([]) == []


def test_nothing_placed_means_no_divisions():
    assert tally([card(ALICE, HORSE_A, 9)], FLAT) == []


# ── Who may use a points system (migration 148) ──────────────────────────────

CLUB, OTHER_CLUB = uuid4(), uuid4()


def test_an_admin_may_use_every_system_including_one_no_company_owns():
    assert may_use_point_system("ADMIN", CLUB, [])
    assert may_use_point_system("ADMIN", None, [])


def test_staff_use_only_their_own_companies_systems():
    assert may_use_point_system("SHOW_SECRETARY", CLUB, [CLUB])
    assert not may_use_point_system("SHOW_SECRETARY", OTHER_CLUB, [CLUB])
    # GaitDesk ships no charts (migration 224): one with no company is nobody's
    # to pick, rather than everybody's as the old standard ones were.
    assert not may_use_point_system("SHOW_MANAGER", None, [CLUB])


def test_staff_change_their_own_companies_systems():
    assert may_edit_point_system("SHOW_SECRETARY", CLUB, [CLUB])
    assert not may_edit_point_system("SHOW_SECRETARY", OTHER_CLUB, [CLUB])
    assert not may_edit_point_system("SHOW_MANAGER", None, [CLUB])
    assert may_edit_point_system("ADMIN", CLUB, [])


SHOW = uuid4()


def test_a_shows_own_chart_is_in_nobodys_library():
    """Migration 153. Reached through its show only: it may never score another
    show or a circuit."""
    assert not may_use_point_system("SHOW_MANAGER", None, [CLUB], SHOW)
    assert not may_use_point_system("ADMIN", None, [], SHOW)


def test_a_shows_own_chart_is_changed_through_its_show_not_the_library():
    assert not may_edit_point_system("ADMIN", None, [], SHOW)
    assert not may_edit_point_system("SHOW_SECRETARY", None, [CLUB], SHOW)


def test_somebody_in_one_company_need_not_say_which():
    assert owning_company(Caller(ALICE, "SHOW_MANAGER", [CLUB]), None) == CLUB


def test_somebody_in_two_companies_must_choose():
    with pytest.raises(HTTPException) as refused:
        owning_company(Caller(ALICE, "SHOW_MANAGER", [CLUB, OTHER_CLUB]), None)
    assert refused.value.status_code == 422
    assert owning_company(Caller(ALICE, "SHOW_MANAGER", [CLUB, OTHER_CLUB]), OTHER_CLUB) == OTHER_CLUB


def test_nobody_keeps_a_system_under_somebody_elses_company():
    with pytest.raises(HTTPException) as refused:
        owning_company(Caller(ALICE, "SHOW_SECRETARY", [CLUB]), OTHER_CLUB)
    assert refused.value.status_code == 403


def test_a_persons_organizations_are_in_the_order_every_page_lists_them():
    # The order of `GET /my-company`: only their own company goes last. A
    # colleague's one-person company sorts by name with the rest.
    mine = SimpleNamespace(name="Alice Smith", owner_user_id=ALICE)
    colleagues = SimpleNamespace(name="Bob Jones", owner_user_id=uuid4())
    club = SimpleNamespace(name="valley Riders", owner_user_id=None)
    companies = [mine, club, colleagues]

    manager = Caller(ALICE, "SHOW_MANAGER", [CLUB, OTHER_CLUB])
    assert sorted(companies, key=lambda c: owner_order(manager, c)) == [colleagues, club, mine]
    # An admin works for none of them: every one-person company after the clubs.
    admin = Caller(ALICE, "ADMIN", [])
    assert sorted(companies, key=lambda c: owner_order(admin, c)) == [club, mine, colleagues]


def test_an_admin_may_keep_one_under_any_company_but_must_name_it():
    """Migration 224: no chart is GaitDesk's own, an admin's included."""
    assert owning_company(Caller(ALICE, "ADMIN", []), OTHER_CLUB) == OTHER_CLUB
    with pytest.raises(HTTPException) as refused:
        owning_company(Caller(ALICE, "ADMIN", []), None)
    assert refused.value.status_code == 422


# ── Whose templates a custom chart joins ─────────────────────────────────────


def test_a_custom_chart_joins_the_show_companys_templates():
    assert template_company([CLUB], Caller(ALICE, "SHOW_SECRETARY", [CLUB])) == CLUB
    assert template_company([CLUB], Caller(ALICE, "SHOW_MANAGER", [OTHER_CLUB, CLUB])) == CLUB
    assert template_company([CLUB], Caller(ALICE, "ADMIN", [])) == CLUB


def test_an_older_show_uses_its_managers_one_company():
    """`show_company_ids` answers with the managers' companies for a show from
    before migration 156 -- an admin building a chart there keeps it there."""
    assert template_company([CLUB], Caller(ALICE, "ADMIN", [])) == CLUB
    assert template_company([CLUB, OTHER_CLUB], Caller(ALICE, "ADMIN", [])) is None


def test_a_co_manager_from_another_company_keeps_it_in_their_own():
    """Nothing lands in a company's list that its own people did not make."""
    assert template_company([CLUB], Caller(ALICE, "SHOW_MANAGER", [OTHER_CLUB])) == OTHER_CLUB


def test_a_show_with_no_company_uses_the_callers_one_company():
    assert template_company([], Caller(ALICE, "SHOW_MANAGER", [CLUB])) == CLUB


def test_with_no_one_company_to_name_the_chart_stays_the_shows_own():
    """Never under no company: every library chart is an organization's
    (migration 224)."""
    assert template_company([], Caller(ALICE, "ADMIN", [])) is None
    assert template_company([], Caller(ALICE, "SHOW_MANAGER", [CLUB, OTHER_CLUB])) is None
    assert template_company([uuid4()], Caller(ALICE, "SHOW_MANAGER", [CLUB, OTHER_CLUB])) is None
    assert template_company([CLUB], Caller(ALICE, "SHOW_MANAGER", [])) is None


# ── What a class puts up for grabs (migration 167) ──────────────────────────


def test_a_class_is_worth_its_band_one_place_per_horse():
    assert class_points(SCALED, 4) == [Decimal("1"), Decimal("0.5")]
    assert class_points(SCALED, 7) == [Decimal("3"), Decimal("2"), Decimal("1")]


def test_a_class_is_worth_no_deeper_than_its_size():
    """A 5-9 row may pay down to 9th, but a class of six has no 7th place."""
    deep = build_chart([
        {"min_entries": 5, "place": place, "points": 10 - place} for place in range(1, 10)
    ])
    assert len(class_points(deep, 6)) == 6
    assert len(class_points(deep, 9)) == 9


def test_a_class_smaller_than_every_band_is_worth_nothing():
    small = build_chart([{"min_entries": 3, "place": 1, "points": 1}])
    assert class_points(small, 2) == []
    assert summarize_class(small, 2, cards=1, eligible=True)["points_available"] == 0


def test_every_judges_card_puts_its_own_points_up():
    summary = summarize_class(SCALED, 7, cards=3, eligible=True)

    assert summary["first_place_points"] == 3
    assert summary["points_per_card"] == 6
    assert summary["points_available"] == 18
    assert summary["places_paid"] == 3
    assert summary["entries"] == 7


def test_a_class_left_out_of_high_point_puts_nothing_up():
    """Its chart reading is still reported, so the table can say what it would
    have been worth -- but nothing is available to earn."""
    summary = summarize_class(SCALED, 7, cards=2, eligible=False)

    assert summary["points_available"] == 0
    assert summary["first_place_points"] == 3


def test_a_class_with_no_panel_is_one_card():
    assert summarize_class(FLAT, 6, cards=0, eligible=True)["cards"] == 1


# ── Team High Point (migration 192) ───────────────────────────────────────────

from high_point import TEAM_STANDINGS_NAME, tally_team  # noqa: E402

TANDEM, RESCUE = uuid4(), uuid4()
JUDGE_ONE, JUDGE_TWO = uuid4(), uuid4()


def team_card(entrant, place, teammates, *, class_id=TANDEM, judge=JUDGE_ONE, size=5, horse=HORSE_A,
              horses=(), in_divisions=False):
    return Card(
        show_id=SHOW,
        class_id=class_id,
        division_name="Open",
        division_sort=1,
        exhibitor_id=entrant,
        exhibitor_name={ALICE: "Alice", BOB: "Bob", CARA: "Cara"}[entrant],
        horse_id=horse,
        horse_name="Horse",
        place=place,
        outcome="placed",
        class_size=size,
        judge_id=judge,
        team_class=True,
        teammates=tuple((t, {ALICE: "Alice", BOB: "Bob", CARA: "Cara"}[t]) for t in teammates),
        teammate_horses=tuple((h, "Own horse" if h else None) for h in horses),
        team_in_divisions=in_divisions,
    )


def team_points(table):
    return {row["exhibitor_name"]: row["points"] for row in table["standings"]}


def test_a_team_class_adds_nothing_to_the_division_standings():
    assert tally([team_card(ALICE, 1, [BOB])], FLAT) == []


def test_every_rider_on_a_placed_team_earns_its_points():
    table = tally_team([team_card(ALICE, 1, [BOB])], FLAT)
    assert table["name"] == TEAM_STANDINGS_NAME
    assert team_points(table) == {"Alice": 6, "Bob": 6}
    assert all(row["horse_id"] is None for row in table["standings"])


def test_a_riders_team_points_add_up_whoever_they_rode_with():
    table = tally_team(
        [team_card(ALICE, 1, [BOB]), team_card(CARA, 3, [ALICE], class_id=RESCUE)], FLAT
    )
    assert team_points(table) == {"Alice": 10, "Bob": 6, "Cara": 4}
    assert table["standings"][0]["exhibitor_name"] == "Alice"
    assert table["standings"][0]["class_count"] == 2


def test_a_rider_on_two_teams_in_one_class_keeps_the_better_placing():
    table = tally_team([team_card(ALICE, 1, [BOB]), team_card(CARA, 2, [BOB])], FLAT)
    assert team_points(table)["Bob"] == 6


def test_each_judges_card_counts_for_a_team_too():
    table = tally_team(
        [team_card(ALICE, 1, [BOB], judge=JUDGE_ONE), team_card(ALICE, 2, [BOB], judge=JUDGE_TWO)], FLAT
    )
    assert team_points(table) == {"Alice": 11, "Bob": 11}


def test_no_team_points_means_no_team_table():
    assert tally_team([], FLAT) is None
    assert tally_team([team_card(ALICE, None, [BOB])], FLAT) is None


# ── Team classes in the division standings: the show's call (migration 208) ──


def division_points(tables):
    return {
        (row["exhibitor_name"], row["horse_id"]): row["points"]
        for table in tables
        for row in table["standings"]
    }


def test_a_show_may_count_team_classes_toward_the_division_standings():
    tables = tally([team_card(ALICE, 1, [BOB], horses=[HORSE_B], in_divisions=True)], FLAT)
    assert [t["name"] for t in tables] == ["Open"]
    # Each rider earns the placing's full points, with the horse they rode.
    assert division_points(tables) == {("Alice", str(HORSE_A)): 6, ("Bob", str(HORSE_B)): 6}


def test_a_teammate_on_the_teams_own_horse_earns_with_that_horse():
    tables = tally([team_card(ALICE, 2, [BOB], horses=[None], in_divisions=True)], FLAT)
    assert division_points(tables) == {("Alice", str(HORSE_A)): 5, ("Bob", str(HORSE_A)): 5}


def test_team_points_add_to_what_the_rider_earned_alone_on_that_horse():
    tables = tally(
        [
            card(ALICE, HORSE_A, 1, division="Open"),
            team_card(ALICE, 2, [BOB], in_divisions=True),
        ],
        FLAT,
    )
    row = next(r for r in tables[0]["standings"] if r["exhibitor_name"] == "Alice")
    assert row["points"] == 11
    assert row["class_count"] == 2


def test_in_the_divisions_a_rider_on_two_teams_keeps_the_better_placing():
    tables = tally(
        [
            team_card(ALICE, 1, [BOB], horses=[HORSE_B], in_divisions=True),
            team_card(CARA, 3, [BOB], horse=HORSE_C, horses=[HORSE_B], in_divisions=True),
        ],
        FLAT,
    )
    assert division_points(tables)[("Bob", str(HORSE_B))] == 6


def test_counting_in_the_divisions_keeps_team_high_point():
    cards = [team_card(ALICE, 1, [BOB], in_divisions=True)]
    assert team_points(tally_team(cards, FLAT)) == {"Alice": 6, "Bob": 6}


def test_each_shows_own_answer_holds_in_a_circuit():
    other_show = uuid4()
    counted = team_card(ALICE, 1, [BOB], in_divisions=True)
    not_counted = Card(**{**team_card(ALICE, 1, [BOB], class_id=RESCUE).__dict__, "show_id": other_show})
    tables = tally([counted, not_counted], FLAT)
    assert division_points(tables)[("Alice", str(HORSE_A))] == 6
