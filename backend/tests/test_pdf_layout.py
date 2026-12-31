"""Reading a class list off a PDF by where its words sit (`imports/pdf_layout.py`).

The lists here are made up, in the layouts associations really use. Letters are half
as wide as they are tall, and a space a quarter.
"""
from __future__ import annotations

import io

import pytest
from pypdf import PdfWriter

from imports.class_codes import ParseError, parse_upload
from imports.pdf_layout import NO_CODES, CodeAnswer, Layout, Word, read_pages, suggest_division


def put(x: float, y: float, text: str, size: float = 10.0, bold: bool = False) -> list[Word]:
    words = []
    for said in text.split():
        words.append(Word(said, x, x + len(said) * size / 2, y, size, bold))
        x += (len(said) + 0.5) * size / 2
    return words


def heading(x: float, y: float, text: str) -> list[Word]:
    return put(x, y, text, size=12.0, bold=True)


def stack(x: float, y: float, *lines: str, step: float = 12.0) -> list[Word]:
    """Lines one under another. "|" starts the next column, 60 points along."""
    return [
        w
        for n, line in enumerate(lines)
        for i, part in enumerate(line.split("|"))
        for w in put(x + 60 * i, y + n * step, part)
    ]


def told(result) -> list[tuple]:
    return [(c.code, c.name, c.division) for c in result.classes]


def answered(result, **changes) -> Layout:
    """What an admin sends after agreeing to all of it."""
    return Layout(
        **{
            "code_look": result.reading.code_look,
            "dash_in_code": result.reading.dash_in_code,
            "headings": {h.text: h.division for h in result.reading.headings},
            "codes": [CodeAnswer(q.code, q.name, q.heading, q.use) for q in result.reading.codes],
            **changes,
        }
    )


# ── Three columns of "1001-O Weanling Fillies" ───────────────────────────────


def dashed_list(youth: str = "Performance Classes SR Youth") -> list[Word]:
    return [
        *put(200, 40, "FOUNDING HORSE REGISTRY", size=11, bold=True),
        *put(30, 60, "Circle the classes you will be having at your show."),
        *heading(30, 100, "Conformation Classes Open"),
        *stack(30, 115, "1001-O Weanling Fillies", "1002-O Yearling Fillies", "1003 - O Two Year Old Mares",
               "1004-O Broodmares", "1005-O Aged Mares"),
        *heading(232, 103, "Performance Classes Open"),
        *stack(232, 118, "1021-O Western Pleasure", "1022-O Trail", "1023-O Reining", "1024-O Barrel Racing",
               "1025-O Pole Bending"),
        *heading(436, 98, youth),
        *stack(436, 113, "3001-Y Western Pleasure", "3002-Y- Trail", "3003-Y Reining", "3004-Y Down & Back",
               "3005-Y Barrel Racing"),
        *put(436, 300, "Return Completed Form(s) to:"),
        *put(436, 312, "Box 165"),
        *put(436, 324, "Springfield, MN 55000"),
    ]


def test_columns_that_start_at_different_heights():
    result = read_pages([dashed_list()])

    assert told(result) == [
        ("1001-O", "Weanling Fillies", "Open"),
        ("1002-O", "Yearling Fillies", "Open"),
        ("1003-O", "Two Year Old Mares", "Open"),
        ("1004-O", "Broodmares", "Open"),
        ("1005-O", "Aged Mares", "Open"),
        ("1021-O", "Western Pleasure", "Open"),
        ("1022-O", "Trail", "Open"),
        ("1023-O", "Reining", "Open"),
        ("1024-O", "Barrel Racing", "Open"),
        ("1025-O", "Pole Bending", "Open"),
        ("3001-Y", "Western Pleasure", "SR Youth"),
        ("3002-Y", "Trail", "SR Youth"),
        ("3003-Y", "Reining", "SR Youth"),
        ("3004-Y", "Down & Back", "SR Youth"),
        ("3005-Y", "Barrel Racing", "SR Youth"),
    ]
    assert [(h.text, h.class_count, h.first, h.last) for h in result.reading.headings][0] == (
        "Conformation Classes Open", 5, "1001-O Weanling Fillies", "1005-O Aged Mares",
    )
    assert "Box 165" in result.skipped and "Springfield, MN 55000" in result.skipped


def test_the_first_time_everything_is_asked_and_the_next_time_nothing_is():
    first = read_pages([dashed_list()])
    assert first.reading.needs_answer
    assert not any(h.answered for h in first.reading.headings)

    layout = Layout.load(answered(first).dump())
    again = read_pages([dashed_list()], layout)
    assert not again.reading.needs_answer
    assert told(again) == told(first)


def test_only_a_new_heading_is_asked_about():
    layout = answered(read_pages([dashed_list()]))
    result = read_pages([dashed_list(youth="Performance Classes Novice")], layout)

    assert result.reading.needs_answer
    assert [(h.text, h.answered) for h in result.reading.headings] == [
        ("Conformation Classes Open", True),
        ("Performance Classes Open", True),
        ("Performance Classes Novice", False),
    ]


def test_a_heading_is_the_same_one_with_another_year_in_it():
    layout = answered(read_pages([dashed_list(youth="2027 SR YOUTH")]))
    assert not read_pages([dashed_list(youth="2028 SR Youth")], layout).reading.needs_answer


def test_codes_that_look_different_are_asked_about_from_the_start():
    layout = answered(read_pages([dashed_list()]))
    other = [
        *heading(30, 100, "Conformation Classes Open"),
        *stack(30, 115, "WF1|Weanling Fillies", "YF1|Yearling Fillies", "TM1|Two Year Old Mares", "BM1|Broodmares"),
    ]
    reading = read_pages([other], layout).reading

    assert reading.needs_answer
    assert [(h.division, h.answered) for h in reading.headings] == [("Open", False)]


def test_a_heading_the_admin_answered_and_one_they_left_out():
    result = read_pages([dashed_list()])
    layout = answered(result, headings={
        "Conformation Classes Open": None,
        "Performance Classes Open": "All Breed",
        "Performance Classes SR Youth": "Senior Youth",
    })
    result = read_pages([dashed_list()], layout)

    assert not result.reading.needs_answer
    assert {c.division for c in result.classes} == {"All Breed", "Senior Youth"}
    assert len(result.classes) == 10
    assert result.warnings == ["Left out, as answered: the 5 under Conformation Classes Open."]


# ── Codes that need settling ─────────────────────────────────────────────────


def misprinted_list(second: str = "1001-O") -> list[Word]:
    lines = [f"10{n:02d}-O {name}" for n, name in enumerate(
        ("Weanling Fillies", "Yearling Fillies", "Two Year Olds", "Broodmares", "Aged Mares", "Geldings", "Get of Sire"),
        start=1,
    )]
    return [
        *heading(30, 100, "Halter Open"),
        *stack(30, 115, *lines),
        *heading(30, 230, "Performance Open"),
        *stack(30, 245, f"{second} Handy Ranch Horse", "1062-0 Herd Work", "1063 O Trail", "1064-O Reining"),
    ]


def test_a_code_on_two_classes_and_one_misprinted_are_asked_about():
    result = read_pages([misprinted_list()])

    assert [(q.code, q.name, q.why, q.use) for q in result.reading.codes] == [
        ("1001-O", "Weanling Fillies", "twice", "1001-O"),
        ("1001-O", "Handy Ranch Horse", "twice", "1001-O"),
        ("1062-0", "Herd Work", "misprint", "1062-O"),
        ("1063 O", "Trail", "misprint", "1063-O"),
    ]

    # Agreeing to all of it leaves two classes with one code, which nobody settled.
    still = read_pages([misprinted_list()], answered(result)).reading
    assert still.needs_answer
    assert [(q.code, q.name) for q in still.codes if not q.answered] == [
        ("1001-O", "Weanling Fillies"), ("1001-O", "Handy Ranch Horse"),
    ]


def test_what_was_settled_is_kept_while_the_file_still_needs_it():
    result = read_pages([misprinted_list()])
    codes = [CodeAnswer(q.code, q.name, q.heading, q.use) for q in result.reading.codes]
    codes[1].use = "1061-O"
    layout = answered(result, codes=codes)

    settled = read_pages([misprinted_list()], layout)
    assert not settled.reading.needs_answer
    assert ("1061-O", "Handy Ranch Horse", "Open") in told(settled)

    # Next year the association has put it right, under a code of its own.
    mended = read_pages([misprinted_list(second="1021-O")], layout)
    assert ("1021-O", "Handy Ranch Horse", "Open") in told(mended)
    assert [q.code for q in mended.reading.codes] == ["1062-0", "1063 O"]


def test_a_class_can_be_left_out_for_its_code():
    result = read_pages([misprinted_list()])
    codes = [CodeAnswer(q.code, q.name, q.heading, q.use) for q in result.reading.codes]
    codes[1].use = None
    settled = read_pages([misprinted_list()], answered(result, codes=codes))

    assert not settled.reading.needs_answer
    assert "Handy Ranch Horse" not in {c.name for c in settled.classes}
    assert settled.warnings == ["Left out, as answered: 1001-O Handy Ranch Horse."]


def test_a_code_another_class_already_has_settles_nothing():
    result = read_pages([misprinted_list()])
    codes = [CodeAnswer(q.code, q.name, q.heading, q.use) for q in result.reading.codes]
    codes[1].use = "1064-O"
    reading = read_pages([misprinted_list()], answered(result, codes=codes)).reading
    assert [(q.name, q.use) for q in reading.codes if not q.answered] == [("Handy Ranch Horse", "1064-O")]


def test_a_code_unlike_the_others_is_asked_about_and_not_changed():
    codes = [f"WP{n}" for n in range(1, 21)] + ["GOS"]
    result = read_pages([[*heading(30, 40, "Open"), *stack(30, 60, *(f"{c}|Class {c.lower()}" for c in codes))]])
    assert [(q.code, q.why, q.use) for q in result.reading.codes] == [("GOS", "odd", "GOS")]


def test_a_class_printed_twice_is_read_once():
    result = read_pages([[*misprinted_list(second="1021-O"), *put(30, 300, "1064-O Reining")]])
    assert [c.name for c in result.classes].count("Reining") == 1
    assert result.warnings == ["Printed twice, and read once: 1064-O Reining."]


@pytest.mark.parametrize("one_page", [True, False])
def test_a_list_that_gives_every_division_the_same_codes_is_refused(one_page):
    names = [f"{100 + n}|Class {chr(65 + n)}" for n in range(25)]
    first, second = [
        [*heading(30, y, division), *stack(30, y + 20, *names)] for y, division in ((40, "Open"), (400, "Youth"))
    ]
    with pytest.raises(ParseError, match="50 classes in this PDF share a code with another, such as 100"):
        read_pages([[*first, *second]] if one_page else [first, second])


def test_a_price_beside_each_class_is_not_its_code():
    page = heading(30, 40, "Open")
    for n in range(12):
        page += [*put(30, 60 + 12 * n, f"Class {chr(65 + n)}{chr(65 + n)}"), *put(300, 60 + 12 * n, str(10 + 5 * (n % 5)))]
    with pytest.raises(ParseError) as refused:
        read_pages([page])
    assert str(refused.value) == NO_CODES


def test_a_code_with_no_name_beside_it_is_said():
    result = read_pages([[*heading(30, 40, "Open"), *stack(30, 60, "101 Trail", "102 Reining", "103", "104 Driving", "105 Hacks")]])
    assert [c.code for c in result.classes] == ["101", "102", "104", "105"]
    assert result.warnings == ["Left out, with no class name beside them: 103."]


# ── Whether a dash is part of the code ───────────────────────────────────────


def test_letters_after_the_dash_that_keep_changing_are_the_names():
    lines = ["101 - AM Trail", "102 - YA Trail", "103 - AM Reining", "104 - NA Reining", "105 - YA Halter"]
    page = [*heading(30, 100, "Open"), *stack(30, 115, *lines)]
    result = read_pages([page])

    assert result.reading.dash_in_code is False
    assert told(result)[0] == ("101", "AM Trail", "Open")
    assert (result.reading.example, result.reading.other_example) == ("101 AM Trail", "101-AM Trail")

    asked = answered(result, dash_in_code=True, code_look="9-A")
    result = read_pages([page], asked)
    assert told(result)[0] == ("101-AM", "Trail", "Open")
    assert not result.reading.needs_answer


# ── Names in a column of their own ───────────────────────────────────────────


def test_codes_without_a_number_and_names_that_run_over():
    result = read_pages([[
        *heading(30, 40, "Open Division"),
        *stack(30, 60, "AGCS|Grand Champion Stallion", "AGC2|Reserve Champion", "|18 & Under", "HM1|Halter Mares",
               "HM2|Halter In-", "|Hand Mares", "TR1|Trail"),
        # The name at the foot of the column goes on at the top of the next, where
        # names happen to be set in further.
        *put(300 + 75, 48, "(Zone 12 only)"),
        *[w for n, (code, name) in enumerate((("WP1", "Western Pleasure"), ("GRT", "Green Trail"), ("RN1", "Reining"),
                                              ("RN2", "Reining 13 & Under")))
          for w in [*put(300, 60 + 12 * n, code), *put(375, 60 + 12 * n, name)]],
        *heading(300, 120, "Amateur Division"),
        *stack(300, 140, "AT1|A Trail", "AW1|A Western Pleasure"),
    ]])

    assert told(result) == [
        ("AGCS", "Grand Champion Stallion", "Open"),
        ("AGC2", "Reserve Champion 18 & Under", "Open"),
        ("HM1", "Halter Mares", "Open"),
        ("HM2", "Halter In-Hand Mares", "Open"),
        ("TR1", "Trail (Zone 12 only)", "Open"),
        ("WP1", "Western Pleasure", "Open"),
        ("GRT", "Green Trail", "Open"),
        ("RN1", "Reining", "Open"),
        ("RN2", "Reining 13 & Under", "Open"),
        ("AT1", "A Trail", "Amateur"),
        ("AW1", "A Western Pleasure", "Amateur"),
    ]
    assert result.skipped == []
    assert result.reading.codes == []


def test_a_spreadsheet_sets_the_code_level_with_the_last_line_of_the_name():
    result = read_pages([[
        *heading(30, 40, "Open"),
        *stack(30, 60, "|Western Pleasure Horses", "101|Four and Over", "102|Trail", "|Hunter Under Saddle",
               "103|All Ages", "104|Reining"),
        *heading(30, 145, "Youth"),
        *stack(30, 165, "|Showmanship at Halter", "201|13 & Under", "202|Youth Trail"),
    ]])
    assert [(c.code, c.name) for c in result.classes] == [
        ("101", "Western Pleasure Horses Four and Over"),
        ("102", "Trail"),
        ("103", "Hunter Under Saddle All Ages"),
        ("104", "Reining"),
        ("201", "Showmanship at Halter 13 & Under"),
        ("202", "Youth Trail"),
    ]


def test_the_widest_space_between_two_names_is_where_one_ends():
    # Codes level with the middle of their names, and rows set a little apart.
    page = [*heading(30, 40, "Open")]
    for n, name in enumerate(("Western Pleasure|Four and Over", "Hunter Hack|All Ages", "Trail|All Ages", "Reining|Junior")):
        top, bottom = name.split("|")
        page += [*put(90, 60 + 30 * n, top), *put(30, 66 + 30 * n, f"10{n}"), *put(90, 72 + 30 * n, bottom)]
    page += stack(30, 180, "104|Driving", "105|Jumping")
    assert [c.name for c in read_pages([page]).classes] == [
        "Western Pleasure Four and Over", "Hunter Hack All Ages", "Trail All Ages", "Reining Junior", "Driving", "Jumping",
    ]


def test_the_division_printed_beside_each_class():
    rows = [("Open", "101000", "GRAND CHAMPION STALLIONS"), ("Open", "101200", "GREEN TRAIL - LV1"),
            ("Amateur", "201000", "GRAND CHAMPION STALLIONS"), ("Amateur", "201200", "TRAIL - LV2"),
            ("Youth", "401000", "YOUTH TRAIL - LV1"), ("Youth", "401200", "REINING - LV2")]
    page = [*put(60, 40, "Division"), *put(150, 40, "Class Code"), *put(230, 40, "Class Name")]
    for n, (division, code, name) in enumerate(rows):
        page += [*put(60, 60 + 14 * n, division), *put(150, 60 + 14 * n, code), *put(230, 60 + 14 * n, name)]
    result = read_pages([page])

    assert told(result) == [(code, name, division) for division, code, name in rows]
    assert [c.sort_order for c in result.classes] == [1, 2, 1, 2, 1, 2]
    assert result.skipped == ["Division Class Code Class Name"]


def test_names_centered_beside_the_kind_of_class_they_are():
    names = ("Junior Dressage Test One", "Senior Jumper", "Junior High Barrel Racing", "Senior Stake Race", "Pony Trail")
    page = [*heading(200, 40, "4-H Class List")]
    for n, name in enumerate(names):
        page += [
            *put(50, 60 + 12 * n, str(n + 1)),
            *put(200 - len(name) * 2.5, 60 + 12 * n, name),
            *put(400, 60 + 12 * n, ("Hunter", "Speed")[n % 2]),
        ]
    result = read_pages([page])
    assert [(c.code, c.name, c.notes) for c in result.classes] == [
        (str(n + 1), name, ("Hunter", "Speed")[n % 2]) for n, name in enumerate(names)
    ]


# ── Names before their codes ─────────────────────────────────────────────────


def test_names_before_their_codes_in_two_columns():
    page = [*heading(30, 40, "Open Classes")]
    for n, name in enumerate(("Halter Mares", "Halter Geldings", "Trail", "Western Pleasure All Ages")):
        page += [*put(30, 60 + 12 * n, name), *put(200, 60 + 12 * n, f"10{n}")]
    page += heading(320, 40, "Youth Classes")
    for n, name in enumerate(("Showmanship", "Youth Trail", "Horsemanship", "Equitation")):
        page += [*put(320, 60 + 12 * n, name), *put(500, 60 + 12 * n, f"20{n}")]

    assert told(read_pages([page])) == [
        ("100", "Halter Mares", "Open"),
        ("101", "Halter Geldings", "Open"),
        ("102", "Trail", "Open"),
        ("103", "Western Pleasure All Ages", "Open"),
        ("200", "Showmanship", "Youth"),
        ("201", "Youth Trail", "Youth"),
        ("202", "Horsemanship", "Youth"),
        ("203", "Equitation", "Youth"),
    ]


def test_one_name_with_a_code_for_each_division():
    def rows(first: int, y: float, *names: str) -> list[Word]:
        page = []
        for n, name in enumerate(names):
            page += put(30, y + 12 * n, name)
            for i, x in enumerate((250, 330, 410)):
                if (name, i) != ("Halter Stallions", 2):  # no youth shows a stallion
                    page += put(x, y + 12 * n, f"{i + 1}{first + n:02d}")
        return page

    result = read_pages([
        [*put(30, 40, "Class", bold=True), *put(245, 40, "Open", bold=True), *put(318, 40, "Amateur", bold=True),
         *put(405, 40, "Youth", bold=True),
         *rows(1, 60, "Halter Mares", "Halter Stallions", "Trail", "Reining", "Hunter Hack")],
        # The table goes on with no headings of its own.
        rows(6, 40, "Showmanship", "Youth Tack and Turnout", "Driving", "Barrels"),
    ])

    assert [(h.text, h.division, h.class_count) for h in result.reading.headings] == [
        ("Open", "Open", 9), ("Amateur", "Amateur", 9), ("Youth", "Youth", 8),
    ]
    assert ("202", "Halter Stallions", "Amateur") in told(result)
    assert ("306", "Showmanship", "Youth") in told(result)
    assert not [c for c in result.classes if c.name == "Halter Stallions" and c.division == "Youth"]


# ── Numbered classes ─────────────────────────────────────────────────────────


def test_class_numbers_with_ages_and_stars_about_them():
    result = read_pages([[
        *heading(30, 40, "Youth"),
        *stack(30, 60, "Class 1 Showmanship", "18 & Under", "Class 2 Trail", "13 & Under", "Class 5 Horsemanship",
               "Class 12 Equitation"),
        *put(50, 144, "* 14 Reining"),
    ]])
    assert [(c.code, c.name) for c in result.classes] == [
        ("1", "Showmanship 18 & Under"), ("2", "Trail 13 & Under"), ("5", "Horsemanship"), ("12", "Equitation"),
        ("14", "Reining"),
    ]


def test_the_steps_of_some_instructions_are_not_classes():
    result = read_pages([[
        *stack(30, 40, "1. Circle the classes you will have", "2. Sign the form", "3. Enclose the fee", "4. Mail it"),
        *heading(30, 100, "Open"),
        *stack(30, 120, "101 Halter", "102 Trail", "103 Reining", "104 Driving", "105 Barrels"),
    ]])
    assert [c.code for c in result.classes] == ["101", "102", "103", "104", "105"]


# ── Headings ─────────────────────────────────────────────────────────────────


def test_titles_and_table_headings_head_no_classes():
    def page(n: int, *parts) -> list[Word]:
        return [*put(150, 20, "2027 APPROVED CLASS CODES", size=16, bold=True), *put(290, 780, str(n)),
                *[w for part in parts for w in part]]

    result = read_pages([
        page(1, heading(30, 50, "Open Division"), put(30, 65, "Code", bold=True), put(90, 65, "Class Name", bold=True),
             put(30, 85, "Halter:", bold=True), stack(30, 100, "101|Mares", "102|Geldings", "103|Stallions", "104|Colts"),
             heading(30, 160, "Mounted Events"), heading(30, 175, "(Mexico Only)"),
             stack(30, 195, "111|Calas", "112|Colas")),
        page(2, stack(30, 50, "113|Jineteo", "114|Paso", "115|Terna"), heading(30, 120, "Youth Division"),
             stack(30, 140, "201|Showmanship", "202|Trail", "203|Barrels", "204|Poles")),
        page(3, heading(30, 50, "Open Division"), stack(30, 70, "121|Driving", "122|Hunter Hack", "123|Jumping", "124|Hacks")),
    ])

    assert [(h.text, h.division, h.class_count) for h in result.reading.headings] == [
        ("Open Division › Halter", "Open", 4),
        ("Open Division › Mounted Events (Mexico Only)", "Open", 5),
        ("Youth Division", "Youth", 4),
        # At the place it had on the first page, and a division all the same.
        ("Open Division", "Open", 4),
    ]
    assert result.skipped == ["Code Class Name", "2027 APPROVED CLASS CODES"]


def test_a_line_can_be_made_a_heading_and_a_heading_a_line():
    page = [
        *heading(30, 40, "Open"),
        *stack(30, 60, "101|Hunter Hack Fence", "102|Trail", "103|Reining", "104|Driving"),
        *put(90, 108, "HEIGHT TWO FEET", bold=True),
        *put(30, 124, "Classes for riders of eighteen and under, not for the others"),
        *stack(30, 140, "201|Showmanship", "202|Youth Trail"),
    ]
    first = read_pages([page])
    assert [(h.text, h.class_count) for h in first.reading.headings] == [("Open", 4), ("Open › HEIGHT TWO FEET", 2)]
    line = "Classes for riders of eighteen and under, not for the others"
    assert first.skipped == [line]

    result = read_pages([page], answered(
        first, lines=[line], not_headings=["HEIGHT TWO FEET"], headings={"Open": "Open", f"Open › {line}": "Youth"},
    ))
    assert not result.reading.needs_answer and result.skipped == []
    assert ("104", "Driving HEIGHT TWO FEET", "Open") in told(result)
    assert ("201", "Showmanship", "Youth") in told(result)


@pytest.mark.parametrize("path, division", [
    (["Performance Classes SR Youth"], "SR Youth"),
    (["YOUTH 13 & UNDER"], "Youth 13 & Under"),
    (["Amateur Division", "Halter"], "Amateur"),
    (["Performance Classes Novice"], "Novice Amateur"),
    (["amateur"], "Amateur"),
    (["Pony Division"], "Pony"),
    (["Ranch Horse"], "Ranch Horse"),
    ([], ""),
])
def test_the_division_a_heading_seems_to_be(path, division):
    assert suggest_division(path, ["Open", "Amateur", "Novice Amateur", "Youth"]) == division


# ── The file itself ──────────────────────────────────────────────────────────


def pdf_of(*lines: tuple[float, float, str]) -> bytes:
    """A page with lines at places on it, from its top left corner."""
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(612, 792)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})
    })
    said = DecodedStreamObject()
    said.set_data("".join(
        f"BT /F1 10 Tf {x} {792 - y} Td ({text.replace('(', chr(92) + '(').replace(')', chr(92) + ')')}) Tj ET\n"
        for x, y, text in lines
    ).encode("latin-1"))
    page[NameObject("/Contents")] = writer._add_object(said)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def test_an_association_with_no_reader_of_its_own_gets_this_one():
    data = pdf_of(
        (30, 40, "Halter Open"), (30, 60, "HM1"), (90, 60, "Mares \\(All Ages\\)".replace("\\", "")),
        (30, 72, "HG1"), (90, 72, "Geldings......"), (30, 84, "HS1"), (90, 84, "Stallions"), (30, 96, "HC1"), (90, 96, "Colts"),
    )
    result = parse_upload("list.pdf", data, "FQHR", divisions=["OPEN"])
    assert told(result) == [
        ("HM1", "Mares (All Ages)", "OPEN"), ("HG1", "Geldings", "OPEN"), ("HS1", "Stallions", "OPEN"),
        ("HC1", "Colts", "OPEN"),
    ]
    assert result.reading.needs_answer


def test_an_association_whose_list_is_laid_out_another_way_gets_this_one_too():
    data = pdf_of((30, 40, "Open"), *((30, 60 + 12 * n, f"{n + 1}01-A Class {'ABCDE'[n]}") for n in range(5)))
    result = parse_upload("list.pdf", data, "AQHA")
    assert [c.code for c in result.classes] == ["101-A", "201-A", "301-A", "401-A", "501-A"]
    assert result.reading.needs_answer


def test_a_list_with_no_codes_is_refused_with_what_to_do():
    data = pdf_of((30, 40, "Open"), (30, 60, "Western Pleasure"), (30, 72, "Trail"), (30, 84, "Reining 18 & Under"))
    with pytest.raises(ParseError) as refused:
        parse_upload("list.pdf", data, "NSBA")
    assert str(refused.value) == NO_CODES


def test_a_rule_book_is_refused_before_it_is_read():
    writer = PdfWriter()
    for _ in range(41):
        writer.add_blank_page(612, 792)
    out = io.BytesIO()
    writer.write(out)
    with pytest.raises(ParseError, match="41 pages, and GaitDesk reads 40 at most"):
        parse_upload("rules.pdf", out.getvalue(), "NSBA")


def test_a_file_that_is_no_pdf_is_refused():
    with pytest.raises(ParseError, match="Could not read the PDF"):
        parse_upload("list.pdf", b"%PDF-1.4 whatever", "NSBA")
