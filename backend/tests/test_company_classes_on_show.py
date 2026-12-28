"""An organization's standard classes on its shows: they have no day of their own
(the owner, 2026-12-27), so a longer show is offered them to put on one."""
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

from company_classes_on_show import fit_to_show, has_one_day


def named(name, score="placement"):
    return SimpleNamespace(name=name, default_score_type=score)


def standard(name, division, event, code=None):
    return {
        "name": name, "bracket": division, "explicit_discipline": event,
        "explicit_score_type": "placement", "association_code": code,
    }


def fit(items, divisions, events):
    ids = [uuid4() for _ in items]
    fits, left_out = fit_to_show(ids, items, divisions, events)
    return ids, fits, left_out


def test_only_a_show_of_one_day_has_a_day_nobody_needs_to_choose():
    friday, sunday = date(2027, 5, 7), date(2027, 5, 9)
    assert has_one_day(SimpleNamespace(start_date=friday, end_date=friday))
    assert not has_one_day(SimpleNamespace(start_date=friday, end_date=sunday))


def test_the_list_keeps_its_order_and_its_codes():
    items = [standard("A Trail All Ages", "Amateur", "Trail", "AT1"), standard("Trail Open", "Open", "Trail")]
    ids, fits, left_out = fit(items, [named("Open"), named("Amateur")], [named("Trail")])
    assert [c.id for c in fits] == ids and left_out == 0
    assert [c.item["association_code"] for c in fits] == ["AT1", None]


def test_a_class_in_a_division_or_event_this_show_dropped_is_not_offered():
    items = [
        standard("Trail Open", "Open", "Trail"),
        standard("Trail Youth", "Youth", "Trail"),
        standard("Reining Open", "Open", "Reining"),
    ]
    _, fits, left_out = fit(items, [named("Open")], [named("Trail")])
    assert [c.item["name"] for c in fits] == ["Trail Open"]
    assert left_out == 2


def test_the_shows_own_spelling_and_scoring_are_used():
    """So adding one never makes a second "Jr" beside the show's "Jr."."""
    items = [standard("Reining Jr", "Jr 13 & Under", "reining")]
    _, fits, _ = fit(items, [named("Jr. 13 & Under")], [named("Reining", "pattern")])
    assert fits[0].item["bracket"] == "Jr. 13 & Under"
    assert fits[0].item["explicit_discipline"] == "Reining"
    assert fits[0].item["explicit_score_type"] == "pattern"
