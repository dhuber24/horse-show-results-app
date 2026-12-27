"""What every certificate reader shares: the question, the answer's shape, and
the tidying of what comes back.

* **Transcribed, never worked out.** Each field comes back with its value and
  how it was read, so the wizard can tell "not on the page you uploaded" from
  "couldn't be read" and ask for just those.
* **The horse and its parents, never its owner.** The owner, breeder, addresses
  and markings on the page are not asked for, so they are never stored.
* **Checked again here.** A date that is not one, or a number the wrong shape
  for its registry, is dropped or marked to check, whatever the model said.
* **Never raises.** A failed read is a result that says so: the certificate is
  still saved with the horse, and the details are typed.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Optional

from ..common import (
    STATUS_FAILED,
    STATUS_SUCCEEDED,
    STATUS_UNSUPPORTED_MEDIA,
    ExtractionResult,
    _document_block,
    _get_client,
    supports_extraction,
)

logger = logging.getLogger(__name__)

# How a field was read. READ is filled in; CHECK is filled in and marked;
# the rest are asked for.
READ, CHECK, UNREADABLE, NOT_ON_PAGE = "read", "check", "unreadable", "not_on_page"

# What the upload turned out to be.
THIS_CERTIFICATE, OTHER_CERTIFICATE, NOT_A_CERTIFICATE = "this_certificate", "other_certificate", "not_a_certificate"

FIELD_DESCRIPTIONS = {
    "name": "The horse's registered name, exactly as printed.",
    "registration_number": "The horse's own registration number, every character as printed, leading zeros "
    "and letters included. Never an ancestor's.",
    "registration_type": "The type of registration printed for this horse.",
    "sex": "The horse's sex as printed (Mare, Gelding, Stallion, Filly, Colt).",
    "foaling_date": "The date the horse was foaled, as YYYY-MM-DD. Never the date issued, registered or acquired.",
    "color": "The horse's color as printed, without its pattern.",
    "pattern": "The horse's coat pattern as printed.",
    "sire_name": "The horse's own sire, name only: no number, year or color.",
    "dam_name": "The horse's own dam, name only: no number, year or color.",
}

SYSTEM_PROMPT = """You transcribe a horse's breed registration certificate, so its owner does not \
have to type it into a horse show entry system. They check what you read against the paper.

- Transcribe what is printed for the horse the certificate is about. Never infer, complete or correct \
anything, and never use what you may know of a horse.
- The pedigree lists fourteen ancestors with names, numbers and colors of their own. The only ones \
wanted are the horse's sire and dam, by name.
- For each field, `status` says how you read it: "read" when it is plain; "check" when you give a value \
but a character of it is in doubt; "unreadable" when it is on the page but blurred, cut off, covered or \
in glare, with a null value; "not_on_page" when these pages do not show it at all, with a null value. \
A wrong digit in a registration number is a different horse: when in doubt, "check".
- A photo may be sideways, creased, taken at an angle, or show only one side of the paper.
- `document` is "this_certificate" for {name} ({code}) registration papers, front or back; \
"other_certificate" for another registry's, naming it in `issued_by`; and "not_a_certificate" for \
anything else. For the last two, give every field a null value and "not_on_page".

What {code}'s certificate looks like:
{layout}"""


@dataclass(frozen=True)
class CertificateLayout:
    """One association's certificate."""

    code: str
    name: str
    #: Where things are, in words.
    layout: str
    #: The fields it prints. Only these are asked for, and only these can be missing.
    fields: tuple[str, ...]
    #: What its numbers look like as printed; one that does not is marked to check.
    number: re.Pattern
    #: The cheapest that read its samples correctly (docs/design/accounts.md).
    model: str
    effort: str = "low"
    #: Its registration types as GaitDesk writes them, by the words printed.
    types: dict[str, str] = field(default_factory=dict)


def schema_for(layout: CertificateLayout) -> dict[str, Any]:
    def one(name: str) -> dict[str, Any]:
        return {
            "type": "object",
            "additionalProperties": False,
            "required": ["value", "status"],
            "properties": {
                "value": {"anyOf": [{"type": "string"}, {"type": "null"}], "description": FIELD_DESCRIPTIONS[name]},
                "status": {"type": "string", "enum": [READ, CHECK, UNREADABLE, NOT_ON_PAGE]},
            },
        }

    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["document", "issued_by", *layout.fields],
        "properties": {
            "document": {"type": "string", "enum": [THIS_CERTIFICATE, OTHER_CERTIFICATE, NOT_A_CERTIFICATE]},
            "issued_by": {
                "anyOf": [{"type": "string"}, {"type": "null"}],
                "description": "The registry named on the certificate.",
            },
            **{name: one(name) for name in layout.fields},
        },
    }


# ── Tidying ──────────────────────────────────────────────────────────────────

_ROMAN = {"II", "III", "IV"}
_TITLES = {"MR", "MRS", "MS", "DR", "ST", "JR", "SR"}


def _word(word: str) -> str:
    # VS CODE RED is VS Code Red: two or three letters with no vowel are
    # somebody's initials.
    if word in _ROMAN or (re.fullmatch(r"[B-DF-HJ-NP-TV-XZ]{2,3}", word) and word not in _TITLES):
        return word
    # O'LENA is O'Lena, DOC'S is Doc's.
    head, mark, rest = word.partition("'")
    if mark and len(head) == 1:
        return f"{head}'{rest.capitalize()}"
    return word.capitalize()


def tidy_name(name: str) -> str:
    """Certificates print names in capitals; GaitDesk's horses are not. A name
    printed in mixed case is left as it is."""
    name = " ".join(name.replace("’", "'").split())
    return " ".join(_word(w) for w in name.split(" ")) if name == name.upper() else name


_SEXES = {"mare": "Mare", "filly": "Mare", "gelding": "Gelding", "stallion": "Stallion", "colt": "Stallion"}


def _clean(name: str, value: Optional[str], status: str, layout: CertificateLayout, today: date) -> dict[str, Any]:
    printed = " ".join(value.split()) if isinstance(value, str) else ""
    if status in (UNREADABLE, NOT_ON_PAGE) or not printed:
        return {"value": None, "status": status if status in (UNREADABLE, NOT_ON_PAGE) else UNREADABLE}
    cleaned: Optional[str] = printed
    if name in ("name", "sire_name", "dam_name"):
        cleaned = tidy_name(printed)
    elif name == "registration_number":
        cleaned = re.sub(r"[\s,]", "", printed).upper()
        if not layout.number.fullmatch(cleaned):
            status = CHECK
        # APHA prints 01234567 and everybody types 1234567, as GaitDesk's
        # horses have it.
        cleaned = cleaned.lstrip("0") or None
    elif name == "registration_type":
        cleaned = layout.types.get(printed.lower(), tidy_name(printed))
    elif name == "sex":
        cleaned = _SEXES.get(printed.lower())
        # Papers are not always sent back when a colt is gelded.
        if cleaned == "Stallion":
            status = CHECK
    elif name == "foaling_date":
        try:
            foaled = date.fromisoformat(printed)
            cleaned = foaled.isoformat() if date(1950, 1, 1) <= foaled <= today else None
        except ValueError:
            cleaned = None
    elif name == "pattern" and printed.lower() in ("solid", "none"):
        # Read, and there is none: not a detail that is missing.
        return {"value": None, "status": READ}
    elif name in ("color", "pattern"):
        cleaned = printed.capitalize()
    if cleaned is None:
        return {"value": None, "status": UNREADABLE, "printed": printed}
    return {"value": cleaned, "status": CHECK if status == CHECK else READ}


def clean_answer(answer: dict[str, Any], layout: CertificateLayout, today: Optional[date] = None) -> dict[str, Any]:
    """The answer as the wizard takes it: what the upload was, and each field
    this association prints with its value and how it was read."""
    today = today or date.today()
    document = answer.get("document")
    if document not in (THIS_CERTIFICATE, OTHER_CERTIFICATE):
        document = NOT_A_CERTIFICATE
    out: dict[str, Any] = {"document": document, "issued_by": answer.get("issued_by"), "values": {}}
    if document != THIS_CERTIFICATE:
        return out
    for name in layout.fields:
        raw = answer.get(name) if isinstance(answer.get(name), dict) else {}
        out["values"][name] = _clean(name, raw.get("value"), raw.get("status") or UNREADABLE, layout, today)
    return out


# ── The read ─────────────────────────────────────────────────────────────────

FAILED_MESSAGE = "GaitDesk couldn't read that certificate. It is kept for the horse; enter the details by hand."
UNSUPPORTED_MESSAGE = "GaitDesk can't read that kind of file. It is kept for the horse; enter the details by hand."

#: Thinking and the answer share it; an answer is a few hundred tokens.
MAX_TOKENS = 8_000
#: Somebody is waiting on the screen. A read takes two to four seconds; this
#: and its one retry stay inside the web server's own limit.
TIMEOUT_SECONDS = 40


async def read_with(layout: CertificateLayout, pages) -> ExtractionResult:
    if any(not supports_extraction(mime) for _, mime in pages):
        return ExtractionResult(status=STATUS_UNSUPPORTED_MEDIA, error_message=UNSUPPORTED_MESSAGE)
    failed = ExtractionResult(status=STATUS_FAILED, error_message=FAILED_MESSAGE, model=layout.model)
    try:
        async with _get_client().with_options(timeout=TIMEOUT_SECONDS, max_retries=1).messages.stream(
            model=layout.model,
            max_tokens=MAX_TOKENS,
            system=SYSTEM_PROMPT.format(code=layout.code, name=layout.name, layout=layout.layout),
            output_config={
                "effort": layout.effort,
                "format": {"type": "json_schema", "schema": schema_for(layout)},
            },
            messages=[{
                "role": "user",
                "content": [
                    *(_document_block(content, mime) for content, mime in pages),
                    {"type": "text", "text": "Transcribe this certificate."},
                ],
            }],
        ) as stream:
            response = await stream.get_final_message()
    except Exception:  # noqa: BLE001 -- typing the horse in must still work
        logger.exception("certificate reading: %s request failed", layout.code)
        return failed

    usage = response.usage
    failed.input_tokens = (
        usage.input_tokens + (usage.cache_creation_input_tokens or 0) + (usage.cache_read_input_tokens or 0)
    )
    failed.output_tokens = usage.output_tokens
    if response.stop_reason != "end_turn":
        logger.error("certificate reading: %s stopped on %s", layout.code, response.stop_reason)
        return failed
    text = next((b.text for b in response.content if b.type == "text"), None)
    try:
        answer = json.loads(text) if text else None
    except json.JSONDecodeError:
        answer = None
    if not isinstance(answer, dict):
        logger.error("certificate reading: no usable JSON for %s", layout.code)
        return failed
    return ExtractionResult(
        status=STATUS_SUCCEEDED,
        fields=clean_answer(answer, layout),
        model=response.model,
        input_tokens=failed.input_tokens,
        output_tokens=failed.output_tokens,
    )
