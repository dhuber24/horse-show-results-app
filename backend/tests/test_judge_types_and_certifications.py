"""A judge's types and their certifications: two lists, neither needing the
other (migration 242)."""

import pytest
from pydantic import ValidationError

from models import Judge, JudgeCertification, JudgeType
from routers.judges import _rows, _set_lists
from schemas import JudgeCreate, JudgeUpdate

LISTS = ["judge_types", "certifications"]


def _new(**lists):
    return JudgeCreate(first_name="Pat", last_name="Lane", **lists)


def _on_file():
    return Judge(
        type_rows=[JudgeType(judge_type="Specialized")],
        certification_rows=[JudgeCertification(certification="Reining"), JudgeCertification(certification="NSBA")],
    )


@pytest.mark.parametrize("sent, other", [LISTS, LISTS[::-1]])
def test_either_is_saved_without_the_other(sent, other):
    judge = Judge()
    _set_lists(judge, _new(**{sent: ["Progressive"]}))
    assert getattr(judge, sent) == ["Progressive"]
    assert getattr(judge, other) == []


@pytest.mark.parametrize("sent, other", [LISTS, LISTS[::-1]])
def test_editing_one_leaves_the_other_alone(sent, other):
    judge = _on_file()
    before = getattr(judge, other)
    _set_lists(judge, JudgeUpdate(**{sent: []}))
    assert getattr(judge, sent) == []
    assert getattr(judge, other) == before != []


def test_an_edit_that_says_nothing_of_them_leaves_both_alone():
    judge = _on_file()
    _set_lists(judge, JudgeUpdate(city="Ocala"))
    assert (judge.judge_types, judge.certifications) == (["Specialized"], ["Reining", "NSBA"])


def test_the_same_entry_twice_is_one_whatever_its_capitals():
    rows = _rows(JudgeType, "judge_type", [], ["Specialized", "SPECIALIZED", "All-around"])
    assert [r.judge_type for r in rows] == ["Specialized", "All-around"]


def test_an_entry_already_on_file_keeps_its_row():
    reining, halter = JudgeCertification(certification="Reining"), JudgeCertification(certification="Halter")
    rows = _rows(JudgeCertification, "certification", [reining, halter], ["REINING", "Cutting"])
    assert rows[0] is reining and reining.certification == "REINING"
    assert halter not in rows and len(rows) == 2


@pytest.mark.parametrize("field", LISTS)
def test_an_entry_is_trimmed_and_never_blank(field):
    assert getattr(_new(**{field: [" Reining "]}), field) == ["Reining"]
    with pytest.raises(ValidationError):
        _new(**{field: ["  "]})


def test_a_certification_the_old_pairs_repeated_is_read_once():
    judge = Judge(certification_rows=[JudgeCertification(certification="NSBA") for _ in range(2)])
    assert judge.certifications == ["NSBA"]
