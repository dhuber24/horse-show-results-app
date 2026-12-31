"""Uploading a class list GaitDesk has no reader for: what the admin is asked, and
what is kept for the association's next one (migration 266)."""
from __future__ import annotations

import asyncio
import io
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException, UploadFile

from class_code_corrections import HandWork
from imports.class_codes import ParsedClass
from imports.pdf_layout import Layout
from models import AssociationClassImport, AssociationStandardClassVersion
from routers import standard_class_imports as uploads
from tests.test_pdf_layout import pdf_of


def class_list(*youth: str, heading: str = "Performance SR Youth") -> bytes:
    lines = ["Halter Open", "1001-O Mares", "1002-O Geldings", "1003-O Stallions", "1001-O Colts", "", heading, *youth]
    return pdf_of(*((30, 40 + 14 * n, line) for n, line in enumerate(lines) if line))


FIRST = class_list("3001-Y Trail", "3002-Y Reining", "3003-Y Barrel Racing")


def on_list(code, name, division, **more):
    return SimpleNamespace(
        **{"id": uuid4(), "code": code, "name": name, "division": division, "sort_order": 1, "notes": None, **more}
    )


class Uploads:
    """An association's list with the database left out."""

    def __init__(self, monkeypatch):
        self.rows, self.versions, self.imports, self.added = [], {}, [], []
        association = SimpleNamespace(id=uuid4(), code="FQHR")

        async def answer(value):
            return value

        monkeypatch.setattr(uploads, "_get_association", lambda _db, _id: answer(association))
        monkeypatch.setattr(uploads, "_current_by_key", lambda _db, _id: answer({uploads._key(r): r for r in self.rows}))
        monkeypatch.setattr(uploads.corrections, "load_hand_work", lambda _db, _id: answer(HandWork()))
        monkeypatch.setattr(
            uploads.standard_classes, "list_divisions", lambda _db, _id: answer(sorted({r.division for r in self.rows}))
        )
        monkeypatch.setattr(
            uploads, "_learned_layout",
            lambda _db, _id: answer(next((Layout.load(i.layout) for i in self.imports[::-1] if i.layout), None)),
        )

    def holds(self, *rows):
        self.rows = list(rows)
        self.versions = {r.id: SimpleNamespace(inactive_date=None, effective_date=uploads.date.today()) for r in rows}

    def add(self, row):
        (self.imports if isinstance(row, AssociationClassImport) else self.added).append(row)

    async def flush(self):
        for row in self.imports:
            row.id = row.id or uuid4()

    commit = flush

    async def get(self, _model, row_id):
        return self.versions[row_id]

    async def execute(self, _query):
        return SimpleNamespace(scalar_one=lambda: len(self.rows))

    def preview(self, data: bytes, answers=None, filename="list.pdf"):
        return asyncio.run(uploads.preview_import(
            uuid4(), file=UploadFile(io.BytesIO(data), filename=filename), answers=said(answers), db=self,
        ))

    def apply(self, data: bytes, answers=None, filename="list.pdf", retire=()):
        return asyncio.run(uploads.apply_import(
            uuid4(), file=UploadFile(io.BytesIO(data), filename=filename), retire_codes="",
            retire_keys=json.dumps(list(retire)), source_year="2027", answers=said(answers), x_user_id=str(uuid4()), db=self,
        ))


def said(answers) -> str:
    return json.dumps(answers) if answers else ""


def agree(preview, **changes) -> dict:
    """What the page sends once everything on it has been looked at: the second
    class printed under 1001-O takes a code of its own."""
    reading = preview.reading
    codes = [{"code": q.code, "name": q.name, "heading": q.heading, "use": q.use} for q in reading.codes]
    codes[-1]["use"] = "1004-o"
    return {
        "code_look": reading.code_look,
        "dash_in_code": reading.dash_in_code,
        "headings": [{"heading": h.text, "division": h.division} for h in reading.headings],
        "lines": reading.lines,
        "not_headings": reading.not_headings,
        "codes": codes,
        **changes,
    }


@pytest.fixture
def fqhr(monkeypatch):
    return Uploads(monkeypatch)


# ── The first PDF, and the next ──────────────────────────────────────────────


def test_the_first_pdf_is_asked_about_and_compared_with_nothing(fqhr):
    fqhr.holds(on_list("9001-O", "Old Class", "Open"))
    preview = fqhr.preview(FIRST)

    assert preview.reading.needs_answer
    assert [(h.text, h.division, h.class_count, h.lines) for h in preview.reading.headings] == [
        ("Halter Open", "Open", 4, ["Halter Open"]), ("Performance SR Youth", "SR Youth", 3, ["Performance SR Youth"]),
    ]
    assert [(q.code, q.name, q.why) for q in preview.reading.codes] == [
        ("1001-O", "Mares", "twice"), ("1001-O", "Colts", "twice"),
    ]
    assert preview.parsed_count == 7
    assert (preview.added, preview.changed, preview.retired, preview.unchanged_count) == ([], [], [], 0)


def test_what_was_answered_is_compared_applied_and_kept_for_the_next_one(fqhr):
    fqhr.holds(on_list("1002-O", "Geldings", "Open", sort_order=2), on_list("9001-O", "Old Class", "Open"))
    answers = agree(fqhr.preview(FIRST))

    preview = fqhr.preview(FIRST, answers)
    assert not preview.reading.needs_answer
    assert [r.code for r in preview.added] == ["1001-O", "1003-O", "1004-O", "3001-Y", "3002-Y", "3003-Y"]
    assert [r.code for r in preview.retired] == ["9001-O"]
    assert preview.unchanged_count == 1

    assert fqhr.apply(FIRST, answers).added_count == 6
    assert ("1004-O", "Colts", "Open", 2027) in {(v.code, v.name, v.division, v.source_year) for v in fqhr.added}
    assert fqhr.imports[-1].layout["headings"] == {"Halter Open": "Open", "Performance SR Youth": "SR Youth"}

    # Next year's: the same layout with a class more, so nothing is asked.
    second = class_list("3001-Y Trail", "3002-Y Reining", "3003-Y Barrel Racing", "3004-Y Pole Bending")
    preview = fqhr.preview(second)
    assert not preview.reading.needs_answer
    assert "3004-Y" in [r.code for r in preview.added] and "1004-O" in [r.code for r in preview.added]

    # The one after has a heading of its own: only that is asked, and both are kept.
    third = class_list("4001-N Trail", "4002-N Reining", "4003-N Barrel Racing", heading="Performance Novice")
    preview = fqhr.preview(third)
    assert [(h.text, h.answered) for h in preview.reading.headings] == [
        ("Halter Open", True), ("Performance Novice", False),
    ]
    fqhr.apply(third, agree(preview))
    assert fqhr.imports[-1].layout["headings"] == {
        "Performance SR Youth": "SR Youth", "Halter Open": "Open", "Performance Novice": "Novice",
    }


def test_nothing_is_applied_while_there_are_questions(fqhr):
    with pytest.raises(HTTPException) as refused:
        fqhr.apply(FIRST)
    assert refused.value.status_code == 409
    assert fqhr.imports == fqhr.added == []


def test_a_csv_teaches_nothing_and_forgets_nothing(fqhr):
    fqhr.apply(FIRST, agree(fqhr.preview(FIRST)))
    fqhr.apply(b"code,name,division\n1001-O,Mares,Open\n", filename="list.csv")
    assert fqhr.imports[-1].layout is None
    assert not fqhr.preview(FIRST).reading.needs_answer


def test_an_answer_takes_the_spelling_the_list_has(fqhr):
    fqhr.holds(on_list("1002-O", "Geldings", "All Breed"))
    preview = fqhr.preview(FIRST)
    answers = agree(preview, headings=[
        {"heading": "Halter Open", "division": " all   breed "}, {"heading": "Performance SR Youth", "division": None},
    ])
    preview = fqhr.preview(FIRST, answers)
    assert {r.division for r in preview.added} == {"All Breed"}
    assert preview.warnings == ["Left out, as answered: the 3 under Performance SR Youth."]


@pytest.mark.parametrize("answers", ["{", "[]", '{"code_look": "9-A", "headings": [{"heading": "Open", "division": " "}]}'])
def test_answers_that_cannot_be_read_are_refused(answers):
    with pytest.raises(HTTPException) as refused:
        uploads._answered(answers, [])
    assert refused.value.status_code == 422


# ── A list that starts giving codes ──────────────────────────────────────────


def test_a_class_with_no_code_takes_the_one_the_file_gives_it(fqhr):
    trail = on_list(None, "Senior Youth Trail", "Youth", notes="Rule Book, p. 44.")
    fqhr.holds(
        trail,
        on_list(None, "Barrel Race", "SR Youth"),
        # Two that say the same as one in the file: nobody can tell which it is.
        on_list(None, "Mares", "Open"), on_list(None, "Mares All Ages", "Open"),
    )
    answers = agree(fqhr.preview(FIRST))
    preview = fqhr.preview(FIRST, answers)

    assert [(c.before.name, c.after.code, c.after.name, c.fields) for c in preview.changed] == [
        ("Senior Youth Trail", "3001-Y", "Trail", ["code", "name", "division"]),
    ]
    assert [r.name for r in preview.retired] == ["Mares", "Mares All Ages", "Barrel Race"]
    assert len(preview.added) == 6

    fqhr.apply(FIRST, answers)
    assert fqhr.versions[trail.id].inactive_date is not None
    taken = next(v for v in fqhr.added if v.code == "3001-Y")
    assert isinstance(taken, AssociationStandardClassVersion)
    assert (taken.name, taken.division, taken.notes) == ("Trail", "SR Youth", "Rule Book, p. 44.")


def test_two_classes_of_the_same_words_are_told_apart_by_their_order():
    rows = [on_list(None, "Get of Sire", "Open"), on_list(None, "Sire and Get", "Open")]
    file = [ParsedClass(code=c, name=n, division="Open", sort_order=1) for c, n in (("20", "Sire and Get"), ("19", "Get of Sire"))]
    added, changed, retired, _unchanged, _kept = uploads._diff({uploads._key(r): r for r in rows}, file, HandWork())
    assert [(old.name, new.code) for old, new, _ in changed] == [("Sire and Get", "20"), ("Get of Sire", "19")]
    assert added == retired == []


def test_a_code_already_on_the_list_is_that_class_whatever_it_says():
    rows = [on_list("101", "Old Trail", "Open"), on_list(None, "Trail", "Open")]
    file = [ParsedClass(code="101", name="Trail", division="Open", sort_order=1)]
    added, changed, retired, _unchanged, _kept = uploads._diff({uploads._key(r): r for r in rows}, file, HandWork())
    assert [(old.name, new.name) for old, new, _ in changed] == [("Old Trail", "Trail")]
    assert (added, [r.name for r in retired]) == ([], ["Trail"])
