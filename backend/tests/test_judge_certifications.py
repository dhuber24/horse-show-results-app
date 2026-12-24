"""A judge's directory listing: many types and certifications (migration 241)."""

import pytest
from pydantic import ValidationError

from models import JudgeCertification
from routers.judges import _certifications
from schemas import JudgeCertificationIn, JudgeUpdate


def _line(judge_type, certification=None):
    return JudgeCertificationIn(judge_type=judge_type, certification=certification)


def test_a_judge_keeps_every_line_the_directory_lists():
    rows = _certifications([], [_line("All-around", "NSBA"), _line("Specialized", "Reining"), _line("All-around")])
    assert [(r.judge_type, r.certification) for r in rows] == [
        ("All-around", "NSBA"),
        ("Specialized", "Reining"),
        ("All-around", None),
    ]


def test_the_same_line_twice_is_one_whatever_its_capitals():
    rows = _certifications([], [_line("Specialized", "Reining"), _line("SPECIALIZED", " reining ")])
    assert len(rows) == 1


def test_a_line_already_on_file_keeps_its_row():
    reining = JudgeCertification(judge_type="Specialized", certification="Reining")
    halter = JudgeCertification(judge_type="Specialized", certification="Halter")
    rows = _certifications([reining, halter], [_line("Specialized", "Reining"), _line("Progressive")])
    assert rows[0] is reining
    assert halter not in rows and len(rows) == 2


def test_a_line_needs_a_type_and_a_blank_certification_is_none():
    with pytest.raises(ValidationError):
        _line("  ", "Reining")
    assert _line(" All-around ", " ").model_dump() == {"judge_type": "All-around", "certification": None}


def test_an_edit_that_says_nothing_of_them_leaves_them_alone():
    assert JudgeUpdate(city="Ocala").certifications is None
