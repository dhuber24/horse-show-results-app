"""`division_key`: the spellings a show bill mixes are one division."""

import pytest

from division_names import division_key


@pytest.mark.parametrize(
    "a, b",
    [
        ("Jr.", "Jr"),
        ("Int.", "Int"),
        ("Sr.", "Sr"),
        ("2 Yr. Old", "2 Yr Old"),
        ("Jr. 17 & Under", "Jr 17 & Under"),
        ("  Youth  13 & Under ", "youth 13 & under"),
        ("Jr.17 & Under", "Jr 17 & Under"),
    ],
)
def test_spellings_of_one_division_share_a_key(a, b):
    assert division_key(a) == division_key(b)


@pytest.mark.parametrize(
    "a, b",
    [
        ("Jr", "Jr 17 & Under"),
        ("Sr+", "Sr++"),
        ("Sr", "Sr+"),
        ("Walk Trot", "Walk Trot 17 & Under"),
    ],
)
def test_different_divisions_keep_different_keys(a, b):
    assert division_key(a) != division_key(b)


def test_empty_name():
    assert division_key("") == ""
    assert division_key(None) == ""


from division_names import age_text, division_label


@pytest.mark.parametrize(
    "age_min, age_max, text",
    [(None, None, None), (None, 10, "10 & Under"), (50, None, "50 & Over"), (11, 13, "11-13"), (14, 14, "14")],
)
def test_age_text(age_min, age_max, text):
    assert age_text(age_min, age_max) == text


@pytest.mark.parametrize(
    "name, age_min, age_max, label",
    [
        ("Jr.", 11, 13, "Jr. (11-13)"),
        ("PW", None, 10, "PW (10 & Under)"),
        ("Sr++", 50, None, "Sr++ (50 & Over)"),
        ("Open", None, None, "Open"),
        # The name already says its ages: not printed twice.
        ("Jr. 17 & Under", None, 17, "Jr. 17 & Under"),
        ("Youth Walk-Trot 11-18", 11, 18, "Youth Walk-Trot 11-18"),
        ("Sr+ 35 & Over", 35, None, "Sr+ 35 & Over"),
        # A number in the name that is not the age is no reason to leave it off.
        ("2 Yr Old", 8, 12, "2 Yr Old (8-12)"),
    ],
)
def test_division_label(name, age_min, age_max, label):
    assert division_label(name, age_min, age_max) == label
