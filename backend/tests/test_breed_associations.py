"""The breed associations a show runs under, in place of its show type (migration 236),
as many as its office picks (migration 256).

Open is no association at all. A club sanctions a show; it is never what the
show runs under. No database: a stub session answers what is asked for.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from breed_associations import (
    OPEN_CODE,
    ShowBreed,
    breed_code,
    breed_codes,
    breed_ids,
    breeds_out,
    require_breeds,
    set_breeds,
    show_breeds,
    show_type_code,
)
from models import Association
from tests.factories import show_under


def association(code, kind="breed", is_active=True):
    return Association(id=uuid4(), code=code, name=f"{code} Association", association_type=kind, is_active=is_active)


APHA, AQHA = association("APHA"), association("AQHA")
FQHR = association("FQHR", is_active=False)
NSBA = association("NSBA", kind="club")


class StubDb:
    """Answers the associations asked for by id, and whatever else by `get`."""

    def __init__(self, *rows):
        self.rows = {row.id: row for row in rows}

    async def get(self, _model, key):
        return self.rows.get(key)

    async def execute(self, query):
        (asked,) = query.compile().params.values()
        return SimpleNamespace(scalars=lambda: [self.rows[i] for i in reversed(asked) if i in self.rows])


def _require(*ids, **kwargs):
    return asyncio.run(require_breeds(StubDb(APHA, AQHA, FQHR, NSBA), ids, **kwargs))


# ── What a show may run under ────────────────────────────────────────────────


def test_none_is_an_open_show():
    assert _require() == []


def test_a_show_runs_under_as_many_as_are_picked_each_once_in_that_order():
    assert _require(AQHA.id, APHA.id, AQHA.id) == [AQHA, APHA]


def test_a_club_sanctions_a_show_and_is_never_what_it_runs_under():
    with pytest.raises(HTTPException) as refused:
        _require(APHA.id, NSBA.id)
    assert refused.value.status_code == 422
    assert "is a club" in refused.value.detail


def test_an_id_that_is_no_association_is_refused():
    with pytest.raises(HTTPException) as refused:
        _require(uuid4())
    assert refused.value.status_code == 422


def test_a_retired_association_is_kept_by_a_show_that_has_it_and_offered_to_no_other():
    assert _require(APHA.id, FQHR.id, current=[FQHR.id]) == [APHA, FQHR]
    with pytest.raises(HTTPException) as refused:
        _require(FQHR.id, current=[APHA.id])
    assert "retired" in refused.value.detail


# ── Reading them ─────────────────────────────────────────────────────────────


def test_a_show_says_every_one_with_the_number_each_gave_it():
    show = show_under(APHA, AQHA, show_number="P-114", region="Zone 5")
    show.breed_associations[1].show_number = "Q-9"
    assert show_breeds(show) == [ShowBreed(APHA, "P-114", "Zone 5"), ShowBreed(AQHA, "Q-9", None)]
    assert breed_codes(show) == ["APHA", "AQHA"] and breed_ids(show) == [APHA.id, AQHA.id]
    assert [(b["code"], b["show_number"], b["region"]) for b in breeds_out(show)] == [
        ("APHA", "P-114", "Zone 5"), ("AQHA", "Q-9", None),
    ]


def test_the_shows_own_row_is_believed_where_the_release_before_wrote_only_that():
    """It writes the one column: another association is that show's only one, and
    none is an Open show, whatever rows are left from before."""
    moved = show_under(APHA, AQHA)
    moved.breed_association = FQHR
    assert breed_codes(moved) == ["FQHR"]
    opened = show_under(APHA, AQHA)
    opened.breed_association = None
    assert show_breeds(opened) == []
    # And one it made has no row at all.
    assert breed_codes(SimpleNamespace(breed_association=APHA)) == ["APHA"]


def test_the_code_a_page_from_before_is_answered_with_is_the_firsts():
    both, open_show = show_under(APHA, AQHA), show_under()
    assert breed_code(both) == show_type_code(both) == "APHA"
    assert breed_code(open_show) is None
    # What `show_type_code` read before 236, for pages built before it.
    assert show_type_code(open_show) == OPEN_CODE == "OPEN"


# ── Changing them ────────────────────────────────────────────────────────────


def test_one_the_show_has_keeps_its_place_and_its_row():
    show = show_under()
    set_breeds(show, [ShowBreed(APHA, "P-114", "Zone 5")])
    (paint,) = show.breed_associations
    set_breeds(show, [ShowBreed(AQHA, "Q-9", None), ShowBreed(APHA, "P-115", None)])
    assert breed_codes(show) == ["APHA", "AQHA"]
    assert show.breed_associations[0] is paint and [r.sort_order for r in show.breed_associations] == [0, 1]
    # The first is on the show's own row too.
    assert (show.breed_association_id, show.show_number, show.region) == (APHA.id, "P-115", None)


def test_taking_the_first_off_makes_the_next_one_the_first():
    show = show_under(APHA, AQHA, show_number="P-114", region="Zone 5")
    show.breed_associations[1].show_number = "Q-9"
    set_breeds(show, show_breeds(show)[1:])
    assert (show.breed_association, show.show_number, show.region) == (AQHA, "Q-9", None)
    assert [r.association_id for r in show.breed_associations] == [AQHA.id]


def test_a_show_made_open_keeps_its_number():
    show = show_under(APHA, show_number="P-114", region="Zone 5")
    set_breeds(show, [])
    assert (show.breed_association_id, show.breed_association, show.breed_associations) == (None, None, [])
    assert (show.show_number, show.region) == ("P-114", "Zone 5")


def _saved(monkeypatch, show, **sent):
    """`PATCH /shows/{id}` with what was sent, answering the show."""
    from routers import shows
    from schemas import ShowUpdate

    async def allowed(*_args, **_kwargs):
        return None

    async def same_object(_db, _show_id):
        # What the re-read after the commit hands back: the identity map's own
        # object, with whatever it had loaded before.
        return show

    class ShowDb(StubDb):
        async def commit(self):
            return None

    monkeypatch.setattr(shows, "_assert_show_access", allowed)
    monkeypatch.setattr(shows, "_get_show_with_type", same_object)
    monkeypatch.setattr(shows, "_serialize", lambda s, _paused: s)
    return asyncio.run(
        shows.update_show(
            show.id, ShowUpdate(**sent), x_api_key="k", x_user_id="u", x_user_role="SHOW_MANAGER",
            db=ShowDb(show, APHA, AQHA, FQHR, NSBA),
        )
    )


def _draft_under(*associations, **rest):
    return show_under(*associations, status="DRAFT", end_date=None, **rest)


def test_step_1_saves_every_one_with_its_number(monkeypatch):
    saved = _saved(monkeypatch, _draft_under(APHA), breed_associations=[
        {"association_id": APHA.id, "show_number": " P-114 ", "region": " "}, {"association_id": AQHA.id},
    ])
    assert show_breeds(saved) == [ShowBreed(APHA, "P-114", None), ShowBreed(AQHA, None, None)]


def test_moving_a_show_to_open_drops_the_association_it_held(monkeypatch):
    """The reply is built from the show the request loaded, which already held
    its association: moving the id alone left the reply naming the old one."""
    for sent in ({"breed_associations": []}, {"breed_association_id": None}):
        saved = _saved(monkeypatch, _draft_under(APHA), **sent)
        assert saved.breed_association_id is None and saved.breed_association is None
        assert breed_codes(saved) == []


def test_a_page_from_before_names_one_and_leaves_the_others_as_they_are(monkeypatch):
    saved = _saved(monkeypatch, _draft_under(), breed_association_id=APHA.id, show_number="P-114")
    assert show_breeds(saved) == [ShowBreed(APHA, "P-114", None)]
    # It sends the first one back with everything else it saves, which is no change.
    both = _draft_under(APHA, AQHA)
    saved = _saved(monkeypatch, both, breed_association_id=APHA.id, show_number="P-114", region="Zone 5")
    assert show_breeds(saved) == [ShowBreed(APHA, "P-114", "Zone 5"), ShowBreed(AQHA, None, None)]
    assert saved.breed_associations[0].show_number == "P-114"
    # Another one picked there is the show's only one.
    assert breed_codes(_saved(monkeypatch, both, breed_association_id=AQHA.id)) == ["AQHA"]


def test_saving_anything_else_leaves_them_alone(monkeypatch):
    show = _draft_under(APHA, AQHA)
    rows = list(show.breed_associations)
    assert _saved(monkeypatch, show, name="Spring Classic").breed_associations == rows
