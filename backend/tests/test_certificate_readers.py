"""AQHA's and APHA's certificate readers: what is asked for, and how the answer
is tidied before anybody sees it. The certificates here are made up; how well
real ones are read is measured by hand (docs/design/accounts.md)."""
import asyncio
import json
from datetime import date
from types import SimpleNamespace

import pytest

import extraction.certificates.common as common
from extraction.certificates import READERS
from extraction.certificates.apha import APHA
from extraction.certificates.aqha import AQHA
from extraction.certificates.common import clean_answer, schema_for, tidy_name
from extraction.common import STATUS_FAILED, STATUS_SUCCEEDED, STATUS_UNSUPPORTED_MEDIA

TODAY = date(2026, 12, 24)
PDF = [(b"%PDF", "application/pdf")]


def answer(layout=APHA, document="this_certificate", **fields):
    return {
        "document": document, "issued_by": layout.name,
        **{name: {"value": None, "status": "not_on_page"} for name in layout.fields},
        **{name: dict(zip(("value", "status"), pair)) for name, pair in fields.items()},
    }


def read(layout=APHA, **fields):
    return clean_answer(answer(layout, **fields), layout, TODAY)["values"]


def test_aqha_and_apha_have_readers_and_ask_only_for_what_they_print():
    assert set(READERS) == {"AQHA", "APHA"}
    assert not {"pattern", "registration_type"} & set(AQHA.fields)
    for layout in (AQHA, APHA):
        schema = schema_for(layout)
        assert set(schema["required"]) == set(schema["properties"]) == {"document", "issued_by", *layout.fields}


@pytest.mark.parametrize("printed, kept", [
    ("ZIP N ZOOM", "Zip N Zoom"),
    ("DOC'S LITTLE O'LENA", "Doc's Little O'Lena"),
    ("RB CODE BLUE III", "RB Code Blue III"),
    ("MR  SPARKY JR", "Mr Sparky Jr"),
    ("Zips ChocolateChip", "Zips ChocolateChip"),
])
def test_a_name_in_capitals_is_written_as_the_other_horses_are(printed, kept):
    assert tidy_name(printed) == kept


@pytest.mark.parametrize("name, value, status, expected", [
    ("registration_number", "01 234 567", "read", ("1234567", "read")),
    ("registration_number", "12", "read", ("12", "check")),
    ("registration_number", "01234567", "check", ("1234567", "check")),
    ("registration_type", "REGULAR REGISTRY", "read", ("Regular Registry", "read")),
    ("registration_type", "SOLID PAINT-BRED", "read", ("Solid Paint-Bred", "read")),
    ("sex", "FILLY", "read", ("Mare", "read")),
    # A colt's papers may never have gone back when it was gelded.
    ("sex", "COLT", "read", ("Stallion", "check")),
    ("sex", "RIDGLING", "read", (None, "unreadable")),
    ("foaling_date", "2023-02-30", "read", (None, "unreadable")),
    ("foaling_date", "2027-01-01", "read", (None, "unreadable")),
    ("foaling_date", "2023-04-03", "read", ("2023-04-03", "read")),
    ("color", "RED ROAN", "read", ("Red roan", "read")),
    # Solid is an answer: there is no pattern to ask for.
    ("pattern", "SOLID", "read", (None, "read")),
    ("sire_name", "", "read", (None, "unreadable")),
    ("dam_name", "GUESSED", "unreadable", (None, "unreadable")),
])
def test_each_field_is_checked_again(name, value, status, expected):
    got = read(**{name: (value, status)})[name]
    assert (got["value"], got["status"]) == expected


def test_nothing_is_taken_from_the_wrong_paper():
    for document in ("other_certificate", "not_a_certificate", "nonsense"):
        out = clean_answer(answer(document=document, name=("ZIP", "read")), APHA, TODAY)
        assert out["values"] == {} and out["document"] != "this_certificate"


# ── The call ─────────────────────────────────────────────────────────────────


@pytest.fixture
def claude(monkeypatch):
    fake = SimpleNamespace(asked=None, stop="end_turn", text=json.dumps(answer(name=("ZIP N ZOOM", "read"))), error=None)

    class Stream:
        async def __aenter__(self):
            if fake.error:
                raise fake.error
            return self

        async def __aexit__(self, *_):
            return False

        async def get_final_message(self):
            return SimpleNamespace(
                stop_reason=fake.stop, model="m",
                content=[SimpleNamespace(type="thinking"), SimpleNamespace(type="text", text=fake.text)],
                usage=SimpleNamespace(
                    input_tokens=5, output_tokens=2, cache_creation_input_tokens=None, cache_read_input_tokens=0,
                ),
            )

    def stream(**kwargs):
        fake.asked = kwargs
        return Stream()

    client = SimpleNamespace(messages=SimpleNamespace(stream=stream))
    client.with_options = lambda **_: client
    monkeypatch.setattr(common, "_get_client", lambda: client)
    return fake


def test_a_read_answers_with_the_horse(claude):
    result = asyncio.run(READERS["APHA"].read(PDF * 2))
    assert (result.status, result.input_tokens, result.output_tokens) == (STATUS_SUCCEEDED, 5, 2)
    assert result.fields["values"]["name"] == {"value": "Zip N Zoom", "status": "read"}
    assert claude.asked["model"] == APHA.model and "Pattern Type" in claude.asked["system"]
    assert len(claude.asked["messages"][0]["content"]) == 3


@pytest.mark.parametrize("change", [
    {"stop": "refusal"}, {"stop": "max_tokens"}, {"stop": "schema_enforcement_failed"},
    {"text": "not json"}, {"text": "[]"}, {"error": RuntimeError("down")},
])
def test_a_read_that_goes_wrong_says_so_and_never_raises(claude, change):
    vars(claude).update(change)
    result = asyncio.run(READERS["APHA"].read(PDF))
    assert result.status == STATUS_FAILED and "by hand" in result.error_message


def test_a_file_claude_cannot_open_is_not_sent(claude):
    result = asyncio.run(READERS["AQHA"].read([(b"II*", "image/tiff")]))
    assert result.status == STATUS_UNSUPPORTED_MEDIA and claude.asked is None
