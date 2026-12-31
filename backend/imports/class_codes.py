"""Reading an association's published class-code list off an uploaded file.

Two shapes arrive. A CSV works for any association. A PDF is what they actually
publish. APHA, AQHA and PtHA each have a reader of their own here -- APHA prints
"CODE Name" under division headings, AQHA prints "Division CODE Name" on every
line, PtHA prints a numbered "Master Class List" under event headings with the
division at the front of each name. Any other association's PDF, and one of
theirs once it is laid out another way, is read by where its words sit on the
page (`pdf_layout.py`).

A list may give its classes no codes at all (migration 239): ApHC, NRHA and FQHR
list their approved classes in their rule books and number none of them. Such a
list arrives as a CSV with no code column, and each class is told apart by its
division and name (`row_key`).

Parsing only ever *proposes*. Nothing here writes; the router diffs the result
against the catalog and an admin applies it: a misread name would go out on a
show program.
"""
from __future__ import annotations

import csv
import io
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Iterable


@dataclass
class ParsedClass:
    #: None where the association's list gives the class no code (migration 239).
    code: str | None
    name: str
    division: str
    sort_order: int
    notes: str | None = None


def row_key(code: str | None, division: str, name: str) -> str:
    """What tells one class on a list from another: its code, or -- on a list
    that gives none -- its division and name, as the unique index of
    migration 239 does. A key with no code can never equal a code, because a
    code never holds the separator."""
    if code:
        return code
    return f"{(division or '').strip()}\u241f{(name or '').strip().lower()}"


@dataclass
class ParseResult:
    classes: list[ParsedClass]
    warnings: list[str] = field(default_factory=list)
    #: Lines the reader could not place. Surfaced rather than swallowed -- a
    #: layout change shows up here before it shows up as missing classes.
    skipped: list[str] = field(default_factory=list)
    #: How a PDF with no reader of its own was read (`pdf_layout.Reading`).
    reading: Any = None


class ParseError(ValueError):
    """The file could not be read as a class list at all."""


class NoClassesFound(ParseError):
    """An association's own reader found none of its classes: another file, or
    this year's list laid out another way."""


# -- shared helpers -----------------------------------------------------------

def _normalize(line: str) -> str:
    """Undo the two things PDF text extraction does to these lists.

    Kerned pairs come out split ("Y outh", and in APHA's 2027 list
    "We stern"), and column padding comes out as runs of spaces.
    """
    line = re.sub(r"\bY\s+outh\b", "Youth", line)
    line = re.sub(r"\bWe\s+stern\b", "Western", line)
    return re.sub(r"\s{2,}", " ", line).strip()


def _has_fonts(resources, depth: int = 0) -> bool:
    """Whether a page's resources, or those of a form drawn on it, name a font.
    Text cannot be printed on a page without one."""
    resources = resources.get_object() if resources is not None else None
    if not resources:
        return False
    fonts = resources.get("/Font")
    if fonts is not None and fonts.get_object():
        return True
    drawn = resources.get("/XObject")
    if drawn is None:
        return False
    if depth >= 5:
        return True  # nested past checking: let the reader look
    for ref in drawn.get_object().values():
        item = ref.get_object()
        if item.get("/Subtype") == "/Form" and _has_fonts(item.get("/Resources"), depth + 1):
            return True
    return False


def may_hold_text(page) -> bool:
    """False only for a page that certainly has no text. "Microsoft Print to
    PDF" can draw every letter as a shape: megabytes of outlines per page, which
    took production 28 seconds to read for nothing (2026-12-31)."""
    try:
        return _has_fonts(page.get("/Resources"))
    except Exception:
        return True  # an odd file is the reader's to judge


NO_TEXT = (
    "This PDF has no text in it, only a picture of the page. It may be a "
    "scan, or a copy saved with Print to PDF. Upload the original PDF from "
    "the association's website, or a CSV."
)


def open_pdf(data: bytes) -> list:
    """The PDF's pages, as pypdf has them."""
    try:
        from pypdf import PdfReader
    except ImportError as exc:  # pragma: no cover - pypdf is a hard dependency
        raise ParseError("PDF support requires pypdf.") from exc
    try:
        return list(PdfReader(io.BytesIO(data)).pages)
    except Exception as exc:
        raise ParseError(f"Could not read the PDF: {exc}. Upload it again, or a CSV.") from exc


def _read_pdf_pages(data: bytes, *, layout: bool = False) -> list[str]:
    """Each page's text. `layout` keeps the page's lines and columns apart, at
    the price of spaces inside words ("Halt er"); without it the words come out
    whole but a page can run together into one line."""
    options = {"extraction_mode": "layout"} if layout else {}
    pages = open_pdf(data)
    try:
        said = [
            (page.extract_text(**options) or "") if may_hold_text(page) else ""
            for page in pages
        ]
    except Exception as exc:
        raise ParseError(f"Could not read the PDF: {exc}") from exc
    if not any(page.strip() for page in said):
        raise ParseError(NO_TEXT)
    return said


def _read_pdf_lines(data: bytes) -> list[str]:
    return [line for page in _read_pdf_pages(data) for line in page.split("\n")]


# -- APHA ---------------------------------------------------------------------

_APHA_DIVISIONS = {
    "open division": "Open",
    "amateur division": "Amateur",
    "novice amateur division": "Novice Amateur",
    "amateur walk-trot division": "Amateur Walk-Trot",
    "youth division": "Youth",
    "novice youth division": "Novice Youth",
    "youth walk-trot division": "Youth Walk-Trot",
}
# A group heading names an event, not a division (the owner, 2026-12-23: "Ranch
# for APHA is the event, not division"). Ranch Horse repeats the division set
# beneath it with bare headings ("Youth"), Mounted Shooting with the usual
# "Youth Division"; either way a class files under the division its heading
# names, and its event is read off its own name. Calas & Colas prints no
# division headings at all, so its classes keep the group's name.
_APHA_GROUPS = {
    "ranch horse classes": ("event", None),
    "mounted shooting": ("event", None),
    "calas & colas classes": ("flat", "Calas & Colas (Mexico Only)"),
}
# The bare division headings under an event group.
_APHA_GROUP_DIVISIONS = {
    "open": "Open",
    "youth": "Youth",
    "youth walk-trot": "Youth Walk-Trot",
    "novice youth": "Novice Youth",
    "amateur": "Amateur",
    "novice amateur": "Novice Amateur",
    # New in the 2027 list. Unknown, the heading read as the end of the class
    # above it and its classes filed under Novice Amateur.
    "amateur walk-trot": "Amateur Walk-Trot",
}
# Sections that are a paragraph of rules rather than a list of codes.
# Everything up to the next heading is prose.
_APHA_PROSE_STARTS = (
    "mounted shooting is allowed",
    "dressage may be approved",
    "for dressage class codes",
)
_APHA_NOISE = re.compile(
    r"^(\d{1,2}|20\d\d APPROVED CLASS CODES.*|\(mexico only\))$", re.I
)
_APHA_CODE = re.compile(r"^[A-Z][A-Z0-9]{1,5}$")
_APHA_NUM = re.compile(r"^\d{1,3}$")


def _apha_split_row(line: str) -> tuple[str, str] | None:
    """Split "CODE Name".

    The code is the first token, except for the handful APHA prints with an
    internal space ("AM 40 A Yearling & 2-Yr-Old Mares"). Matching that case
    with a trailing-characters regex instead swallows the leading "A " that
    every amateur class name starts with, silently renaming 300 classes.
    """
    parts = line.split(" ")
    if len(parts) < 2 or not _APHA_CODE.match(parts[0]):
        return None
    if len(parts) > 2 and parts[0].isalpha() and _APHA_NUM.match(parts[1]):
        return parts[0] + parts[1], " ".join(parts[2:])
    return parts[0], " ".join(parts[1:])


def parse_apha_lines(lines: list[str]) -> ParseResult:
    """The APHA reader, over already-extracted lines.

    Split from the PDF entry point so the layout rules can be tested without
    a PDF — that is where the bugs live.
    """
    classes: list[ParsedClass] = []
    order: Counter[str] = Counter()
    skipped: list[str] = []
    division: str | None = None
    group: str | None = None
    prose = False
    pending: ParsedClass | None = None

    def flush() -> None:
        nonlocal pending
        if pending is not None:
            pending.name = _normalize(pending.name)
            classes.append(pending)
            pending = None

    for raw in lines:
        line = _normalize(raw)
        if not line:
            continue
        key = line.lower().rstrip(":").strip()

        if key.startswith(_APHA_PROSE_STARTS) or key == "dressage":
            flush()
            prose = True
            continue
        if _APHA_NOISE.match(line):
            flush()
            continue
        if key in _APHA_GROUPS:
            flush()
            prose = False
            group = key
            # An event group's classes wait for its first division heading.
            division = _APHA_GROUPS[key][1]
            continue
        if key in _APHA_DIVISIONS:
            flush()
            prose = False
            mode = _APHA_GROUPS[group][0] if group else None
            # Inside a flat group the division headings are presentation only:
            # the whole group files under one catalog division.
            if mode == "flat":
                continue
            if mode != "event":
                group = None
            division = _APHA_DIVISIONS[key]
            continue
        if group and _APHA_GROUPS[group][0] == "event" and key in _APHA_GROUP_DIVISIONS:
            flush()
            prose = False
            division = _APHA_GROUP_DIVISIONS[key]
            continue
        if prose:
            continue

        row = _apha_split_row(line)
        if row and division:
            flush()
            code, name = row
            order[division] += 1
            pending = ParsedClass(
                code=code, name=name, division=division, sort_order=order[division]
            )
        elif pending is not None:
            # A class name that wrapped onto a second line in the PDF. One
            # that broke after a word's hyphen ("In-" / "Hand Trail") joins
            # without a space.
            head = pending.name.rstrip()
            pending.name = head + ("" if re.search(r"[A-Za-z]-$", head) else " ") + line
        else:
            skipped.append(line)
    flush()

    if not classes:
        raise NoClassesFound(
            "No APHA class codes were found. Is this the Approved Class Codes list?"
        )
    return ParseResult(classes=classes, skipped=skipped)


def parse_apha_pdf(data: bytes) -> ParseResult:
    return parse_apha_lines(_read_pdf_lines(data))


# -- AQHA ---------------------------------------------------------------------

_AQHA_HEADER = "Division Show Class Code Show Class Name"
_AQHA_IGNORED = {
    "AQHA CLASS CODE LIST",
    "NEED AN EXCEL VERSION? EMAIL show@aqha.org",
}
_AQHA_ROW = re.compile(r"^(.+?)\s+(\d{6,8})\s+(.+)$")


def parse_aqha_lines(lines: list[str]) -> ParseResult:
    """The AQHA reader, over already-extracted lines.

    AQHA prints the division on every line, so there is no heading state.
    """
    classes: list[ParsedClass] = []
    order: Counter[str] = Counter()
    skipped: list[str] = []

    for raw in lines:
        line = _normalize(raw)
        if not line or line == _AQHA_HEADER or line in _AQHA_IGNORED:
            continue
        match = _AQHA_ROW.match(line)
        if not match:
            skipped.append(line)
            continue
        division, code, name = (part.strip() for part in match.groups())
        order[division] += 1
        classes.append(
            ParsedClass(
                code=code, name=name, division=division, sort_order=order[division]
            )
        )

    if not classes:
        raise NoClassesFound(
            "No AQHA class codes were found. Is this the Class Master Listing?"
        )
    return ParseResult(classes=classes, skipped=skipped)


def parse_aqha_pdf(data: bytes) -> ParseResult:
    return parse_aqha_lines(_read_pdf_lines(data))


# -- PtHA ---------------------------------------------------------------------
#
# PtHA's "Master Class List" (the class pages of its show approval form): a
# five-digit ID beside each class's public name, under event headings (HALTER,
# TRAIL, ...). The division is not a heading: it is the front of each name, in
# several spellings ("OP - ", "Open ", "AM Jr - ", "YA Walk/Trot, 10 & u - ").
# The Grand & Reserve page has a third column, the IDs of the classes that
# qualify for each championship.
#
# pypdf reads this file two ways, and neither alone is enough. Its plain text
# has every word whole but runs a page into one line, gluing a heading onto the
# end of the class before it ("Utility TypeTOBIANO02000 OP - ...") and a
# qualifier list onto the next ID ("...,0030406001 OP - ..."). Its layout text
# keeps every line and column apart but breaks words ("Halt er Mares"). So the
# layout text says what is on each page -- the IDs in order, the headings, the
# qualifier lists -- and the plain text supplies each name.

_PTHA_ROW = re.compile(r"^\s*(\d{5})\s{2,}(.*?)\s*$")
_PTHA_QUALIFIER_TAIL = re.compile(r"\s{3,}(\d{5}(?:\s*,\s*\d{5})*)\s*,?\s*$")
_PTHA_QUALIFIER_LINE = re.compile(r"^\s*(\d{5}(?:\s*,\s*\d{5})*)\s*,?\s*$")
_PTHA_HEADING = re.compile(r"^[A-Z][A-Z &/,'()-]*[A-Z)]$")
_PTHA_NOISE = ("master class list", "*please selcet", "*please select", "id number")
_PTHA_GLUED_TAIL = re.compile(r"[\s,]*\d{5}(?:\s*,\s*\d{5})*\s*$")
_PTHA_DIVISION = re.compile(
    r"^\s*(op|open|am|amateur|amateour|amatuer|ya|youth)\b", re.I
)
_PTHA_BASE = {
    "op": "Open", "open": "Open",
    "am": "Amateur", "amateur": "Amateur", "amateour": "Amateur", "amatuer": "Amateur",
    "ya": "Youth", "youth": "Youth",
}
_PTHA_WALK_TROT = re.compile(r"walk\s*[/-]\s*trot|\bw\s*/\s*t\b", re.I)
_PTHA_NOVICE = re.compile(r"\bnovice\b", re.I)


@dataclass
class _PthaRow:
    code: str
    heading: str | None  # the heading printed straight above it, if any
    qualifiers: str | None = None


def _ptha_division(name: str) -> str | None:
    """Open, Amateur or Youth from the front of the name, with PtHA's own
    Walk-Trot and Novice divisions (its rider cards' names) where the name says
    so. None where the name names no division."""
    match = _PTHA_DIVISION.match(name)
    if not match:
        return None
    base = _PTHA_BASE[match.group(1).lower()]
    if base == "Open":
        return base
    if _PTHA_WALK_TROT.search(name):
        return f"{base} Walk-Trot"
    if _PTHA_NOVICE.search(name):
        return f"{base} Novice"
    return base


def _cut_heading(text: str, heading: str) -> tuple[str, str | None]:
    """`text` without the heading glued onto its end, and the heading as the
    plain text spells it. The layout text breaks a heading's letters apart
    ("To B  Ia  N  O"), so the two are compared with their spaces taken out."""
    want = re.sub(r"\s+", "", heading)
    if not want:
        return text, None
    seen = 0
    for cut in range(len(text) - 1, -1, -1):
        if text[cut].isspace():
            continue
        seen += 1
        if seen == len(want):
            if re.sub(r"\s+", "", text[cut:]) == want:
                return text[:cut], _normalize(text[cut:])
            return text, None
    return text, None


def _ptha_layout_rows(page: str) -> tuple[list[_PthaRow], list[str]]:
    rows: list[_PthaRow] = []
    skipped: list[str] = []
    pending_heading: str | None = None
    for raw in page.split("\n"):
        # Each row starts with a tick box, a private-use glyph.
        line = "".join(ch if ch.isprintable() else " " for ch in raw).rstrip()
        stripped = line.strip()
        if not stripped or stripped.lower().startswith(_PTHA_NOISE):
            continue
        row = _PTHA_ROW.match(line)
        if row:
            tail = _PTHA_QUALIFIER_TAIL.search(row.group(2))
            rows.append(
                _PthaRow(
                    code=row.group(1),
                    heading=pending_heading,
                    qualifiers=tail.group(1) if tail else None,
                )
            )
            pending_heading = None
            continue
        more = _PTHA_QUALIFIER_LINE.match(line)
        if more and rows:
            # A long qualifier list that wrapped onto a line of its own.
            joined = ",".join(filter(None, [rows[-1].qualifiers, more.group(1)]))
            rows[-1].qualifiers = joined
            continue
        if _PTHA_HEADING.match(stripped):
            pending_heading = stripped
            continue
        skipped.append(stripped)
    return rows, skipped


def parse_ptha_pages(plain_pages: list[str], layout_pages: list[str]) -> ParseResult:
    """The PtHA reader, over both of pypdf's readings of each page."""
    if len(plain_pages) != len(layout_pages):
        raise ParseError("The two readings of this PDF have different page counts.")
    classes: list[ParsedClass] = []
    order: Counter[str] = Counter()
    skipped: list[str] = []
    warnings: list[str] = []
    section: str | None = None

    for plain, layout in zip(plain_pages, layout_pages):
        rows, page_skipped = _ptha_layout_rows(layout)
        if not rows:
            # The form's own pages, before the list starts.
            continue
        skipped.extend(page_skipped)
        # Where each ID starts in the plain text. An ID is always followed by a
        # space there; a qualifier never is (a comma, or the next ID, follows).
        starts: list[int] = []
        pos = 0
        for row in rows:
            at = plain.find(row.code + " ", pos)
            if at < 0:
                at = plain.find(row.code, pos)
            if at < 0:
                raise ParseError(
                    f"PtHA class {row.code} is on the page but its name could not be found. "
                    "Has the Master Class List changed its layout?"
                )
            starts.append(at)
            pos = at + len(row.code)
        headings: dict[int, str] = {}
        if rows[0].heading:
            _before, spelled = _cut_heading(plain[: starts[0]].rstrip(), rows[0].heading)
            headings[0] = spelled or rows[0].heading
        names: list[str] = []
        for i, row in enumerate(rows):
            end = starts[i + 1] if i + 1 < len(rows) else len(plain)
            name = plain[starts[i] + len(row.code):end].replace("\n", " ").rstrip()
            if row.qualifiers:
                name = _PTHA_GLUED_TAIL.sub("", name)
            following = rows[i + 1].heading if i + 1 < len(rows) else None
            if following:
                name, spelled = _cut_heading(name, following)
                headings[i + 1] = spelled or following
            names.append(_normalize(name))
        for i, row in enumerate(rows):
            name = names[i]
            if row.heading:
                section = headings.get(i, row.heading)
            if not name:
                warnings.append(f"PtHA class {row.code} has no name, and was left out.")
                continue
            division = _ptha_division(name)
            if division is None:
                division = "Other"
                warnings.append(
                    f"PtHA class {row.code} ({name}) names no division, and is filed under Other."
                )
            notes = []
            if section:
                notes.append(f"Category: {section.title()}")
            if row.qualifiers:
                qualifying = ", ".join(re.findall(r"\d{5}", row.qualifiers))
                notes.append(f"Qualifying classes: {qualifying}")
            order[division] += 1
            classes.append(
                ParsedClass(
                    code=row.code,
                    name=name,
                    division=division,
                    sort_order=order[division],
                    notes="; ".join(notes) or None,
                )
            )

    if not classes:
        raise NoClassesFound(
            "No PtHA classes were found. Is this the show approval form with the Master Class List?"
        )
    return ParseResult(classes=classes, warnings=warnings, skipped=skipped)


def parse_ptha_pdf(data: bytes) -> ParseResult:
    return parse_ptha_pages(_read_pdf_pages(data), _read_pdf_pages(data, layout=True))


# -- CSV ----------------------------------------------------------------------

_CSV_ALIASES = {
    "code": {
        "code", "classcode", "aqhaclasscode", "aphaclasscode", "classnumber",
        "classno", "showclasscode",
    },
    "name": {"name", "classname", "classdescription", "description", "showclassname"},
    "division": {"division", "category", "section", "showdivision"},
    "sort_order": {"sortorder", "sort", "order", "displayorder"},
    "notes": {"notes", "note", "remarks", "remark"},
}


def _csv_key(header: str) -> str | None:
    squashed = re.sub(r"[^a-z0-9]", "", (header or "").lower())
    for field_name, aliases in _CSV_ALIASES.items():
        if squashed in aliases:
            return field_name
    return None


def parse_csv(data: bytes) -> ParseResult:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("latin-1")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ParseError("The CSV has no header row.")

    mapping = {h: _csv_key(h) for h in reader.fieldnames}
    if "name" not in mapping.values():
        raise ParseError(
            "The CSV needs at least a name column, and a code column where the "
            "association gives its classes codes. Found: " + ", ".join(reader.fieldnames)
        )

    rows = []
    for line_no, row in enumerate(reader, start=2):
        values = {
            mapping[h]: (row.get(h) or "").strip()
            for h in reader.fieldnames
            if mapping.get(h)
        }
        if values.get("code") or values.get("name"):
            rows.append((line_no, values))
    # A list either gives its classes codes or gives none (migration 239). One
    # code anywhere makes it a coded list, where a row without one is a gap to
    # fix in the file, not a class with no code.
    coded = any(values.get("code") for _line, values in rows)

    classes: list[ParsedClass] = []
    order: Counter[str] = Counter()
    warnings: list[str] = []
    for line_no, values in rows:
        code = values.get("code", "") or None
        name = values.get("name", "")
        if not name or (coded and not code):
            warnings.append(f"Row {line_no}: skipped, needs both a code and a name.")
            continue
        division = values.get("division") or "Unassigned"
        raw_sort = values.get("sort_order") or ""
        if raw_sort.isdigit():
            sort_order = int(raw_sort)
        else:
            order[division] += 1
            sort_order = order[division]
        classes.append(
            ParsedClass(
                code=code,
                name=name,
                division=division,
                sort_order=sort_order,
                notes=values.get("notes") or None,
            )
        )

    if not classes:
        raise ParseError("The CSV had a header but no class rows.")
    return ParseResult(classes=classes, warnings=warnings)


# -- dispatch -----------------------------------------------------------------

#: Associations whose published PDF has a reader of its own, keyed on the code in
#: capitals. Any other PDF is read by its layout (`pdf_layout.py`).
PDF_PARSERS = {
    "APHA": parse_apha_pdf,
    "AQHA": parse_aqha_pdf,
    "PTHA": parse_ptha_pdf,
}


def parse_upload(
    filename: str, data: bytes, association_code: str, layout: Any = None, divisions: Iterable[str] = ()
) -> ParseResult:
    """The classes in an uploaded file. `layout` is how the association's last PDF
    was read (`pdf_layout.Layout`) with whatever the admin has answered since, and
    `divisions` the ones its list has now, for a PDF with no reader of its own."""
    if not data:
        raise ParseError("The uploaded file is empty.")
    lowered = (filename or "").lower()

    if lowered.endswith(".csv"):
        return parse_csv(data)
    if lowered.endswith(".pdf") or data[:5] == b"%PDF-":
        parser = PDF_PARSERS.get((association_code or "").upper())
        if parser is not None:
            try:
                return parser(data)
            except NoClassesFound:
                pass  # laid out another way than its reader knows
        from imports.pdf_layout import read_pdf

        return read_pdf(data, layout, divisions)

    raise ParseError("Upload a PDF or a CSV.")


def duplicate_codes(classes: list[ParsedClass]) -> list[str]:
    """Codes the file lists twice, and -- on a list with no codes -- a division
    and name it lists twice, as "Division: Name"."""
    counts = Counter(row_key(c.code, c.division, c.name) for c in classes)
    shown: dict[str, str] = {}
    for c in classes:
        shown.setdefault(row_key(c.code, c.division, c.name), c.code or f"{c.division}: {c.name}")
    return sorted(shown[key] for key, n in counts.items() if n > 1)
