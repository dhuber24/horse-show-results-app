"""What an association's own list says of a judge it has carded (migration 265)."""

import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from models import Association, Judge, JudgeAssociationCard
from routers.judges import ADMIN_ONLY, _search_conditions, _set_cards
from schemas import JudgeCardDetails, JudgeOut

APHA, AQHA = uuid4(), uuid4()


class FakeDb:
    def __init__(self, *rows):
        self.rows = rows

    async def flush(self):
        pass

    async def execute(self, _query):
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: list(self.rows)))


def _save(rows, *cards):
    asyncio.run(_set_cards(FakeDb(*rows), Judge(id=uuid4()), list(cards)))


def test_details_go_on_the_card_named_and_no_other():
    apha, aqha = JudgeAssociationCard(association_id=APHA), JudgeAssociationCard(association_id=AQHA, status="Active")
    _save(
        [apha, aqha],
        JudgeCardDetails(
            association_id=APHA, judge_number=" 8052027 ", status="Provisional", year_approved=1981,
            shows_judged=0, listed_on=date(2026, 8, 20),
        ),
    )
    assert (apha.judge_number, apha.status, apha.year_approved, apha.shows_judged) == ("8052027", "Provisional", 1981, 0)
    assert (aqha.judge_number, aqha.status) == (None, "Active")


def test_details_for_a_card_not_held_are_refused():
    with pytest.raises(HTTPException) as refused:
        _save([JudgeAssociationCard(association_id=AQHA)], JudgeCardDetails(association_id=APHA, status="Active"))
    assert refused.value.status_code == 422


@pytest.mark.parametrize("bad", [{"year_approved": 0}, {"shows_judged": -1}])
def test_a_year_or_count_that_cannot_be_is_refused(bad):
    with pytest.raises(ValidationError):
        JudgeCardDetails(association_id=APHA, **bad)


def test_the_street_address_is_an_admins_alone():
    judge = JudgeOut(id=uuid4(), first_name="Pat", last_name="Lane", phone2="1", address="9 Viking Ln", postal_code="48178")
    seen = judge.model_copy(update=ADMIN_ONLY)
    assert (seen.address, seen.postal_code, seen.phone2) == (None, None, "1")


def test_a_judge_is_found_by_their_number():
    sql = str(
        select(Judge.id).where(*_search_conditions(q="8052027")).compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )
    assert "judge_number" in sql


def test_the_cards_themselves_are_kept_by_associations_alone():
    assert Judge.cards.property.viewonly
    assert Judge.associations.property.mapper.class_ is Association
