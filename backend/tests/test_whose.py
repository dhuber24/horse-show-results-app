"""Whose each division, event and class on a show is (`whose.py`; the owner, 2026-12-30:
"no events are shared, all classes either have the association code or none (for open
classes)")."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from grid_names import grid_class_name
from tests.factories import make_association, show_under
from whose import (
    NamesOnShow,
    asked_for,
    associations_on,
    is_unassigned,
    plain_name,
    require_on_show,
    require_one_association,
    taken_to_be,
    told_apart,
)

APHA, AQHA = make_association("APHA"), make_association("AQHA")
NRHA, NSBA = make_association("NRHA", "club"), make_association("NSBA", "club")


def row(association, name):
    return SimpleNamespace(name=name, association_id=association.id if association else None)


def test_a_shows_associations_are_its_breeds_in_their_order_and_then_its_clubs():
    both = show_under(AQHA, APHA, clubs=[NSBA, NRHA])
    assert list(associations_on(both).values()) == ["AQHA", "APHA", "NRHA", "NSBA"]
    assert associations_on(show_under()) == {}


def test_a_name_is_the_one_breed_associations_where_nobody_said():
    assert taken_to_be(show_under(AQHA, clubs=[NSBA])) == AQHA.id
    # Which of two is not for the app to say, and a club's are its own.
    assert taken_to_be(show_under(APHA, AQHA)) is None
    assert taken_to_be(show_under(clubs=[NSBA])) is None

    def asks(**said):
        return SimpleNamespace(model_fields_set=set(said), **said)

    show = show_under(AQHA, clubs=[NSBA])
    assert asked_for(show, asks()) == AQHA.id
    # An open one said is open, whatever the show runs under.
    assert asked_for(show, asks(association_id=None)) is None
    assert asked_for(show, asks(association_id=NSBA.id)) == NSBA.id
    with pytest.raises(HTTPException):
        require_on_show(show, APHA.id)


def test_a_class_is_in_a_division_and_an_event_of_the_same_one():
    show = show_under(AQHA, clubs=[NSBA])
    require_one_association(show, row(AQHA, "Trail"), row(AQHA, "Amateur"))
    require_one_association(show, row(None, "Trail"), row(None, "Amateur"))
    for event, division, said in (
        (row(NSBA, "Trail (NSBA)"), row(AQHA, "Amateur"), "Trail (NSBA) is NSBA's and the division Amateur is AQHA's"),
        (row(None, "Trail"), row(AQHA, "Amateur"), "Trail is an open one and the division Amateur is AQHA's"),
        (row(AQHA, "Trail"), row(APHA, "Amateur"), "the division Amateur is another association's"),
    ):
        with pytest.raises(HTTPException) as refused:
            require_one_association(show, event, division)
        assert said in refused.value.detail


def test_a_name_said_with_whose_it_is_and_without():
    assert told_apart("Trail", "AQHA") == "Trail (AQHA)" and told_apart("Trail", None) == "Trail (Open)"
    assert plain_name("Trail (AQHA)", "AQHA") == "Trail" and plain_name("Trail (Open)", None) == "Trail"
    # Another's, and brackets that are the name's own, stay.
    assert plain_name("Trail (AQHA)", "APHA") == "Trail (AQHA)"
    assert plain_name("Trail (2 & 3 Year Olds)", "AQHA") == "Trail (2 & 3 Year Olds)"


def test_the_division_nobody_put_a_class_in_is_known_whoevers_it_is():
    assert is_unassigned("Unassigned") and is_unassigned("Unassigned (AQHA)")
    assert not is_unassigned("Unassigned Riders") and not is_unassigned(None)


def test_the_grids_class_says_whose_it_is_once_at_the_end():
    assert grid_class_name("Trail (AQHA)", "Amateur (AQHA)", "AQHA") == "Trail Amateur (AQHA)"
    assert grid_class_name("Trail", "Amateur (AQHA)", "AQHA") == "Trail Amateur (AQHA)"
    assert grid_class_name("Trail (Open)", "Youth", "Open") == "Trail Youth (Open)"
    assert grid_class_name("Trail", "Amateur", "AQHA") == "Trail Amateur"


# ── What a show calls them ───────────────────────────────────────────────────


def test_a_name_two_of_them_have_says_whose_it_is():
    show = show_under(APHA, AQHA, clubs=[NSBA])
    coming = [(APHA.id, "Amateur"), (AQHA.id, "Amateur"), (AQHA.id, "Level 1"), (NSBA.id, "Amateur"), (None, "Amateur")]
    called = NamesOnShow(show, coming=coming)
    assert [called(i, name) for i, name in coming] == [
        "Amateur (APHA)", "Amateur (AQHA)", "Level 1", "Amateur (NSBA)", "Amateur",
    ]


def test_one_on_the_show_already_keeps_the_name_it_has():
    show = show_under(APHA, AQHA)
    amateur = row(APHA, "Amateur")
    called = NamesOnShow(show, [amateur], coming=[(AQHA.id, "Amateur")])
    assert called.row(APHA.id, "amateur") is amateur and called.row(AQHA.id, "Amateur") is None
    assert called(APHA.id, "Amateur") == "Amateur" and called(AQHA.id, "Amateur") == "Amateur (AQHA)"
    # An open one that comes after an association's.
    assert called(None, "Amateur") == "Amateur (Open)"


def test_a_name_the_office_types_is_kept_unless_somebody_has_it():
    called = NamesOnShow(show_under(APHA, AQHA), [row(APHA, "Amateur")])
    assert called.typed(AQHA.id, "Level 1") == "Level 1"
    assert called.typed(AQHA.id, "Amateur") == "Amateur (AQHA)"
    with pytest.raises(HTTPException) as refused:
        called.typed(APHA.id, "amateur")
    assert refused.value.status_code == 409 and "“Amateur” is already on this show" in refused.value.detail


def test_one_of_an_association_the_show_left_is_still_known_by_its_name():
    show = show_under(APHA)
    left = row(AQHA, "Amateur (AQHA)")
    assert NamesOnShow(show, [left], left={AQHA.id: "AQHA"}).row(AQHA.id, "Amateur") is left
