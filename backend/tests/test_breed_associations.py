"""The breed association a show runs under, in place of its show type (migration 236).

Open is no association at all. A club sanctions a show; it is never what the
show runs under. No database: a stub session answers `get`.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from breed_associations import OPEN_CODE, breed_code, require_breed, show_type_code

APHA = SimpleNamespace(id=uuid4(), code="APHA", name="American Paint Horse Association",
                       association_type="breed", is_active=True)
FQHR = SimpleNamespace(id=uuid4(), code="FQHR", name="Foundation Quarter Horse Registry",
                       association_type="breed", is_active=False)
NSBA = SimpleNamespace(id=uuid4(), code="NSBA", name="National Snaffle Bit Association",
                       association_type="club", is_active=True)


class StubDb:
    def __init__(self, *rows):
        self.rows = {row.id: row for row in rows}

    async def get(self, _model, key):
        return self.rows.get(key)


def _require(association_id, **kwargs):
    return asyncio.run(require_breed(StubDb(APHA, FQHR, NSBA), association_id, **kwargs))


def test_no_association_is_an_open_show():
    assert _require(None) is None


def test_a_breed_association_is_what_a_show_runs_under():
    assert _require(APHA.id) is APHA


def test_a_club_sanctions_a_show_and_is_never_what_it_runs_under():
    with pytest.raises(HTTPException) as refused:
        _require(NSBA.id)
    assert refused.value.status_code == 422
    assert "is a club" in refused.value.detail


def test_an_id_that_is_no_association_is_refused():
    with pytest.raises(HTTPException) as refused:
        _require(uuid4())
    assert refused.value.status_code == 422


def test_a_retired_association_is_kept_by_a_show_that_has_it_and_offered_to_no_other():
    assert _require(FQHR.id, current=FQHR.id) is FQHR
    with pytest.raises(HTTPException) as refused:
        _require(FQHR.id, current=APHA.id)
    assert "retired" in refused.value.detail


def test_the_code_a_show_answers_with():
    apha_show = SimpleNamespace(breed_association=APHA)
    open_show = SimpleNamespace(breed_association=None)
    assert breed_code(apha_show) == "APHA"
    assert breed_code(open_show) is None
    # What `show_type_code` read before 236, for pages built before it.
    assert show_type_code(apha_show) == "APHA"
    assert show_type_code(open_show) == OPEN_CODE == "OPEN"


class _ShowDb(StubDb):
    """`get` answers the show and the associations; a commit writes nothing."""

    async def commit(self):
        return None


def _change_breed(monkeypatch, show, association_id):
    from routers import shows
    from schemas import ShowUpdate

    async def allowed(*_args, **_kwargs):
        return None

    async def same_object(_db, _show_id):
        # What the re-read after the commit hands back: the identity map's own
        # object, with whatever it had loaded before.
        return show

    monkeypatch.setattr(shows, "_assert_show_access", allowed)
    monkeypatch.setattr(shows, "_get_show_with_type", same_object)
    monkeypatch.setattr(shows, "_serialize", lambda s: s)
    db = _ShowDb(show, APHA, FQHR, NSBA)
    return asyncio.run(
        shows.update_show(
            show.id, ShowUpdate(breed_association_id=association_id),
            x_api_key="k", x_user_id="u", x_user_role="SHOW_MANAGER", db=db,
        )
    )


def _draft_under(association):
    return SimpleNamespace(
        id=uuid4(), status="DRAFT", end_date=None,
        breed_association_id=association.id if association else None,
        breed_association=association,
    )


def test_moving_a_show_to_open_drops_the_association_it_held(monkeypatch):
    """The reply is built from the show the request loaded, which already held
    its association: moving the id alone left the reply naming the old one."""
    saved = _change_breed(monkeypatch, _draft_under(APHA), None)
    assert saved.breed_association_id is None
    assert saved.breed_association is None
    assert breed_code(saved) is None


def test_moving_an_open_show_under_a_breed_association_names_it(monkeypatch):
    saved = _change_breed(monkeypatch, _draft_under(None), APHA.id)
    assert saved.breed_association_id == APHA.id
    assert saved.breed_association is APHA
