"""The Judge Registry's search: nobody until something is asked for."""

import asyncio
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from dependencies import require_admin
from models import Judge
from routers.judges import _folded, _search_conditions, router, search_judges


def _sql(**filters) -> str:
    return str(
        select(Judge.id)
        .where(*_search_conditions(**filters))
        .compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True})
    )


class _NoDb:
    async def execute(self, _query):
        raise AssertionError("the registry was read with no filter chosen")


def _search(**filters):
    asked = {"q": "", "association_id": None, "judge_type": "", "state": "", "status": "", "limit": 50, **filters}
    return asyncio.run(search_judges(db=_NoDb(), **asked))


@pytest.mark.parametrize("filters", [{}, {"q": "   "}, {"state": " "}])
def test_nothing_asked_for_reads_nobody(filters):
    assert _search(**filters) == {"total": 0, "judges": []}


@pytest.mark.parametrize("path", ["/judges/search", "/judges/search/options"])
def test_the_search_is_an_admins(path):
    route = next(r for r in router.routes if r.path == path)
    assert require_admin in [d.dependency for d in route.dependencies]


@pytest.mark.parametrize(
    "filters",
    [
        {"q": "mitchels"},
        {"association_id": uuid4()},
        {"judge_type": "Specialized"},
        {"state": "Texas"},
        {"status": "active"},
        {"status": "retired"},
    ],
)
def test_each_filter_is_enough_on_its_own(filters):
    assert len(_search_conditions(**filters)) == 1


def test_every_word_and_every_filter_has_to_match():
    assert len(_search_conditions(q=" reining  ohio ", state="Ohio", status="active")) == 4


def test_accents_and_capitals_do_not_matter():
    assert _folded("SÃO Paulo") == "sao paulo"


def test_a_phone_number_is_found_however_it_is_punctuated():
    assert "'2195550110'" in _sql(q="219-555-0110")
    assert "'2195550110'" not in _sql(q="r219-555-0110")


def test_a_wildcard_is_only_a_character():
    assert "a/%%b" in _sql(q="a%b")


def test_a_word_is_looked_for_in_types_and_certifications_alike():
    sql = _sql(q="reining")
    assert "judge_types" in sql and "judge_certifications" in sql


def test_the_type_filter_reads_types_alone():
    sql = _sql(judge_type="Specialized")
    assert "judge_types" in sql and "judge_certifications" not in sql
