"""How a class's own price is charged (migration 259): for every entry, for each judge,
or once over an association's classes at that price. The owner, 2026-12-30: "there needs
to be a 'per exhibitor; per judge, etc' pricing options for every class price, just like
for club-sanctioned classes."
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest

import billing
from models import Class
from routers import classes as classes_router
from routers.classes import REPEATED
from schemas import BillOut, ClassBulkEntryFee
from tests.factories import (
    make_association,
    make_class,
    make_class_sanction,
    make_entry,
    make_fee,
    make_sanctioning,
    make_show_judge,
    show_under,
)

APHA, AQHA = make_association("APHA"), make_association("AQHA")
WSCA = make_association("WSCA", kind="club")


def _show(*judges, clubs=(), **over):
    """A show under APHA and AQHA whose panel is these judges, by who each is carded with."""
    return show_under(APHA, AQHA, clubs=clubs, judges=[make_show_judge(codes=codes) for codes in judges], **over)


def _cls(cents=5000, unit="per_entry", whose=APHA, **over):
    return make_class(**{
        "class_number": "1",
        "entry_fee_cents": cents,
        "entry_fee_unit": unit,
        "division_association_id": whose.id if whose else None,
        **over,
    })


def _bill(show, *entries):
    """A bill, as the screens are sent it: nothing in it is lost on the way."""
    bill = billing.build_bill(show, entries, [])
    sent = BillOut.model_validate(bill)
    assert len(sent.class_price_lines) == len(bill["class_price_lines"])
    assert sum(line["fee_cents"] for line in bill["class_lines"]) == bill["class_fee_total_cents"]
    assert sum(line["line_total_cents"] for line in bill["class_price_lines"]) == bill["class_price_total_cents"]
    return bill


# ── What each unit comes to ───────────────────────────────────────────────────


@pytest.mark.parametrize(
    "unit, cents",
    [
        # Three entries: Dusty in two classes, Ruby in one. Two APHA judges.
        ("per_entry", 3 * 1000),
        ("per_judge_per_entry", 3 * 2 * 1000),
        ("per_exhibitor", 1000),
        ("per_horse", 2 * 1000),
        ("per_judge_per_horse", 2 * 2 * 1000),
        ("per_judge_per_exhibitor", 2 * 1000),
    ],
)
def test_what_a_class_price_comes_to_in_each_unit(unit, cents):
    show = _show(("APHA",), ("APHA",), ("AQHA",))
    trail, rail = _cls(1000, unit), _cls(1000, unit)
    dusty, ruby = uuid4(), uuid4()

    bill = _bill(
        show, make_entry(trail, horse_id=dusty), make_entry(rail, horse_id=dusty), make_entry(trail, horse_id=ruby)
    )

    assert bill["total_cents"] == cents


def test_every_unit_the_screen_offers_is_one_billing_charges():
    """A unit `charge_multiplier` does not know charges nobody."""
    show = _show(("APHA",))
    for unit in billing.CLASS_PRICE_UNITS:
        assert _bill(show, make_entry(_cls(700, unit)))["total_cents"] == 700, unit


def test_a_class_without_a_unit_is_priced_per_entry():
    cls = make_class(class_number="1", entry_fee_cents=2500)
    assert not hasattr(cls, "entry_fee_unit")
    assert _bill(_show(), make_entry(cls), make_entry(cls))["total_cents"] == 5000


# ── A price for each judge is on the class ────────────────────────────────────


def test_a_price_for_each_judge_counts_the_judges_of_the_classs_association():
    show = _show(("APHA",), ("APHA",), ("AQHA",))

    bill = _bill(show, make_entry(_cls(900, "per_judge_per_entry")), make_entry(_cls(900, "per_judge_per_entry", AQHA)))

    assert [
        (line["fee_cents"], line["price_judge_count"], line["price_judge_association_code"])
        for line in bill["class_lines"]
    ] == [(1800, 2, "APHA"), (900, 1, "AQHA")]
    assert bill["class_price_lines"] == []


def test_an_open_class_is_judged_by_the_whole_panel_and_a_clubs_by_its_own():
    show = _show(("APHA",), ("APHA", "WSCA"), ("AQHA",), clubs=(WSCA,))
    club = SimpleNamespace(association_id=WSCA.id, association=WSCA)

    open_class = _cls(100, "per_judge_per_entry", None)
    all_breed = _cls(100, "per_judge_per_entry", None, sanctioning=[make_class_sanction(club)])

    assert billing.class_fee_cents(show, open_class) == 300
    assert billing.class_price_judges(show, all_breed) == (1, "WSCA")


def test_before_there_are_judges_a_price_for_each_says_so():
    line = _bill(_show(), make_entry(_cls(900, "per_judge_per_entry")))["class_lines"][0]
    assert (line["fee_cents"], line["price_cents"], line["price_judge_count"]) == (0, 900, 0)


# ── A price charged once ──────────────────────────────────────────────────────


def test_a_price_charged_once_has_a_line_and_its_classes_charge_nothing():
    show = _show()
    entries = [make_entry(_cls(5000, "per_exhibitor")) for _ in range(3)]

    bill = _bill(show, *entries)

    assert bill["class_price_lines"] == [
        {
            "whose": "APHA",
            "unit": "per_exhibitor",
            "amount_cents": 5000,
            "horse_count": 3,
            "judge_count": 0,
            "judge_association_code": None,
            "class_count": 3,
            "entry_ids": [entry.id for entry in entries],
            "quantity": 1,
            "line_total_cents": 5000,
        }
    ]
    assert [(line["fee_cents"], line["priced_once"], line["price_cents"]) for line in bill["class_lines"]] == [
        (0, True, 5000)
    ] * 3


def test_each_associations_classes_and_each_price_are_charged_apart():
    show = _show(clubs=(WSCA,))
    club = SimpleNamespace(association_id=WSCA.id, association=WSCA)
    horse = uuid4()
    classes = [
        _cls(5000, "per_horse"),
        _cls(5000, "per_horse"),
        _cls(5000, "per_horse", AQHA),
        _cls(2000, "per_horse"),
        _cls(5000, "per_horse", None),
        _cls(5000, "per_horse", None, sanctioning=[make_class_sanction(club)]),
    ]

    bill = _bill(show, *(make_entry(cls, horse_id=horse) for cls in classes))

    assert [(line["whose"], line["amount_cents"], line["class_count"]) for line in bill["class_price_lines"]] == [
        ("APHA", 5000, 2),
        ("AQHA", 5000, 1),
        ("APHA", 2000, 1),
        (None, 5000, 1),
        ("WSCA", 5000, 1),
    ]
    assert bill["total_cents"] == 4 * 5000 + 2000


def test_a_free_class_and_one_without_a_price_are_never_on_a_line():
    entries = [
        make_entry(_cls(0, "per_exhibitor", is_free=True)),
        # The CHECK keeps a free class at $0; a bill never charges one either way.
        make_entry(_cls(5000, "per_exhibitor", is_free=True)),
        make_entry(_cls(0, "per_horse")),
        make_entry(None),
    ]
    bill = _bill(_show(), *entries)
    assert (bill["class_price_lines"], bill["total_cents"]) == ([], 0)


def test_a_clubs_own_fee_is_charged_beside_the_class_price():
    club = make_sanctioning("NSBA", 300)
    show = _show(sanctioning=[club])
    cls = _cls(5000, "per_exhibitor", sanctioning=[make_class_sanction(club)])

    bill = _bill(show, make_entry(cls), make_entry(cls))

    assert (bill["class_price_total_cents"], bill["sanction_total_cents"]) == (5000, 600)


# ── With an All Day fee ───────────────────────────────────────────────────────


def _all_day(cents):
    return make_fee(code="all_day", label="All Day", unit="all_day_per_horse", amount_cents=cents)


def test_an_all_day_fee_replaces_prices_for_each_judge():
    """Three classes at $9 for each of two judges are $54, and the All Day fee is $40."""
    show = _show(("APHA",), ("APHA",), fees=[_all_day(4000)])
    horse = uuid4()

    bill = _bill(show, *(make_entry(_cls(900, "per_judge_per_entry"), horse_id=horse) for _ in range(3)))

    assert [(line["class_fee_cents"], line["line_total_cents"]) for line in bill["all_day_lines"]] == [(5400, 4000)]
    assert bill["total_cents"] == 4000


def test_an_all_day_fee_leaves_a_price_charged_once_alone():
    show = _show(fees=[_all_day(4000)])
    horse = uuid4()

    bill = _bill(show, *(make_entry(_cls(5000, "per_horse"), horse_id=horse) for _ in range(3)))

    assert (bill["all_day_lines"], bill["class_price_total_cents"], bill["total_cents"]) == ([], 5000, 5000)


def test_the_shows_totals_count_a_price_charged_once():
    show = _show()
    account = billing.build_account(show, [make_entry(_cls(5000, "per_exhibitor"))], [], [])
    totals = billing.summarize_accounts([account, account])
    assert (totals["class_price_total_cents"], totals["billed_cents"]) == (10000, 10000)


# ── Setting it ────────────────────────────────────────────────────────────────


class _Db:
    def __init__(self, rows):
        self.rows, self.commits = rows, 0

    async def execute(self, _stmt):
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: self.rows))

    async def commit(self):
        self.commits += 1


def _row(**over):
    return SimpleNamespace(
        **{
            "id": uuid4(),
            "class_number": "15",
            "class_name": "Trail",
            "entry_fee_cents": 2000,
            "entry_fee_unit": "per_entry",
            "is_free": False,
            "is_futurity_class": False,
            **over,
        }
    )


@pytest.fixture
def press(monkeypatch):
    async def allowed(*_args, **_kwargs):
        return None

    monkeypatch.setattr(classes_router, "_assert_show_access", allowed)

    def run(endpoint, rows, body):
        db = _Db(rows)
        result = asyncio.run(
            endpoint(show_id=uuid4(), body=body, x_api_key="k", x_user_id="u", x_user_role="SHOW_MANAGER", db=db)
        )
        return result, db

    return run


def test_a_group_is_given_its_price_and_its_unit_together(press):
    rows = [_row(), _row()]
    ids = [row.id for row in rows]
    press(classes_router.set_classes_entry_fee, rows, ClassBulkEntryFee(
        class_ids=ids, entry_fee_cents=5000, entry_fee_unit="per_horse"
    ))
    assert [(row.entry_fee_cents, row.entry_fee_unit) for row in rows] == [(5000, "per_horse")] * 2

    press(classes_router.set_classes_entry_fee, rows, ClassBulkEntryFee(class_ids=ids, entry_fee_cents=6000))
    assert [(row.entry_fee_cents, row.entry_fee_unit) for row in rows] == [(6000, "per_horse")] * 2


def test_a_price_left_on_a_futuritys_class_can_be_taken_off(press):
    """Its categories price it, so any other is refused (`test_class_entry_fee_bulk`)."""
    rows = [_row(is_futurity_class=True)]
    press(classes_router.set_classes_entry_fee, rows, ClassBulkEntryFee(class_ids=[rows[0].id], entry_fee_cents=0))
    assert rows[0].entry_fee_cents == 0


# ── A class repeated on another day ───────────────────────────────────────────


def test_a_repeated_class_copies_every_column_or_has_a_reason_not_to():
    """A new column on `classes` has to be put on one list or the other."""
    its_own = {
        # Its own row, day and place in the running order.
        "id", "show_id", "class_number", "class_date", "sort_order", "created_at", "updated_at",
        # What happens to it at the show.
        "status", "gate_status", "results_published_at", "pattern_posted_at", "pattern_notes",
    }
    columns = {column.name for column in Class.__table__.columns}
    left = columns - set(REPEATED) - its_own
    assert not left, f"say whether a repeated class copies {sorted(left)}"
    assert set(REPEATED) <= columns
