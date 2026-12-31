"""Reading a class list off the PDF of an association with no reader of its own.

`class_codes.py` knows how APHA, AQHA and PtHA each lay their list out. Any other
PDF is read here, by where its words sit on the page, with nothing in it about any
one association (the owner, 2026-12-31: "scan any format and learn each
associations format", with free Python packages and no AI).

* **The codes come first.** A code column is a stack of different code-like words
  starting at the same place across the page. The rest follows from it: a class's
  name is beside its code, a heading is a line above a run of codes, and a line
  level with the names is the rest of the name next to it.
* **What a page cannot say is asked once and kept** (`Layout`): which division
  each heading is, whether the letters after a code's dash are part of the code,
  and what to do with a code that is printed twice or looks misprinted. The
  answers are saved with the import, and the association's next PDF is read with
  them.
* **A file laid out another way is asked about again**: a heading nobody has
  answered for, or codes that look different.
* **Nothing is dropped without saying so.** A line that is neither a class nor a
  heading is in `ParseResult.skipped`, where the admin can make it a heading.
"""
from __future__ import annotations

import io
import re
import unicodedata
from collections import Counter
from dataclasses import asdict, dataclass, field, fields, replace
from statistics import median
from typing import Any, Iterable, Optional

from class_catalog_match import words as words_said
from division_names import division_key
from imports.class_codes import NO_TEXT, ParsedClass, ParseError, ParseResult, may_hold_text, open_pdf

#: A class list is a few pages (AQHA's, the longest, is 23). A rule book is
#: hundreds, and reading one would hold a worker for minutes.
MAX_PAGES = 40

#: Codes the file prints on more than one class are asked about one by one, up to
#: this many. More is a list that gives each division the same codes.
MOST_REPEATS = 20

#: Between a heading and the one it sits under, as the admin reads it.
UNDER = " › "

NO_CODES = (
    "GaitDesk found no column of class codes in this PDF. If the association gives its "
    "classes no codes, upload a CSV with name and division columns."
)


# ── What is asked, and kept ──────────────────────────────────────────────────


@dataclass
class CodeAnswer:
    """What the admin said about a class whose code needed settling."""
    #: The code as the file prints it.
    code: str
    name: str
    heading: str
    #: The code to file it under; None leaves the class out.
    use: Optional[str] = None


@dataclass
class Layout:
    """How an association lays its list out, as an admin answered."""
    #: What its codes look like, "9-A" for "1001-O" (`look`).
    code_look: Optional[str] = None
    #: Whether what follows a code's dash is part of the code. None: not asked.
    dash_in_code: Optional[bool] = None
    #: heading -> the division its classes are in; None leaves them out.
    headings: dict[str, Optional[str]] = field(default_factory=dict)
    #: Lines to read as headings that do not look like one, and the other way about.
    lines: list[str] = field(default_factory=list)
    not_headings: list[str] = field(default_factory=list)
    codes: list[CodeAnswer] = field(default_factory=list)

    @classmethod
    def load(cls, saved: Optional[dict[str, Any]]) -> Optional["Layout"]:
        if not saved:
            return None
        kept = {f.name: saved[f.name] for f in fields(cls) if saved.get(f.name) is not None}
        return cls(**{**kept, "codes": [CodeAnswer(**c) for c in kept.get("codes", [])]})

    def dump(self) -> dict[str, Any]:
        return asdict(self)

    def answered(self, now: "Layout") -> "Layout":
        """These answers with an admin's newer ones in place of the same ones."""
        headings = {heading_key(text) for text in now.headings}
        codes = {_code_key(c.code, c.name, c.heading) for c in now.codes}
        return replace(
            now,
            dash_in_code=self.dash_in_code if now.dash_in_code is None else now.dash_in_code,
            headings={**{t: d for t, d in self.headings.items() if heading_key(t) not in headings}, **now.headings},
            codes=[*(c for c in self.codes if _code_key(c.code, c.name, c.heading) not in codes), *now.codes],
        )


@dataclass
class Heading:
    #: Empty for classes with no heading over them.
    text: str
    #: The division its classes are filed under: the admin's answer, or a guess.
    #: None: they are left out, as the admin answered.
    division: Optional[str]
    answered: bool
    class_count: int
    first: str
    last: str
    #: The nearest one's lines as printed, to say it is not a heading. None where a
    #: column gives each class its division.
    lines: list[str] = field(default_factory=list)


@dataclass
class CodeQuestion:
    """A class whose code needs settling, and what it is filed under so far."""
    code: str
    name: str
    heading: str
    #: "twice": the file prints the code on another class too. "misprint": read as
    #: `use`, the way the others look. "odd": unlike the others, and kept.
    why: str
    use: Optional[str]
    answered: bool


@dataclass
class Reading:
    """How a PDF was read, for an admin to check."""
    headings: list[Heading]
    codes: list[CodeQuestion]
    code_look: str
    #: The first class as it was read, and as it would be with the dash read the
    #: other way.
    example: str
    other_example: Optional[str]
    #: None where the codes have no dash to ask about.
    dash_in_code: Optional[bool]
    #: As the admin has answered (`Layout`).
    lines: list[str]
    not_headings: list[str]
    #: Something here has not been answered, so nothing can be compared yet.
    needs_answer: bool


# ── Words on a page ──────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Word:
    text: str
    x0: float
    x1: float
    #: The middle of its height, down from the top of the page.
    y: float
    size: float
    bold: bool = False

    @property
    def style(self) -> tuple[float, bool]:
        return self.size, self.bold


#: How far apart two words are before the second starts another column, in ems.
#: The space between two words of a name is about a quarter of one.
_WIDE = 0.8
#: Codes this near each other across the page are one column (points).
_SAME_COLUMN = 12.0
#: Words this near the same place across the page line up (points).
_IN_LINE = 3.0
#: A line in letters this much bigger than another is over it.
_BIGGER = 1.08

_DASHES = re.compile("[\u00ad\u2010-\u2015\u2212-]+")
# Rules to write on, dot leaders, tick boxes and bullets.
_FILL = re.compile("[._…]{3,}|[\ue000-\uf8ff\u2022\u2610-\u2612\u25a0-\u25cf\u2713\u2714]+")
_BOLD = re.compile(r"bold|black|heavy|demi", re.I)


def read_words(data: bytes) -> list[list[Word]]:
    """Each page's words, and where they sit."""
    pages = open_pdf(data)
    if len(pages) > MAX_PAGES:
        raise ParseError(
            f"That PDF has {len(pages)} pages, and GaitDesk reads {MAX_PAGES} at most. "
            "Save just the pages with the class list as a PDF, and upload that."
        )
    worth_reading = [may_hold_text(page) for page in pages]
    if not any(worth_reading):
        raise ParseError(NO_TEXT)

    import pdfplumber

    out: list[list[Word]] = []
    unreadable = total = 0
    try:
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            for page, worth in zip(pdf.pages, worth_reading):
                found = page.extract_words(x_tolerance_ratio=0.15, return_chars=True) if worth else []
                total += len(found)
                unreadable += sum("(cid:" in w["text"] for w in found)
                spaces = [(c["top"], c["x0"]) for c in page.chars if c["text"].isspace()]
                out.append([word for chars in _joined(found, spaces) for word in _split(chars)])
                page.close()
    except Exception as exc:
        raise ParseError(f"Could not read the PDF: {exc}. Upload it again, or a CSV.") from exc
    if not total:
        raise ParseError(NO_TEXT)
    if unreadable > total / 5:
        raise ParseError(
            "The letters in this PDF have no text behind them, so GaitDesk can't read it. "
            "Upload another copy from the association, or a CSV."
        )
    return out


def _joined(found: list[dict], spaces: list[tuple[float, float]]) -> list[list[dict]]:
    """The characters of each word, with one cut by a space nobody can see made
    whole: APHA's file has "N" with a space under it, then "Y"."""
    out: list[list[dict]] = []
    before: Optional[dict] = None
    for w in found:
        near = 0.08 * w["chars"][0]["size"]
        touch = before and abs(w["top"] - before["top"]) < 1 and abs(w["x0"] - before["x1"]) < near
        if touch and not any(
            abs(top - w["top"]) < 1 and before["x1"] - near < x0 < w["x0"] + near for top, x0 in spaces
        ):
            out[-1] += w["chars"]
        else:
            out.append(list(w["chars"]))
        before = w
    return out


def _clean(text: str) -> str:
    """Ligatures opened, and every kind and run of dash made one hyphen."""
    return _DASHES.sub("-", unicodedata.normalize("NFKC", text)).strip()


def _split(chars: list[dict]) -> Iterable[Word]:
    """A word's characters as words, without the leaders and tick boxes run into
    it: "Pleasure......101" is two."""
    text = "".join(c["text"] for c in chars)
    fill = {i for m in _FILL.finditer(text) for i in range(*m.span())}
    pieces: list[list[dict]] = [[]]
    at = 0
    for c in chars:
        if at in fill:
            pieces.append([])
        else:
            pieces[-1].append(c)
        at += len(c["text"])
    for piece in pieces:
        said = _clean("".join(c["text"] for c in piece))
        if said:
            yield Word(
                text=said,
                x0=min(c["x0"] for c in piece),
                x1=max(c["x1"] for c in piece),
                y=median((c["top"] + c["bottom"]) / 2 for c in piece),
                size=round(median(c["size"] for c in piece), 1),
                bold=2 * sum(bool(_BOLD.search(c["fontname"])) for c in piece) > len(piece),
            )


def _said(words: Iterable[Word]) -> str:
    return " ".join(w.text for w in words)


def _gap(a: Word, b: Word) -> float:
    return (b.x0 - a.x1) / max(a.size, b.size, 1.0)


def _runs(words: list[Word]) -> list[list[Word]]:
    """Words split where a space is wide enough to start another column."""
    out: list[list[Word]] = []
    for w in words:
        if out and _gap(out[-1][-1], w) <= _WIDE:
            out[-1].append(w)
        else:
            out.append([w])
    return out


@dataclass
class _Line:
    """Words on one line that belong together, left to right."""
    words: list[Word]
    page: int

    @property
    def y(self) -> float:
        return self.words[0].y

    @property
    def x0(self) -> float:
        return self.words[0].x0

    @property
    def x1(self) -> float:
        return max(w.x1 for w in self.words)

    @property
    def text(self) -> str:
        return _said(self.words)

    @property
    def style(self) -> tuple[float, bool]:
        return max(w.size for w in self.words), all(w.bold for w in self.words)


def _lines(words: list[Word], page: int) -> list[_Line]:
    rows: list[list[Word]] = []
    for w in sorted(words, key=lambda w: w.y):
        if rows and w.y - rows[-1][0].y <= max(2.0, 0.3 * w.size):
            rows[-1].append(w)
        else:
            rows.append([w])
    return [_Line(_unlabeled(sorted(row, key=lambda w: w.x0)), page) for row in rows]


def _unlabeled(words: list[Word]) -> list[Word]:
    """Without what is only there to say a number is a class's: the "Class" of
    "Class 12", or a star before it."""
    out = []
    for w, following in zip(words, [*words[1:], None]):
        bare = w.text.lstrip("*#")
        if bare != w.text and _is_code(bare):
            w = replace(w, text=bare)
        if following and _LABEL.match(w.text) and _is_code(following.text.lstrip("*#")) and _gap(w, following) <= _WIDE:
            continue
        out.append(w)
    return out


# ── Codes ────────────────────────────────────────────────────────────────────

_CODE = re.compile(r"^[A-Z]{0,5}[-.]?\d{1,8}(?:[A-Z]{1,3}|[a-z])?(?:[-./][A-Z0-9]{0,4}){0,3}$")
# One beside its name in a column of codes needs no digit: APHA's AGCS.
_BARE_CODE = re.compile(r"^[A-Z0-9][A-Z0-9./-]{0,9}$")
# "1001 - O Weanling Fillies", "1004-O Four to ...", "3052 - Y- Limited ...".
_DASHED = re.compile(r"^([A-Z]{0,4}\d{2,8}) ?- ?([A-Z0-9]{1,3})(?: ?-)?(?: (.*))?$")
# The same, on the odd line of many that left its dash out ("3051 Y Limited").
_DASH_LEFT_OUT = re.compile(r"^([A-Z]{0,4}\d{2,8}) ([A-Z0-9]{1,3})(?: ?-)?(?: (.*))?$")
# "18 & Under", "5 - 10", "3 Yr Old": an age, and not class 18, 5 or 3.
_AGE = re.compile(r"^\d{1,2} ?(&|and\b|to\b|- ?\d|(yrs?|years?)\b)", re.I)
_LABEL = re.compile(r"^((class|no|nr|number|code)[.:#]*|[*#+†‡]+)$", re.I)
_SWAPS = {"0": "O", "O": "0", "1": "I", "I": "1", "5": "S", "S": "5", "8": "B", "B": "8"}


def _bare(text: str) -> str:
    return text.rstrip(".:)-")


def _is_code(text: str) -> bool:
    """Whether a word could be a class code: digits, perhaps with letters."""
    return bool(_CODE.match(text.rstrip(".:")))


def _starts_with_code(run: list[Word]) -> bool:
    return _is_code(run[0].text) and not _AGE.match(_said(run))


def look(code: str) -> str:
    """What a code looks like, however long: "9-A" for 1001-O, "A9" for WCH4."""
    return re.sub(r"[A-Za-z]+", "A", re.sub(r"\d+", "9", code))


@dataclass
class _Column:
    """The codes that start at one place across a page, in order down it."""
    codes: list[Word]
    #: Which of the things beside a code is its name: 0 the first after it, -1 the
    #: last before it.
    nth: int = 0
    #: Where its names start, when they line up. Two places where one part of the
    #: column is set in further than another; none where they are ragged.
    names_at: list[float] = field(default_factory=list)
    lo: float = 0.0
    hi: float = 0.0
    end: float = 0.0

    def __post_init__(self) -> None:
        self.lo = min(w.x0 for w in self.codes)
        self.hi = max(w.x0 for w in self.codes)
        self.end = max(w.x1 for w in self.codes)

    def holds(self, w: Word) -> bool:
        return self.lo - _IN_LINE <= w.x0 <= self.hi + _IN_LINE

    def is_strong(self) -> bool:
        """Codes are nearly all different, or many where each division has the same
        ones. A level or a price at the end of a name is the same few over and over."""
        different = len({w.text for w in self.codes})
        return different >= 4 and (different >= 0.85 * len(self.codes) or different >= 12)


def _columns(lines: list[_Line], dotted: bool = True) -> list[_Column]:
    starts = [
        run[0]
        for line in lines
        for run in _runs(line.words)
        if _starts_with_code(run) and (dotted or not run[0].text.endswith("."))
    ]
    stacks: list[list[Word]] = []
    for w in sorted(starts, key=lambda w: w.x0):
        if stacks and w.x0 - stacks[-1][-1].x0 <= _SAME_COLUMN:
            stacks[-1].append(w)
        else:
            stacks.append([w])
    return [_Column(sorted(stack, key=lambda w: w.y)) for stack in stacks]


def _beside(lines: list[_Line], column: _Column, columns: list[_Column]) -> list[tuple[list[Word], Word, list[Word]]]:
    """Each code of a column, with the words before it and after it as far as the
    columns on either side."""
    start = max((c.hi for c in columns if c.hi < column.lo), default=float("-inf"))
    stop = min((c.lo - _IN_LINE for c in columns if c.lo > column.hi), default=float("inf"))
    codes = {id(w) for w in column.codes}
    out = []
    for line in lines:
        for i, code in enumerate(line.words):
            if id(code) in codes:
                before = [w for w in line.words[:i] if w.x0 > start]
                out.append((before, code, [w for w in line.words[i + 1:] if w.x0 < stop]))
    return out


@dataclass
class _Shape:
    """How the file's codes and names sit."""
    names_right: bool = True
    #: One name with a code for each division across from it.
    matrix: bool = False
    #: Whether what follows a code's dash is part of it. None: they have none.
    dash_in_code: Optional[bool] = None
    #: What follows the dash, all the different ones.
    ends: set[str] = field(default_factory=set)
    #: Codes are letters and digits run together (WCH4), so one may be letters only.
    mixed: bool = False
    #: Codes are written "101.", and not only the steps of some instructions.
    dotted: bool = False
    #: How big the codes are printed.
    size: float = 0.0
    #: What the codes look like, and the looks that hardly any of them has.
    usual: str = ""
    rare: set[str] = field(default_factory=set)


def _different(sides: Iterable[list[Word]]) -> int:
    return len({_said(words) for words in sides if any(re.search(r"[A-Za-z]{2}", w.text) for w in words)})


def _shape_of(pages: list[list[_Line]], strong: list[list[_Column]], layout: Layout) -> _Shape:
    def sides(nth: int) -> tuple[int, int]:
        """How many different things are before, and after, a page's nth codes."""
        rows = [row for lines, own in zip(pages, strong) if own for row in _beside(lines, own[nth], own)]
        return _different(before for before, _c, _a in rows), _different(after for _b, _c, after in rows)

    before, after = sides(0)
    if min(before, after) > max(before, after) / 2:
        # Names on both sides of the first codes: the second column's are one.
        before, after = sides(-1)
    later = [row for lines, own in zip(pages, strong) for c in own[1:] for row in _beside(lines, c, own)]
    shape = _Shape(
        names_right=after >= before,
        matrix=after < before and sum(bool(words) for words, _c, _a in later) < 0.3 * len(later),
        size=median(w.size for own in strong for c in own for w in c.codes),
    )
    rows = [row for lines, columns in zip(pages, strong) for c in columns for row in _beside(lines, c, columns)]
    dashed = [m for m in (_DASHED.match(_said([code, *after])) for _b, code, after in rows) if m]
    if len(dashed) >= 0.8 * len(rows):
        # Part of the code where it stays the same from class to class (1001-O,
        # 1002-O); the start of a name where it keeps changing (101 - AM Trail).
        ends = [m[2] for m in dashed]
        shape.ends = set(ends)
        shape.dash_in_code = layout.dash_in_code
        if shape.dash_in_code is None:
            shape.dash_in_code = sum(a != b for a, b in zip(ends, ends[1:])) <= 0.2 * len(ends)
    else:
        shape.mixed = sum(code.text[0].isalpha() for _b, code, _a in rows) > len(rows) / 2
    return shape


def _find_names(column: _Column, sides: list[list[Word]], shape: _Shape) -> None:
    """Which of the things beside its codes are the names: the ones that say the
    most different things. And where they start, if they line up."""
    rows = [_runs(words) for words in sides]
    column.nth, most = 0 if shape.names_right else -1, 0
    for nth in (0, 1, 2) if shape.names_right else (-1, -2, -3):
        here = [_said(runs[nth]) for runs in rows if -len(runs) <= nth < len(runs)]
        if len(here) >= 0.85 * len(rows) and len(set(here)) > most:
            column.nth, most = nth, len(set(here))

    places: list[list[float]] = []
    for x in sorted(runs[column.nth][0].x0 for runs in rows if -len(runs) <= column.nth < len(runs)):
        if places and x - places[-1][0] <= 2 * _IN_LINE:
            places[-1].append(x)
        else:
            places.append([x])
    places = [xs for xs in places if len(xs) >= 0.2 * len(rows)]
    if len(places) <= 2 and sum(map(len, places)) >= 0.85 * len(rows):
        column.names_at = [median(xs) for xs in places]


def _code_at(words: list[Word], column: _Column, shape: _Shape) -> Optional[tuple[str, str, list[Word]]]:
    """The code a line starts with, as printed and as meant, and the words after
    it. None where it starts with none."""
    first = words[0]
    if not column.holds(first) or first.size > _BIGGER * shape.size or (first.text.endswith(".") and not shape.dotted):
        return None
    text = _said(words)
    if shape.dash_in_code is not None:
        m, printed = _DASHED.match(text), "-"
        if m is None and shape.dash_in_code:
            m, printed = _DASH_LEFT_OUT.match(text), " "
            m = m if m and m[2] in shape.ends else None
        if m:
            after = words[len(words) - len((m[3] or "").split()):]
            if shape.dash_in_code:
                return f"{m[1]}{printed}{m[2]}", f"{m[1]}-{m[2]}", after
            # The letters are the end of the word before the rest of the name.
            end = words[len(words) - len(after) - 1]
            wide = (end.x1 - end.x0) * len(m[2]) / len(end.text)
            return m[1], m[1], [replace(end, text=m[2], x0=end.x1 - wide), *after]
    for at in reversed(column.names_at) if shape.names_right else ():
        # What is there is the code, however it is spaced ("60/ 60"), as long as a
        # name starts where names do.
        lead = [w for w in words if w.x0 < at - _IN_LINE]
        named = len(lead) < len(words) and words[len(lead)].x0 <= at + _IN_LINE
        code = _bare("".join(w.text for w in _runs(lead)[0])) if lead else ""
        if named and (_is_code(code) or (shape.mixed and _BARE_CODE.match(code) and not says_division(code))):
            return code, code, words[len(_runs(lead)[0]):]
    if not _starts_with_code(_runs(words)[0]):
        return None
    after = words[1:]
    while after and after[0].text == "-":
        after = after[1:]
    return _bare(first.text), _bare(first.text), after


def _mend(code: str, usual: str, ends: set[str]) -> Optional[str]:
    """A code with a letter printed as the digit it resembles, or the other way
    about: 1062-0 among codes that all end in a letter is 1062-O. Where letters and
    digits run together nothing says which it is: AGCS and AGC5 are both codes."""
    if re.search("A9|9A", usual):
        return None
    fixed = {
        code[:i] + _SWAPS[c] + code[i + 1:]
        for i, c in enumerate(code)
        if c in _SWAPS and look(code[:i] + _SWAPS[c] + code[i + 1:]) == usual
    }
    if len(fixed) > 1:
        fixed = {f for f in fixed if f.rpartition("-")[2] in ends}
    return fixed.pop() if len(fixed) == 1 else None


# ── Lines, in the order a person reads them ──────────────────────────────────


@dataclass
class _Row:
    """A class, on the line that has its code."""
    #: The code as the file has it, and as it is meant.
    printed: str
    code: str
    name: list[Word]
    #: What sits beside the name in columns of its own, before it and after it.
    left: list[Word] = field(default_factory=list)
    right: list[Word] = field(default_factory=list)
    #: The lines of a name that runs over: above the code's own line, and below.
    above: list[_Line] = field(default_factory=list)
    below: list[_Line] = field(default_factory=list)
    #: In a matrix, where the name it shares is.
    like: Optional["_Piece"] = None
    #: The headings over it, the outermost first, and the nearest one's own lines.
    over: list[str] = field(default_factory=list)
    under: list[str] = field(default_factory=list)

    @property
    def said(self) -> str:
        if self.like:
            return self.like.row.said if self.like.row else self.like.line.text.strip("- ")
        text = ""
        for part in [*(line.text for line in self.above), _said(self.name), *(line.text for line in self.below)]:
            # A name broken after a word's hyphen ("In-" / "Hand Trail").
            text += part if re.search(r"[A-Za-z]-$", text) else f" {part}"
        return " ".join(text.split()).strip("- ")

    @property
    def heading(self) -> str:
        return UNDER.join(self.over)


@dataclass
class _Piece:
    """The part of a line that is in one column."""
    line: _Line
    column: int = 0
    of: Optional[_Column] = None
    row: Optional[_Row] = None
    #: Nothing else is on its line, in any column.
    alone: bool = True


def _cut(line: _Line, columns: list[_Column], shape: _Shape) -> dict[int, _Line]:
    """A page-wide line as its part in each column. -1 is what sits left of the
    first code."""
    runs: list[list[Word]] = []
    for run in _runs(line.words):
        for i, w in enumerate(run):
            # A long name can run nearly into the next column's code.
            code = i and _BARE_CODE.match(w.text) and any(c.holds(w) for c in columns)
            if i == 0 or (code and _gap(run[i - 1], w) > _WIDE / 2):
                runs.append([])
            runs[-1].append(w)

    if shape.names_right:
        edges = [*(c.lo - _IN_LINE for c in columns), float("inf")]
    elif shape.matrix:
        edges = [float("-inf"), *((a.end + b.lo) / 2 for a, b in zip(columns, columns[1:])), float("inf")]
    else:
        edges = [float("-inf"), *(c.end + _IN_LINE for c in columns[:-1]), float("inf")]
    parts: dict[int, list[Word]] = {}
    for run in runs:
        x0, x1 = run[0].x0, run[-1].x1
        own = next((i for i, c in enumerate(columns) if c.holds(run[0])), None)
        if own is None:
            shared = [min(x1, b) - max(x0, a) for a, b in zip(edges, edges[1:])]
            own = -1 if x1 <= edges[0] else shared.index(max(shared))
        parts.setdefault(own, []).extend(run)
    return {i: _Line(words, line.page) for i, words in sorted(parts.items())}


def _row(words: list[Word], column: _Column, shape: _Shape) -> Optional[_Row]:
    at = 0 if shape.names_right else next((i for i, w in enumerate(words) if column.holds(w)), None)
    read = None if at is None else _code_at(words[at:], column, shape)
    if read is None:
        return None
    printed, code, after = read
    if look(code) in shape.rare:
        code = _mend(code, shape.usual, shape.ends) or code
    before, after = _runs(words[:at]), _runs(after)
    beside = after if shape.names_right else before
    in_line = [i for i, run in enumerate(beside) if any(abs(run[0].x0 - at) <= _IN_LINE for at in column.names_at)]
    if in_line:
        own = in_line[0]
    else:
        # The nearest where the usual one is missing.
        own = (column.nth if -len(beside) <= column.nth < len(beside) else min(column.nth, 0)) % max(len(beside), 1)
    left, right = beside[:own], beside[own + 1:] + ([] if shape.names_right else after)
    return _Row(printed, code, sum(beside[own:own + 1], []), left=sum(left, []), right=sum(right, []))


def _pieces(lines: list[_Line], columns: list[_Column], shape: _Shape) -> list[_Piece]:
    out: list[_Piece] = []
    for line in lines:
        if not columns:
            out.append(_Piece(line))
            continue
        parts = _cut(line, columns, shape)
        outside = parts.pop(-1, None)
        here = [_Piece(part, i, columns[i], _row(part.words, columns[i], shape)) for i, part in parts.items()]
        first = next((p for p in here if p.column == 0), None)
        if outside and first and first.row:
            first.row.left = outside.words + first.row.left
        elif outside and first:
            first.line = _Line([*outside.words, *first.line.words], line.page)
        elif outside:
            here.append(_Piece(outside, 0, columns[0]))
        if shape.matrix:
            for p in here:
                if not p.row:
                    p.line = _Line(_without_table_words(p.line) or p.line.words, line.page)
        if shape.matrix and first:
            across = [p for p in here if p.row and p.column]
            for p in across:
                p.row.like = first
            if across and not first.row:
                here.remove(first)  # no class in the first division, only in others
        for p in here:
            p.alone = len(here) == 1
        out += here
    return out


def _in_order(pieces: list[_Piece], columns: list[_Column], middle: float) -> list[_Piece]:
    """One page's lines down each column in turn, except that a heading over all of
    the columns comes before everything under it."""
    rows = {i: [p.line.y for p in pieces if p.column == i and p.row] for i in range(len(columns))}
    steps = [b - a for ys in rows.values() for a, b in zip(ys, ys[1:])]
    pitch = median(steps) if steps else 12.0
    across = {
        id(p): p.line.y
        for p in pieces
        if not p.row and p.alone and _heads_the_page(p, columns, rows, pitch, middle)
    }

    def place(p: _Piece) -> tuple:
        over = sum(y < p.line.y for y in across.values())
        return (over, 1, 0, p.line.y) if id(p) in across else (over, 0, p.column, p.line.y)

    return sorted(pieces, key=place)


def _heads_the_page(
    piece: _Piece, columns: list[_Column], rows: dict[int, list[float]], pitch: float, middle: float
) -> bool:
    """Whether a line is over every column below it, and not only its own."""
    y, own = piece.line.y, piece.column
    others = [ys for i, ys in rows.items() if i != own and ys]
    if not any(v > y for ys in others for v in ys):
        return False
    for ys in others:
        over, under = max((v for v in ys if v <= y), default=None), min((v for v in ys if v > y), default=None)
        # Another column's classes run on past it.
        if any(abs(v - y) < 0.6 * piece.line.style[0] for v in ys):
            return False
        if over is not None and under is not None and under - over < 1.6 * pitch:
            return False
    if own + 1 < len(columns) and piece.line.x1 > columns[own + 1].lo:
        return True
    if not columns[own].holds(piece.line.words[0]):
        return abs((piece.line.x0 + piece.line.x1) / 2 - middle) < 20
    # At the page's left edge, only where every column starts again below it.
    mine = min((v for v in rows[own] if v > y), default=None)
    return own == 0 and mine is not None and all(
        any(v < y for v in ys) and any(abs(v - mine) <= 4 for v in ys) for ys in others
    )


# ── Headings, and the rest of a name ─────────────────────────────────────────

_DIVISION_WORD = re.compile(
    r"^(open|amateurs?|youths?|novices?|nov|junior|jr|senior|sr|walk|trot|walk[-/]?trot|w/?t|select|rookie|"
    r"limited|non-?pro|pro|prime|masters?|green|intermediate|adults?|lead-?line|pee-?wee|small-?fry|ewd|beginners?)$",
    re.I,
)
_GENERIC = re.compile(r"^(class(es)?|divisions?|events?|approved|list|section)$", re.I)
_AGES = re.compile(r"^(\d[\d-]*\+?|&|and|to|under|over|up|older|younger|yrs?|years?|old)$", re.I)
_TABLE_WORD = re.compile(
    r"^((class|event|show)?(es|code|name|number|num|no|#)?s?|divisions?|description|id|public|approved|type|title)$", re.I
)
# The end of a heading's first line, or the start of its second, when it is broken.
_GOES_ON = re.compile(r"([&,/-]| and| or)\n|\n([a-z(&/-]|and |or )")
# What only goes on with the line above it, wherever it starts.
_ONLY_GOES_ON = re.compile(r"[a-z(&/-]|\d{1,2} ?(&|and\b|to\b|- ?\d)")
_NOT_HEADING = re.compile(r"@|www\.|https?:|\.(com|org|net)\b|^page\s*\d+", re.I)
_CONTINUED = re.compile(r"\W*\bcont(inued|'d|d)?\b\W*$", re.I)
_PAGE_NUMBER = re.compile(r"^\W*(page\s*)?\d+(\s*(of|/)\s*\d+)?\W*$", re.I)


def _without_table_words(line: _Line) -> list[Word]:
    """A line without the headings of a table's own columns ("Class", "Code"),
    which head no classes. A matrix has its divisions beside them."""
    return [w for run in _runs(line.words) if not all(map(_TABLE_WORD.match, _tokens(_said(run)))) for w in run]


def _tokens(text: str) -> list[str]:
    return [t for t in (t.strip(".,:;()") for t in text.split()) if t]


def says_division(text: str) -> bool:
    tokens = _tokens(text)
    return any(map(_DIVISION_WORD.match, tokens)) or (len(tokens) > 1 and "division" in text.casefold())


def heading_key(text: str) -> str:
    """A heading as the next year's file has it too, whatever its year and its
    capitals."""
    return " ".join(re.sub(r"\b(19|20)\d\d\b", " ", text).casefold().split()).rstrip(":")


def _code_key(code: str, name: str, heading: str) -> tuple[str, str, str]:
    return code, heading_key(name), heading_key(heading)


def suggest_division(path: list[str], divisions: Iterable[str]) -> str:
    """The division a heading seems to be: "Performance Classes SR Youth" is SR
    Youth. In the list's own spelling where it has that one, and as the one that
    says more where only one does ("Novice" on a list with Novice Amateur)."""
    named = next((t for t in reversed(path) if says_division(t)), None)
    tokens = _tokens(named or (path[-1] if path else ""))
    at = [i for i, t in enumerate(tokens) if _DIVISION_WORD.match(t)]
    if at:
        ages = [t for t in tokens[at[-1] + 1:] if not _GENERIC.match(t)]
        if not ages or not ages[0][0].isdigit() or not all(map(_AGES.match, ages)):
            ages = []
        tokens = tokens[at[0]:at[-1] + 1] + ages
    said = " ".join([t for t in tokens if not _GENERIC.match(t)] or tokens)
    if said.isupper():
        said = " ".join(
            w if len(w) <= 3 else "-".join(p.capitalize() for p in w.split("-")) for w in said.split()
        )
    divisions = list(divisions)
    same = [d for d in divisions if division_key(d) == division_key(said)]
    more = [d for d in divisions if words_said(said) and words_said(said) < words_said(d)]
    return same[0] if same else more[0] if len(more) == 1 else said


@dataclass
class _Body:
    """What the classes themselves are printed in, which a heading is not."""
    style: tuple[float, bool]
    caps: bool
    #: The most a line can be under the one before it and still go on from it.
    close: float
    #: What the admin has said is a heading, and is not.
    headings: set[str]
    not_headings: set[str]

    def is_heading(self, line: _Line) -> bool:
        text, tokens = line.text, _tokens(line.text)
        if heading_key(text) in self.headings:
            return True
        if heading_key(text) in self.not_headings:
            return False
        if not re.search(r"[A-Za-z]{2}", text) or len(tokens) > 9 or len(text) > 70:
            return False
        if _NOT_HEADING.search(text) or text.endswith((".", ",")) or len(_without_table_words(line)) < len(line.words):
            return False
        size, bold = line.style
        return (
            (len(tokens) <= 6 and says_division(text))
            or (bold and not self.style[1])
            or size >= _BIGGER * self.style[0]
            or (text.isupper() and not self.caps)
        )


def _body_of(ordered: list[_Piece], layout: Layout) -> _Body:
    rows = [p for p in ordered if p.row and p.row.name]
    if not rows:
        raise ParseError(NO_CODES)
    style = Counter(w.style for p in rows for w in p.row.name).most_common(1)[0][0]
    steps = [
        b.line.y - a.line.y
        for a, b in zip(rows, rows[1:])
        if (a.line.page, a.column) == (b.line.page, b.column) and b.line.y > a.line.y
    ]
    return _Body(
        style=style,
        caps=sum(p.row.said.isupper() for p in rows) > len(rows) / 2,
        close=max(1.7 * style[0], 1.1 * median(steps) if steps else 0),
        headings={heading_key(t) for t in layout.lines},
        not_headings={heading_key(t) for t in layout.not_headings},
    )


class _Headings:
    """The headings over the class being read, the outermost first."""

    def __init__(self) -> None:
        #: Each one's text, its style, whether it names a division, and its lines.
        self.over: list[tuple[str, tuple, bool, list[str]]] = []

    def add(self, line: _Line, goes_on: bool) -> None:
        """A heading takes the place of the ones at its level and below. Two in one
        style are one level, except that one naming no division ("Halter") goes
        under one that does ("Open Division"). `goes_on`: the line finishes the
        heading before it."""
        text, names_division = _CONTINUED.sub("", line.text.rstrip(":")), says_division(line.text)
        if goes_on:
            begun, rank, named, lines = self.over.pop()
            self.over.append((f"{begun} {text}", rank, named or names_division, [*lines, line.text]))
            return
        rank = (*line.style, line.text.isupper())
        while self.over:
            _text, above, division_above, _lines = self.over[-1]
            if above > rank or (above == rank and division_above and not names_division):
                break
            self.over.pop()
        self.over.append((text, rank, names_division, [line.text]))

    def give(self, row: _Row) -> None:
        """Of two that each name a division, only the nearer is the class's."""
        nearest = max((i for i, (_t, _r, division, _l) in enumerate(self.over) if division), default=None)
        row.over = [t for i, (t, _r, division, _l) in enumerate(self.over) if not division or i == nearest]
        row.under = self.over[-1][3] if self.over else []


#: The lines between one class and the next: (class before, lines, class after).
_Between = tuple[Optional[_Piece], list[_Piece], Optional[_Piece]]


def _headings_and_names(ordered: list[_Piece], shape: _Shape, layout: Layout) -> list[str]:
    """Gives each class its headings, and the rest of a name that runs over its
    line. Returns the lines that are neither."""
    body = _body_of(ordered, layout)
    headings: dict[int, _Headings] = {}
    on_page: dict[int, set] = {}
    left_out: list[str] = []

    def over(piece: _Piece) -> _Headings:
        # Each column of a matrix is a division, on every page of it.
        return headings.setdefault(piece.column if shape.matrix else 0, _Headings())

    def settle(run: list[_Piece]) -> None:
        """What the lines between two classes are, once names have their own."""
        for group in _paragraphs(run, body):
            taken = False
            for i, piece in enumerate(group):
                line = piece.line
                # At the same place on the page before too: a running title, which
                # must not end the heading that goes on under it.
                at = (heading_key(line.text), round(line.x0 / 6), round(line.y / 6))
                running = at in on_page.get(line.page - 1, ()) and not says_division(line.text)
                on_page.setdefault(line.page, set()).add(at)
                goes_on = taken and bool(_GOES_ON.search(f"{group[i - 1].line.text}\n{line.text}"))
                asked = at[0] in body.headings
                looks = len(group) < 3 and (goes_on or body.is_heading(line))
                taken = not running and (asked or looks) and at[0] not in body.not_headings
                if taken:
                    over(piece).add(line, goes_on)
                elif not _PAGE_NUMBER.match(line.text) and line.text not in left_out:
                    left_out.append(line.text)

    between: list[_Between] = [(None, [], None)]
    for piece in ordered:
        if piece.row:
            before, run, _after = between.pop()
            between += [(before, run, piece), (piece, [], None)]
        else:
            between[-1][1].append(piece)
    names = _Names(shape, body)
    names.learn(between)
    for before, run, after in between:
        settle(names.finish(before, run, after))
        if after:
            over(after).give(after.row)
    return left_out


def _paragraphs(run: list[_Piece], body: _Body) -> list[list[_Piece]]:
    """Neighboring lines in one style, a line apart. Three or more is prose."""
    groups: list[list[_Piece]] = []
    for piece in run:
        before = groups[-1][-1].line if groups else None
        line = piece.line
        if (
            before
            and before.page == line.page
            and before.style == line.style
            and 0 < line.y - before.y <= max(body.close, 1.7 * line.style[0])
        ):
            groups[-1].append(piece)
        else:
            groups.append([piece])
    return groups


class _Names:
    """Which class a line that goes on with a name belongs to."""

    def __init__(self, shape: _Shape, body: _Body) -> None:
        self.shape, self.body = shape, body
        #: A code sits level with the last line of its name, not the first: what a
        #: spreadsheet does unless told otherwise.
        self.up = False

    def _goes_with(self, p: _Piece, a_class: _Piece) -> bool:
        """Whether a line is in a class's column, starting where its name does and
        in the same print."""
        line, column = p.line, p.of
        if (line.page, p.column) != (a_class.line.page, a_class.column) or (self.shape.matrix and p.column):
            return False
        key = heading_key(line.text)
        if key in self.body.headings or (line.words[0].style != self.body.style and key not in self.body.not_headings):
            return False
        starts = [a_class.row.name[0].x0] if a_class.row.name else column.names_at
        if not starts:
            return line.x0 > column.lo + 6 if self.shape.names_right else line.x0 < column.lo
        at = min(starts, key=lambda x: abs(x - line.x0))
        if abs(line.x0 - at) <= _IN_LINE:
            return True
        if line.x0 < at:
            return self.shape.names_right and bool(_ONLY_GOES_ON.match(line.text))
        # Set in from the name it goes on with, or ragged under it.
        indent = 2 * self.body.style[0]
        return line.x0 <= at + indent and not self.body.is_heading(line)

    def _reach(self, before: Optional[_Piece], run: list[_Piece], after: Optional[_Piece]) -> tuple[int, int]:
        """How many of the lines could go on from the class before, and how many
        could lead to the class after."""
        def count(a_class: Optional[_Piece], lines: list[_Piece]) -> int:
            if a_class is None:
                return 0
            y = a_class.line.y
            for n, p in enumerate(lines):
                if not self._goes_with(p, a_class) or abs(p.line.y - y) > self.body.close:
                    return n
                y = p.line.y
            return len(lines)

        return count(before, run), count(after, run[::-1])

    def learn(self, between: list[_Between]) -> None:
        """Which way names run, from the lines that can only go one way: under the
        last class before a heading, or over the first one after it."""
        ups = downs = 0
        for before, run, after in between:
            down, up = self._reach(before, run, after)
            if down + up <= len(run):
                downs += down > 0
                ups += up > 0 and (up < len(run) or before is None)
        self.up = ups > downs

    def finish(self, before: Optional[_Piece], run: list[_Piece], after: Optional[_Piece]) -> list[_Piece]:
        """Gives the classes either side the lines of `run` that finish their
        names, and returns what is left of it."""
        down, up = self._reach(before, run, after)
        if down + up > len(run):
            # Names all the way between two classes: the widest space is where one
            # class ends. All alike, they run the way the file's names do.
            ys = [p.line.y for p in (before, *run, after)]
            spaces = [b - a for a, b in zip(ys, ys[1:])]
            if max(spaces) > 1.15 * min(spaces):
                down = spaces.index(max(spaces))
            else:
                down = 0 if self.up else len(run)
            up = len(run) - down
        elif up and up == len(run) and before and after.row.name and not self.up:
            # The top of a column: they finish the name at the foot of the last.
            if (before.line.page, before.column) != (after.line.page, after.column):
                down, up = up, 0
        if down:
            before.row.below += [p.line for p in run[:down]]
        if up:
            after.row.above += [p.line for p in run[len(run) - up:]]
        return run[down:len(run) - up]


# ── The whole file ───────────────────────────────────────────────────────────


def read_pdf(data: bytes, layout: Optional[Layout] = None, divisions: Iterable[str] = ()) -> ParseResult:
    return read_pages(read_words(data), layout, divisions)


def read_pages(
    pages: list[list[Word]], layout: Optional[Layout] = None, divisions: Iterable[str] = ()
) -> ParseResult:
    """Every class on the pages, under the division its heading was answered as."""
    asked = layout or Layout()
    lines = [_lines(words, n) for n, words in enumerate(pages)]
    found = [_columns(page) for page in lines]
    dots = [w.text.endswith(".") for columns in found for c in columns if c.is_strong() for w in c.codes]
    dotted = sum(dots) > len(dots) / 2
    if any(dots) and not dotted:
        # "1.", "2." are the steps of some instructions, where codes have no dot.
        found = [_columns(page, dotted) for page in lines]
    strong = [[c for c in columns if c.is_strong()] for columns in found]
    if not any(strong):
        raise ParseError(NO_CODES)
    shape = _shape_of(lines, strong, asked)
    shape.dotted = dotted
    columns = _with_names(lines, found, strong, shape)

    def pieces() -> list[list[_Piece]]:
        return [_pieces(page, on_page, shape) for page, on_page in zip(lines, columns)]

    looks = Counter(look(p.row.code) for page in pieces() for p in page if p.row)
    if not looks:
        raise ParseError(NO_CODES)
    shape.usual, count = looks.most_common(1)[0]
    if count >= 0.9 * sum(looks.values()):
        shape.rare = {t for t, n in looks.items() if n <= max(2, 0.01 * count)} - {shape.usual}

    ordered: list[_Piece] = []
    for page, on_page in zip(pieces(), columns):
        words = [w for p in page for w in p.line.words]
        middle = (min((w.x0 for w in words), default=0) + max((w.x1 for w in words), default=0)) / 2
        ordered += _in_order(page, on_page, middle)
    left_out = _headings_and_names(ordered, shape, asked)
    rows = [p.row for p in ordered if p.row]
    _division_column(rows)
    _drop_title(rows)
    # A code on its own is worth a look, unless it is a page's number.
    bare = [r.printed for r in rows if not r.said and not (r.code.isdigit() and int(r.code) <= len(pages))]
    rows = [r for r in rows if r.said]
    if not rows:
        raise ParseError(NO_CODES)
    result = _filed(rows, left_out, shape, layout, divisions)
    if bare:
        more = f" and {len(bare) - 10} more" if len(bare) > 10 else ""
        result.warnings.append(f"Left out, with no class name beside them: {', '.join(bare[:10])}{more}.")
    return result


def _with_names(
    lines: list[list[_Line]], found: list[list[_Column]], strong: list[list[_Column]], shape: _Shape
) -> list[list[_Column]]:
    """The columns that are a list of classes, with where each one's names start:
    the strong ones, and those too short a stack to be sure of that read as they
    do. A list's last classes can be two at the top of a page."""
    def names(page: list[_Line], c: _Column, columns: list[_Column]) -> list[list[Word]]:
        return [after if shape.names_right else before for before, _code, after in _beside(page, c, columns)]

    kept = []
    for page, columns in zip(lines, strong):
        own = []
        for c in columns:
            beside = names(page, c, columns)
            # Codes with no names are a second number for each class, not a list.
            if shape.matrix or sum(map(bool, beside)) >= 0.3 * len(beside):
                _find_names(c, beside, shape)
                own.append(c)
        kept.append(own)

    codes = {_bare(w.text) for columns in kept for c in columns for w in c.codes}
    looks, lengths = {look(c) for c in codes}, {len(c) for c in codes}
    homes = [c.lo for columns in kept for c in columns]
    for page, columns, own in zip(lines, found, kept):
        for c in columns:
            said = [_bare(w.text) for w in c.codes]
            at_home = any(abs(c.lo - home) <= _SAME_COLUMN for home in homes)
            if (
                any(abs(c.lo - k.lo) <= _SAME_COLUMN for k in own)
                or not (at_home or len(said) > 1)
                or not all(look(t) in looks and len(t) in lengths for t in said)
            ):
                continue
            beside = names(page, c, [*own, c])
            if all(beside) or (shape.matrix and own):
                _find_names(c, beside, shape)
                own.append(c)
        own.sort(key=lambda c: c.lo)
    return kept


def _division_column(rows: list[_Row]) -> None:
    """Where the list prints each class's division beside it, as AQHA's does, that
    is its division whatever heading it is under: the same few words all the way
    down."""
    for side in ("left", "right"):
        given = [said for r in rows if (said := _said(getattr(r, side)))]
        if (
            len(given) >= 0.8 * len(rows)
            and len(set(given)) <= max(12, 0.1 * len(rows))
            and sum(map(says_division, given)) >= 0.5 * len(given)
        ):
            for r in rows:
                r.over, r.under = [said] if (said := _said(getattr(r, side))) else [], []
                setattr(r, side, [])
            return


def _drop_title(rows: list[_Row]) -> None:
    """A heading over every class in the file says nothing about any of them."""
    while all(len(r.over) > 1 for r in rows) and len({r.over[0] for r in rows}) == 1 and len({r.heading for r in rows}) > 1:
        for r in rows:
            r.over = r.over[1:]


def _filed(
    rows: list[_Row], left_out: list[str], shape: _Shape, layout: Optional[Layout], divisions: Iterable[str]
) -> ParseResult:
    """The rows as classes, under what the admin has answered, and what is still to
    ask. Codes that look different are another layout, so all of it is asked
    again."""
    known = layout is not None and layout.code_look == shape.usual
    layout = layout or Layout()
    warnings: list[str] = []

    headings = _headings_of(rows, layout, known, list(divisions))
    for h in headings.values():
        if h.division is None:
            warnings.append(f"Left out, as answered: the {h.class_count} under {h.text or 'no heading'}.")

    def division(r: _Row) -> Optional[str]:
        return headings[heading_key(r.heading)].division

    rows = [r for r in rows if division(r) is not None]

    once: dict[tuple, _Row] = {}
    again = [
        r for r in rows
        if once.setdefault((r.code, heading_key(r.said), division(r)), r) is not r
    ]
    if again:
        more = f" and {len(again) - 3} more" if len(again) > 3 else ""
        warnings.append(
            "Printed twice, and read once: " + ", ".join(f"{r.code} {r.said}" for r in again[:3]) + f"{more}."
        )
    rows = list(once.values())

    questions, uses = _codes_to_settle(rows, shape, layout, known)
    for q in questions:
        q.heading = headings[heading_key(q.heading)].text
    order: Counter[str] = Counter()
    classes: list[ParsedClass] = []
    for r, use in zip(rows, uses):
        if use is None:
            warnings.append(f"Left out, as answered: {r.printed} {r.said}.")
            continue
        own = division(r) or ""
        order[own] += 1
        classes.append(
            ParsedClass(
                code=use,
                name=r.said,
                division=own,
                sort_order=order[own],
                notes="; ".join(filter(None, (_said(r.left), _said(r.right)))) or None,
            )
        )
    return ParseResult(
        classes=classes,
        warnings=warnings,
        skipped=left_out,
        reading=Reading(
            headings=list(headings.values()),
            codes=questions,
            code_look=shape.usual,
            example=f"{rows[0].code} {rows[0].said}" if rows else "",
            other_example=_other_way(rows[0], shape) if rows else None,
            dash_in_code=shape.dash_in_code,
            lines=layout.lines,
            not_headings=layout.not_headings,
            needs_answer=not (
                known and all(h.answered for h in headings.values()) and all(q.answered for q in questions)
            ),
        ),
    )


def _headings_of(rows: list[_Row], layout: Layout, known: bool, divisions: list[str]) -> dict[str, Heading]:
    """By `heading_key`: the same one in other capitals is asked about once."""
    given = {heading_key(text): division for text, division in layout.headings.items()}
    headings: dict[str, Heading] = {}
    for r in rows:
        label, key = f"{r.code} {r.said}", heading_key(r.heading)
        if key not in headings:
            division = given[key] if key in given else suggest_division(r.over, divisions)
            headings[key] = Heading(r.heading, division, known and key in given, 0, label, label, r.under)
        headings[key].class_count += 1
        headings[key].last = label
    return headings


def _codes_to_settle(
    rows: list[_Row], shape: _Shape, layout: Layout, known: bool
) -> tuple[list[CodeQuestion], list[Optional[str]]]:
    """The codes an admin must look at, and the code each row is filed under. An
    old answer counts only while the file still gives a reason to ask."""
    printed = Counter(r.code for r in rows)
    repeats = [r for r in rows if printed[r.code] > 1]
    if len(repeats) > max(MOST_REPEATS, 0.1 * len(rows)):
        same = [r for r in repeats if r.code == repeats[0].code]
        raise ParseError(
            f"{len(repeats)} classes in this PDF share a code with another, such as {same[0].code}: "
            + " and ".join(f"{r.said} ({r.heading or 'no heading'})" for r in same[:2])
            + ". GaitDesk needs a different code for each class, so upload a CSV that has one."
        )

    answers = {_code_key(a.code, a.name, a.heading): a for a in layout.codes}
    asked = []
    uses: list[Optional[str]] = []
    for r in rows:
        why = (
            "twice" if printed[r.code] > 1
            else "misprint" if r.code != r.printed
            else "odd" if look(r.code) in shape.rare
            else None
        )
        answer = answers.get(_code_key(r.printed, r.said, r.heading)) if why else None
        uses.append(answer.use if answer else r.code)
        if why:
            asked.append((r, why, answer, uses[-1]))
    used = Counter(uses)
    return [
        CodeQuestion(
            r.printed, r.said, r.heading, why, use, known and answer is not None and (use is None or used[use] == 1)
        )
        for r, why, answer, use in asked
    ], uses


def _other_way(row: _Row, shape: _Shape) -> Optional[str]:
    """A class with the dash in its code read the other way."""
    if shape.dash_in_code is None:
        return None
    if shape.dash_in_code:
        number, _dash, end = row.code.rpartition("-")
        return f"{number} {end} {row.said}"
    end, _space, name = row.said.partition(" ")
    return f"{row.code}-{end} {name}"
