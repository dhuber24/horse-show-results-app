"""What an exhibitor owes, pinned down.

Every case here encodes an invariant `billing.py`'s own docstrings already
state. That is deliberate: the module is careful and well-reasoned, and the
risk is not that it is wrong today but that a later edit quietly trades one of
those reasons away. Three screens quote these numbers and a show office
collects on them, so a silent regression here charges a real person the wrong
amount.
"""
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest

import billing
from schemas import BillChargeLineOut, BillClassChargeOut
from tests.factories import (
    make_association,
    make_class_sanction,
    make_class,
    make_entry,
    make_fee,
    make_fee_scope,
    make_judges,
    make_payment,
    make_payout,
    make_reservation,
    make_sanctioning,
    make_show,
    make_show_judge,
    make_side_pot,
    show_under,
)

# ── The early rate is a pair ──────────────────────────────────────────────────


def test_early_rate_needs_both_halves():
    """An amount without a deadline, or a deadline without an amount, is a
    half-finished edit in the fee editor — not a price."""
    assert billing.has_early_rate(make_fee(early_amount_cents=4000, early_deadline=date(2026, 5, 1)))
    assert not billing.has_early_rate(make_fee(early_amount_cents=4000, early_deadline=None))
    assert not billing.has_early_rate(make_fee(early_amount_cents=None, early_deadline=date(2026, 5, 1)))
    assert not billing.has_early_rate(make_fee())


def test_early_rate_is_open_through_the_deadline_itself():
    fee = make_fee(early_amount_cents=4000, early_deadline=date(2026, 5, 1))
    assert billing.early_rate_is_open(fee, date(2026, 4, 30))
    assert billing.early_rate_is_open(fee, date(2026, 5, 1)), "the deadline day still counts"
    assert not billing.early_rate_is_open(fee, date(2026, 5, 2))


def test_early_rate_is_closed_when_the_fee_offers_none():
    assert not billing.early_rate_is_open(make_fee(), date(2020, 1, 1))


# ── A booking is priced off the day it was booked, never off today ────────────


def test_fee_rate_is_pinned_to_the_booking_date():
    """The one promise an early rate makes. Pricing off "now" would silently
    reprice an April reservation the moment the deadline passed in May."""
    fee = make_fee(amount_cents=5000, early_amount_cents=4000, early_deadline=date(2026, 5, 1))

    # Booked in April: keeps the early rate, however long after we ask.
    assert billing.fee_rate_cents(fee, date(2026, 4, 10)) == 4000
    # Booked in June: standard rate, and asking again later does not change it.
    assert billing.fee_rate_cents(fee, date(2026, 6, 10)) == 5000


def test_fee_rate_without_an_early_rate_is_always_the_standard_amount():
    fee = make_fee(amount_cents=5000)
    assert billing.fee_rate_cents(fee, date(2020, 1, 1)) == 5000
    assert billing.fee_rate_cents(fee, date(2030, 1, 1)) == 5000


# ── Club sanctioning (migration 113) ──────────────────────────────────────────


def test_sanction_rates_reads_the_per_class_fee_off_each_club():
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    wsca = make_sanctioning("WSCA", fee_amount_cents=200)
    rates = billing.sanction_rates(make_show(sanctioning=[nsba, wsca]))
    assert rates == {nsba.association_id: 300, wsca.association_id: 200}


def test_sanction_rates_drops_a_club_with_no_fee_set():
    """A show that enrolled a club without pricing it charges nothing, rather
    than putting a $0.00 line on every entry."""
    unpriced = make_sanctioning("WSCA", fee_amount_cents=0)
    rates = billing.sanction_rates(make_show(sanctioning=[unpriced]))
    assert rates == {}


def test_sanction_rates_tolerates_a_row_with_no_association():
    """A sanctioning row whose association did not load must not raise — the
    bill is not the place to discover a dangling reference."""
    dangling = make_sanctioning(None, fee_amount_cents=300)
    nsba = make_sanctioning("NSBA", fee_amount_cents=500)
    rates = billing.sanction_rates(make_show(sanctioning=[dangling, nsba]))
    assert rates[nsba.association_id] == 500


def test_sanction_rates_handles_a_null_collection():
    assert billing.sanction_rates(make_show(sanctioning=None)) == {}


def test_an_undesignated_class_carries_no_sanction_fee():
    """The whole point of migration 113. A show carrying NSBA sanctioning runs
    plenty of classes NSBA has nothing to do with, and the exhibitor entering
    one of those owes nothing on it."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    rates = billing.sanction_rates(make_show(sanctioning=[nsba]))
    assert billing.class_sanction_cents(make_class(), rates) == 0


def test_a_designated_class_carries_that_club_s_fee():
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    rates = billing.sanction_rates(make_show(sanctioning=[nsba]))
    cls = make_class(sanctioning=[make_class_sanction(nsba)])
    assert billing.class_sanction_cents(cls, rates) == 300


def test_a_dual_sanctioned_class_carries_both_fees():
    """Two clubs approving the same class is two sanction fees, not the larger
    of the two — each club collects its own."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    wsca = make_sanctioning("WSCA", fee_amount_cents=200)
    rates = billing.sanction_rates(make_show(sanctioning=[nsba, wsca]))
    cls = make_class(
        sanctioning=[make_class_sanction(nsba), make_class_sanction(wsca)]
    )
    assert billing.class_sanction_cents(cls, rates) == 500


def test_a_designation_for_a_club_the_show_dropped_charges_nothing():
    """Removing a club in Step 5 leaves its class designations behind. They
    must price at zero rather than at whatever the club used to charge."""
    dropped = make_sanctioning("WSCA", fee_amount_cents=200)
    cls = make_class(sanctioning=[make_class_sanction(dropped)])
    assert billing.class_sanction_cents(cls, rates={}) == 0


def test_sanction_fee_does_not_scale_with_the_entry_fee():
    """It is a flat per-class amount, not a percentage. A $100 class and a $25
    class designated for the same club owe the same."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    rates = billing.sanction_rates(make_show(sanctioning=[nsba]))
    for fee in (0, 2500, 10000):
        cls = make_class(entry_fee_cents=fee, sanctioning=[make_class_sanction(nsba)])
        assert billing.class_sanction_cents(cls, rates) == 300


# ── A club's fee has a unit (migration 133) ─────────────────────────────
#
# Per class was the only thing a club could charge until then. Every case below
# turns on the same two rules: the unit decides *what is multiplied*, and every
# unit counts only the classes that club approves.


def test_a_club_that_charges_per_horse_is_kept_out_of_the_per_class_rates():
    """The double-charge guard. A club billing per horse must not also put a
    rate on every class line — which is what `sanction_rates` feeds."""
    per_horse = make_sanctioning("WSCA", fee_amount_cents=4500, fee_unit="per_horse")
    per_class = make_sanctioning("NSBA", fee_amount_cents=300)
    rates = billing.sanction_rates(make_show(sanctioning=[per_horse, per_class]))
    assert rates == {per_class.association_id: 300}


def test_a_per_class_club_produces_no_exhibitor_level_line():
    """The other half of the same guard, from the other side."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    show = make_show(sanctioning=[nsba])
    entries = [make_entry(cls=make_class(sanctioning=[make_class_sanction(nsba)]))]

    lines, total = billing.sanction_charge_lines(show, entries)

    assert lines == []
    assert total == 0


def test_a_per_horse_club_charges_once_for_each_horse_in_its_own_classes():
    """The MNSPHC All Day fee, priced by the row rather than by hand. Two horses
    in the club's classes is two of them, however many classes each entered."""
    club = make_sanctioning("MNSPHC", fee_amount_cents=4500, fee_unit="per_horse")
    show = make_show(sanctioning=[club])
    cls_a = make_class(sanctioning=[make_class_sanction(club)])
    cls_b = make_class(sanctioning=[make_class_sanction(club)])
    dusty, scout = uuid4(), uuid4()
    entries = [
        make_entry(cls=cls_a, horse_id=dusty),
        make_entry(cls=cls_b, horse_id=dusty),
        make_entry(cls=cls_a, horse_id=scout),
    ]

    lines, total = billing.sanction_charge_lines(show, entries)

    assert total == 9000
    assert lines[0]["horse_count"] == 2
    assert lines[0]["quantity"] == 2
    assert lines[0]["code"] == "MNSPHC"


def test_a_per_horse_club_ignores_horses_it_never_saw():
    """A club sanctions a list of classes, not a schedule. A horse trailered in
    for one breed class the club has nothing to do with owes it nothing."""
    club = make_sanctioning("WSCA", fee_amount_cents=4500, fee_unit="per_horse")
    show = make_show(sanctioning=[club])
    entries = [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]), horse_id=uuid4()),
        make_entry(cls=make_class(), horse_id=uuid4()),
    ]

    _, total = billing.sanction_charge_lines(show, entries)

    assert total == 4500, "one horse in the club's classes, not two"


def test_a_per_exhibitor_club_charges_nobody_who_entered_none_of_its_classes():
    """`per_exhibitor` has no count of its own to fall to zero, which is what
    `has_relevant_entries` is for."""
    club = make_sanctioning("WSCA", fee_amount_cents=2000, fee_unit="per_exhibitor")
    show = make_show(sanctioning=[club])

    _, entered = billing.sanction_charge_lines(
        show,
        [make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))],
    )
    _, elsewhere = billing.sanction_charge_lines(show, [make_entry(cls=make_class())])

    assert entered == 2000, "once, however many of its classes they entered"
    assert elsewhere == 0


def test_a_per_judge_club_nobody_is_carded_with_multiplies_by_the_panel():
    """$45 x 4 judges x one horse = $180 — the arithmetic a secretary had been
    doing by hand into a flat amount. MNSPHC cards no judges; its classes are
    judged by whoever is on the panel, so the whole panel is the count."""
    club = make_sanctioning("MNSPHC", fee_amount_cents=4500, fee_unit="per_judge_per_horse")
    show = make_show(sanctioning=[club], judges=make_judges(4))
    entries = [make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))]

    lines, total = billing.sanction_charge_lines(show, entries)

    assert total == 18000
    assert lines[0]["judge_count"] == 4 and lines[0]["horse_count"] == 1
    assert lines[0]["judge_association_code"] is None


def test_a_per_judge_club_fee_counts_only_the_judges_carded_with_that_club():
    """The MNSPHC show: four APHA judges, two of them also carded WSCA. A WSCA
    fee per judge is two judges' worth, not four."""
    wsca = make_sanctioning("WSCA", fee_amount_cents=500, fee_unit="per_judge_per_horse")
    show = make_show(
        sanctioning=[wsca],
        judges=[
            make_show_judge(codes=("APHA", "WSCA")),
            make_show_judge(codes=("APHA",)),
            make_show_judge(codes=("APHA",)),
            make_show_judge(codes=("WSCA", "APHA")),
        ],
    )
    entries = [make_entry(cls=make_class(sanctioning=[make_class_sanction(wsca)]))]

    lines, total = billing.sanction_charge_lines(show, entries)

    assert total == 1000, "$5.00 x 2 WSCA judges x 1 horse"
    assert lines[0]["judge_count"] == 2
    assert lines[0]["judge_association_code"] == "WSCA"


def test_the_show_own_per_judge_charge_counts_the_judges_of_the_classs_association():
    """A WSCA-only judge brought in for the All Breed classes does not judge an
    APHA entry, so the show's own per-judge charge does not count them. In an All
    Breed class, which is an open one, everybody on the panel judges."""
    fee = make_fee(unit="per_judge_per_horse", amount_cents=400, code="office", label="Office")
    judges = [make_show_judge(codes=codes) for codes in (("APHA",), ("APHA", "WSCA"), ("WSCA",))]
    show = show_under(PAINT, fees=[fee], judges=judges)

    bill = billing.build_bill(show, [make_entry(cls=_class_of(PAINT))], [])

    assert bill["charge_total_cents"] == 800, "$4.00 x 2 APHA judges x 1 horse"
    assert bill["charge_lines"][0]["judge_association_code"] == "APHA"

    bill = billing.build_bill(show, [make_entry(cls=_class_of(None))], [])

    assert bill["charge_total_cents"] == 1200, "$4.00 x the 3 judges on the panel x 1 horse"
    assert bill["charge_lines"][0]["judge_association_code"] is None


def test_an_open_show_per_judge_charge_counts_the_whole_panel():
    """No breed body, so nobody to narrow the panel to."""
    fee = make_fee(unit="per_judge_per_horse", amount_cents=400, code="office", label="Office")
    show = make_show(
        fees=[fee],
        breed_association=None,
        judges=[make_show_judge(codes=("APHA",)), make_show_judge(codes=("WSCA",))],
    )

    bill = billing.build_bill(show, [make_entry()], [])

    assert bill["charge_total_cents"] == 800
    assert bill["charge_lines"][0]["judge_association_code"] is None


# ── A show under two breed associations (migration 256) ──────────────────────

PAINT, QUARTER = make_association("APHA"), make_association("AQHA")


def _two_breed_show(fee, *codes_of_each_judge):
    judges = [make_show_judge(codes=codes) for codes in codes_of_each_judge]
    return show_under(PAINT, QUARTER, fees=[fee], judges=judges)


def _class_of(association):
    """One of this association's classes, or an open one: whose a class is, its division is."""
    return make_class(division_association_id=association.id if association else None)


def _lines(show, entries):
    bill = billing.build_bill(show, entries, [])
    lines = [(l["judge_association_code"], l["judge_count"], l["quantity"]) for l in bill["charge_lines"]]
    assert bill["charge_total_cents"] == sum(l["line_total_cents"] for l in bill["charge_lines"])
    return lines


def test_a_per_judge_fee_counts_each_classs_own_associations_judges():
    """Two APHA judges and one AQHA one: an AQHA class is judged by one, and each
    line still says a number of judges times a number of entries."""
    fee = make_fee(unit="per_judge_per_entry", amount_cents=500, code="assessment", label="Assessment")
    show = _two_breed_show(fee, ("APHA",), ("APHA",), ("AQHA",))
    entries = [make_entry(cls=_class_of(PAINT)), make_entry(cls=_class_of(PAINT)), make_entry(cls=_class_of(QUARTER))]
    assert _lines(show, entries) == [("APHA", 2, 4), ("AQHA", 1, 1)]


def test_an_open_class_is_judged_by_the_whole_panel():
    """It is neither association's, so it has neither one's judges in particular; and so
    has a class whose association the show has since left."""
    fee = make_fee(unit="per_judge_per_entry", amount_cents=500, code="assessment", label="Assessment")
    show = _two_breed_show(fee, ("APHA",), ("APHA", "AQHA"), ("AQHA",), ("WSCA",))
    assert _lines(show, [make_entry(cls=_class_of(None))]) == [(None, 4, 4)]
    assert _lines(show, [make_entry(cls=_class_of(make_association("PtHA")))]) == [(None, 4, 4)]


def test_a_horse_shown_in_both_is_charged_once_for_all_the_judges_it_showed_to():
    fee = make_fee(unit="per_judge_per_horse", amount_cents=500, code="office", label="Office")
    show = _two_breed_show(fee, ("APHA",), ("APHA",), ("AQHA",))
    both, paint_only = uuid4(), uuid4()
    entries = [
        make_entry(cls=_class_of(PAINT), horse_id=both),
        make_entry(cls=_class_of(QUARTER), horse_id=both),
        make_entry(cls=_class_of(PAINT), horse_id=paint_only),
    ]
    assert _lines(show, entries) == [(None, 3, 3), ("APHA", 2, 2)]


def test_classes_with_as_many_judges_are_one_line_even_where_they_are_not_the_same_ones():
    """Under three, a horse shown to the first two's judges and one shown to the last
    two's are charged for two each: one line of two, never one of all three."""
    spotted = make_association("ApHC")
    fee = make_fee(unit="per_judge_per_horse", amount_cents=500, code="office", label="Office")
    judges = [make_show_judge(codes=(code,)) for code in ("APHA", "AQHA", "ApHC")]
    show = show_under(PAINT, QUARTER, spotted, fees=[fee], judges=judges)
    one, other = uuid4(), uuid4()
    entries = [
        make_entry(cls=_class_of(association), horse_id=horse)
        for horse, association in ((one, PAINT), (one, QUARTER), (other, QUARTER), (other, spotted))
    ]
    assert _lines(show, entries) == [(None, 2, 4)]


def test_each_classs_charge_says_which_of_the_fees_lines_it_is_on():
    fee = make_fee(unit="per_judge_per_entry", amount_cents=500, code="assessment", label="Assessment")
    show = _two_breed_show(fee, ("APHA",), ("APHA",), ("AQHA",))
    bill = billing.build_bill(show, [make_entry(cls=_class_of(PAINT)), make_entry(cls=_class_of(QUARTER))], [])
    charges = [charge for line in bill["class_lines"] for charge in line["charges"]]
    # As a screen is sent them: a field the response format lacks is dropped in silence.
    assert [BillClassChargeOut.model_validate(charge).model_dump() for charge in charges] == charges
    assert [(charge["judge_association_code"], charge["judge_count"], charge["cents"]) for charge in charges] == [
        ("APHA", 2, 1000),
        ("AQHA", 1, 500),
    ]


def test_a_fee_with_no_judge_in_it_is_one_line_there():
    fee = make_fee(unit="per_horse", amount_cents=500, code="drug", label="Drug fee")
    show = _two_breed_show(fee, ("APHA",), ("AQHA",))
    entries = [make_entry(cls=_class_of(PAINT)), make_entry(cls=_class_of(QUARTER))]
    (line,) = billing.build_bill(show, entries, [])["charge_lines"]
    assert (line["quantity"], line["line_total_cents"]) == (2, 1000)


def test_the_rollup_counts_an_exhibitor_once_for_a_fee_with_two_lines():
    fee = make_fee(unit="per_judge_per_entry", amount_cents=500, code="assessment", label="Assessment")
    show = _two_breed_show(fee, ("APHA",), ("APHA",), ("AQHA",))
    entries = [make_entry(cls=_class_of(PAINT)), make_entry(cls=_class_of(QUARTER))]
    totals = billing.summarize_accounts([billing.build_account(show, entries, [], [])])
    (charge,) = totals["charge_lines"]
    assert (charge["exhibitors"], charge["quantity"], charge["line_total_cents"]) == (1, 3, 1500)


# ── A fee that is one association's (migration 261) ──────────────────────────


def _fee_of(association, **over):
    fee = dict(unit="per_horse", amount_cents=500, code="breed", label=f"{association.code} fee")
    return make_fee(association_id=association.id, association_code=association.code, **{**fee, **over})


def _fees_charged(fees, entries):
    judges = [make_show_judge(codes=(code,)) for code in ("APHA", "APHA", "AQHA")]
    bill = billing.build_bill(show_under(PAINT, QUARTER, fees=fees, judges=judges), entries, [])
    # As a screen is sent it.
    lines = [BillChargeLineOut.model_validate(line) for line in bill["charge_lines"]]
    assert bill["charge_total_cents"] == sum(line.line_total_cents for line in lines)
    return [(line.label, line.whose, line.quantity) for line in lines]


def test_each_associations_fee_counts_the_horses_in_its_own_classes():
    """An AQHA fee and an APHA fee at a show for both, and an office fee for everybody."""
    paint, quarter, both, neither = uuid4(), uuid4(), uuid4(), uuid4()
    entries = [
        make_entry(cls=_class_of(PAINT), horse_id=paint),
        make_entry(cls=_class_of(QUARTER), horse_id=quarter),
        make_entry(cls=_class_of(PAINT), horse_id=both),
        make_entry(cls=_class_of(QUARTER), horse_id=both),
        make_entry(cls=_class_of(QUARTER), horse_id=both),
        make_entry(cls=_class_of(None), horse_id=neither),
    ]
    fees = [_fee_of(QUARTER), _fee_of(PAINT, amount_cents=800), make_fee(unit="per_horse", label="Office fee")]
    assert _fees_charged(fees, entries) == [("AQHA fee", "AQHA", 2), ("APHA fee", "APHA", 2), ("Office fee", None, 4)]


@pytest.mark.parametrize("unit", sorted(billing.AUTOMATIC_FEE_UNITS))
def test_somebody_in_none_of_its_classes_owes_an_associations_fee_nothing(unit):
    elsewhere = [make_entry(cls=_class_of(PAINT)), make_entry(cls=_class_of(None))]
    assert _fees_charged([_fee_of(QUARTER, unit=unit)], elsewhere) == []
    assert _fees_charged([_fee_of(QUARTER, unit=unit)], [*elsewhere, make_entry(cls=_class_of(QUARTER))]) != []


def test_an_associations_fee_for_each_judge_counts_its_own_judges():
    """A horse in both associations' classes showed to all three, and AQHA's fee is for one."""
    horse = uuid4()
    entries = [make_entry(cls=_class_of(PAINT), horse_id=horse), make_entry(cls=_class_of(QUARTER), horse_id=horse)]
    fees = [_fee_of(of, unit="per_judge_per_horse") for of in (QUARTER, PAINT)]
    assert _fees_charged(fees, entries) == [("AQHA fee", "AQHA", 1), ("APHA fee", "APHA", 2)]


def test_an_associations_fee_never_counts_a_class_a_club_approves():
    approved = _class_of(QUARTER)
    approved.sanctioning = [make_class_sanction(make_sanctioning(code="NSBA"))]
    assert _fees_charged([_fee_of(QUARTER)], [make_entry(cls=approved)]) == []


def test_a_fee_for_each_class_says_how_many_it_counted():
    """`entry_count` was missing from what a screen is sent, which printed "x undefined"."""
    bill = billing.build_bill(
        make_show(fees=[make_fee(unit="per_entry", amount_cents=500, label="Arena fee")]),
        [make_entry(cls=_class_of(None)), make_entry(cls=_class_of(None))],
        [],
    )
    assert [BillChargeLineOut.model_validate(line).entry_count for line in bill["charge_lines"]] == [2]


def test_a_club_with_a_unit_but_no_amount_bills_nothing():
    """Same rule the per-class rates have always followed: a club enrolled and
    never priced charges nobody, rather than putting $0.00 on every bill."""
    club = make_sanctioning("WSCA", fee_amount_cents=0, fee_unit="per_horse")
    show = make_show(sanctioning=[club])
    entries = [make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))]

    lines, total = billing.sanction_charge_lines(show, entries)

    assert (lines, total) == ([], 0)


def test_a_club_row_that_predates_the_unit_still_bills_per_class():
    """No `fee_unit` attribute at all — the shape every caller and stub written
    before migration 133 hands over."""
    from types import SimpleNamespace

    legacy = SimpleNamespace(
        association=SimpleNamespace(code="NSBA", name="NSBA"),
        association_id=uuid4(),
        fee_amount_cents=300,
    )
    show = make_show(sanctioning=[legacy])

    assert billing.sanction_rates(show) == {legacy.association_id: 300}
    assert billing.sanction_charge_lines(show, []) == ([], 0)


def test_the_bill_totals_both_kinds_of_sanction_money_and_foots():
    """A dual-sanctioned show: one club per class, one per horse. The class
    lines carry the first, `sanction_lines` the second, and
    `sanction_total_cents` is both — which is the figure every screen prints."""
    per_class = make_sanctioning("NSBA", fee_amount_cents=300)
    per_horse = make_sanctioning("WSCA", fee_amount_cents=4500, fee_unit="per_horse")
    show = make_show(sanctioning=[per_class, per_horse])
    cls = make_class(
        entry_fee_cents=2500,
        sanctioning=[make_class_sanction(per_class), make_class_sanction(per_horse)],
    )
    entries = [make_entry(cls=cls)]

    bill = billing.build_bill(show, entries, [])

    assert bill["class_sanction_total_cents"] == 300
    assert [line["line_total_cents"] for line in bill["sanction_lines"]] == [4500]
    assert bill["sanction_total_cents"] == 4800
    assert bill["total_cents"] == 2500 + 4800



# ── The office charge is an ordinary fee row (migration 132) ──────────────────
#
# It was `shows.office_charge_cents` + `office_charge_basis` until then, with
# its own function in this module and its own line in every bill. The two bases
# map onto units `charge_lines` already billed: `per_back_number` is
# `per_exhibitor`, `per_horse` is `per_horse`. These cases are the old
# office-charge tests, restated against the fee row that replaced it.


def _office_fee(cents: int, unit: str = "per_exhibitor"):
    return make_fee(code="office_charge", label="Office charge", unit=unit, amount_cents=cents)


def test_office_charge_per_exhibitor_is_charged_once():
    """One back number, one charge, however many horses they brought."""
    show = make_show(fees=[_office_fee(1500)])
    entries = [make_entry(), make_entry(), make_entry(), make_entry()]
    assert billing.build_bill(show, entries, [])["charge_total_cents"] == 1500


def test_office_charge_per_horse_multiplies():
    show = make_show(fees=[_office_fee(1500, "per_horse")])
    entries = [make_entry() for _ in range(3)]
    assert billing.build_bill(show, entries, [])["charge_total_cents"] == 4500


def test_office_charge_is_zero_without_entries():
    """Signing up for a show you never entered a class at does not owe the
    office charge."""
    show = make_show(fees=[_office_fee(1500)])
    assert billing.build_bill(show, [], [])["charge_total_cents"] == 0


def test_office_charge_is_zero_when_the_show_sets_none():
    show = make_show(fees=[_office_fee(0, "per_horse")])
    assert billing.build_bill(show, [make_entry()], [])["charge_total_cents"] == 0


# ── build_bill ────────────────────────────────────────────────────────────────


def test_bill_totals_its_four_components():
    show = make_show(fees=[_office_fee(1000)])
    entries = [
        make_entry(cls=make_class(entry_fee_cents=2500)),
        make_entry(cls=make_class(entry_fee_cents=3000)),
    ]
    reservations = [make_reservation(fee=make_fee(amount_cents=5000), quantity=2)]

    bill = billing.build_bill(show, entries, reservations)

    assert bill["class_fee_total_cents"] == 5500
    assert bill["sanction_total_cents"] == 0
    assert bill["charge_total_cents"] == 1000
    assert bill["reservation_total_cents"] == 10000
    assert bill["total_cents"] == 16500
    assert bill["total_cents"] == (
        bill["class_fee_total_cents"]
        + bill["sanction_total_cents"]
        + bill["charge_total_cents"]
        + bill["reservation_total_cents"]
    )


def test_bill_counts_distinct_horses_for_a_per_horse_office_charge():
    """Two classes on the same horse is one horse. Counting entries instead
    would overcharge every exhibitor who enters more than one class."""
    show = make_show(fees=[_office_fee(1000, "per_horse")])
    shared_horse = uuid4()
    entries = [
        make_entry(horse_id=shared_horse),
        make_entry(horse_id=shared_horse),
        make_entry(),
    ]

    bill = billing.build_bill(show, entries, [])

    assert bill["charge_total_cents"] == 2000, "two distinct horses, not three entries"


def test_bill_charges_sanction_per_entry():
    """Money is per entry, not per class — an exhibitor showing two horses in
    the same pattern class owes two sanction fees."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=600)
    show = make_show(sanctioning=[nsba])
    cls = make_class(entry_fee_cents=10000, sanctioning=[make_class_sanction(nsba)])
    entries = [make_entry(cls=cls) for _ in range(2)]

    bill = billing.build_bill(show, entries, [])

    assert bill["sanction_total_cents"] == 1200
    assert all(line["sanction_cents"] == 600 for line in bill["class_lines"])


def test_bill_charges_sanction_only_on_the_designated_classes():
    """The regression migration 113 exists to prevent: an NSBA show billing a
    sanction fee on every class an exhibitor entered."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    show = make_show(sanctioning=[nsba])
    entries = [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(nsba)])),
        make_entry(cls=make_class()),
        make_entry(cls=make_class()),
    ]

    bill = billing.build_bill(show, entries, [])

    assert bill["sanction_total_cents"] == 300, "one designated class, not three"
    assert [line["sanction_cents"] for line in bill["class_lines"]] == [300, 0, 0]


def test_bill_skips_an_entry_whose_class_is_gone():
    """A class deleted out from under an entry must not take the whole bill
    down with it."""
    show = make_show()
    entries = [make_entry(cls=make_class(entry_fee_cents=2500)), make_entry(cls=None)]

    bill = billing.build_bill(show, entries, [])

    assert len(bill["class_lines"]) == 1
    assert bill["class_fee_total_cents"] == 2500


def test_bill_skips_reservations_with_no_quantity():
    show = make_show()
    reservations = [
        make_reservation(fee=make_fee(amount_cents=5000), quantity=0),
        make_reservation(fee=make_fee(amount_cents=5000), quantity=-1),
        make_reservation(fee=make_fee(amount_cents=5000), quantity=1),
    ]

    bill = billing.build_bill(show, [], reservations)

    assert len(bill["reservation_lines"]) == 1
    assert bill["reservation_total_cents"] == 5000


def test_bill_reservation_line_reports_the_early_rate_and_what_it_saved():
    fee = make_fee(amount_cents=5000, early_amount_cents=4000, early_deadline=date(2026, 5, 1))
    show = make_show()

    early = billing.build_bill(
        show, [], [make_reservation(fee=fee, quantity=2, reserved_at=date(2026, 4, 1))]
    )["reservation_lines"][0]
    assert early["amount_cents"] == 4000
    assert early["standard_amount_cents"] == 5000
    assert early["is_early_rate"] is True
    assert early["line_total_cents"] == 8000

    late = billing.build_bill(
        show, [], [make_reservation(fee=fee, quantity=2, reserved_at=date(2026, 6, 1))]
    )["reservation_lines"][0]
    assert late["amount_cents"] == 5000
    assert late["is_early_rate"] is False
    assert late["line_total_cents"] == 10000


def test_an_empty_bill_is_zero_rather_than_an_error():
    bill = billing.build_bill(make_show(fees=[_office_fee(1000)]), [], [])
    assert bill["total_cents"] == 0
    assert bill["class_lines"] == []
    assert bill["reservation_lines"] == []


# ── Payments: a refund is a negative row ──────────────────────────────────────


def test_payment_totals_keep_money_in_and_money_back_apart():
    """A day that took $600 and refunded $100 is not the same day as one that
    took $500, and the drawer has to be able to say so."""
    totals = billing.payment_totals_cents([make_payment(60000), make_payment(-10000)])

    assert totals["collected_cents"] == 60000
    assert totals["refunded_cents"] == 10000
    assert totals["net_paid_cents"] == 50000


def test_payment_totals_of_nothing_are_zero():
    assert billing.payment_totals_cents([]) == {
        "collected_cents": 0,
        "refunded_cents": 0,
        "net_paid_cents": 0,
    }


# ── One exhibitor's account ───────────────────────────────────────────────────


def test_account_balance_is_billed_minus_paid():
    show = make_show()
    entries = [make_entry(cls=make_class(entry_fee_cents=2500))]

    account = billing.build_account(show, entries, [], [make_payment(1000)])

    assert account["bill"]["total_cents"] == 2500
    assert account["net_paid_cents"] == 1000
    assert account["balance_cents"] == 1500


def test_overpaying_leaves_a_negative_balance():
    show = make_show()
    entries = [make_entry(cls=make_class(entry_fee_cents=2500))]

    account = billing.build_account(show, entries, [], [make_payment(4000)])

    assert account["balance_cents"] == -1500


def _account(billed: int, paid: int) -> dict:
    """An account billed exactly `billed` and paid exactly `paid`."""
    show = make_show()
    entries = [make_entry(cls=make_class(entry_fee_cents=billed))] if billed else []
    payments = [make_payment(paid)] if paid else []
    return billing.build_account(show, entries, [], payments)


# ── The show-wide rollup ──────────────────────────────────────────────────────


def test_outstanding_and_credit_are_never_netted():
    """The one to get right. One exhibitor paying twice must not reduce what
    the show is owed by everybody else — the office needs "still to collect",
    not a figure quietly offset by an overpayment.
    """
    accounts = [_account(billed=10000, paid=0), _account(billed=2000, paid=6000)]

    totals = billing.summarize_accounts(accounts)

    assert totals["outstanding_cents"] == 10000, "arrears are not reduced by someone else's credit"
    assert totals["credit_cents"] == 4000
    assert totals["net_balance_cents"] == 6000, "the netted figure is kept, just kept separately"


def test_rollup_counts_unpaid_apart_from_merely_outstanding():
    """`accounts_unpaid` is "has not paid a penny"; `accounts_outstanding` is
    "still owes something". A part payment is the second but not the first."""
    accounts = [_account(billed=10000, paid=0), _account(billed=10000, paid=4000)]

    totals = billing.summarize_accounts(accounts)

    assert totals["accounts_outstanding"] == 2
    assert totals["accounts_unpaid"] == 1


def test_a_settled_account_counts_as_paid_in_full():
    totals = billing.summarize_accounts([_account(billed=5000, paid=5000)])

    assert totals["accounts_outstanding"] == 0
    assert totals["accounts_paid_in_full"] == 1
    assert totals["outstanding_cents"] == 0
    assert totals["credit_cents"] == 0


def test_rollup_sums_each_billed_category():
    nsba = make_sanctioning("NSBA", fee_amount_cents=600)
    show = make_show(fees=[_office_fee(1000)], sanctioning=[nsba])
    # Deliberately not a club-sanctioned class: every automatic charge counts
    # only the breed association's own classes (migration 131), so putting the
    # office fee's only entry in an NSBA class would zero it out and this test
    # would be asserting the wrong thing about the rollup.
    entries = [make_entry(cls=make_class(entry_fee_cents=10000, sanctioning=[]))]
    reservations = [make_reservation(fee=make_fee(amount_cents=5000), quantity=1)]
    account = billing.build_account(show, entries, reservations, [])

    totals = billing.summarize_accounts([account, account])

    assert totals["accounts"] == 2
    assert totals["class_fee_total_cents"] == 20000
    assert totals["sanction_total_cents"] == 0
    assert totals["charge_total_cents"] == 2000
    assert totals["reservation_total_cents"] == 10000
    assert totals["billed_cents"] == 32000


def test_rollup_groups_reservations_by_fee_across_exhibitors():
    """How many stalls the show actually sold. Keyed by fee id so a show's own
    custom fee is included with no change to this code."""
    stall = make_fee(code="STALL", label="Stall", amount_cents=5000)
    shavings = make_fee(code="SHAV", label="Shavings", unit="per_bag", amount_cents=900)
    show = make_show()

    accounts = [
        billing.build_account(show, [], [make_reservation(fee=stall, quantity=2)], []),
        billing.build_account(
            show, [], [make_reservation(fee=stall, quantity=1), make_reservation(fee=shavings, quantity=3)], []
        ),
    ]

    lines = {line["code"]: line for line in billing.summarize_accounts(accounts)["fee_lines"]}

    assert lines["STALL"]["quantity"] == 3
    assert lines["STALL"]["line_total_cents"] == 15000
    assert lines["SHAV"]["quantity"] == 3
    assert lines["SHAV"]["line_total_cents"] == 2700


def test_rollup_counts_how_many_units_went_at_the_early_rate():
    fee = make_fee(amount_cents=5000, early_amount_cents=4000, early_deadline=date(2026, 5, 1))
    show = make_show()
    accounts = [
        billing.build_account(
            show, [], [make_reservation(fee=fee, quantity=2, reserved_at=date(2026, 4, 1))], []
        ),
        billing.build_account(
            show, [], [make_reservation(fee=fee, quantity=1, reserved_at=date(2026, 6, 1))], []
        ),
    ]

    line = billing.summarize_accounts(accounts)["fee_lines"][0]

    assert line["quantity"] == 3
    assert line["early_rate_quantity"] == 2
    assert line["line_total_cents"] == 13000  # 2 × $40 + 1 × $50


def test_rollup_of_no_accounts_is_all_zeroes():
    totals = billing.summarize_accounts([])
    assert totals["accounts"] == 0
    assert totals["billed_cents"] == 0
    assert totals["outstanding_cents"] == 0
    assert totals["net_balance_cents"] == 0
    assert totals["fee_lines"] == []


# ── Side pot money, kept apart from the bill ──────────────────────────────────


def test_side_pot_pool_is_the_payback_percentage_of_the_buy_ins():
    pot = make_side_pot(entry_fee_cents=2000, payback_percent=80)

    money = billing.side_pot_money(pot, paid_entry_count=10, payouts=[])

    assert money["buy_ins_cents"] == 20000
    assert money["payout_pool_cents"] == 16000
    assert money["retained_cents"] == 4000


def test_side_pot_pool_floors_rather_than_rounding_up():
    """Integer division: the pot never pays out a cent it did not take."""
    pot = make_side_pot(entry_fee_cents=2500, payback_percent=70)

    money = billing.side_pot_money(pot, paid_entry_count=3, payouts=[])

    assert money["buy_ins_cents"] == 7500
    assert money["payout_pool_cents"] == 5250
    assert money["retained_cents"] == 2250


def test_side_pot_reports_what_has_actually_been_paid_out():
    pot = make_side_pot(entry_fee_cents=2000, payback_percent=100)

    money = billing.side_pot_money(pot, 5, [make_payout(6000), make_payout(4000)])

    assert money["paid_out_cents"] == 10000
    assert money["retained_cents"] == 0


def test_an_empty_side_pot_pays_out_nothing():
    money = billing.side_pot_money(make_side_pot(), paid_entry_count=0, payouts=[])
    assert money == {
        "buy_ins_cents": 0,
        "added_money_cents": 0,
        "payout_pool_cents": 0,
        "paid_out_cents": 0,
        "retained_cents": 0,
    }


# ── The show's own automatic charges (migration 112) ──────────────────────────


def _charged(fee, entries, judges=0):
    """Bill one exhibitor at a show carrying exactly this one automatic fee."""
    return billing.build_bill(
        make_show(fees=[fee], judges=make_judges(judges)), entries, []
    )


def test_a_per_exhibitor_charge_is_charged_once_however_many_horses():
    fee = make_fee(code="gate", label="Gate fee", unit="per_exhibitor", amount_cents=1500)
    bill = _charged(fee, [make_entry(), make_entry()])
    assert bill["charge_total_cents"] == 1500
    assert bill["charge_lines"][0]["quantity"] == 1


def test_a_per_horse_charge_counts_distinct_horses():
    """Two entries on one horse is one horse, the same rule the per-horse office
    charge follows — a drug fee is levied on the animal, not on the paperwork."""
    horse = uuid4()
    fee = make_fee(code="drug", label="Drug fee", unit="per_horse", amount_cents=800)
    bill = _charged(fee, [make_entry(horse_id=horse), make_entry(horse_id=horse), make_entry()])
    assert bill["charge_total_cents"] == 1600
    assert bill["charge_lines"][0]["quantity"] == 2


def test_a_per_judge_per_horse_charge_multiplies_both():
    fee = make_fee(code="judge", label="Judge fee", unit="per_judge_per_horse", amount_cents=500)
    bill = _charged(fee, [make_entry(), make_entry()], judges=3)
    assert bill["charge_total_cents"] == 3000
    line = bill["charge_lines"][0]
    assert (line["judge_count"], line["horse_count"], line["quantity"]) == (3, 2, 6)


def test_a_per_judge_per_exhibitor_charge_ignores_the_horse_count():
    """The half of "per judge" that the split exists to keep apart.

    Same fee, same panel, same two horses as the test above — and a fifth of
    the money. Which of the two a show means is not recoverable from the amount,
    which is why the unit says it.
    """
    fee = make_fee(code="judge", unit="per_judge_per_exhibitor", amount_cents=500)
    bill = _charged(fee, [make_entry(), make_entry()], judges=3)
    assert bill["charge_total_cents"] == 1500


def test_an_automatic_charge_needs_entries():
    """Signing up is not entering. Somebody holding a stall and no classes has
    not incurred the show's per-horse costs — the rule the office charge
    always applied."""
    fee = make_fee(code="gate", unit="per_exhibitor", amount_cents=1500)
    assert _charged(fee, [])["charge_total_cents"] == 0


def test_a_free_charge_produces_no_line():
    """`POST /shows/{id}/fees/seed` writes its templates at $0 for the secretary
    to fill in. A column of $0.00 rows teaches people to skim the bill."""
    fee = make_fee(code="drug", unit="per_horse", amount_cents=0)
    assert _charged(fee, [make_entry()])["charge_lines"] == []


def test_a_per_judge_charge_is_nothing_without_a_panel():
    """No judges assigned yet is zero judges, not one. Guessing at a panel size
    would bill a number the show never agreed to."""
    fee = make_fee(code="judge", unit="per_judge_per_horse", amount_cents=500)
    assert _charged(fee, [make_entry()], judges=0)["charge_lines"] == []


@pytest.mark.parametrize("unit", ["flat", "per_class_per_horse", "percent_of_entry"])
def test_price_list_units_bill_nobody(unit):
    """`flat` because the app cannot derive who left the stall dirty;
    `percent_of_entry` because nothing prices it; `per_class_per_horse` because
    it is no longer offered and a row still carrying it is price-list text."""
    fee = make_fee(code="x", unit=unit, amount_cents=2500)
    assert _charged(fee, [make_entry()])["charge_total_cents"] == 0


def test_a_reservable_fee_is_never_charged_automatically():
    """A stall the exhibitor did not book is not a stall they owe for."""
    fee = make_fee(code="stall", unit="per_stall", amount_cents=5000)
    assert _charged(fee, [make_entry()])["charge_total_cents"] == 0


def test_charges_are_added_to_the_bill_total():
    show = make_show(
        fees=[
            _office_fee(1000),
            make_fee(code="gate", unit="per_exhibitor", amount_cents=1500),
            make_fee(code="drug", unit="per_horse", amount_cents=800),
        ],
        judges=make_judges(2),
    )
    bill = billing.build_bill(show, [make_entry(cls=make_class(entry_fee_cents=2500))], [])
    # 1000 office + 1500 gate + 800 drug, on top of the 2500 class fee
    assert bill["charge_total_cents"] == 3300
    assert bill["total_cents"] == 5800


def test_the_rollup_keeps_charges_apart_from_reservations():
    """Both are `show_fees` rows and they are summarised separately.

    The Stalls, Shavings & Camping report foots `fee_lines` against
    `reservation_total_cents`; a drug fee nobody booked appearing there would
    leave that sheet's rows disagreeing with its own total.
    """
    fee = make_fee(code="drug", label="Drug fee", unit="per_horse", amount_cents=800)
    show = make_show(fees=[fee])
    accounts = [
        billing.build_account(show, [make_entry()], [], []),
        billing.build_account(show, [make_entry(), make_entry()], [], []),
    ]
    totals = billing.summarize_accounts(accounts)
    assert totals["fee_lines"] == []
    assert totals["charge_total_cents"] == 2400
    (charge,) = totals["charge_lines"]
    assert (charge["quantity"], charge["exhibitors"], charge["line_total_cents"]) == (3, 2, 2400)


def test_automatic_fees_are_the_other_half_of_reservable_fees():
    fees = [
        make_fee(code="A", unit="per_horse"),
        make_fee(code="B", unit="per_stall"),
        make_fee(code="C", unit="flat"),
        make_fee(code="D", unit="per_judge_per_exhibitor"),
    ]
    assert [f.code for f in billing.automatic_fees(fees)] == ["A", "D"]
    assert [f.code for f in billing.reservable_fees(fees)] == ["B"]


# ── Fee helpers ───────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "unit", ["per_stall", "per_bag", "per_night", "per_day", "per_show"]
)
def test_reservable_units_are_offered(unit):
    assert billing.reservable_fees([make_fee(unit=unit)])


@pytest.mark.parametrize("unit", ["per_night", "per_day", "per_show"])
def test_a_reservation_is_priced_the_same_whatever_the_unit_calls_it(unit):
    """The unit names what the quantity counts; it never enters the arithmetic.

    Camping is one line item priced by the night, by the day or by the show
    (migrations 108, 111), and all three go through this same rate x quantity.
    That is exactly why `PATCH /shows/{id}/fees/{fee_id}` refuses to change the
    unit on a fee somebody has already reserved: nothing downstream would
    notice that "3 nights" had become "3 days" or "3 spots", and the bill would
    just quietly say something else.
    """
    fee = make_fee(code="camping", unit=unit, amount_cents=6000)
    bill = billing.build_bill(
        make_show(), [], [make_reservation(fee=fee, quantity=3)]
    )
    assert bill["reservation_total_cents"] == 18000
    assert bill["reservation_lines"][0]["unit"] == unit


@pytest.mark.parametrize(
    "unit", ["per_entry", "flat", "per_horse", "per_judge_per_horse"]
)
def test_non_reservable_units_are_not_offered(unit):
    """A class entry fee is never reserved a quantity of — it is charged per
    entry, so an early rate would have nothing to apply to. Nor is a charge the
    show applies to everybody: `per_horse` and `per_judge_per_horse` bill
    automatically, which is the opposite of something you book."""
    assert billing.reservable_fees([make_fee(unit=unit)]) == []


def test_reservable_fees_keep_the_secretary_s_order():
    fees = [make_fee(code="A", unit="per_stall"), make_fee(code="X", unit="flat"), make_fee(code="B", unit="per_bag")]
    assert [f.code for f in billing.reservable_fees(fees)] == ["A", "B"]


def test_find_fee_returns_the_match_or_none():
    wanted, other = make_fee(), make_fee()
    assert billing.find_fee([other, wanted], wanted.id) is wanted
    assert billing.find_fee([other], wanted.id) is None
    assert billing.find_fee([], wanted.id) is None


# ── SC-125.B: the assessment collected per entry, per judge ──────────────────


def test_a_per_judge_per_entry_charge_counts_class_entries_not_horses():
    """APHA SC-125.B — "a fee per entry per show (Judge)", which show management
    collects and forwards for the results to be processed.

    The distinction that made this a new unit: one horse in three classes is one
    horse and three entries. `per_judge_per_horse` charges that exhibitor a third
    of what they owe, and nothing downstream could recover the difference.
    """
    horse = uuid4()
    fee = make_fee(
        code="assessment", label="APHA assessment", unit="per_judge_per_entry", amount_cents=300
    )
    entries = [make_entry(horse_id=horse) for _ in range(3)]
    bill = _charged(fee, entries, judges=2)

    assert bill["charge_total_cents"] == 1800  # 3 entries x 2 judges x $3.00
    line = bill["charge_lines"][0]
    assert (line["judge_count"], line["entry_count"], line["quantity"]) == (2, 3, 6)


def test_per_judge_per_entry_and_per_judge_per_horse_diverge_on_the_same_bill():
    """The same fee, panel and horse, priced by the two units. If they could not
    disagree there would be no reason for the second unit to exist."""
    horse = uuid4()
    entries = [make_entry(horse_id=horse) for _ in range(4)]

    per_entry = make_fee(code="a", unit="per_judge_per_entry", amount_cents=300)
    per_horse = make_fee(code="b", unit="per_judge_per_horse", amount_cents=300)

    assert _charged(per_entry, entries, judges=2)["charge_total_cents"] == 2400
    assert _charged(per_horse, entries, judges=2)["charge_total_cents"] == 600


def test_a_per_class_charge_is_put_against_the_class_lines_it_counted():
    """Reported from the desk: a $5 per-judge, per-class assessment billed $5, and
    the Classes section read $0 beside a $0 class, because a class line carried
    only the class's own entry fee. The money is attributed on the line now,
    without changing what the bill totals."""
    free = make_class(class_number=7, class_name="Walk Trot", entry_fee_cents=0)
    priced = make_class(class_number=8, class_name="Showmanship", entry_fee_cents=1000)
    entries = [make_entry(cls=free), make_entry(cls=priced)]
    fee = make_fee(code="assessment", label="APHA Fee", unit="per_judge_per_entry", amount_cents=500)

    bill = _charged(fee, entries, judges=1)

    by_class = {line["class_number"]: line for line in bill["class_lines"]}
    assert by_class[7]["charge_cents"] == 500
    assert by_class[8]["charge_cents"] == 500
    [charge] = by_class[7]["charges"]
    assert (charge["show_fee_id"], charge["label"], charge["cents"]) == (fee.id, "APHA Fee", 500)
    assert bill["class_charge_total_cents"] == bill["charge_total_cents"] == 1000
    assert bill["total_cents"] == 1000 + 1000, "attributed, not charged a second time"
    assert bill["charge_lines"][0]["per_class"] is True
    assert "entry_ids" not in bill["charge_lines"][0], "working data, not part of the bill"


def test_a_per_class_charge_lands_only_where_it_was_counted():
    """Same scoping as the charge itself: a class the fee does not name, and a
    class a club sanctions outright, carry none of it."""
    wsca = make_sanctioning("WSCA", fee_amount_cents=0)
    youth = make_class(class_number=1, class_name="Youth Showmanship")
    amateur = make_class(class_number=2, class_name="Amateur Showmanship")
    all_breed = make_class(class_number=3, class_name="All Breed Showmanship",
                           sanctioning=[make_class_sanction(wsca)])
    entries = [make_entry(cls=youth), make_entry(cls=amateur), make_entry(cls=all_breed)]
    fee = make_fee(
        code="youth", label="Youth assessment", unit="per_judge_per_entry", amount_cents=300,
        scoped_classes=make_fee_scope([youth.id, all_breed.id]),
    )

    bill = billing.build_bill(make_show(fees=[fee], judges=make_judges(2)), entries, [])

    charged = {line["class_number"]: line["charge_cents"] for line in bill["class_lines"]}
    assert charged == {1: 600, 2: 0, 3: 0}
    assert bill["class_charge_total_cents"] == bill["charge_total_cents"] == 600


def test_the_class_picker_quotes_what_the_bill_then_charges():
    """The picker said "No entry fee" over a $0 class that a $5 per-judge,
    per-class fee then billed. `per_class_charges` quotes a class before it is
    entered by the same rule `build_bill` attributes to it afterwards, so for
    every class the quote and the bill's class line agree -- including the
    classes the fee does not reach (scoped out, club-sanctioned)."""
    wsca = make_sanctioning("WSCA", fee_amount_cents=0)
    youth = make_class(class_number=1, class_name="Youth Showmanship")
    amateur = make_class(class_number=2, class_name="Amateur Showmanship")
    all_breed = make_class(class_number=3, class_name="All Breed Showmanship",
                           sanctioning=[make_class_sanction(wsca)])
    assessment = make_fee(
        code="youth", label="Youth assessment", unit="per_judge_per_entry", amount_cents=300,
        scoped_classes=make_fee_scope([youth.id, all_breed.id]),
    )
    flat_rate = make_fee(code="class", label="Class fee", unit="per_entry", amount_cents=500)
    drug = make_fee(code="drug", label="Drug fee", unit="per_horse", amount_cents=800)
    fees = [assessment, flat_rate, drug]
    classes = [youth, amateur, all_breed]

    bill = billing.build_bill(
        make_show(fees=fees, judges=make_judges(2)), [make_entry(cls=c) for c in classes], []
    )
    billed = {line["class_number"]: line["charge_cents"] for line in bill["class_lines"]}
    quoted = {
        c.class_number: sum(q["cents"] for q in billing.per_class_charges(fees, c, 2))
        for c in classes
    }

    assert quoted == billed == {1: 600 + 500, 2: 500, 3: 0}
    # A per-horse fee belongs to no class, so it is never quoted against one.
    assert all(
        q["label"] != "Drug fee" for c in classes for q in billing.per_class_charges(fees, c, 2)
    )


def test_a_charge_about_the_horse_is_not_put_against_a_class():
    """A per-horse fee belongs to no class in particular; splitting it across
    whichever classes the horse happened to enter would be arithmetic the show
    never set."""
    horse = uuid4()
    entries = [make_entry(horse_id=horse), make_entry(horse_id=horse)]
    fee = make_fee(code="drug", label="Drug fee", unit="per_horse", amount_cents=800)

    bill = _charged(fee, entries)

    assert [line["charge_cents"] for line in bill["class_lines"]] == [0, 0]
    assert bill["class_charge_total_cents"] == 0
    assert bill["charge_total_cents"] == 800
    assert bill["charge_lines"][0]["per_class"] is False


def test_a_per_class_fee_charges_once_per_class_entered():
    """Reported from setup: "$5 per class", ticked against the class, and the
    desk read $0 — `per_entry` billed nobody. It bills now, with no judges
    needed, and two horses in one class are two entries and two charges; that
    is why "per class, per horse" was withdrawn."""
    showmanship = make_class(class_number=1, class_name="19 & Over Showmanship", entry_fee_cents=0)
    entries = [make_entry(cls=showmanship), make_entry(cls=showmanship)]
    fee = make_fee(code="class_fee", label="Class fee", unit="per_entry", amount_cents=500)

    bill = _charged(fee, entries, judges=0)

    assert bill["charge_total_cents"] == 1000
    assert bill["charge_lines"][0]["quantity"] == 2
    assert [line["charge_cents"] for line in bill["class_lines"]] == [500, 500]
    assert bill["total_cents"] == 1000


def test_a_per_class_fee_charges_only_its_ticked_classes():
    youth, _, entries = _youth_and_open()
    fee = make_fee(
        code="youth_rate", label="Youth class", unit="per_entry", amount_cents=2800,
        scoped_classes=make_fee_scope([youth.id]),
    )
    bill = billing.build_bill(make_show(fees=[fee]), entries, [])
    charged = {line["class_number"]: line["charge_cents"] for line in bill["class_lines"]}
    assert charged == {56: 2800, 1: 0}


@pytest.mark.parametrize("unit", ["per_entry", "per_judge_per_entry"])
def test_a_per_class_fee_never_reaches_a_futurity_class(unit):
    """The futurity prices its own classes by category, and the fees step does
    not offer a futurity class to tick — so "every class" leaves it out too."""
    futurity = make_class(class_number=26, class_name="Yearling Halter (Futurity Class)",
                          is_futurity_class=True)
    open_class = make_class(class_number=27, class_name="Open Halter")
    entries = [make_entry(cls=futurity), make_entry(cls=open_class)]
    fee = make_fee(code="c", label="Class fee", unit=unit, amount_cents=500)

    bill = billing.build_bill(make_show(fees=[fee], judges=make_judges(1)), entries, [])

    charged = {line["class_number"]: line["charge_cents"] for line in bill["class_lines"]}
    assert charged == {26: 0, 27: 500}
    assert bill["charge_total_cents"] == 500


def test_a_per_horse_fee_still_counts_a_futurity_horse():
    """The futurity exclusion is about pricing a class. An office fee per horse
    is about the horse, and a horse shown only in futurity classes still owes it."""
    futurity = make_class(class_number=26, is_futurity_class=True)
    fee = make_fee(code="office", unit="per_horse", amount_cents=500)
    assert _charged(fee, [make_entry(cls=futurity)])["charge_total_cents"] == 500


def test_a_club_per_class_sanction_fee_is_still_billed_once():
    """`per_entry` billing for a show fee must not reopen the club double-charge:
    a club's per-class rate rides on the class line and nowhere else."""
    nsba = make_sanctioning("NSBA", fee_amount_cents=300)
    cls = make_class(sanctioning=[make_class_sanction(nsba)], entry_fee_cents=0)
    bill = billing.build_bill(make_show(sanctioning=[nsba]), [make_entry(cls=cls)], [])
    assert bill["sanction_total_cents"] == 300
    assert bill["sanction_lines"] == []
    assert bill["total_cents"] == 300


def test_a_per_judge_per_entry_charge_is_nothing_without_a_panel():
    """Same rule as the other per-judge units: no judges assigned is zero, not
    one. Guessing at a panel would bill a number the show never agreed to."""
    fee = make_fee(code="assessment", unit="per_judge_per_entry", amount_cents=300)
    assert _charged(fee, [make_entry()], judges=0)["charge_lines"] == []


def test_per_judge_per_entry_is_in_the_automatic_family():
    """Nobody books it and there is nothing to tick, so it bills off the
    exhibitor's entries."""
    assert "per_judge_per_entry" in billing.AUTOMATIC_FEE_UNITS


def test_charge_multiplier_defaults_the_entry_count_to_nothing():
    """A caller written before this unit existed passes three arguments. Billing
    that unit at zero under-charges a fee nobody has created yet, which is
    recoverable; multiplying by a stale horse count would over-charge every
    exhibitor at the show, which is not."""
    assert billing.charge_multiplier("per_judge_per_entry", 5, 3) == 0
    assert billing.charge_multiplier("per_judge_per_entry", 5, 3, 4) == 12


# ── The assessment is the breed body's own, not every club's ─────────────────
#
# A dual-sanctioned show's "All Breed" classes — WSCA, MNSPHC and the like —
# are not reported to the breed association at all: they carry their own
# entry fee already and run under a club's rules. APHA's per-judge-per-entry
# assessment (SC-125.B) is forwarded to APHA, so a class APHA never sees a
# result from owes it nothing.


def test_a_club_sanctioned_class_is_recognised_by_its_sanctioning_row():
    club = make_sanctioning("WSCA")
    breed_class = make_class()
    club_class = make_class(sanctioning=[make_class_sanction(club)])

    assert billing.is_club_sanctioned_class(breed_class) is False
    assert billing.is_club_sanctioned_class(club_class) is True


def test_breed_association_entry_count_excludes_club_classes():
    club = make_sanctioning("MNSPHC")
    breed_entries = [make_entry() for _ in range(3)]
    club_entries = [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))
        for _ in range(2)
    ]

    assert billing.breed_association_entry_count(breed_entries + club_entries) == 3


def test_the_assessment_fee_is_not_charged_against_club_only_classes():
    """The bug this exists for: an exhibitor showing only in WSCA/MNSPHC's All
    Breed classes, with no APHA class entered at all, owed the APHA assessment
    anyway because `charge_lines` counted every entry at the show."""
    club = make_sanctioning("WSCA")
    fee = make_fee(code="assessment", unit="per_judge_per_entry", amount_cents=300)
    entries = [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))
        for _ in range(4)
    ]

    bill = _charged(fee, entries, judges=2)

    assert bill["charge_lines"] == []
    assert bill["charge_total_cents"] == 0


def test_the_assessment_fee_counts_only_the_breed_classes_on_a_mixed_bill():
    """A dual-sanctioned exhibitor showing in both: the assessment is owed on
    the APHA entries and not on the WSCA ones sitting right beside them on the
    same bill."""
    club = make_sanctioning("MNSPHC")
    fee = make_fee(code="assessment", unit="per_judge_per_entry", amount_cents=300)
    entries = [make_entry() for _ in range(2)] + [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))
        for _ in range(5)
    ]

    bill = _charged(fee, entries, judges=3)

    assert bill["charge_total_cents"] == 1800  # 2 breed entries x 3 judges x $3.00
    line = bill["charge_lines"][0]
    assert (line["judge_count"], line["entry_count"], line["quantity"]) == (3, 2, 6)


def test_a_per_horse_charge_counts_only_breed_classes_by_default():
    """Every automatic charge is scoped to the breed association's own
    classes -- an exhibitor showing only in a club's All Breed classes owes
    nothing on it, the same rule `per_judge_per_entry` has always followed."""
    club = make_sanctioning("WSCA")
    horse = uuid4()
    fee = make_fee(code="drug", unit="per_horse", amount_cents=800)
    entries = [
        make_entry(horse_id=horse, cls=make_class(sanctioning=[make_class_sanction(club)]))
        for _ in range(3)
    ]

    assert _charged(fee, entries)["charge_lines"] == []


# ── Every automatic charge counts only the breed association's own classes ──
#
# Found on a real show bill: a hand-built `per_horse` "APHA All Day fee" whose
# own notes read "APHA classes only... All Breed (MNSPHC or WSCA) classes...
# are not included" -- the secretary had worked out the scope by hand ($45 per
# judge x 4 judges = $180, typed as a flat per_horse amount) because nothing
# on the row itself could express it. This used to be an opt-in flag
# (migration 130, dropped in 131) -- there was no real case for the other
# choice, since a show with no club sanctioning set up has no club-sanctioned
# classes to exclude and scoping changes nothing for it.


def test_a_per_horse_charge_counts_only_the_breed_horse():
    club = make_sanctioning("WSCA")
    breed_horse, club_horse = uuid4(), uuid4()
    fee = make_fee(code="all_day", unit="per_horse", amount_cents=18000)
    entries = [
        make_entry(horse_id=breed_horse),
        make_entry(horse_id=club_horse, cls=make_class(sanctioning=[make_class_sanction(club)])),
    ]

    bill = _charged(fee, entries)

    assert bill["charge_total_cents"] == 18000  # one horse, not two
    assert bill["charge_lines"][0]["horse_count"] == 1


def test_a_per_judge_per_horse_charge_counts_only_the_breed_horse():
    """The real row this was found on: $45 per judge, for the one horse
    entered in APHA classes, at a 4-judge show -- $180, computed rather than
    typed in by hand."""
    club = make_sanctioning("MNSPHC")
    breed_horse = uuid4()
    fee = make_fee(code="all_day", unit="per_judge_per_horse", amount_cents=4500)
    entries = [make_entry(horse_id=breed_horse)] + [
        make_entry(horse_id=uuid4(), cls=make_class(sanctioning=[make_class_sanction(club)]))
        for _ in range(3)
    ]

    bill = _charged(fee, entries, judges=4)

    assert bill["charge_total_cents"] == 18000  # $45 x 4 judges x 1 breed horse


def test_scoping_a_charge_to_breed_classes_can_zero_it_out_entirely():
    """An exhibitor entered only in club classes owes nothing on any
    automatic charge."""
    club = make_sanctioning("WSCA")
    fee = make_fee(code="all_day", unit="per_horse", amount_cents=18000)
    entries = [
        make_entry(horse_id=uuid4(), cls=make_class(sanctioning=[make_class_sanction(club)]))
    ]

    assert _charged(fee, entries)["charge_lines"] == []


def test_a_per_exhibitor_charge_is_zero_with_no_breed_entries():
    """`per_exhibitor` and `per_judge_per_exhibitor` have no count of their
    own to scope -- `has_relevant_entries` is what makes either bill nothing
    to somebody with only club entries."""
    club = make_sanctioning("WSCA")
    fee = make_fee(code="gate", unit="per_exhibitor", amount_cents=1500)
    entries = [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(club)])) for _ in range(2)
    ]

    assert _charged(fee, entries)["charge_lines"] == []


def test_a_per_exhibitor_charge_still_bills_once_with_a_breed_entry():
    club = make_sanctioning("WSCA")
    fee = make_fee(code="gate", unit="per_exhibitor", amount_cents=1500)
    entries = [make_entry()] + [
        make_entry(cls=make_class(sanctioning=[make_class_sanction(club)]))
    ]

    assert _charged(fee, entries)["charge_total_cents"] == 1500


def test_charge_multiplier_zeroes_an_exhibitor_scoped_unit_when_told_to():
    assert billing.charge_multiplier("per_exhibitor", 5, 3, has_relevant_entries=False) == 0
    assert billing.charge_multiplier("per_exhibitor", 5, 3, has_relevant_entries=True) == 1
    assert billing.charge_multiplier("per_judge_per_exhibitor", 5, 3, has_relevant_entries=False) == 0
    assert billing.charge_multiplier("per_judge_per_exhibitor", 5, 3, has_relevant_entries=True) == 3


# ── An automatic charge may name the classes it applies to (migration 137) ────
#
# Found on a live show. The MNSPHC catalogue carries a Youth class rate, two
# club rates and two All Day fees split Open/Amateur against Youth -- every one
# an automatic unit, so every one billed to every exhibitor whatever they had
# entered. An amateur with a single $36 class was charged $552.


def _youth_and_open():
    """One Youth class and one Amateur class, on one horse."""
    youth = make_class(class_number=56, class_name="Youth Showmanship")
    amateur = make_class(class_number=1, class_name="Amateur Stallions")
    horse = uuid4()
    return youth, amateur, [
        make_entry(cls=youth, horse_id=horse),
        make_entry(cls=amateur, horse_id=horse),
    ]


def test_a_fee_with_no_class_scope_still_bills_the_whole_schedule():
    """Empty means every class, not no class.

    The absence of rows has to be the ordinary case: almost every fee at almost
    every show applies to the whole schedule, and reading it the other way
    would have zeroed every bill at every show that predates the feature.
    """
    _, _, entries = _youth_and_open()
    fee = make_fee(code="office", unit="per_judge_per_entry", amount_cents=300)
    lines, total = billing.charge_lines([fee], entries, judge_count=4)
    assert lines[0]["entry_count"] == 2
    assert total == 300 * 4 * 2


def test_a_scoped_fee_counts_only_its_own_classes():
    youth, _, entries = _youth_and_open()
    fee = make_fee(
        code="youth_rate",
        unit="per_judge_per_entry",
        amount_cents=700,
        scoped_classes=make_fee_scope([youth.id]),
    )
    lines, total = billing.charge_lines([fee], entries, judge_count=4)
    assert lines[0]["entry_count"] == 1, "the amateur class is not this fee's business"
    assert lines[0]["is_scoped"] is True
    assert total == 700 * 4 * 1


def test_a_scoped_fee_bills_nothing_to_somebody_who_entered_none_of_it():
    """The complaint this exists for: charged a youth rate having entered no
    youth classes."""
    youth, amateur, _ = _youth_and_open()
    amateur_only = [make_entry(cls=amateur)]
    fee = make_fee(
        code="youth_rate",
        unit="per_judge_per_entry",
        amount_cents=700,
        scoped_classes=make_fee_scope([youth.id]),
    )
    assert billing.charge_lines([fee], amateur_only, judge_count=4) == ([], 0)


def test_a_scoped_per_horse_fee_counts_only_horses_in_those_classes():
    """`per_horse` scopes by substituting a smaller horse count.

    Two horses at the show, only one of them in the scoped class — the charge
    is for one.
    """
    youth = make_class(class_number=56, class_name="Youth Showmanship")
    amateur = make_class(class_number=1, class_name="Amateur Stallions")
    entries = [
        make_entry(cls=youth, horse_id=uuid4()),
        make_entry(cls=amateur, horse_id=uuid4()),
    ]
    fee = make_fee(
        code="all_day_youth",
        unit="per_judge_per_horse",
        amount_cents=3500,
        scoped_classes=make_fee_scope([youth.id]),
    )
    lines, total = billing.charge_lines([fee], entries, judge_count=4)
    assert lines[0]["horse_count"] == 1
    assert total == 3500 * 4 * 1


def test_a_scoped_per_exhibitor_fee_zeroes_out_with_no_relevant_entries():
    """`per_exhibitor` has no count of its own to shrink, so it needs the gate.

    Same reasoning as `has_relevant_entries` for the club-sanctioned scope:
    without it a flat `1` would bill somebody with nothing in the scope.
    """
    youth, amateur, _ = _youth_and_open()
    fee = make_fee(
        code="youth_admin",
        unit="per_exhibitor",
        amount_cents=1000,
        scoped_classes=make_fee_scope([youth.id]),
    )
    assert billing.charge_lines([fee], [make_entry(cls=amateur)], judge_count=4) == ([], 0)
    lines, _ = billing.charge_lines([fee], [make_entry(cls=youth)], judge_count=4)
    assert lines[0]["quantity"] == 1


def test_a_scope_narrows_and_never_widens_past_the_club_exclusion():
    """Naming a club-sanctioned class does not drag it back into the breed
    body's own assessment.

    Migration 131 excludes club-sanctioned classes from every automatic charge,
    unconditionally. A scope is a second filter applied after it, not a way
    round it — otherwise a secretary could tick a WSCA class into an APHA
    assessment that APHA never levies on it.
    """
    wsca = make_class(class_number=90, class_name="WSCA Western Pleasure",
                      sanctioning=[make_class_sanction(make_sanctioning(code="WSCA"))])
    fee = make_fee(
        code="apha_assessment",
        unit="per_judge_per_entry",
        amount_cents=300,
        scoped_classes=make_fee_scope([wsca.id]),
    )
    assert billing.charge_lines([fee], [make_entry(cls=wsca)], judge_count=4) == ([], 0)


def test_a_scope_on_a_non_automatic_unit_is_ignored_on_read():
    """Defence in depth, the same as `has_early_rate` re-checking the unit.

    A per-class price-list row may carry a class list now, for the show bill to
    print — so this is not a stray row, it is a narrowed `per_class_per_horse`
    fee left from before that unit was withdrawn. It bills nobody either way, and the assertion is that the unit
    check happens before the scope is consulted at all: a list stored to be
    published must never become a list that is billed.
    """
    youth, amateur, entries = _youth_and_open()
    fee = make_fee(
        code="price_list",
        unit="per_class_per_horse",
        amount_cents=3600,
        scoped_classes=make_fee_scope([youth.id]),
    )
    assert billing.scoped_class_ids(fee) is None
    assert billing.charge_lines([fee], entries, judge_count=4) == ([], 0)
