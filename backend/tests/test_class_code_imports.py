"""Reading an association's class list off the file they publish.

The whole feature turns on this parser being right. A misread name goes into
the catalog, onto a class picker, and out on a show program under an
association's own class code — and unlike a scan of one horse's Coggins,
one bad read here is wrong for every show that uses that code.

The cases below are all taken from the real APHA and AQHA listings, including
the ones that broke the first attempt.
"""
import pytest

from imports.class_codes import (
    ParseError,
    duplicate_codes,
    parse_apha_lines,
    parse_aqha_lines,
    parse_csv,
    parse_ptha_pages,
    parse_upload,
    row_key,
)


def codes(result):
    return [c.code for c in result.classes]


def by_code(result):
    return {c.code: c for c in result.classes}


# ── APHA ─────────────────────────────────────────────────────────────────────

def test_apha_reads_code_and_name_under_a_division_heading():
    result = parse_apha_lines([
        "Open Division",
        "HS1 Weanling Stallions",
        "HS2 Yearling Stallions",
    ])
    assert codes(result) == ["HS1", "HS2"]
    assert by_code(result)["HS1"].name == "Weanling Stallions"
    assert by_code(result)["HS1"].division == "Open"


def test_apha_amateur_names_keep_their_leading_a():
    """"AGCS A Grand Champion Stallion" is a code and a name that starts "A ".

    Reading the code with a regex that allows trailing characters after an
    optional space swallows that "A" into the code — silently renaming every
    amateur class in the file and inventing 300 codes nobody has.
    """
    result = parse_apha_lines([
        "Amateur Division",
        "AGCS A Grand Champion Stallion",
        "ARCM A Reserve Champion Mare",
    ])
    assert codes(result) == ["AGCS", "ARCM"]
    assert by_code(result)["AGCS"].name == "A Grand Champion Stallion"


def test_apha_joins_a_code_printed_with_an_internal_space():
    """APHA prints a handful as "AM 40" rather than "AM40"."""
    result = parse_apha_lines([
        "Amateur Division",
        "AM 40 A Yearling & 2-Yr-Old Mares",
    ])
    assert codes(result) == ["AM40"]
    assert by_code(result)["AM40"].name == "A Yearling & 2-Yr-Old Mares"


def test_apha_rejoins_a_name_that_wrapped_onto_a_second_line():
    result = parse_apha_lines([
        "Open Division",
        "WCH4  Jr Hackamore/Snaffle Bit  ",
        "Working Cow Horse",
        "WHU1 Working Hunter All Ages",
    ])
    assert by_code(result)["WCH4"].name == "Jr Hackamore/Snaffle Bit Working Cow Horse"
    assert by_code(result)["WHU1"].name == "Working Hunter All Ages"


def test_apha_undoes_the_kerning_split_in_youth():
    """pypdf renders APHA's "Youth Division" heading as "Y outh Division"."""
    result = parse_apha_lines([
        "Y outh Division",
        "YSH1 Y Showmanship 18 & Under",
    ])
    assert by_code(result)["YSH1"].division == "Youth"


def test_apha_rejoins_a_name_broken_after_a_hyphen_without_a_space():
    """APHA's 2027 list breaks AI16 after "In-"; the name is "In-Hand"."""
    result = parse_apha_lines([
        "Amateur Division",
        "AI16  A Masters Yearling and Two-Year-Old In-",
        "Hand Trail (Zone 12, 13, 14 only)  ",
        "50 & Over",
        "AIH2  A Two-Year-Old In-Hand Trail ",
    ])
    assert by_code(result)["AI16"].name == (
        "A Masters Yearling and Two-Year-Old In-Hand Trail (Zone 12, 13, 14 only) 50 & Over"
    )


def test_apha_undoes_the_kerning_split_in_western():
    """pypdf renders AMT7 in APHA's 2027 list as "We stern"; the print says Western."""
    result = parse_apha_lines([
        "Amateur Walk-Trot Division",
        "AMT7   We stern Versatility Pattern Masters  ",
        "50 & Over",
    ])
    assert by_code(result)["AMT7"].name == "Western Versatility Pattern Masters 50 & Over"


def test_apha_ranch_horse_reads_the_amateur_walk_trot_heading():
    """New in 2027. Before the reader knew the heading, it was glued onto the
    class above it and its classes filed under Novice Amateur."""
    result = parse_apha_lines([
        "Ranch Horse Classes",
        "Novice Amateur",
        "NRW1 NA Ranch Box Drive All Ages",
        "Amateur Walk-Trot ",
        "AWT9  Ranch Rail Pleasure",
        "AMRR  Ranch Riding Masters",
    ])
    assert by_code(result)["NRW1"].name == "NA Ranch Box Drive All Ages"
    assert by_code(result)["NRW1"].division == "Novice Amateur"
    assert by_code(result)["AWT9"].division == "Amateur Walk-Trot"
    assert by_code(result)["AMRR"].division == "Amateur Walk-Trot"


def test_apha_ranch_horse_classes_file_under_their_division():
    """Ranch is the event, not a division (the owner, 2026-12-23): a ranch
    class files under the division heading above it, after that division's
    own classes, and its name says the event."""
    result = parse_apha_lines([
        "Youth Division",
        "YSH1 Y Showmanship 18 & Under",
        "Ranch Horse Classes",
        "Open",
        "RHC Ranch Horse Conformation",
        "Youth",
        "YRHC Y Ranch Horse Conformation",
    ])
    assert by_code(result)["RHC"].division == "Open"
    assert by_code(result)["YRHC"].division == "Youth"
    assert by_code(result)["YRHC"].sort_order == 2


def test_apha_mounted_shooting_files_under_its_division_headings():
    """Mounted Shooting is an event as Ranch is, so its classes file under the
    division headings it repeats. Calas & Colas prints none, so its classes
    stay together under the group's name."""
    result = parse_apha_lines([
        "Mounted Shooting",
        "Open Division",
        "MSO  Open Mounted Shooting",
        "Amateur Division",
        "MSA1  Amateur Mounted Shooting All Ages",
        "Calas & Colas Classes  ",
        "(Mexico Only)",
        "CAL1 Calas All Ages",
        "YCAL  Y Calas 18 & Under",
    ])
    assert by_code(result)["MSO"].division == "Open"
    assert by_code(result)["MSA1"].division == "Amateur"
    assert by_code(result)["CAL1"].division == "Calas & Colas (Mexico Only)"
    assert by_code(result)["YCAL"].division == "Calas & Colas (Mexico Only)"


def test_apha_skips_the_rules_paragraphs():
    """A prose block must not be glued onto the previous class's name."""
    result = parse_apha_lines([
        "Open Division",
        "HS1 Weanling Stallions",
        "Mounted Shooting",
        "Mounted Shooting is allowed only as a special",
        "event and must be held at existing events hosted",
        "Open Division",
        "MSO Open Mounted Shooting",
    ])
    assert by_code(result)["HS1"].name == "Weanling Stallions"
    assert codes(result) == ["HS1", "MSO"]
    assert result.skipped == []


def test_apha_drops_page_furniture():
    result = parse_apha_lines([
        "1",
        "Open Division",
        "HS1 Weanling Stallions",
        "2026 APPROVED CLASS CODES  ",
    ])
    assert codes(result) == ["HS1"]
    assert result.skipped == []


def test_apha_sort_order_restarts_per_division():
    result = parse_apha_lines([
        "Open Division",
        "HS1 Weanling Stallions",
        "HS2 Yearling Stallions",
        "Amateur Division",
        "AGCS A Grand Champion Stallion",
    ])
    assert [c.sort_order for c in result.classes] == [1, 2, 1]


def test_apha_refuses_a_file_with_no_classes_in_it():
    with pytest.raises(ParseError):
        parse_apha_lines(["Some other document entirely.", "Page 1 of 4"])


# ── AQHA ─────────────────────────────────────────────────────────────────────

def test_aqha_reads_the_division_off_every_line():
    result = parse_aqha_lines([
        "Division Show Class Code Show Class Name",
        "Open 101000 GRAND CHAMPION STALLIONS",
        "Youth 401200 GRAND CHAMPION MARES",
    ])
    assert codes(result) == ["101000", "401200"]
    assert by_code(result)["401200"].division == "Youth"
    assert by_code(result)["401200"].name == "GRAND CHAMPION MARES"


def test_aqha_reports_lines_it_cannot_place_rather_than_dropping_them():
    result = parse_aqha_lines([
        "Open 101000 GRAND CHAMPION STALLIONS",
        "a line with no class code on it",
    ])
    assert codes(result) == ["101000"]
    assert result.skipped == ["a line with no class code on it"]


# ── PtHA ─────────────────────────────────────────────────────────────────────
#
# Both of pypdf's readings of a page, as the 2026 Master Class List gives them:
# the plain text runs the page together, the layout text breaks words apart.

_TICK = "\ue258"

PTHA_PLAIN_P1 = (
    "Master Class List*Please selcet the classes you will offer*\n"
    "ID NUMBERPUBLIC CLASS NAMEHALTER00100 OP - Halter Mares, ST Type Horse, Weanling/Yearling"
    "00245 YA Walk/Trot, 10 & u - Halter Geldings, Horse"
    "00352 Amateour Halter Gelding/Stallion 2 & over, Solid"
    "00291 OP - HALTER STALLIONS, ST TYPE, WEANLINGS"
    "01010 OP - Color, Utility TypeTOBIANO02000 OP - Tobiano Color, ST Type Horse"
    "21030 Amatuer Novice Ranch Rail Pleasure"
)
PTHA_LAYOUT_P1 = "\n".join([
    "                                         Master Class List",
    "                                  *Please selcet the classes you will offer*",
    "        ID NUMBER                       PUBLIC CLASS NAME",
    "HALTER",
    f"     {_TICK}          00100                           OP - Halt er Mares, ST Type Horse, Wea",
    f"     {_TICK}          00245                           YA Walk/Trot, 10 & u - Halt er Geldings",
    f"     {_TICK}          00352                           Amat eour Halt er Gelding/St allion",
    f"     {_TICK}          00291                           OP - HALTER STALLIONS, ST TYPE",
    f"     {_TICK}          01010                           OP - C olor, Utilit y Type",
    "TO B  IA  N  O",
    f"     {_TICK}          02000                           OP - Tobiano C olor, ST Type Horse",
    f"     {_TICK}          21030                           Amat uer Novice Ranch Rail",
])
PTHA_PLAIN_P2 = (
    "Master Class List*Please selcet the classes you will offer*\n"
    "GRAND/RESERVE06000 OP - Halter Mares , ST Type Horse Grand & Reserve00100,00101,00104"
    "06005 OP - Halter Gelding/Stallion, ST Type Horse, 3 & over Grand & Reserve00114"
    "06006 OP - Halter Stallion, ST Type Horse Grand & Reserve00115,00116"
)
PTHA_LAYOUT_P2 = "\n".join([
    "                                         Master Class List",
    "GRAND/RESERVE",
    f"   {_TICK}   06000                OP - Halt er Mares , ST Type Horse Grand & R eserve          00100,00101,00104",
    f"   {_TICK}   06005                OP - Halt er Gelding/St allion, 3 & over Grand & R eserve    00114",
    f"   {_TICK}   06006                OP - Halt er St allion, ST Type Horse Grand & R eserve       00115,00116",
])


def ptha():
    return parse_ptha_pages(
        ["2026 Show Approval Application", PTHA_PLAIN_P1, PTHA_PLAIN_P2],
        ["2026 Show Approval Application", PTHA_LAYOUT_P1, PTHA_LAYOUT_P2],
    )


def test_ptha_reads_each_id_with_its_whole_name():
    result = ptha()
    assert codes(result) == ["00100", "00245", "00352", "00291", "01010", "02000", "21030",
                             "06000", "06005", "06006"]
    assert by_code(result)["00100"].name == "OP - Halter Mares, ST Type Horse, Weanling/Yearling"
    # A name in capitals is the name, not a heading.
    assert by_code(result)["00291"].name == "OP - HALTER STALLIONS, ST TYPE, WEANLINGS"
    assert result.skipped == []
    assert result.warnings == []


def test_ptha_cuts_the_heading_glued_onto_the_class_before_it():
    result = ptha()
    assert by_code(result)["01010"].name == "OP - Color, Utility Type"
    assert by_code(result)["01010"].notes == "Category: Halter"
    assert by_code(result)["02000"].notes == "Category: Tobiano"


def test_ptha_reads_the_division_off_the_front_of_the_name():
    result = ptha()
    assert by_code(result)["00100"].division == "Open"
    assert by_code(result)["00245"].division == "Youth Walk-Trot"
    # PtHA's own misspellings of Amateur are still Amateur.
    assert by_code(result)["00352"].division == "Amateur"
    assert by_code(result)["21030"].division == "Amateur Novice"


def test_ptha_grand_and_reserve_keeps_its_qualifying_classes_off_the_name():
    result = ptha()
    assert by_code(result)["06000"].name == "OP - Halter Mares , ST Type Horse Grand & Reserve"
    assert by_code(result)["06000"].notes == (
        "Category: Grand/Reserve; Qualifying classes: 00100, 00101, 00104"
    )
    # One qualifying class reads like an ID; it is not one.
    assert by_code(result)["06005"].name.endswith("3 & over Grand & Reserve")
    assert by_code(result)["06005"].notes.endswith("Qualifying classes: 00114")


def test_ptha_numbers_each_division_in_list_order():
    result = ptha()
    opens = [c for c in result.classes if c.division == "Open"]
    assert [c.sort_order for c in opens] == list(range(1, len(opens) + 1))


def test_ptha_pdf_is_read_by_its_own_reader():
    with pytest.raises(ParseError):
        # Not a PDF the reader can open, but it gets as far as the reader.
        parse_upload("classes.pdf", b"%PDF-1.4 whatever", "PtHA")


# ── CSV ──────────────────────────────────────────────────────────────────────

def test_csv_accepts_the_associations_own_column_names():
    data = b"Class Code,Class Description,Division\nWP1,Western Pleasure,Open\n"
    result = parse_csv(data)
    assert codes(result) == ["WP1"]
    assert by_code(result)["WP1"].name == "Western Pleasure"
    assert by_code(result)["WP1"].division == "Open"


def test_csv_without_a_name_column_is_refused():
    with pytest.raises(ParseError):
        parse_csv(b"something,else\n1,2\n")


def test_a_list_without_codes_reads_each_class_by_division_and_name():
    # ApHC, NRHA and FQHR number none of their classes (migration 239).
    data = b"division,name,notes\nOpen,Western Pleasure,p135\nYouth,Western Pleasure 18 & Under,p137\n"
    result = parse_csv(data)
    assert codes(result) == [None, None]
    assert [c.division for c in result.classes] == ["Open", "Youth"]
    assert result.warnings == []


def test_a_blank_code_column_is_a_list_without_codes():
    result = parse_csv(b"code,name,division\n,Western Pleasure,Open\n,Trail,Open\n")
    assert codes(result) == [None, None]


def test_a_code_less_class_is_told_apart_by_division_and_name():
    assert row_key(None, "Open", "Western Pleasure") == row_key(None, "Open", " western pleasure ")
    assert row_key(None, "Open", "Western Pleasure") != row_key(None, "Youth", "Western Pleasure")
    assert row_key("WP1", "Open", "Western Pleasure") == "WP1"


def test_a_code_less_list_naming_a_class_twice_is_refused():
    result = parse_csv(b"division,name\nOpen,Trail\nOpen,trail\nYouth,Trail\n")
    assert duplicate_codes(result.classes) == ["Open: Trail"]


def test_csv_row_missing_half_its_key_is_warned_about_not_guessed_at():
    data = b"code,name,division\nWP1,Western Pleasure,Open\n,Orphan Name,Open\n"
    result = parse_csv(data)
    assert codes(result) == ["WP1"]
    assert len(result.warnings) == 1


def test_csv_numbers_the_rows_when_the_file_does_not():
    data = b"code,name,division\nA,One,Open\nB,Two,Open\nC,Three,Youth\n"
    result = parse_csv(data)
    assert [c.sort_order for c in result.classes] == [1, 2, 1]


# ── dispatch and validation ──────────────────────────────────────────────────

def test_a_pdf_for_an_association_with_no_reader_says_to_send_a_csv():
    with pytest.raises(ParseError, match="CSV"):
        parse_upload("classes.pdf", b"%PDF-1.4 whatever", "ApHC")


def test_a_csv_row_without_a_name_is_warned_about():
    result = parse_csv(b"division,name\nOpen,Trail\nOpen,\n")
    assert len(result.classes) == 1


def test_an_unknown_file_type_is_refused():
    with pytest.raises(ParseError):
        parse_upload("classes.docx", b"PK\x03\x04", "APHA")


def test_an_empty_upload_is_refused():
    with pytest.raises(ParseError):
        parse_upload("classes.csv", b"", "APHA")


def test_duplicate_codes_are_reported_so_the_import_can_refuse_them():
    result = parse_csv(b"code,name,division\nWP1,One,Open\nWP1,Two,Youth\n")
    assert duplicate_codes(result.classes) == ["WP1"]
    assert duplicate_codes(parse_csv(b"code,name\nWP1,One\n").classes) == []


# ── A PDF with no text in it ─────────────────────────────────────────────────

def _one_page_pdf(resources):
    import io

    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=200, height=200)
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 10 100 Td (HS1 Weanling Stallions) Tj ET")
    page[NameObject("/Contents")] = writer._add_object(stream)
    page[NameObject("/Resources")] = resources(writer)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def _font_resources(_writer=None):
    from pypdf.generic import DictionaryObject, NameObject

    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    return DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})
    })


def test_a_print_to_pdf_copy_is_refused_without_reading_its_pages(monkeypatch):
    """Its letters are drawn as shapes, so no page names a font. Reading the
    shapes held production up for 28 seconds (2026-12-31)."""
    from pypdf import PageObject
    from pypdf.generic import DictionaryObject

    def never(*_args, **_kwargs):
        raise AssertionError("the page was read")

    data = _one_page_pdf(lambda _w: DictionaryObject())
    monkeypatch.setattr(PageObject, "extract_text", never)
    with pytest.raises(ParseError, match="Print to PDF"):
        parse_upload("codes.pdf", data, "APHA")


def test_a_page_with_a_font_is_read():
    from imports.class_codes import _read_pdf_pages

    assert "Weanling Stallions" in _read_pdf_pages(_one_page_pdf(_font_resources))[0]


def test_a_font_inside_a_form_on_the_page_counts():
    from imports.class_codes import _has_fonts
    from pypdf.generic import DictionaryObject, NameObject

    form = DictionaryObject({
        NameObject("/Subtype"): NameObject("/Form"),
        NameObject("/Resources"): _font_resources(),
    })
    assert _has_fonts(DictionaryObject({
        NameObject("/XObject"): DictionaryObject({NameObject("/X1"): form})
    }))
