"""Which fees may name their classes.

Every class is the default -- an empty list -- and a manager narrows a fee by
unticking classes. A list is accepted on an automatic charge, which it narrows,
and on a fee quoted per class, whose list the show bill prints. It is refused on
a reserved or flat fee, where nothing would ever read it.

A fee may also be for one association's classes (migration 261), under the same rule.
"""
import asyncio
import uuid

import pytest
from fastapi import HTTPException

from billing import AUTOMATIC_FEE_UNITS, PER_CLASS_FEE_UNITS
from routers.show_fees import _check_association, _resolve_scope_classes
from tests.factories import make_association, show_under
from whose import named_in


class _Rows:
    def __init__(self, ids):
        self._ids = ids

    def all(self):
        return [(i,) for i in self._ids]


class _Db:
    """Answers the one query the check makes: which of these ids are on the show."""

    def __init__(self, ids):
        self._ids = ids

    async def execute(self, _stmt):
        return _Rows(self._ids)


def _resolve(unit, class_ids, known=()):
    return asyncio.run(
        _resolve_scope_classes(
            show_id=uuid.uuid4(), unit=unit, class_ids=class_ids, db=_Db(list(known))
        )
    )


@pytest.mark.parametrize("unit", ["per_entry", "per_judge_per_entry", "per_class_per_horse"])
def test_a_fee_quoted_per_class_may_be_narrowed(unit):
    cls = uuid.uuid4()
    assert _resolve(unit, [cls], known=[cls]) == [cls]


@pytest.mark.parametrize("unit", ["per_entry", "per_judge_per_entry", "per_class_per_horse"])
def test_a_fee_quoted_per_class_defaults_to_every_class(unit):
    # Nothing to choose is not an unanswered question: empty is the whole schedule.
    assert _resolve(unit, []) == []


@pytest.mark.parametrize("unit", ["per_stall", "per_bag", "per_night", "flat", "percent_of_entry"])
def test_a_reserved_or_flat_fee_cannot_carry_a_class_list(unit):
    with pytest.raises(HTTPException) as exc:
        _resolve(unit, [uuid.uuid4()])
    assert exc.value.status_code == 422


def test_a_class_from_another_show_is_refused():
    with pytest.raises(HTTPException) as exc:
        _resolve("per_entry", [uuid.uuid4()], known=[])
    assert exc.value.status_code == 422


def test_the_per_class_units_that_bill():
    # `per_entry` and the assessment bill, and their list narrows the charge.
    # `per_class_per_horse` is withdrawn: a row still carrying it keeps its list
    # for the show bill alone.
    assert set(PER_CLASS_FEE_UNITS) & set(AUTOMATIC_FEE_UNITS) == {"per_judge_per_entry", "per_entry"}


PAINT, QUARTER, NSBA = make_association("APHA"), make_association("AQHA"), make_association("NSBA")


@pytest.mark.parametrize("unit", sorted(AUTOMATIC_FEE_UNITS))
def test_an_automatic_fee_may_be_for_one_of_the_shows_breed_associations(unit):
    for of in (None, PAINT.id, QUARTER.id):
        _check_association(show_under(PAINT, QUARTER), unit=unit, association_id=of)


@pytest.mark.parametrize(
    "unit, of",
    [("per_stall", PAINT), ("flat", PAINT), ("all_day_per_horse", PAINT), ("per_horse", NSBA), ("per_horse", QUARTER)],
)
def test_no_other_fee_and_no_other_association(unit, of):
    # The show is under APHA alone.
    with pytest.raises(HTTPException) as exc:
        _check_association(show_under(PAINT), unit=unit, association_id=of.id)
    assert exc.value.status_code == 422


def test_a_fee_keeps_an_association_the_show_has_left_but_not_on_another_kind_of_fee():
    left = dict(association_id=QUARTER.id, current=QUARTER.id)
    _check_association(show_under(PAINT), unit="per_horse", **left)
    with pytest.raises(HTTPException):
        _check_association(show_under(PAINT), unit="per_stall", **left)


def test_a_fee_off_a_show_bill_is_whose_its_name_says():
    codes = {PAINT.id: "APHA", QUARTER.id: "AQHA"}
    named = {
        "AQHA fee": QUARTER.id,
        "Drug fee (aqha)": QUARTER.id,
        "APHA/ZONE assessment": PAINT.id,
        "APHA and AQHA fee": None,
        "Office fee": None,
        "AQHAX fee": None,
        "": None,
    }
    assert {text: named_in(text, codes) for text in named} == named
