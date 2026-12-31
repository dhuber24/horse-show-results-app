"""Which of an organization's divisions, events and classes a show takes, and whose each
is there (the owner, 2026-12-29 and 2026-12-30): those of every association it runs
under, and the organization's own for open classes. Nobody's stands in for another's."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

from company_classes_on_show import standard_classes_for
from company_list_sources import on_the_show, taken, whose_on_show
from models import Class, CompanyClass, CompanyDiscipline, CompanyDivision, Discipline, Division
from tests.factories import make_association, show_under

APHA, AQHA, PTHA = make_association("APHA"), make_association("AQHA"), make_association("PtHA")
NSBA, NRHA = make_association("NSBA", "club"), make_association("NRHA", "club")


def row(name, association=None, **rest):
    return SimpleNamespace(id=uuid4(), name=name, association_id=association.id if association else None, **rest)


def on_show(show, records, rows=()):
    """What a show calls each record it takes, in the list's order."""
    return [t.name for t in taken(show, records, whose_on_show(show, records), rows)]


# ── Whose a show takes ───────────────────────────────────────────────────────


def test_a_show_takes_its_associations_its_clubs_and_the_organizations_own():
    amateur = {a.code: row("Amateur", a) for a in (APHA, AQHA)}
    level_1, own, club = row("Level 1 Amateur", AQHA), row("Small Fry"), row("Non Pro", NSBA)
    divisions = [amateur["APHA"], amateur["AQHA"], level_1, own, club]

    def takes(*associations, clubs=()):
        show = show_under(*associations, clubs=clubs)
        return [(t.record, t.association_id) for t in taken(show, divisions, whose_on_show(show, divisions))]

    assert takes(APHA, clubs=[NSBA]) == [(amateur["APHA"], APHA.id), (own, None), (club, NSBA.id)]
    assert takes(AQHA) == [(amateur["AQHA"], AQHA.id), (level_1, AQHA.id), (own, None)]
    # A club that does not sanction the show has nothing on it, nor any breed at an Open one.
    assert takes(clubs=[NRHA]) == [(own, None)]


def test_the_organizations_own_are_the_breeds_where_there_was_nothing_to_add_from():
    """GaitDesk offers no names for PtHA, so whoever puts on its shows typed them."""
    typed, paint = row("Amateur"), row("Open", APHA)
    assert whose_on_show(show_under(PTHA), [typed])[None] == PTHA.id
    assert whose_on_show(show_under(PTHA), [typed, paint])[None] == PTHA.id
    assert whose_on_show(show_under(PTHA), [typed, row("Open", PTHA)])[None] is None
    # An organization with nothing of anybody's made its lists before it could add from any.
    assert whose_on_show(show_under(APHA), [typed], [row("Trail")])[None] == APHA.id
    assert whose_on_show(show_under(APHA), [typed], [row("Trail", APHA)])[None] is None
    # Nobody's at an Open show, and at one under two there is no saying whose.
    assert whose_on_show(show_under(), [typed])[None] is None
    assert whose_on_show(show_under(APHA, AQHA), [typed])[None] is None


# ── What it calls them ───────────────────────────────────────────────────────


def test_one_name_of_several_is_told_apart_on_the_show():
    """Each with its own ages and rules, so each has to say whose it is."""
    rows = [
        row("Amateur", APHA), row("Amateur", AQHA), row("Open", APHA), row("Level 1 Amateur", AQHA), row("amateur"),
        row("Amateur", NSBA),
    ]
    assert on_show(show_under(APHA, AQHA, clubs=[NSBA]), rows) == [
        "Amateur (APHA)", "Amateur (AQHA)", "Open", "Level 1 Amateur", "amateur", "Amateur (NSBA)",
    ]
    assert on_show(show_under(AQHA), rows) == ["Amateur (AQHA)", "Level 1 Amateur", "amateur"]
    # Nothing to tell apart where only one has it.
    assert on_show(show_under(AQHA), rows[:4]) == ["Amateur", "Level 1 Amateur"]


def test_two_spellings_of_one_name_are_one_on_the_show():
    assert on_show(show_under(APHA), [row("Jr. Amateur", APHA), row("jr amateur", APHA)]) == ["Jr. Amateur"]


def test_a_division_the_show_has_already_keeps_its_name():
    """A show that ran under APHA alone goes on calling its Amateur that."""
    rows = [row("Amateur", APHA), row("Amateur", AQHA)]
    show = show_under(APHA, AQHA)
    assert on_show(show, rows, [row("Amateur", APHA)]) == ["Amateur", "Amateur (AQHA)"]
    assert on_show(show, rows, [row("Amateur", AQHA)]) == ["Amateur (APHA)", "Amateur"]
    both = [row("Amateur (APHA)", APHA), row("Amateur (AQHA)", AQHA)]
    assert on_show(show, rows, both) == ["Amateur (APHA)", "Amateur (AQHA)"]


def test_a_record_finds_its_own_row_on_the_show_and_nobody_elses():
    paint, quarter, own = row("Trail", APHA), row("Trail", AQHA), row("Trail")
    show = show_under(APHA, AQHA)
    whose = whose_on_show(show, [paint, quarter, own])
    there = [row("Trail (APHA)", APHA), row("Trail")]
    assert on_the_show(show, [paint, quarter, own], there, whose) == {paint.id: there[0], own.id: there[1]}


# ── The standard classes a show is offered ───────────────────────────────────


class OneShow:
    """Answers `standard_classes_for`: the organization's rows and the show's, the
    names on its schedule, and the codes of the associations asked for."""

    def __init__(self, tables):
        self.tables = tables

    async def execute(self, query):
        entity = query.column_descriptions[0]["entity"]
        if entity in self.tables:
            rows = self.tables[entity]
        else:
            (asked,) = query.compile().params.values()
            rows = [(a.id, a.code) for a in (APHA, AQHA, NSBA) if a.id in asked]
        return SimpleNamespace(all=lambda: rows, scalars=lambda: SimpleNamespace(all=lambda: rows))


def _offered(monkeypatch, classes, divisions, events):
    """What a show under these is offered: each class's place on the organization's
    list, by the name given there, in the show's own division and event."""
    import company_classes_on_show as module

    async def all_but_retired(_db, listed):
        return {(c.association_id, c.association_class_code) for c in listed if c.association_class_code != "OLD"}

    monkeypatch.setattr(module, "codes_still_listed", all_but_retired)

    def on_a_show(*associations, divisions_there=(), events_there=(), scheduled=()):
        db = OneShow({
            CompanyClass: classes, CompanyDivision: divisions, CompanyDiscipline: events,
            Division: list(divisions_there), Discipline: list(events_there), Class: list(scheduled),
        })
        offered, left_out = asyncio.run(standard_classes_for(db, show_under(*associations, company_id=uuid4())))
        places = {c.id: place for place, c in enumerate(classes)}
        return [(places[o.id], o) for o in offered], left_out

    return on_a_show


WHOSE = {"APHA": APHA, "AQHA": AQHA, None: None}
DIVISIONS = {code: row("Amateur", a) for code, a in WHOSE.items()}
EVENTS = {code: row("Halter", a, default_score_type="placement") for code, a in WHOSE.items()}


def a_class(name, of=None, code=None):
    return row(
        name, WHOSE[of], association_class_code=code,
        company_division_id=DIVISIONS[of].id, company_discipline_id=EVENTS[of].id,
    )


def there(*codes, plain=False):
    """The show's own rows for these: a division and an event for each."""
    name = lambda what, code: what if plain or code is None else f"{what} ({code})"  # noqa: E731
    return {
        "divisions_there": [row(name("Amateur", code), WHOSE[code]) for code in codes],
        "events_there": [row(name("Halter", code), WHOSE[code], default_score_type="pattern") for code in codes],
    }


def test_a_show_is_offered_the_classes_that_are_for_it(monkeypatch):
    classes = [
        a_class("Broodmares", "APHA"), a_class("Broodmares", "AQHA"), a_class("Costume Halter"),
        a_class("Reining Horses", "AQHA"),
    ]
    on_a_show = _offered(monkeypatch, classes, list(DIVISIONS.values()), list(EVENTS.values()))

    def places(*associations, has):
        offered, left_out = on_a_show(*associations, **there(*has))
        return [(place, bool(c.division), bool(c.event)) for place, c in offered], left_out

    on_it, brings_both = (True, True), (False, False)
    assert places(APHA, has=["APHA", None]) == ([(0, *on_it), (2, *on_it)], ["AQHA"])
    assert places(AQHA, has=["AQHA", None]) == ([(1, *on_it), (2, *on_it), (3, *on_it)], ["APHA"])
    assert places(has=[None]) == ([(2, *on_it)], ["APHA", "AQHA"])
    # One of AQHA's is never put in the open division or event of the same name: it is
    # offered with AQHA's own to bring.
    assert places(AQHA, has=[None]) == ([(1, *brings_both), (2, *on_it), (3, *brings_both)], ["APHA"])
    assert places(APHA, has=[]) == ([(0, *brings_both), (2, *brings_both)], ["AQHA"])


def test_a_class_says_what_the_show_would_call_the_division_it_brings(monkeypatch):
    classes = [a_class("Broodmares", "APHA"), a_class("Broodmares", "AQHA")]
    on_a_show = _offered(monkeypatch, classes, list(DIVISIONS.values()), list(EVENTS.values()))
    offered = [c for _, c in on_a_show(APHA, AQHA, **there("APHA", plain=True))[0]]
    assert [(c.item["bracket"], c.item["explicit_discipline"]) for c in offered] == [
        ("Amateur", "Halter"), ("Amateur (AQHA)", "Halter (AQHA)"),
    ]
    # Scored as the organization scores the event the show has not got.
    assert [c.item["explicit_score_type"] for c in offered] == ["pattern", "placement"]


def test_a_show_under_both_is_offered_both_ones_classes_told_apart(monkeypatch):
    classes = [
        a_class("Broodmares", "APHA", "BM1"), a_class("Broodmares", "AQHA", "OLD"), a_class("Reining", "AQHA"),
        a_class("Broodmares"),
    ]
    on_a_show = _offered(monkeypatch, classes, list(DIVISIONS.values()), list(EVENTS.values()))
    offered = [(place, c.item) for place, c in on_a_show(APHA, AQHA, **there("APHA", "AQHA", None))[0]]
    assert [(place, item["name"], item["association_id"], item["bracket"]) for place, item in offered] == [
        (0, "Broodmares (APHA)", APHA.id, "Amateur (APHA)"),
        (1, "Broodmares (AQHA)", AQHA.id, "Amateur (AQHA)"),
        (2, "Reining", AQHA.id, "Amateur (AQHA)"),
        (3, "Broodmares", None, "Amateur"),
    ]
    # Scored as the show scores the event. Its code while its list still has it, and
    # nothing said where it has none, for it to be looked up as the class is made.
    assert {item["explicit_score_type"] for _, item in offered} == {"pattern"}
    assert [item.get("class_code", "unsaid") for _, item in offered] == ["BM1", None, "unsaid", "unsaid"]
    # Its schedule from when it ran under APHA alone keeps the names it has.
    offered = on_a_show(
        APHA, AQHA, **there("APHA", "AQHA"), scheduled=[SimpleNamespace(name="Broodmares", association_id=APHA.id)]
    )[0]
    assert [c.item["name"] for _, c in offered[:2]] == ["Broodmares", "Broodmares (AQHA)"]
