"""A class on an association's list corrected by hand, and the file loaded again
(migration 249).

The reader that misread a line will misread it the same way next time, so an
upload has to leave a correction standing without hiding real news.
"""
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from class_code_corrections import as_loaded, hand_work, sort_file
from imports.class_codes import ParsedClass
from routers.standard_class_imports import _checked, _diff, _key
from schemas import StandardClassWrite

APHA = SimpleNamespace(code="APHA")


def version(code, name, division="Amateur", *, replaces=None, by_hand=False, removed=False, closed=False):
    return SimpleNamespace(
        id=uuid4(), code=code, name=name, division=division, sort_order=1, notes=None,
        edited_by_hand=by_hand or replaces is not None, removed_by_hand=removed,
        replaces_id=replaces.id if replaces else None,
        inactive_date="closed" if closed or removed else None,
    )


def corrected(loaded, code=None, name=None, division=None):
    loaded.inactive_date = "closed"
    return version(code or loaded.code, name or loaded.name, division or loaded.division, replaces=loaded)


def row(code, name, division="Amateur"):
    return ParsedClass(code=code, name=name, division=division, sort_order=1)


def compare(versions, file):
    current = {_key(v): v for v in versions if v.inactive_date is None}
    added, changed, retired, unchanged, kept = _diff(current, file, hand_work(versions))
    return SimpleNamespace(
        added=[r.code for r in added],
        changed=[(old.code, new.name) for old, new, _ in changed],
        missing=[r.code for r in retired],
        unchanged=unchanged,
        kept=[(item.code, v.code if v else None) for item, v in kept],
    )


NOTHING = dict(added=[], changed=[], missing=[])


def left_alone(result):
    return dict(added=result.added, changed=result.changed, missing=result.missing) == NOTHING


# ── The same file again ──────────────────────────────────────────────────────


def test_a_corrected_name_stands():
    old = version("AT1", "A Trial")
    new = corrected(old, name="A Trail")
    result = compare([old, new], [row("AT1", "A Trial")])
    assert left_alone(result) and result.kept == [("AT1", "AT1")]


def test_a_corrected_code_is_neither_new_nor_missing():
    old = version("ATI", "A Trail")
    result = compare([old, corrected(old, code="AT1")], [row("ATI", "A Trail")])
    assert left_alone(result) and result.kept == [("ATI", "AT1")]


def test_a_correction_corrected_again_goes_back_to_what_the_file_said():
    old = version("ATI", "A Trail")
    first = corrected(old, code="AT")
    second = corrected(first, code="AT1")
    result = compare([old, first, second], [row("ATI", "A Trail")])
    assert left_alone(result) and result.kept == [("ATI", "AT1")]


def test_codes_shifted_down_a_column_all_stand():
    """Each class was read with the next one's code."""
    a, b = version("X1", "Trail"), version("X2", "Reining")
    b2 = corrected(b, code="X3")
    a2 = corrected(a, code="X2")
    result = compare([a, b, a2, b2], [row("X1", "Trail"), row("X2", "Reining")])
    assert left_alone(result)
    assert sorted(result.kept) == [("X1", "X2"), ("X2", "X3")]


def test_a_class_taken_off_stays_off():
    gone = version("ZZ9", "Page 4", removed=True)
    result = compare([gone], [row("ZZ9", "Page 4")])
    assert left_alone(result) and result.kept == [("ZZ9", None)]


def test_a_corrected_class_taken_off_stays_off():
    old = version("ATI", "A Trail")
    new = corrected(old, code="AT1")
    new.inactive_date, new.removed_by_hand = "closed", True
    result = compare([old, new], [row("ATI", "A Trail")])
    assert left_alone(result) and result.kept == [("ATI", None)]


# ── The association's news still shows ───────────────────────────────────────


def test_a_file_that_agrees_with_the_correction_is_unchanged():
    old = version("ATI", "A Trail")
    result = compare([old, corrected(old, code="AT1")], [row("AT1", "A Trail")])
    assert left_alone(result) and result.kept == [] and result.unchanged == 1


def test_a_new_name_for_a_corrected_class_is_a_change():
    old = version("AT1", "A Trial")
    result = compare([old, corrected(old, name="A Trail")], [row("AT1", "A Trail All Ages")])
    assert result.changed == [("AT1", "A Trail All Ages")] and result.kept == []


def test_a_class_of_its_own_under_the_corrected_code_overtakes_the_correction():
    old = version("ATI", "A Trail")
    new = corrected(old, code="AT1")
    result = compare([old, new], [row("ATI", "A Trail"), row("AT1", "A Trotting")])
    assert result.added == ["ATI"] and result.changed == [("AT1", "A Trotting")] and result.kept == []


def test_a_class_added_by_hand_is_only_missing():
    result = compare([version("AT1", "A Trail", by_hand=True)], [row("AT2", "A Reining")])
    assert result.missing == ["AT1"] and result.added == ["AT2"]


def test_a_removed_class_with_new_text_comes_back():
    gone = version("ZZ9", "Page 4", removed=True)
    assert compare([gone], [row("ZZ9", "Zone Trail")]).added == ["ZZ9"]


def test_a_class_added_by_hand_was_never_loaded():
    added = version("AT1", "A Trail", by_hand=True)
    assert as_loaded(added, {added.id: added}) is None


# ── What may be typed ────────────────────────────────────────────────────────


def typed(code, name, division="Amateur"):
    return StandardClassWrite(code=code, name=name, division=division)


def test_spaces_and_case_are_tidied_and_a_division_keeps_its_spelling():
    rows = [version("AT1", "A Trail")]
    assert _checked(APHA, rows, typed(" at 2 ", " A  Reining ", "amateur")) == ("AT2", "A Reining", "Amateur")


@pytest.mark.parametrize("body, status", [
    (typed("AT1", "A Reining"), 409),   # another class has the code
    (typed("", "A Reining"), 422),      # a coded list codes every class
    (typed("AT2", "  "), 422),
    (typed("AT2", "A Reining", " "), 422),
])
def test_what_is_refused(body, status):
    with pytest.raises(HTTPException) as refused:
        _checked(APHA, [version("AT1", "A Trail")], body)
    assert refused.value.status_code == status


def test_a_class_may_keep_its_own_code():
    held = version("AT1", "A Trial")
    assert _checked(APHA, [held], typed("AT1", "A Trail"), but=held.id)[1] == "A Trail"


def test_a_list_without_codes_takes_none_and_one_of_a_name_in_a_division():
    rows = [version(None, "Trail")]
    for body in (typed("T1", "Reining"), typed(None, "trail")):
        with pytest.raises(HTTPException):
            _checked(SimpleNamespace(code="ApHC"), rows, body)
    assert _checked(SimpleNamespace(code="ApHC"), rows, typed(None, "Trail", "Youth")) == (None, "Trail", "Youth")
