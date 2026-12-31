"""A show set up from its own show bill: what is trusted, matched and refused.

The model reads the bill; everything here is what happens either side of a
person reviewing that read. Four kinds of rule are pinned:

* **The read is cleaned, not trusted** (`normalize_showbill`). Structured outputs
  guarantee a shape, not a meaning -- a date that is not a date, a class
  pointing at a price that does not exist, an early rate with no deadline all
  have to come back as blanks the reviewer can see, never as values that look
  read off the page.
* **A match is a suggestion with a reason** (`match_judge`, `match_venue`,
  `match_association`, `prepare_draft`). A name is not an identity: one exact
  match is suggested, two people of one name are both offered and neither is
  picked.
* **Classes route the way the show's setup routes them** (`resolve_discipline`),
  with the heading the bill printed a class under taken as the better evidence.
* **The reviewed payload is refused whole, with every problem named**
  (`apply_problems`, `fee_problems`), because the person fixing it is looking at
  a table of a hundred-odd rows.

The SQL in `apply_import` is not tested here: the repo's tests run without a
database on purpose (see `tests/factories.py`).
"""
import asyncio
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from extraction.showbill import FEE_UNITS, SHOWBILL_SCHEMAS, normalize_showbill
from schemas import ShowBillImportApply, ShowBillImportStart
from showbill_import import (
    READ_TIMEOUT,
    apply_problems,
    class_fee_cents,
    effective_status,
    fee_codes,
    fee_problems,
    match_association,
    match_judge,
    match_venue,
    prepare_draft,
    resolve_discipline,
)


def raw_read(**overrides):
    """A minimal model read, shaped the way the structured output returns it."""
    base = {
        "show": {
            "name": "Splash of Color",
            "start_date": "2027-08-21",
            "end_date": "2027-08-22",
            "entry_deadline": None,
            "breed_association": "APHA",
            "show_number": None,
            "region": None,
            "venue_name": "Double F Arena",
            "venue_address": None,
            "venue_city": "Hinckley",
            "venue_state": "MN",
            "venue_zip": None,
            "shavings_ban_outside": True,
            "requires_coggins": True,
            "requires_health_certificate": None,
            "health_certificate_valid_days": None,
            "requires_vaccination": None,
        },
        "judges": [],
        "clubs": [],
        "class_rates": [],
        "classes": [],
        "fees": [],
        "futurities": [],
        "side_pots": [],
        "notes_for_exhibitors": "",
        "notes_for_office": "",
    }
    base.update(overrides)
    return base


def a_class(**overrides):
    base = {
        "date": "2027-08-21",
        "number": "1",
        "name": "Amateur Stallions All Ages",
        "discipline": "Halter",
        "bracket": "Amateur",
        "association_class_code": "AMH1",
        "rate_key": None,
        "club_codes": [],
        "is_championship": False,
        "futurity": "",
        "side_pots": [],
    }
    base.update(overrides)
    return base


# ── The schema the model is held to ───────────────────────────────────────────

def _objects(schema):
    """Every object schema in the tree, however deeply nested."""
    if isinstance(schema, dict):
        if schema.get("type") == "object":
            yield schema
        for value in schema.values():
            yield from _objects(value)
    elif isinstance(schema, list):
        for value in schema:
            yield from _objects(value)


def test_every_object_in_the_schema_is_closed_and_fully_required():
    """Structured outputs refuse a schema that leaves an object open or a
    property optional. That is a 400 on every upload, found only in production,
    so it is pinned here instead."""
    objects = list(_objects(list(SHOWBILL_SCHEMAS)))
    assert len(objects) > 5
    for obj in objects:
        assert obj["additionalProperties"] is False
        assert sorted(obj["required"]) == sorted(obj["properties"])


def test_the_schema_uses_no_constraint_structured_outputs_rejects():
    text = repr(SHOWBILL_SCHEMAS)
    for keyword in ("'minimum'", "'maximum'", "'minLength'", "'maxLength'", "'minItems'", "'maxItems'"):
        assert keyword not in text


def _union_properties(schema):
    """Every property typed as a union: a type list or an `anyOf`."""
    for obj in _objects(schema):
        for prop in obj["properties"].values():
            if isinstance(prop.get("type"), list) or "anyOf" in prop:
                yield prop


def test_the_schema_stays_under_the_union_limit():
    """The API refuses a structured-output schema with more than 16 union-typed
    properties -- "Schemas contains too many parameters with union types" -- as
    a 400 on every upload. Production hit it at 34. Optional text is a blank
    string, not a nullable one, to stay under it. Each pass's schema is a
    separate request, so each is held to the limit on its own."""
    for schema in SHOWBILL_SCHEMAS:
        assert len(list(_union_properties(schema))) <= 16


def test_the_passes_split_the_bill_between_them():
    """One schema for the whole bill compiles to a grammar the API refuses as
    too large, and so did the header with the stall periods in it
    (2026-11-18). Every top-level section must be read by exactly one pass.
    The futurities and side pots go with the
    classes, which name them; the stalls have a pass of their own."""
    header, classes, stalls = SHOWBILL_SCHEMAS
    for key in ("classes", "futurities", "side_pots"):
        assert key in classes["properties"] and key not in header["properties"]
    assert set(stalls["properties"]) == {"stall_notes", "stall_periods"}
    sections = [set(schema["properties"]) for schema in SHOWBILL_SCHEMAS]
    assert sum(len(x) for x in sections) == len(set().union(*sections))


def test_the_header_holds_only_what_the_app_has_a_place_for():
    """A read holds what the app can set up or show: anything else on the bill
    is said in the two notes, never in a field of its own. Every field added
    here must be tried against the API before it ships -- the header pass
    has been refused as "The compiled grammar is too large" before
    (docs/showbill-import.md)."""
    header, _classes, _stalls = SHOWBILL_SCHEMAS
    assert set(header["properties"]) == {
        "show", "judges", "clubs", "class_rates", "fees",
        "notes_for_exhibitors", "notes_for_office",
    }
    assert "staff" not in header["properties"]["show"]["properties"]
    # Each note for the step that holds it (2026-11-18): Paperwork's here,
    # the stall rules in the stall pass. Plain text, so no union is added.
    show = header["properties"]["show"]["properties"]
    assert show["vaccination_notes"]["type"] == "string"
    assert "stall_notes" not in show and "stalls_move_in" not in show
    assert set(header["properties"]["judges"]["items"]["properties"]) == {"first_name", "last_name", "associations"}


class _FakeStream:
    def __init__(self, response):
        self._response = response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get_final_message(self):
        return self._response


class _FakeClient:
    """Answers each pass in turn and records what it was asked."""

    def __init__(self, answers):
        self.calls = []
        self._answers = list(answers)
        self.beta = SimpleNamespace(messages=SimpleNamespace(stream=self._stream))

    def _stream(self, **kwargs):
        import json

        self.calls.append(kwargs)
        usage = SimpleNamespace(
            input_tokens=10, output_tokens=5, cache_creation_input_tokens=100, cache_read_input_tokens=0
        )
        return _FakeStream(
            SimpleNamespace(
                model="claude-opus-5",
                stop_reason="end_turn",
                usage=usage,
                content=[SimpleNamespace(type="text", text=json.dumps(self._answers.pop(0)))],
            )
        )


def test_the_class_pass_is_told_the_header_pass_rate_keys(monkeypatch):
    import asyncio

    from extraction import showbill

    header = {
        "show": {"name": "Paint-O-Rama"},
        "judges": [],
        "clubs": [],
        "class_rates": [
            {"key": "apha_open", "label": "APHA Open", "amount_cents": 900, "per_judge": True,
             "association_code": "", "printed_text": "$9 per judge"}
        ],
        "fees": [],
        "notes_for_exhibitors": "",
        "notes_for_office": "",
    }
    classes = {
        "classes": [
            {"date": "", "number": "1", "name": "Trail", "discipline": "Trail", "bracket": "Open",
             "association_class_code": "", "rate_key": "apha_open", "club_codes": [],
             "is_championship": False, "futurity": "", "side_pots": []}
        ],
        "futurities": [],
        "side_pots": [{"name": "Novice Jackpot", "description": "", "entry_fee_cents": 2500, "payback_percent": None}],
    }
    stalls = {
        "stall_notes": "No switching stalls.",
        "stall_periods": [
            {"name": "Games", "move_in": "2027-08-20 21:00", "move_out": "2027-08-22", "move_out_note": "",
             "move_in_notes": "", "reserve_by": "",
             "stalls": [{"kind": "box", "amount_cents": 5600, "early_amount_cents": 0,
                         "horses_per_tack_stall": 0, "notes": ""}],
             "early_move_in_pass": []}
        ],
    }
    client = _FakeClient([header, classes, stalls])
    monkeypatch.setattr(showbill, "_get_client", lambda: client)
    monkeypatch.setattr(showbill, "extraction_available", lambda: True)

    result = asyncio.run(showbill.extract_showbill(b"%PDF", "application/pdf", "bill.pdf"))

    assert result.succeeded, result.error_message
    assert len(client.calls) == 3
    first, second, third = client.calls
    assert first["output_config"]["format"]["schema"] is showbill.HEADER_SCHEMA
    assert second["output_config"]["format"]["schema"] is showbill.CLASSES_SCHEMA
    assert third["output_config"]["format"]["schema"] is showbill.STALLS_SCHEMA
    # Both passes read the same bill, uncached (see the note above HEADER_SCHEMA).
    assert first["messages"][0]["content"][0] == second["messages"][0]["content"][0]
    assert "cache_control" not in first["messages"][0]["content"][0]
    assert "apha_open ($9 per judge)" in second["messages"][0]["content"][1]["text"]
    assert result.fields["classes"][0]["rate_key"] == "apha_open"
    assert "warnings" not in result.fields
    # The stall pass's periods and shared rules reach the read.
    assert result.fields["show"]["stall_notes"] == "No switching stalls."
    assert [p["name"] for p in result.fields["stall_periods"]] == ["Games"]
    # The class pass's futurities and side pots reach the read.
    assert result.fields["side_pots"][0]["name"] == "Novice Jackpot"
    assert (result.input_tokens, result.output_tokens) == (330, 15)


_EMPTY_HEADER = {"show": {}, "judges": [], "clubs": [], "class_rates": [], "fees": [],
                 "notes_for_exhibitors": "", "notes_for_office": ""}
_EMPTY_CLASSES = {"classes": [], "futurities": [], "side_pots": []}
_EMPTY_STALLS = {"stall_notes": "", "stall_periods": []}


def test_supporting_documents_are_read_by_every_pass_after_the_bill(monkeypatch):
    """A rules sheet uploaded beside the bill (migration 201) reaches every
    pass, each document labelled, the bill first -- so the prompt's "Document 1
    is always the show bill" is true of every request."""
    import asyncio

    from extraction import showbill

    client = _FakeClient([_EMPTY_HEADER, _EMPTY_CLASSES, _EMPTY_STALLS])
    monkeypatch.setattr(showbill, "_get_client", lambda: client)
    monkeypatch.setattr(showbill, "extraction_available", lambda: True)

    rules = showbill.SupportingDocument(content=b"%PDF rules", mime_type="application/pdf", filename="rules.pdf")
    photo = showbill.SupportingDocument(content=b"\xff\xd8\xff", mime_type="image/jpeg", filename="stalls.jpg")
    result = asyncio.run(
        showbill.extract_showbill(b"%PDF bill", "application/pdf", "bill.pdf", supporting=[rules, photo])
    )

    assert result.succeeded, result.error_message
    first, second, third = client.calls
    assert first["messages"][0]["content"][:-1] == second["messages"][0]["content"][:-1]
    assert first["messages"][0]["content"][:-1] == third["messages"][0]["content"][:-1]
    content = first["messages"][0]["content"]
    assert [b["type"] for b in content] == ["text", "document", "text", "document", "text", "image", "text"]
    assert "Document 1 -- the show bill" in content[0]["text"] and "bill.pdf" in content[0]["text"]
    assert "Document 2" in content[2]["text"] and "rules.pdf" in content[2]["text"]
    assert "Document 3" in content[4]["text"] and "stalls.jpg" in content[4]["text"]
    assert "2 supporting documents" in content[-1]["text"]
    assert "2 supporting documents" in second["messages"][0]["content"][-1]["text"]


def test_a_bill_on_its_own_is_sent_as_it_always_was(monkeypatch):
    import asyncio

    from extraction import showbill

    client = _FakeClient([_EMPTY_HEADER, _EMPTY_CLASSES, _EMPTY_STALLS])
    monkeypatch.setattr(showbill, "_get_client", lambda: client)
    monkeypatch.setattr(showbill, "extraction_available", lambda: True)

    asyncio.run(showbill.extract_showbill(b"%PDF", "application/pdf", "bill.pdf"))

    content = client.calls[0]["messages"][0]["content"]
    assert [b["type"] for b in content] == ["document", "text"]
    assert content[1]["text"].startswith("Uploaded as 'bill.pdf'.")


def test_a_supporting_document_the_model_cannot_read_stops_the_read_before_any_tokens(monkeypatch):
    import asyncio

    from extraction import showbill

    client = _FakeClient([])
    monkeypatch.setattr(showbill, "_get_client", lambda: client)
    monkeypatch.setattr(showbill, "extraction_available", lambda: True)

    tiff = showbill.SupportingDocument(content=b"II*\x00", mime_type="image/tiff", filename="scan.tif")
    result = asyncio.run(showbill.extract_showbill(b"%PDF", "application/pdf", "bill.pdf", supporting=[tiff]))

    assert result.status == "unsupported_media"
    assert client.calls == []


def test_the_prompt_says_the_bill_wins_a_disagreement():
    """Transcribe, never guess: where a rules sheet and the bill disagree the
    read keeps the bill's value."""
    from extraction.showbill import SYSTEM_PROMPT

    assert "Document 1 is always the show bill" in SYSTEM_PROMPT
    assert "take the show bill's value." in SYSTEM_PROMPT


def test_the_prompt_prices_team_classes_from_a_rate_named_for_their_kind():
    """WSCA's 2026 entry fee table printed "DOUBLE CLASS $40" and named no
    classes; the read left Tandem Bareback, Rescue Race and Ribbon Race with no
    rate, and they were made at $0."""
    from extraction.showbill import CLASSES_SCHEMA, SYSTEM_PROMPT

    assert '"Double class"' in SYSTEM_PROMPT
    assert "tandem bareback, ribbon race, rescue race" in SYSTEM_PROMPT
    rate_key = CLASSES_SCHEMA["properties"]["classes"]["items"]["properties"]["rate_key"]
    assert "double class" in rate_key["description"]


def test_a_failed_class_pass_fails_the_read(monkeypatch):
    import asyncio

    from extraction import showbill

    client = _FakeClient([{"show": {}, "judges": [], "clubs": [], "class_rates": [], "fees": [],
                           "notes_for_exhibitors": "", "notes_for_office": ""}])

    def stream(**kwargs):
        if client.calls:
            raise RuntimeError("boom")
        return _FakeClient._stream(client, **kwargs)

    client.beta.messages.stream = stream
    monkeypatch.setattr(showbill, "_get_client", lambda: client)
    monkeypatch.setattr(showbill, "extraction_available", lambda: True)

    result = asyncio.run(showbill.extract_showbill(b"%PDF", "application/pdf", "bill.pdf"))

    assert not result.succeeded
    assert "RuntimeError" in result.error_message
    assert result.input_tokens == 110  # the header pass was still billed


def test_a_blank_text_field_reads_as_not_printed():
    """Optional text comes back as "" rather than null; the review screen must
    still see None, exactly as it did when those fields were nullable."""
    fields = normalize_showbill(
        {
            "show": {"name": "", "venue_city": "  ", "start_date": "", "breed_association": None},
            "judges": [{"first_name": "Pat", "last_name": "Lee", "associations": []}],
            "clubs": [{"code": "WSCA", "name": "", "fee_amount_cents": None, "fee_unit": None, "fee_text": ""}],
            "class_rates": [
                {"key": "open", "label": "Open", "amount_cents": 900, "per_judge": True,
                 "association_code": "", "printed_text": "$9 per judge"}
            ],
            "classes": [
                {"date": "", "number": "", "name": "Trail", "discipline": "", "bracket": "",
                 "association_class_code": "", "rate_key": "", "club_codes": [],
                 "is_championship": False, "futurity": "", "side_pots": []}
            ],
            "fees": [
                {"label": "Stall", "amount_cents": 9000, "unit": "per_stall", "notes": "",
                 "early_amount_cents": None, "early_deadline": "", "min_quantity": None}
            ],
            "notes_for_exhibitors": "  ",
            "notes_for_office": "",
        }
    )
    assert fields["show"]["name"] is None
    assert (fields["notes_for_exhibitors"], fields["notes_for_office"]) == (None, None)
    assert fields["show"]["venue_city"] is None
    assert fields["show"]["start_date"] is None
    assert fields["clubs"][0]["name"] is None
    assert fields["class_rates"][0]["association_code"] is None
    cls = fields["classes"][0]
    assert (cls["date"], cls["number"], cls["discipline"], cls["rate_key"]) == (None,) * 4
    assert fields["fees"][0]["notes"] is None
    assert fields["fees"][0]["early_deadline"] is None


def test_the_withdrawn_fee_units_are_not_offered_to_the_model():
    assert "per_class_per_horse" not in FEE_UNITS
    assert "percent_of_entry" not in FEE_UNITS


# ── Cleaning the read ─────────────────────────────────────────────────────────

def test_a_date_that_is_not_a_date_is_blanked():
    read = normalize_showbill(raw_read(classes=[a_class(date="Saturday")]))
    assert read["classes"][0]["date"] is None


def test_a_reversed_date_range_is_left_for_the_reviewer_rather_than_guessed():
    show = raw_read()["show"] | {"start_date": "2027-08-22", "end_date": "2027-08-21"}
    read = normalize_showbill(raw_read(show=show))
    assert read["show"]["start_date"] is None and read["show"]["end_date"] is None


def test_a_class_pointing_at_a_rate_that_does_not_exist_comes_back_unpriced():
    read = normalize_showbill(
        raw_read(
            class_rates=[
                {"key": "open", "label": "Open", "amount_cents": 900, "per_judge": True,
                 "association_code": None, "printed_text": "$9 per judge"},
            ],
            classes=[a_class(rate_key="open"), a_class(number="2", name="Yearling Stallions", rate_key="youth")],
        )
    )
    assert read["classes"][0]["rate_key"] == "open"
    assert read["classes"][1]["rate_key"] is None


def test_an_early_rate_without_its_deadline_is_dropped_not_half_kept():
    """The fee editors refuse half a pair; a read must not smuggle one in."""
    read = normalize_showbill(
        raw_read(
            fees=[
                {"label": "Stall", "amount_cents": 9000, "unit": "per_stall", "notes": None,
                 "early_amount_cents": 7500, "early_deadline": None, "min_quantity": None},
            ]
        )
    )
    fee = read["fees"][0]
    assert fee["early_amount_cents"] is None and fee["early_deadline"] is None


def test_the_region_is_kept_as_the_bill_prints_it():
    show = raw_read()["show"] | {"region": "  Zone 7 "}
    assert normalize_showbill(raw_read(show=show))["show"]["region"] == "Zone 7"


def test_a_read_made_before_migration_225_keeps_its_zone_as_the_region():
    show = raw_read()["show"] | {"region": None, "apha_zone": 9}
    assert normalize_showbill(raw_read(show=show))["show"]["region"] == "9"


def test_a_club_printed_twice_is_one_club():
    club = {"code": "WSCA", "name": None, "fee_amount_cents": None, "fee_unit": None, "fee_text": None}
    read = normalize_showbill(raw_read(clubs=[club, club | {"code": "wsca"}]))
    assert len(read["clubs"]) == 1


def test_whitespace_in_a_printed_name_is_folded():
    read = normalize_showbill(raw_read(classes=[a_class(name="  Amateur   Stallions\nAll Ages ")]))
    assert read["classes"][0]["name"] == "Amateur Stallions All Ages"


# ── The read's status ─────────────────────────────────────────────────────────

NOW = datetime(2027, 3, 1, 12, 0, tzinfo=timezone.utc)


def test_a_read_still_running_is_pending():
    assert effective_status("pending", NOW - timedelta(minutes=3), NOW) == "pending"


def test_a_read_nobody_finished_is_reported_as_failed_rather_than_spinning_forever():
    assert effective_status("pending", NOW - READ_TIMEOUT - timedelta(seconds=1), NOW) == "failed"


def test_a_finished_read_is_never_rewritten_by_its_age():
    assert effective_status("succeeded", NOW - timedelta(days=30), NOW) == "succeeded"


# ── Matching names against the registry ───────────────────────────────────────

def judge(first, last):
    return SimpleNamespace(id=uuid4(), first_name=first, last_name=last)


def test_one_exact_name_match_is_suggested_and_says_why():
    josh = judge("Josh", "Tjosaas")
    match = match_judge("JOSH", "Tjosaas", [josh, judge("Tim", "Crowley")])
    assert match["suggested_judge_id"] == josh.id
    assert match["matched_on"] == "name"


def test_two_people_of_one_name_are_both_offered_and_neither_picked():
    a, b = judge("Sarah", "Johnson"), judge("Sarah", "Johnson")
    match = match_judge("Sarah", "Johnson", [a, b])
    assert match["suggested_judge_id"] is None
    assert set(match["candidate_judge_ids"]) == {a.id, b.id}


def test_a_different_first_name_is_a_candidate_never_a_suggestion():
    timothy = judge("Timothy", "Crowley")
    match = match_judge("Tim", "Crowley", [timothy])
    assert match["suggested_judge_id"] is None
    assert match["candidate_judge_ids"] == [timothy.id]


def test_punctuation_and_case_do_not_hide_a_match():
    leigh = judge("Leigh Ann", "Skurupey")
    assert match_judge("Leigh-Ann", "SKURUPEY", [leigh])["suggested_judge_id"] == leigh.id


def venue(name, city=None):
    return SimpleNamespace(id=uuid4(), name=name, city=city)


def test_a_venue_is_matched_by_name():
    arena = venue("Double F Arena", "Hinckley")
    assert match_venue("double f arena", None, [arena, venue("Other")]) == arena.id


def test_two_venues_of_one_name_need_the_city_to_agree():
    here, there = venue("County Fairgrounds", "Hinckley"), venue("County Fairgrounds", "Pine City")
    assert match_venue("County Fairgrounds", None, [here, there]) is None
    assert match_venue("County Fairgrounds", "Pine City", [here, there]) == there.id


def assoc(code, name, kind="club"):
    return SimpleNamespace(id=uuid4(), code=code, name=name, association_type=kind)


def test_an_association_is_found_by_code_then_by_name():
    wsca = assoc("WSCA", "Western Saddle Clubs Association")
    rows = [wsca, assoc("NSBA", "National Snaffle Bit Association")]
    assert match_association("wsca", None, rows) == wsca.id
    assert match_association(None, "Western Saddle Clubs Association", rows) == wsca.id
    assert match_association("XYZ", "Nobody", rows) is None


# ── Routing classes ───────────────────────────────────────────────────────────

def test_a_capitalised_heading_rescues_a_class_name_that_says_nothing():
    """"Yearling Fillies" says nothing of halter until it is read under HALTER --
    and HALTER is not a keyword the classifier knows, so the heading is matched
    against the app's discipline names in any case."""
    assert resolve_discipline("HALTER", "Yearling Fillies") == ("Halter", "placement")


def test_the_class_name_wins_only_where_it_names_a_more_specific_form_of_the_heading():
    assert resolve_discipline("TRAIL", "Amateur In-Hand Trail")[0] == "In-Hand Trail"
    assert resolve_discipline("HALTER", "Performance Halter Mares")[0] == "Performance Halter"


def test_a_known_heading_wins_where_the_class_name_misleads():
    """Both from the MNSPHC bill: the name alone routes each to plain Trail."""
    assert resolve_discipline("RANCH TRAIL", "All Breed Ranch WT Trail All Ages")[0] == "Ranch Trail"
    assert resolve_discipline("LEAD LINE", "All Breed Youth Lead Line Trail Ages 3-8")[0] == "Lead Line"


def test_the_class_name_is_used_when_there_is_no_heading():
    assert resolve_discipline(None, "Amateur Western Pleasure") == ("Western Pleasure", "placement")


def test_an_unknown_heading_is_kept_rather_than_dumped_in_unassigned():
    discipline, score_type = resolve_discipline("COSTUME CLASS", "Walk-Trot 11-18")
    assert discipline == "Costume Class"
    assert score_type == "placement"


def test_nothing_to_go_on_is_unassigned():
    assert resolve_discipline(None, "Class Seventeen") == ("Unassigned", "placement")


def test_a_per_judge_rate_is_multiplied_out_and_a_flat_one_is_not():
    assert class_fee_cents(900, True, 4) == 3600
    assert class_fee_cents(1000, False, 4) == 1000


def test_a_breed_association_among_the_clubs_is_one_the_show_runs_under_too():
    apha = assoc("APHA", "American Paint Horse Association", kind="breed")
    aqha = assoc("AQHA", "American Quarter Horse Association", kind="breed")
    nsba = assoc("NSBA", "National Snaffle Bit Association")

    def named(breed, *clubs, **marks):
        read = raw_read(
            clubs=[{"code": c, "name": None, "fee_amount_cents": None, "fee_unit": None, "fee_text": None} for c in clubs],
            classes=[a_class(club_codes=list(clubs))],
        )
        read["show"]["breed_association"] = breed
        resolved = prepare_draft(normalize_showbill(read), associations=[apha, aqha, nsba], judges=[], venues=[])
        return resolved["breed_association_id"], resolved["breed_association_ids"], resolved["classes"][0]

    first, every, marked = named("APHA", "NSBA", "AQHA", "APHA")
    assert (first, every) == (apha.id, [apha.id, aqha.id])
    # Not a club the registry lacks, for the office to request.
    assert (marked["club_association_ids"], marked["unknown_club_codes"]) == ([nsba.id], [])
    assert named("OPEN", "NSBA")[:2] == (None, [])
    assert named(None, "AQHA")[:2] == (None, [aqha.id])


def test_the_reader_is_told_what_a_show_under_two_associations_looks_like():
    from extraction.showbill import SYSTEM_PROMPT

    assert "A show approved by more than one breed association" in SYSTEM_PROMPT
    assert "each other one is listed in `clubs` by its code" in SYSTEM_PROMPT


def test_prepare_draft_matches_the_breed_body_clubs_and_championships():
    apha = assoc("APHA", "American Paint Horse Association", kind="breed")
    wsca = assoc("WSCA", "Western Saddle Clubs Association")
    read = normalize_showbill(
        raw_read(
            clubs=[
                {"code": "WSCA", "name": None, "fee_amount_cents": None, "fee_unit": None, "fee_text": None},
                {"code": "APHA", "name": None, "fee_amount_cents": None, "fee_unit": None, "fee_text": None},
            ],
            classes=[
                a_class(club_codes=["WSCA", "NSBA"]),
                a_class(number="2-3", name="Grand & Reserve Amateur Stallions", is_championship=True),
            ],
        )
    )
    resolved = prepare_draft(read, associations=[apha, wsca], judges=[], venues=[])

    assert resolved["breed_association_id"] == apha.id
    # APHA listed among the clubs is the breed body named again, not an overlay.
    assert resolved["clubs"][0]["association_id"] == wsca.id
    assert resolved["clubs"][1] == {"association_id": None, "is_breed_association": True}
    first, championship = resolved["classes"]
    assert first["club_association_ids"] == [wsca.id]
    assert first["unknown_club_codes"] == ["NSBA"]
    assert championship["entered_by_qualification"] is True


# ── Refusing a reviewed payload ───────────────────────────────────────────────

def payload(**overrides):
    base = {
        "show": {
            "name": "Splash of Color",
            "start_date": "2027-08-21",
            "end_date": "2027-08-22",
        },
        "classes": [],
        "fees": [],
    }
    base.update(overrides)
    return ShowBillImportApply.model_validate(base)


def cls(name, day="2027-08-21", clubs=()):
    return {"class_date": day, "class_name": name, "club_association_ids": [str(c) for c in clubs]}


def test_a_clean_payload_has_no_problems():
    body = payload(classes=[cls("Yearling Stallions"), cls("Yearling Stallions", day="2027-08-22")])
    assert apply_problems(body) == []


def test_the_same_class_twice_on_one_day_is_refused_and_named():
    body = payload(classes=[cls("Yearling Stallions"), cls("yearling  stallions")])
    problems = apply_problems(body)
    assert len(problems) == 1 and "Yearling" in problems[0]


def test_a_class_outside_the_show_dates_is_refused():
    problems = apply_problems(payload(classes=[cls("Trail", day="2027-08-25")]))
    assert "outside the show's dates" in problems[0]


def test_a_class_marked_for_a_club_the_show_is_not_sanctioned_by_is_refused():
    wsca = uuid4()
    assert apply_problems(payload(classes=[cls("WSCA Barrels", clubs=[wsca])]))
    sanctioned = payload(
        clubs=[{"association_id": str(wsca)}],
        classes=[cls("WSCA Barrels", clubs=[wsca])],
    )
    assert apply_problems(sanctioned) == []


def test_a_new_judge_needs_both_names():
    body = payload(judges=[{"first_name": "Josh"}])
    assert any("first and last name" in p for p in apply_problems(body))


def test_a_new_venue_needs_a_name():
    assert any("venue" in p for p in apply_problems(payload(venue={"city": "Hinckley"})))


def test_all_problems_are_reported_together():
    body = payload(
        judges=[{"last_name": "Crowley"}],
        classes=[cls("Trail"), cls("Trail"), cls("Reining", day="2027-09-01")],
    )
    assert len(apply_problems(body)) == 3


def test_a_reversed_show_date_range_never_reaches_the_checks():
    with pytest.raises(ValidationError):
        payload(show={"name": "x", "start_date": "2027-08-22", "end_date": "2027-08-21"})


def test_the_fee_editors_rules_apply_to_every_row_by_name():
    body = payload(
        fees=[
            {"label": "Stall", "amount_cents": 9000, "unit": "per_stall", "early_amount_cents": 7500},
            {"label": "Tack stall", "amount_cents": 5000, "unit": "per_stall", "min_quantity": 2},
            {"label": "Shavings", "amount_cents": 1000, "unit": "per_bag", "min_quantity": 2},
        ]
    )
    problems = fee_problems(body)
    assert len(problems) == 2
    assert problems[0].startswith("Stall:") and problems[1].startswith("Tack stall:")


def test_fee_codes_are_unique_within_the_show():
    fees = [("Office", "per_horse"), ("office", "per_horse"), ("Office!", "flat"), ("RV / hook-up", "flat")]
    assert fee_codes(fees) == ["office", "office_2", "office_3", "rv_hook_up"]


def test_the_main_lodging_lines_take_the_lodging_steps_own_codes():
    """The MNSPHC bill's order: the horse stall is the Stalls slot, the
    early-arrival stall is the Early Move-In Pass, the tack stall an extra
    line beside them, and the late-departure hook-up a second camping option
    (2026-11-18: the Camping card lists several)."""
    fees = [
        ("Early arrival — stall", "per_stall"),
        ("Horse stall", "per_stall"),
        ("Tack stall", "per_stall"),
        ("Shavings", "per_bag"),
        ("Electrical hook-up (whole show)", "per_show"),
        ("Late departure — hook-up", "per_show"),
    ]
    assert fee_codes(fees) == [
        "early_move_in",
        "stall",
        "tack_stall",
        "shavings",
        "camping",
        "camping_late_departure_hook_up",
    ]


def test_a_bill_with_no_main_stall_line_does_not_fill_the_stalls_slot():
    assert fee_codes([("Early arrival stall", "per_stall")]) == ["early_move_in"]


def test_only_the_first_early_stall_line_is_the_early_move_in_pass():
    """A second early-arrival stall is a line of its own, and is never handed
    `early_arrival_stall`, the code the Lodging step reads as the pass."""
    fees = [
        ("Stall", "per_stall"),
        ("Early arrival stall (Wednesday)", "per_stall"),
        ("Early arrival stall", "per_stall"),
    ]
    assert fee_codes(fees) == ["stall", "early_move_in", "early_arrival_stall_2"]


@pytest.mark.parametrize(
    "label",
    ["Priority move-in — stall", "Early move-in stall", "Move in early (per stall)"],
)
def test_a_priority_or_early_move_in_stall_is_the_pass_not_the_stall(label):
    assert fee_codes([(label, "per_stall"), ("Stall", "per_stall")]) == ["early_move_in", "stall"]


def test_early_lines_that_are_not_a_stall_are_not_the_pass():
    """Early arrival is sold by the night, by the hook-up and as a tack stall
    too; the pass is the per-stall line, so those keep a code of their own --
    the hook-up a camping option, the only one this bill prices."""
    fees = [
        ("Early arrival — night", "per_night"),
        ("Early arrival — electrical hook-up", "per_show"),
        ("Early arrival tack stall", "per_stall"),
    ]
    assert fee_codes(fees) == [
        "early_arrival_night",
        "camping",
        "early_arrival_tack_stall",
    ]


def test_no_other_fee_is_handed_a_lodging_slot_code():
    """A flat "Camping" note would otherwise be claimed by the Lodging step's
    camping card and edited as though it were the booked line."""
    assert fee_codes([("Camping", "flat"), ("Stall", "flat")]) == ["camping_2", "stall_2"]


# --- Cancelling an upload ------------------------------------------------------


class _CancelSession:
    """Answers the cancel's one locked read, then records the delete."""

    def __init__(self, row):
        self._row = row
        self.statements = []
        self.committed = False

    async def execute(self, statement):
        self.statements.append(statement)
        return SimpleNamespace(one_or_none=lambda: self._row)

    async def commit(self):
        self.committed = True


def _cancel(row, user_id, role="SHOW_MANAGER"):
    import asyncio

    from routers.show_bill_imports import cancel_import

    db = _CancelSession(row)
    try:
        response = asyncio.run(cancel_import(uuid4(), x_user_id=str(user_id), x_user_role=role, db=db))
    except Exception as exc:  # noqa: BLE001 - the test reads the HTTPException
        return db, exc
    return db, response


def _deleted(db) -> bool:
    return any(getattr(s, "is_delete", False) for s in db.statements)


def test_an_upload_that_is_not_a_show_yet_is_cancelled_by_whoever_uploaded_it():
    owner = uuid4()
    db, response = _cancel(SimpleNamespace(created_by_user_id=owner, show_id=None), owner)

    assert response.status_code == 204
    assert _deleted(db) and db.committed
    # Locked as Create locks it, so the two cannot both happen.
    assert db.statements[0]._for_update_arg is not None


def test_somebody_else_cannot_cancel_an_upload_but_an_admin_can():
    from fastapi import HTTPException

    row = SimpleNamespace(created_by_user_id=uuid4(), show_id=None)
    db, exc = _cancel(row, uuid4())
    assert isinstance(exc, HTTPException) and exc.status_code == 404
    assert not _deleted(db)

    db, response = _cancel(row, uuid4(), role="ADMIN")
    assert response.status_code == 204 and _deleted(db)


def test_an_upload_a_show_was_made_from_is_kept_as_the_record_of_it():
    from fastapi import HTTPException

    owner, show_id = uuid4(), uuid4()
    db, exc = _cancel(SimpleNamespace(created_by_user_id=owner, show_id=show_id), owner)

    assert isinstance(exc, HTTPException) and exc.status_code == 409
    assert exc.detail["show_id"] == str(show_id)
    assert not _deleted(db) and not db.committed


def test_a_missing_upload_is_not_found():
    from fastapi import HTTPException

    _, exc = _cancel(None, uuid4(), role="ADMIN")
    assert isinstance(exc, HTTPException) and exc.status_code == 404


def test_a_bills_parking_and_other_permits_are_permits_never_the_camping_line():
    """WSCA 2026 (2026-11-18): "Parking Permit (Non-Electrical)" priced for the
    show took the camping slot, so the Lodging step called it camping. Each
    permit is the *Parking & permits* card's (`permit_`)."""
    fees = [
        ("Parking Permit (Non-Electrical)", "per_show"),
        ("Full Show Electrical (Wed - Mon)", "per_show"),
        ("Side by Side Permit", "per_show"),
        ("Golf cart", "per_day"),
    ]
    assert fee_codes(fees) == [
        "permit_parking_permit_non_electrical",
        "camping",
        "permit_side_by_side_permit",
        "permit_golf_cart",
    ]


def test_each_electrical_option_a_bill_prices_is_a_camping_option():
    """WSCA sells electrical for the full show, Wed-Fri and Fri-Mon at three
    prices: the first keeps the camping slot's code, the others `camping_`, so
    the Lodging step's *Camping* card lists all three."""
    fees = [
        ("Full Show Electrical (Wed - Mon)", "per_show"),
        ("Wednesday - Friday Electrical", "per_show"),
        ("Late Friday - Monday Electrical", "per_show"),
        ("4H Carryover", "flat"),
    ]
    assert fee_codes(fees) == [
        "camping",
        "camping_wednesday_friday_electrical",
        "camping_late_friday_monday_electrical",
        "4h_carryover",
    ]


def test_division_ages_are_read_and_cleaned():
    """Migration 212: the riders' ages a bill states for its divisions. 0 is
    "no bound on that side"; a division with neither, or backwards, or twice
    in two spellings, is not kept."""
    fields = normalize_showbill(
        raw_read(
            divisions=[
                {"name": "PW", "age_min": 0, "age_max": 10},
                {"name": "Jr.", "age_min": 11, "age_max": 13},
                {"name": "Jr", "age_min": 11, "age_max": 13},
                {"name": "Sr++", "age_min": 50, "age_max": 0},
                {"name": "Open", "age_min": 0, "age_max": 0},
                {"name": "Int.", "age_min": 17, "age_max": 14},
                {"name": "", "age_min": 5, "age_max": 9},
            ]
        )
    )
    assert fields["divisions"] == [
        {"name": "PW", "age_min": None, "age_max": 10},
        {"name": "Jr.", "age_min": 11, "age_max": 13},
        {"name": "Sr++", "age_min": 50, "age_max": None},
    ]
    assert normalize_showbill(raw_read())["divisions"] == []


def test_division_ages_ride_the_apply_payload():
    from schemas import ShowBillImportDivision

    assert "divisions" in ShowBillImportApply.model_fields
    jr = ShowBillImportDivision.model_validate({"name": "Jr.", "age_min": 11, "age_max": 13})
    pw = ShowBillImportDivision.model_validate({"name": "PW", "age_max": 10})
    assert [(d.name, d.age_min, d.age_max) for d in (jr, pw)] == [("Jr.", 11, 13), ("PW", None, 10)]
    with pytest.raises(ValidationError):
        ShowBillImportDivision.model_validate({"name": "Int.", "age_min": 17, "age_max": 14})


# ── The organization a bill is uploaded for (migration 253) ──────────────────

ME, CLUB, OTHER_CLUB = uuid4(), uuid4(), uuid4()


def _works_for(monkeypatch, **plans):
    """The person uploading works for Club and Other Club, on these plans."""
    import show_companies

    async def member_companies(db, user_id):
        return [(CLUB, None, "Club"), (OTHER_CLUB, None, "Other Club")]

    async def plan_states(db, ids, on=None):
        return {cid: (plans["club" if cid == CLUB else "other"], None) for cid in ids}

    async def owes_nothing(db, cid):
        return None

    monkeypatch.setattr(show_companies, "_member_companies", member_companies)
    monkeypatch.setattr(show_companies, "plan_states", plan_states)
    monkeypatch.setattr(show_companies, "settle_up_block", owes_nothing)


def _upload(monkeypatch, company_id):
    """Post one PDF. Answers with the row written, or raises the refusal; and
    whether the file was ever looked at. No read is started."""
    from routers import show_bill_imports as router

    looked_at, rows = [], []

    async def content():
        looked_at.append(True)
        return b"%PDF-1.4 a bill"

    async def nothing():
        rows[0].id = rows[0].id or uuid4()

    monkeypatch.setattr(router, "extraction_available", lambda: True)
    monkeypatch.setattr(router, "start_read", lambda import_id: None)
    call = router.upload_show_bill.__wrapped__(
        request=None,
        file=SimpleNamespace(filename="bill.pdf", read=content),
        supporting=[],
        company_id=company_id,
        x_user_id=str(ME),
        x_user_role="SHOW_MANAGER",
        db=SimpleNamespace(add=rows.append, flush=nothing, commit=nothing),
    )
    try:
        return asyncio.run(call), rows, looked_at
    except HTTPException as refusal:
        return refusal, rows, looked_at


def test_an_upload_keeps_the_organization_it_is_for(monkeypatch):
    _works_for(monkeypatch, club="pro", other="basic")
    out, rows, _ = _upload(monkeypatch, CLUB)
    assert rows[0].company_id == CLUB and out.company_id == CLUB
    # A page from before the question sends none, and is still taken: Create asks.
    out, rows, _ = _upload(monkeypatch, None)
    assert rows[0].company_id is None and out.status == "pending"


@pytest.mark.parametrize(
    "plan, why",
    [("free", "on Basic or Pro"), ("basic", "Club isn't on it yet")],
    ids=["one that can't set up a show", "one whose plan doesn't read show bills"],
)
def test_an_organization_that_cannot_use_the_read_is_refused_before_it(monkeypatch, plan, why):
    """A read costs money, and Create would refuse the show in the end. Their
    other club being on Pro is no help to this one."""
    _works_for(monkeypatch, club=plan, other="pro")
    refusal, rows, looked_at = _upload(monkeypatch, CLUB)
    assert refusal.status_code == 403 and why in refusal.detail
    assert rows == [] and looked_at == []


@pytest.mark.parametrize("made_for, refused", [(CLUB, True), (OTHER_CLUB, False)], ids=["Basic", "Pro"])
def test_create_asks_the_plan_of_the_organization_the_show_is_for(monkeypatch, made_for, refused):
    """The confirm page can say another organization than the upload did, so a
    bill read for a Pro club must not become a Basic one's show."""
    import showbill_import

    _works_for(monkeypatch, club="basic", other="pro")
    row = SimpleNamespace(created_by_user_id=ME, status="succeeded", show_id=None)
    asked = []

    class Db:
        async def execute(self, _statement):
            return SimpleNamespace(one_or_none=lambda: row)

    async def past_the_gate(db, company_id):
        asked.append(company_id)
        raise RuntimeError("past the gate")

    monkeypatch.setattr(showbill_import, "load_defaults", past_the_gate)
    body = payload()
    body.show.company_id = made_for
    with pytest.raises(HTTPException if refused else RuntimeError) as stopped:
        asyncio.run(showbill_import.apply_import(uuid4(), body, user_id=ME, user_role="SHOW_MANAGER", db=Db()))
    if refused:
        assert stopped.value.status_code == 403 and "Club isn't on it yet" in stopped.value.detail
    assert asked == ([] if refused else [OTHER_CLUB])


@pytest.mark.parametrize(
    "said, made_for", [(None, CLUB), (OTHER_CLUB, OTHER_CLUB)], ids=["left as it was", "changed on the confirm page"]
)
def test_the_show_is_for_the_organization_its_bill_was_uploaded_for(monkeypatch, said, made_for):
    import showbill_draft
    import showbill_import

    row = SimpleNamespace(
        created_by_user_id=ME, status="succeeded", show_id=None, company_id=CLUB, extracted=raw_read(judges=[]),
    )
    row.extracted["show"]["venue_name"] = None

    class Db:
        async def execute(self, _statement):
            return SimpleNamespace(one_or_none=lambda: row)

    day = date(2027, 5, 1)
    bill = {"show": {"name": "Spring", "start_date": day, "end_date": day}}
    made = []

    async def apply(import_id, body, **_):
        made.append(body.show.company_id)
        return uuid4()

    async def nobody(*_, **__):
        return []

    for name in ("_associations", "require_breeds", "require_clubs", "settle_lines"):
        monkeypatch.setattr(showbill_import, name, nobody)
    monkeypatch.setattr(showbill_draft, "draft_from_read", lambda *_, **__: SimpleNamespace(payload=lambda **_: bill))
    monkeypatch.setattr(showbill_import, "apply_import", apply)
    start = ShowBillImportStart(name="Spring", start_date=day, end_date=day, company_id=said)
    asyncio.run(
        showbill_import.create_show_from_read(uuid4(), start, user_id=ME, user_role="SHOW_MANAGER", db=Db())
    )
    assert made == [made_for]
