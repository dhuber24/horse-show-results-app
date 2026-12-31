"""The clubs that sanction a show, picked on Step 1 (the owner's request, 2026-12-29)."""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from models import Association, ClassSanctioning
from routers.classes import replace_class_sanctioning
from schemas import ClassSanctioningReplace
from show_clubs import club_ids, require_clubs, set_clubs
from tests.factories import show_under


def association(code, kind="club", is_active=True):
    return Association(id=uuid4(), code=code, name=f"{code} Association", association_type=kind, is_active=is_active)


NSBA, NRHA, OLD = association("NSBA"), association("NRHA"), association("OLD", is_active=False)
APHA = association("APHA", kind="breed")


class StubDb:
    """Answers the associations asked for by id, and whose each of the show's classes is
    (`classes`, a club's by the class's id). Keeps what was added and deleted."""

    def __init__(self, classes=None):
        self.classes = classes or {}
        self.added, self.deleted = [], []

    async def flush(self):
        return None

    def add_all(self, rows):
        self.added += rows

    async def execute(self, statement):
        if statement.is_delete:
            assert statement.table.name == ClassSanctioning.__tablename__
            self.deleted.append(statement.compile().params)
            return None
        params = statement.compile().params.values()
        asked = next(value for value in params if isinstance(value, list))
        if "FROM classes" in str(statement):
            own = [(class_id, club.id) for class_id, club in self.classes.items() if club.id in asked]
            return SimpleNamespace(all=lambda: own)
        return SimpleNamespace(scalars=lambda: [a for a in (NSBA, NRHA, OLD, APHA) if a.id in asked])


def _require(*ids, **kwargs):
    return asyncio.run(require_clubs(StubDb(), ids, **kwargs))


def test_clubs_come_back_once_each_in_the_order_picked():
    assert _require(NRHA.id, NSBA.id, NRHA.id) == [NRHA, NSBA]
    assert _require() == []


def test_only_a_club_that_is_listed_can_be_picked():
    for wanted in (APHA.id, OLD.id, uuid4()):
        with pytest.raises(HTTPException) as refused:
            _require(NSBA.id, wanted)
        assert refused.value.status_code == 422 and "no longer listed" in refused.value.detail
    # A retired one stays with a show that has it.
    assert _require(OLD.id, current=[OLD.id]) == [OLD]


def test_a_club_the_show_keeps_keeps_its_fee_and_a_new_one_has_none():
    show, db = show_under(clubs=[NSBA]), StubDb()
    show.sanctioning[0].fee_amount_cents, show.sanctioning[0].fee_unit = 700, "per_horse"
    asyncio.run(set_clubs(db, show, [NRHA, NSBA]))
    assert [(row.association.code, row.fee_amount_cents, row.fee_unit) for row in show.sanctioning] == [
        ("NRHA", 0, "per_entry"), ("NSBA", 700, "per_horse"),
    ]
    assert db.deleted == []


def test_a_club_taken_off_takes_its_approval_off_the_shows_classes():
    """Left behind, a class approved by no club of the show still read as a
    club's, and the show's own per-class charges passed over it."""
    show, db = show_under(clubs=[NSBA, NRHA]), StubDb()
    asyncio.run(set_clubs(db, show, [NRHA]))
    assert club_ids(show) == [NRHA.id]
    (params,) = db.deleted
    assert [NSBA.id] in params.values() and show.id in params.values()


def test_a_club_put_back_approves_its_own_classes_again():
    """They stayed on the schedule as its own while it was off the show, and a club's class
    has its approval from the start."""
    trail, pleasure = uuid4(), uuid4()
    db = StubDb({trail: NSBA, pleasure: NRHA})
    asyncio.run(set_clubs(db, show_under(APHA, clubs=[NRHA]), [NRHA, NSBA]))
    assert [(row.class_id, row.association_id) for row in db.added] == [(trail, NSBA.id)]
    # With no breed association beside it, which classes it approves is the office's to say.
    db = StubDb({trail: NSBA})
    asyncio.run(set_clubs(db, show_under(), [NSBA]))
    assert db.added == []


class StepDb:
    """One club of a show and the classes it approves, for the step that saves both."""

    def __init__(self, club, classes, approved):
        self.club, self.classes, self.approved = club, classes, approved
        self.committed = False

    async def get(self, _model, _key):
        return self.club

    async def execute(self, statement):
        if statement.is_delete:
            self.approved -= set(statement.compile().params["class_id_1"])
            return None
        found = self.approved if "class_sanctioning" in str(statement) else self.classes
        return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: list(found)))

    def add(self, row):
        self.approved.add(row.class_id)

    async def commit(self):
        self.committed = True


def _save(db, **body):
    caller = {"x_api_key": "k", "x_user_id": str(uuid4()), "x_user_role": "ADMIN"}
    return asyncio.run(
        replace_class_sanctioning(uuid4(), NSBA.id, ClassSanctioningReplace(**body), **caller, db=db)
    )


def test_a_clubs_fee_is_saved_with_the_classes_it_approves():
    """One club at a time, so that saving this step never says which clubs a show
    has: one picked on Step 1 since the page was opened would go."""
    (club,) = show_under(clubs=[NSBA]).sanctioning
    trail, showmanship = uuid4(), uuid4()
    db = StepDb(club, {trail, showmanship}, approved={showmanship})
    saved = _save(db, class_ids=[trail], fee_amount_cents=700, fee_unit="per_horse")
    assert db.committed and db.approved == {trail}
    assert (club.fee_amount_cents, club.fee_unit) == (700, "per_horse")
    assert (saved.code, saved.fee_amount_cents, saved.fee_unit, saved.class_ids) == ("NSBA", 700, "per_horse", [trail])
    # A page from before this sends its classes alone, and its fee stays.
    _save(db, class_ids=[trail, showmanship])
    assert db.approved == {trail, showmanship}
    assert (club.fee_amount_cents, club.fee_unit) == (700, "per_horse")


def test_a_club_step_1_took_off_is_refused_by_name_of_the_step():
    with pytest.raises(HTTPException) as refused:
        _save(StepDb(None, set(), set()), class_ids=[], fee_amount_cents=300)
    assert refused.value.status_code == 404 and "Step 1" in refused.value.detail
