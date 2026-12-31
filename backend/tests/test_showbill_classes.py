"""Whose each class on a show bill is, and its code there (the owner, 2026-12-30: "no
events are shared, all classes either have the association code or none (for open
classes)")."""
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from class_catalog_match import ListIndex
from schemas import ShowBillClassIs
from showbill_classes import (
    PrintedCodes,
    bills_own,
    matches_by_list,
    require_choices,
    settle,
    with_older_codes,
)
from tests.factories import make_association

APHA, AQHA = make_association("APHA"), make_association("AQHA")
NSBA, WSCA = make_association("NSBA", "club"), make_association("WSCA", "club")
EVERY = [APHA, AQHA, NSBA, WSCA]
CODE_OF = {a.id: a.code for a in EVERY}


def row(code, name, division):
    return SimpleNamespace(id=uuid4(), code=code, name=name, division=division, sort_order=0)


# NSBA's list has no codes, and GaitDesk has none of WSCA's.
LISTS = {
    APHA.id: ListIndex([
        row("AT1", "A Trail All Ages", "Amateur"),
        row("AWP1", "A Western Pleasure All Ages", "Amateur"),
        row("GWP", "Green Western Pleasure", "Open"),
        row("YLL", "Y Lead Line", "Youth"),
    ]),
    AQHA.id: ListIndex([
        row("260000", "TRAIL", "Amateur"),
        row("242000", "WESTERN PLEASURE", "Amateur"),
        row("160000", "SENIOR TRAIL", "Open"),
        row("108800", "HUNTER UNDER SADDLE", "Amateur"),
    ]),
    NSBA.id: ListIndex([row(None, "Amateur Trail", "Amateur"), row(None, "Reining", "Open")]),
}


def rate(key, label, cents=1000, association=None, text=None):
    return {
        "key": key, "label": label, "amount_cents": cents, "per_judge": True,
        "association_code": association, "printed_text": text,
    }


def cls(name, *club_codes, bracket=None, number=None, day="2027-02-11", **rest):
    return {
        "name": name, "bracket": bracket, "discipline": None, "number": number, "date": day,
        "club_codes": list(club_codes), "association_class_code": None, "rate_key": None, **rest,
    }


def bill(*classes, rates=(), clubs=(), breed="AQHA"):
    return {
        "show": {"breed_association": breed},
        "clubs": [{"code": code, "name": None} for code in clubs],
        "class_rates": list(rates),
        "classes": list(classes),
    }


def lines(extracted, *on_show, chosen=None):
    breeds = [a for a in on_show if a.association_type == "breed"]
    clubs = [a for a in on_show if a.association_type == "club"]
    lists = {a.id: LISTS[a.id] for a in on_show if a.id in LISTS}
    return settle(extracted, EVERY, breeds, clubs, lists, chosen or {})


def shown(line):
    """A line's classes as "AQHA 260000", "NSBA" or "open"."""
    return [" ".join(filter(None, (CODE_OF.get(c.association_id, "open"), c.code))) for c in line.classes]


def whose(extracted, *on_show):
    """What each line makes: one class, or a list where it is several."""
    made = [shown(line) for line in lines(extracted, *on_show)]
    return [one[0] if len(one) == 1 else one for one in made]


# ── A club's classes ─────────────────────────────────────────────────────────


def test_a_clubs_class_printed_beside_another_is_the_clubs():
    """*80. Amateur Trail / 80N. NSBA*: AQHA's code is AQHA's class's, and never the other's."""
    beside = bill(cls("Amateur Trail", number="80"), cls("Amateur Trail", "NSBA", number="80N"), clubs=["NSBA"])
    assert whose(beside, AQHA, NSBA) == ["AQHA 260000", "NSBA"]
    # The reader that marks both is told by their numbers.
    both = bill(cls("Amateur Trail", "NSBA", number="80"), cls("Amateur Trail", "NSBA", number="80 N"), clubs=["NSBA"])
    assert whose(both, AQHA, NSBA) == ["AQHA 260000", "NSBA"]
    # Even with the first one's code copied onto it.
    copied = bill(
        cls("Amateur Trail", number="80", association_class_code="260000"),
        cls("Amateur Trail", "NSBA", number="80N", association_class_code="260000"),
        clubs=["NSBA"],
    )
    assert whose(copied, AQHA, NSBA) == ["AQHA 260000", "NSBA"]


def test_a_class_a_club_approves_stays_whose_it_is():
    """One class, on AQHA's list, that NSBA approves as well."""
    approved = bill(cls("Amateur Trail", "NSBA"), cls("Amateur Hunter Under Saddle"), clubs=["NSBA"])
    assert whose(approved, AQHA, NSBA) == ["AQHA 260000", "AQHA 108800"]
    # The same mark on a bill that prints NSBA's classes apart is NSBA's class,
    apart = bill(
        cls("Amateur Trail", "NSBA"),
        cls("Amateur Western Pleasure"), cls("Amateur Western Pleasure", "NSBA"),
        clubs=["NSBA"],
    )
    assert whose(apart, AQHA, NSBA) == ["NSBA", "AQHA 242000", "NSBA"]
    # unless it is priced as one of AQHA's; and one at NSBA's price is NSBA's anywhere.
    rates = [rate("a", "AQHA classes"), rate("n", "NSBA $8 a judge")]
    priced = bill(cls("Amateur Trail", "NSBA", rate_key="a"), cls("Senior Trail", "NSBA", rate_key="n"), rates=rates)
    assert whose(priced, AQHA, NSBA) == ["AQHA 260000", "NSBA"]


def test_a_class_no_breed_association_has_is_the_clubs_it_is_marked_for():
    assert whose(bill(cls("Green Non Pro", "NSBA"), clubs=["NSBA"]), AQHA, NSBA) == ["NSBA"]


def test_a_club_gaitdesk_has_no_list_of_approves_open_classes():
    """As on an organization's own lists: WSCA's are the organization's to make."""
    extracted = bill(
        cls("Pole Bending", "WSCA"),
        cls("Amateur Trail", number="12"), cls("Amateur Trail", "WSCA", number="12W"),
        clubs=["WSCA"],
    )
    assert whose(extracted, AQHA, WSCA) == ["open", "AQHA 260000", "open"]


def test_marked_for_two_clubs_it_is_the_one_with_classes_of_its_own():
    assert whose(bill(cls("Green Non Pro", "WSCA", "NSBA"), clubs=["WSCA", "NSBA"]), AQHA, WSCA, NSBA) == ["NSBA"]


# ── Open classes ─────────────────────────────────────────────────────────────


def test_an_all_breed_class_is_open_whatever_it_is_like():
    extracted = bill(
        cls("All Breed Amateur Trail"), cls("Amateur Trail", bracket="All-Breed"), cls("Amateur Trail (any breed)"),
        cls("Trail", bracket="Amateur", discipline="All Breed Classes"),
        cls("All Breed Amateur Trail", "NSBA"),
        clubs=["NSBA"],
    )
    # The last is NSBA's own, beside the first.
    assert whose(extracted, AQHA, NSBA) == ["open"] * 4 + ["NSBA"]


def test_a_class_marked_for_somebody_the_show_is_not_under_is_open():
    extracted = bill(cls("Amateur Trail", "XQHA"), cls("NSBA Amateur Trail"), cls("APHA Amateur Trail"), clubs=["XQHA"])
    assert whose(extracted, AQHA) == ["open"] * 3
    assert whose(extracted, AQHA, NSBA, APHA) == ["open", "NSBA", "APHA AT1"]


def test_a_bills_classes_are_open_at_an_open_show():
    extracted = bill(cls("Amateur Trail", association_class_code="260000"), cls("Reining", "NSBA"), cls("Reining"))
    assert whose(extracted) == ["open"] * 3
    # Under a club alone, the ones marked for it or on its list are the club's.
    assert whose(extracted, NSBA) == ["NSBA"] * 3
    assert whose(extracted, WSCA) == ["open"] * 3


# ── What the bill charges ────────────────────────────────────────────────────


def test_a_price_says_whose_its_classes_are():
    rates = [
        rate("a", "AQHA Class Entry Fee"), rate("b", "All Breed Class Entry Fee"), rate("n", "NSBA"),
        rate("q", "Special", association="XQHA"), rate("y", "Youth"),
        rate("m", "Open classes", text="AQHA and All Breed classes, $10 a judge"),
    ]
    extracted = bill(
        cls("Level 9 Trail", rate_key="a"), cls("Amateur Trail", rate_key="b"), cls("Amateur Trail", rate_key="n"),
        cls("Amateur Trail", rate_key="q"), cls("Amateur Trail", rate_key="y"), cls("Amateur Trail", rate_key="m"),
        rates=rates, clubs=["XQHA", "NSBA"],
    )
    assert whose(extracted, AQHA, NSBA) == ["AQHA", "open", "NSBA", "open", "AQHA 260000", "AQHA 260000"]


def test_a_class_on_no_list_is_the_bills_own_with_no_code_unless_it_stands_apart():
    rates = [rate("a", "AQHA Class Entry Fee"), rate("free", "Lead Line", cents=0)]
    extracted = bill(
        cls("Level 1 Horse Non-Pro Trail", rate_key="a"),
        cls("Ranch Rail"),
        cls("Lead Line", rate_key="free"),
        cls("Amateur Grand & Reserve Stallions", is_championship=True),
        cls("Two Year Old Futurity", futurity="Fall Futurity"),
        rates=rates,
    )
    # No price, where AQHA's classes have one; horses are called back into the fourth.
    assert whose(extracted, AQHA) == ["AQHA", "open", "open", "AQHA", "open"]
    # A bill that names no price for AQHA's says nothing by leaving one out.
    unpriced = bill(cls("Ranch Rail"), rates=[rate("x", "Class entry")])
    assert whose(unpriced, AQHA) == ["AQHA"]
    assert [line.why for line in lines(extracted, AQHA)] == [
        "Priced as “AQHA Class Entry Fee”",
        "No price on the bill. Not on AQHA’s list",
        "No price on the bill. Not on AQHA’s list",
        "Not on AQHA’s list",
        "A futurity’s class. Not on AQHA’s list",
    ]


# ── A code the bill prints ───────────────────────────────────────────────────


def test_a_printed_code_is_the_ones_whose_list_has_it():
    extracted = bill(
        cls("Walk Trot Something", association_class_code="awp1"),
        cls("Walk Trot Something", association_class_code="X9"),
        cls("All Breed Trail", association_class_code="260000"),
    )
    # As printed. On nobody's list, it is the bill's own association's.
    assert whose(extracted, APHA, AQHA) == ["APHA awp1", "AQHA X9", "AQHA 260000"]
    assert whose(extracted, APHA) == ["APHA awp1", "APHA X9", "open"]


# ── A show under two ─────────────────────────────────────────────────────────


def test_a_class_marked_for_both_is_a_class_for_each():
    extracted = bill(
        cls("Amateur Trail", "APHA", "AQHA"), cls("APHA/AQHA Amateur Trail"), cls("AQHA Amateur Trail"),
        cls("Amateur Trail", "APHA", "AQHA", association_class_code="AT1"), cls("Amateur Trail", "APHA", "NSBA"),
        clubs=["APHA", "NSBA"],
    )
    # AQHA's first: the bill is under it.
    both = ["AQHA 260000", "APHA AT1"]
    assert whose(extracted, APHA, AQHA, NSBA) == [both, both, "AQHA 260000", both, "APHA AT1"]
    assert {line.name for line in lines(extracted, APHA, AQHA)} == {"Amateur Trail"}
    # With AQHA unchecked on the confirm page, they are APHA's and nobody's.
    assert whose(extracted, APHA) == ["APHA AT1", "APHA AT1", "open", "APHA AT1", "APHA AT1"]


def test_an_unmarked_class_is_for_both_where_the_bill_tells_them_apart_nowhere():
    nowhere = bill(cls("Amateur Trail"), cls("Senior Trail"), cls("Ranch Rail"))
    assert whose(nowhere, APHA, AQHA) == [["AQHA 260000", "APHA AT1"], "AQHA 160000", "AQHA"]
    # A bill that marks some for APHA means its own association's by the rest.
    somewhere = bill(cls("Amateur Trail"), cls("Amateur Western Pleasure", "APHA"), clubs=["APHA"])
    assert whose(somewhere, APHA, AQHA) == ["AQHA 260000", "APHA AWP1"]
    # One only the other has is the other's either way.
    assert whose(bill(cls("Green Western Pleasure"), cls("AQHA Trail")), APHA, AQHA)[0] == "APHA GWP"


def test_the_bill_is_under_the_one_it_names_while_that_one_is_checked():
    named = bill(breed="AQHA")
    assert bills_own(named, [APHA, AQHA]) is AQHA
    assert bills_own(named, [APHA]) is APHA and bills_own(named, []) is None


# ── A whole bill ─────────────────────────────────────────────────────────────


def test_a_bill_with_three_kinds_of_trail_has_three_trails():
    """An AQHA show with NSBA's classes beside AQHA's, open ones for every breed, and the
    local club's own."""
    rates = [
        rate("a", "AQHA Class Entry Fee", 1500), rate("b", "All Breed Class Entry Fee", 1000), rate("n", "NSBA", 800),
    ]
    extracted = bill(
        cls("Amateur Trail", number="80", rate_key="a"), cls("Amateur Trail", "NSBA", number="80N", rate_key="n"),
        cls("All Breed Trail", number="84", rate_key="b"), cls("All Breed Trail", "NSBA", number="84N", rate_key="n"),
        cls("XQHA 9 & Under WT Trail", "XQHA", number="75", rate_key="a"),
        cls("XQHA 9 & Under WT Trail", "NSBA", number="75N", rate_key="n"),
        cls("Amateur Grand/Reserve Stallions", is_championship=True),
        cls("Lead Line", number="50"),
        rates=rates, clubs=["NSBA", "XQHA"],
    )
    assert whose(extracted, AQHA, NSBA) == ["AQHA 260000", "NSBA", "open", "NSBA", "open", "NSBA", "AQHA", "open"]


# ── Names without the codes in them ──────────────────────────────────────────


def test_a_name_without_whose_it_is():
    codes = PrintedCodes(bill(clubs=["XQHA"]), EVERY)
    for printed, plain in {
        "APHA/AQHA Amateur Trail": "Amateur Trail",
        "Amateur Trail (APHA/AQHA)": "Amateur Trail",
        "Amateur Trail - NSBA": "Amateur Trail",
        "Trail (13 & Under)": "Trail (13 & Under)",
        "(2 Year Old) Fillies": "(2 Year Old) Fillies",
        "XQHA 9&Under WT Trail": "9&Under WT Trail",
    }.items():
        assert codes.without(printed) == plain
    # "OPEN" is what a bill says of a show under nobody, and never a mark.
    assert PrintedCodes(bill(breed="OPEN"), EVERY).in_words("Open Trail") == {}


# ── What the office changes ──────────────────────────────────────────────────

ON_SHOW = {AQHA.id: "AQHA", NSBA.id: "NSBA"}
HERE = {i: LISTS[i] for i in ON_SHOW}
TWO = bill(cls("Amateur Trail"), cls("Ranch Rail", association_class_code="X9"))


def choose(**line):
    return require_choices({0: [ShowBillClassIs(**line)]}, TWO, ON_SHOW, HERE)


def test_the_office_says_whose_a_class_is_and_its_code():
    # As the list has the code.
    chosen = choose(association_id=AQHA.id, code=" 242000 ")
    assert [shown(line) for line in lines(TWO, AQHA, NSBA, chosen=chosen)] == [["AQHA 242000"], ["AQHA X9"]]
    assert lines(TWO, AQHA, NSBA, chosen=choose())[0].classes == ((None, None),)
    assert lines(TWO, AQHA, NSBA, chosen=choose(association_id=NSBA.id))[0].classes == ((NSBA.id, None),)
    # The bill's own code is allowed where the list has none such.
    kept = require_choices({1: [ShowBillClassIs(association_id=AQHA.id, code="X9")]}, TWO, ON_SHOW, HERE)
    assert kept == {1: ((AQHA.id, "X9"),)}


def test_a_choice_has_to_be_one_the_show_can_have():
    for line, said in (
        ({"association_id": AQHA.id, "code": "MADE-UP"}, "MADE-UP is not a code on AQHA's list"),
        ({"association_id": NSBA.id, "code": "260000"}, "260000 is not a code on NSBA's list"),
        ({"code": "260000"}, "Amateur Trail is an open class, which has no code"),
        ({"association_id": APHA.id}, "an association this show does not run under"),
    ):
        with pytest.raises(HTTPException) as refused:
            choose(**line)
        assert said in refused.value.detail
    for gone in ({7: [ShowBillClassIs()]}, {0: []}):
        with pytest.raises(HTTPException):
            require_choices(gone, TWO, ON_SHOW, HERE)


def test_an_older_pages_codes_count_for_that_associations_classes():
    extracted = bill(cls("Amateur Trail", number="80"), cls("Amateur Trail", "NSBA", number="80N"), clubs=["NSBA"])
    settled = lines(extracted, AQHA, NSBA)
    older = with_older_codes(settled, {AQHA.id: ["242000", "260000"]}, extracted, ON_SHOW, HERE)
    assert [shown(line) for line in older] == [["AQHA 242000"], ["NSBA"]]
    cleared = with_older_codes(settled, {AQHA.id: [None, None]}, extracted, ON_SHOW, HERE)
    assert [shown(line) for line in cleared] == [["AQHA"], ["NSBA"]]
    with pytest.raises(HTTPException):
        with_older_codes(settled, {AQHA.id: ["MADE-UP"]}, extracted, ON_SHOW, HERE)


def test_the_page_is_told_what_every_class_is_on_each_list():
    """Whoever's it is now, for when the office gives it to another."""
    extracted = bill(cls("Amateur Trail", "NSBA"), cls("Whatever", association_class_code="awp1"), clubs=["NSBA"])
    matches = matches_by_list(extracted, EVERY, LISTS)
    # NSBA's list gives no codes.
    assert matches.keys() == {str(APHA.id), str(AQHA.id)}
    assert [m and m["code"] for m in matches[str(AQHA.id)]] == ["260000", None]
    assert matches[str(APHA.id)][1] == {"code": "AWP1", "name": "A Western Pleasure All Ages", "division": "Amateur"}
