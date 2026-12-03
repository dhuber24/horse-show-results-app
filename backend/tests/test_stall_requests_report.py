"""The Financials report "Stall Requests & Groups" (migration 216).

WSCA asks every group to fill in a stalling form: the group, its members in the
order they want stalls, each one's stalls and horses, and who paid. The report
is that form, filled in from the bookings. Built from a plain dict like every
report in `financial_reports.py`; `_load_stalling` assembles the real one.
"""
from datetime import date
from uuid import uuid4

from financial_reports import _stall_check_text, _stalls_text, build_report, list_reports

JANE, KIM, LEE, SOLO, QUIET = (uuid4() for _ in range(5))


def account(exhibitor_id, name, back, **over):
    return {
        "exhibitor_id": exhibitor_id,
        "exhibitor_name": name,
        "show_entry_id": uuid4(),
        "back_number": back,
        "back_numbers": [back] if back else [],
        "signed_up": True,
        "cancelled_at": None,
        "stall_request": None,
        "arrival_date": None,
        "departure_date": None,
        **over,
    }


def fin(*, groups_on=True, groups=None, stalls=None, checks=None, clubs=None, accounts=None):
    return {
        "accounts": accounts
        if accounts is not None
        else [
            account(JANE, "Jane Smith", 101),
            account(KIM, "Kim Lee", 102),
            account(SOLO, "Sam Solo", 120, stall_request="Near the wash rack"),
            account(QUIET, "Quinn Quiet", 130),
        ],
        "stalling": {
            "groups_on": groups_on,
            "groups": groups
            if groups is not None
            else [
                {
                    "id": uuid4(),
                    "name": "Smith Barn",
                    "notes": "Barn 3 if possible",
                    "pays": "leader",
                    "members": [
                        {"exhibitor_id": JANE, "name": "Jane Smith", "is_leader": True, "at_show": True},
                        {"exhibitor_id": KIM, "name": "Kim Lee", "is_leader": False, "at_show": True},
                        # Accepted the invite, not signed up yet.
                        {"exhibitor_id": LEE, "name": "Lee Park", "is_leader": False, "at_show": False},
                    ],
                    "open_invites": 0,
                }
            ],
            "stalls": stalls
            if stalls is not None
            else {
                JANE: [
                    {"period": "Full show", "kind": "box", "label": "Box stall", "quantity": 2},
                    {"period": "Full show", "kind": "tack", "label": "Tack stall", "quantity": 1},
                ],
                SOLO: [{"period": "Games", "kind": "box", "label": "Box stall", "quantity": 1}],
            },
            "horses": {JANE: ["Dot"], KIM: ["Bo"], SOLO: ["Rex"]},
            "checks": checks if checks is not None else {},
            "clubs": clubs,
        },
    }


def report(**over):
    return build_report("stall-requests-and-groups", fin(**over))


def test_it_is_offered_on_the_financials_screen():
    assert "stall-requests-and-groups" in [r["slug"] for r in list_reports()]


def test_groups_come_first_in_stall_order_then_everybody_else_with_a_stall_or_request():
    rows = report()["rows"]
    assert [r["exhibitor"] for r in rows] == ["Jane Smith (leader)", "Kim Lee", "Lee Park", "Sam Solo"]
    assert [r["order"] for r in rows] == [1, 2, 3, ""]
    assert rows[0]["group"] == "Smith Barn" and rows[0]["pays"] == "Leader pays"
    assert rows[3]["group"] == "" and rows[3]["request"] == "Near the wash rack"


def test_each_row_holds_what_is_on_that_exhibitors_bill():
    rows = report()["rows"]
    assert rows[0]["stalls"] == "Full show: 2 box, 1 tack"
    assert rows[1]["stalls"] == "—"
    assert rows[2]["stalls"] == "Not signed up"
    assert rows[2]["back_number"] == "—"


def test_a_walk_up_whose_stall_the_office_booked_is_listed():
    walk_up = uuid4()
    built = build_report(
        "stall-requests-and-groups",
        {
            **fin(groups=[]),
            "accounts": [account(walk_up, "Wally Walkup", 140, signed_up=False)],
        }
        | {"stalling": {**fin(groups=[])["stalling"], "stalls": {walk_up: [{"period": "Full show", "kind": "tie", "label": "Tie stall", "quantity": 1}]}}},
    )
    assert [(r["exhibitor"], r["stalls"]) for r in built["rows"]] == [("Wally Walkup", "Full show: 1 tie")]


def test_nobody_without_a_stall_a_request_or_a_group_is_listed():
    assert "Quinn Quiet" not in [r["exhibitor"] for r in report()["rows"]]


def test_a_groups_checks_are_said_once_on_its_first_row():
    check = {
        "code": "TACK_STALL_HORSES",
        "label": "Tack stall",
        "period": "Full show",
        "tack_stalls": 1,
        "horses_per_tack_stall": 3,
        "horse_stalls": 2,
        "group": "Smith Barn",
    }
    rows = report(checks={JANE: [check], KIM: [check]})["rows"]
    assert rows[0]["flags"] == "Tack stall: 1 tack stall on 2 horse stalls in the Full show period; needs 3."
    assert rows[1]["flags"] == "" and rows[2]["flags"] == ""


def test_the_group_notes_go_in_the_notes():
    assert "Smith Barn, for the stalling coordinator: Barn 3 if possible" in report()["notes"]


def test_the_club_column_is_only_where_the_show_keeps_club_points():
    assert "club" not in [c["key"] for c in report()["columns"]]
    built = report(clubs={JANE: ["Northern Lights Saddle Club"]})
    assert "club" in [c["key"] for c in built["columns"]]
    assert built["rows"][0]["club"] == "Northern Lights Saddle Club"


def test_without_groups_the_group_columns_go():
    built = report(groups_on=False, groups=[])
    keys = [c["key"] for c in built["columns"]]
    assert "group" not in keys and "pays" not in keys and "order" not in keys
    assert [r["exhibitor"] for r in built["rows"]] == ["Jane Smith", "Sam Solo"]


def test_an_empty_show_says_so():
    built = report(groups=[], stalls={}, accounts=[])
    assert built["rows"] == []
    assert built["notes"] == ["Nobody has booked a stall or asked for one yet."]


def test_stalls_read_by_period_and_a_line_with_no_stall_type_by_its_label():
    assert _stalls_text(
        [
            {"period": "Full show", "kind": "box", "label": "Box stall", "quantity": 2},
            {"period": "Full show", "kind": None, "label": "Early Move-In Pass", "quantity": 1},
            {"period": "Games", "kind": "tack", "label": "Tack stall", "quantity": 1},
        ]
    ) == "Full show: 2 box, 1 × Early Move-In Pass · Games: 1 tack"


def test_check_sentences():
    short = {"code": "HORSE_STALLS_SHORT", "dates": [date(2026, 12, 19)], "horses": ["Dot", "Bo"], "stalls": 1}
    assert _stall_check_text(short) == "Dot and Bo show Sat Dec 19 on 1 horse stall."
    assert _stall_check_text({**short, "group": "Smith Barn"}) == "Dot and Bo show Sat Dec 19 on 1 of the group's horse stalls."
    assert _stall_check_text({**short, "stalls": 0, "horses": ["Dot"]}) == "Dot shows Sat Dec 19 with no horse stall."
    pass_check = {"code": "PASS_WITHOUT_STALL", "label": "Early Move-In Pass", "period": "Full show", "passes": 2, "stalls": 1, "one_per_exhibitor": False}
    assert _stall_check_text(pass_check) == "Early Move-In Pass: 2 passes for 1 stall in the Full show period."
    assert _stall_check_text({**pass_check, "stalls": 0}) == "Early Move-In Pass: booked with no stall in the Full show period."
