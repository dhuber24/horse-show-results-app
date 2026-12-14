"""A company's own list of venues (migration 223).

The directory is shared by every company, so the rules here keep one company
from repeating a venue in it, or deleting one another company uses.
"""
import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

import routers.company_venues as company_venues
import routers.venues as venues
from company_venues import keep_venue, same_address
from schemas import FullVenueCreate, VenueCreate, VenueUpdate

ME, COMPANY = uuid4(), uuid4()


def _venue(name="Arena", address=None, city=None, state=None, zip=None, creator=None):
    return SimpleNamespace(
        id=uuid4(), name=name, address=address, city=city, state=state, zip=zip, created_by_user_id=creator
    )


class FakeDb:
    """Answers each `execute` with the next list of rows it was given."""

    def __init__(self, *answers, venue=None):
        self.answers = list(answers)
        self.venue = venue
        self.executed, self.added, self.deleted, self.commits = [], [], [], 0

    async def get(self, _model, _id):
        return self.venue

    async def execute(self, query):
        self.executed.append(query)
        rows = self.answers.pop(0) if self.answers else []
        return SimpleNamespace(
            first=lambda: rows[0] if rows else None,
            scalars=lambda: SimpleNamespace(all=lambda: rows),
        )

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        for row in self.added:
            row.id = row.id or uuid4()

    async def delete(self, row):
        self.deleted.append(row)

    async def commit(self):
        self.commits += 1

    async def refresh(self, _row):
        pass


# ── The same venue twice: by its address, whatever it is called ──────────────

ON_FILE = _venue("Black Hawk County Fairgrounds", "1015 W Airline Hwy", "Waverly", "IA", "50677")


@pytest.mark.parametrize(
    "address,city,state,zip",
    [
        ("1015 W Airline Hwy", "Waverly", "IA", "50677"),
        ("1015 West Airline Highway", "WAVERLY", "ia", "50677-1234"),
        ("1015  W. Airline Hwy.", "Waverly", "IA", None),
        ("1015 W Airline Hwy", "Waverly Township", "IA", "50677"),
    ],
)
def test_one_address_is_one_venue_however_it_is_typed(address, city, state, zip):
    assert same_address(_venue("Fairgrounds East Barn", address, city, state, zip), ON_FILE)


@pytest.mark.parametrize(
    "address,city,state,zip",
    [
        ("1017 W Airline Hwy", "Waverly", "IA", "50677"),
        ("1015 E Airline Hwy", "Waverly", "IA", "50677"),
        ("1015 W Airline Hwy", "Cedar Falls", "IA", "50613"),
        ("1015 W Airline Hwy", "Waverly", "MN", None),
        ("1015 W Airline Hwy", None, None, None),
        (None, "Waverly", "IA", "50677"),
    ],
)
def test_the_same_name_at_another_address_is_another_venue(address, city, state, zip):
    assert not same_address(_venue(ON_FILE.name, address, city, state, zip), ON_FILE)


def test_two_venues_with_no_street_are_never_the_same():
    assert not same_address(_venue(city="Waverly", zip="50677"), _venue(city="Waverly", zip="50677"))


def test_saint_paul_is_st_paul():
    assert same_address(_venue(address="1265 Snelling Avenue North", city="Saint Paul"),
                        _venue(address="1265 Snelling Ave N", city="St. Paul", state="MN"))


# ── Creating one ─────────────────────────────────────────────────────────────

NEW = {"name": " New Arena ", "address": "1 Main St", "city": "Winona", "state": "MN", "zip": "55987"}


def _create(monkeypatch, db, role="SHOW_MANAGER", **over):
    async def member(company_id, caller, _db):
        assert (company_id, caller) == (COMPANY, ME)

    monkeypatch.setattr(company_venues, "_my_company", member)
    return asyncio.run(
        company_venues.create_company_venue(
            COMPANY, FullVenueCreate(**{**NEW, **over}), x_user_id=str(ME), x_user_role=role, db=db
        )
    )


def test_a_created_venue_is_in_the_directory_and_on_the_list(monkeypatch):
    """Another venue of the same name is no reason to refuse it."""
    db = FakeDb([_venue("New Arena", "9 Elm St", "Duluth", "MN", "55802")])
    venue = _create(monkeypatch, db)
    assert db.added == [venue]
    assert (venue.name, venue.address, venue.created_by_user_id) == ("New Arena", "1 Main St", ME)
    kept = db.executed[-1].compile().params
    assert (kept["company_id"], kept["venue_id"]) == (COMPANY, venue.id)
    assert db.commits == 1


def test_an_address_already_in_the_directory_is_refused_by_the_name_it_has(monkeypatch):
    db = FakeDb([_venue("Old Barn", "1 Main Street", "Winona")])
    with pytest.raises(HTTPException) as refused:
        _create(monkeypatch, db)
    assert refused.value.status_code == 409
    assert "“Old Barn” (1 Main Street, Winona)" in refused.value.detail
    assert "select that venue" in refused.value.detail
    assert db.added == [] and db.commits == 0


@pytest.mark.parametrize("missing", ["address", "city", "state", "zip"])
def test_a_new_venue_needs_its_full_address(missing):
    with pytest.raises(ValueError):
        FullVenueCreate(**{**NEW, missing: " "})


def test_an_admins_new_venue_is_checked_too(monkeypatch):
    monkeypatch.setattr(venues, "INTERNAL_API_KEY", "k")
    db = FakeDb([ON_FILE])
    body = VenueCreate(name="Other", address="1015 W Airline Hwy", city="Waverly")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(venues.create_venue(body, x_api_key="k", x_user_id=str(ME), x_user_role="ADMIN", db=db))
    assert refused.value.status_code == 409 and db.added == []


def test_a_secretary_creates_no_venue(monkeypatch):
    """The directory's own rule (`POST /venues`)."""
    db = FakeDb([])
    with pytest.raises(HTTPException) as refused:
        _create(monkeypatch, db, role="SHOW_SECRETARY")
    assert refused.value.status_code == 403
    assert db.added == []


@pytest.mark.parametrize("company_id,venue_id", [(None, uuid4()), (uuid4(), None)])
def test_a_show_with_no_company_or_venue_keeps_nothing(company_id, venue_id):
    db = FakeDb()
    asyncio.run(keep_venue(db, company_id, venue_id))
    assert db.executed == []


# ── Changing one's address ───────────────────────────────────────────────────

def _change(monkeypatch, mine, directory, caller=ME, role="SHOW_MANAGER", **fields):
    monkeypatch.setattr(venues, "INTERNAL_API_KEY", "k")
    db = FakeDb(directory, venue=mine)
    asyncio.run(
        venues.update_venue(
            mine.id, VenueUpdate(**fields), x_api_key="k", x_user_id=str(caller), x_user_role=role, db=db
        )
    )
    return db


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "ADMIN"])
def test_a_venue_is_not_moved_to_another_ones_address(monkeypatch, role):
    mine = _venue("My Barn", "1 Main St", "Waverly", "IA", "50677", creator=ME)
    with pytest.raises(HTTPException) as refused:
        _change(monkeypatch, mine, [mine, ON_FILE], role=role, address="1015 West Airline Hwy")
    assert refused.value.status_code == 409
    assert "“Black Hawk County Fairgrounds”" in refused.value.detail
    assert mine.address == "1 Main St"


def test_a_venue_moves_to_an_address_nobody_has(monkeypatch):
    mine = _venue("My Barn", "1 Main St", "Waverly", "IA", "50677", creator=ME)
    assert _change(monkeypatch, mine, [mine, ON_FILE], address="2 Main St").commits == 1
    assert mine.address == "2 Main St"


def test_renaming_or_tidying_an_address_is_not_a_move(monkeypatch):
    """Two venues already at one address can each still be corrected."""
    mine = _venue("My Barn", "1015 W Airline Hwy", "Waverly", "IA", creator=ME)
    _change(monkeypatch, mine, [mine, ON_FILE], name="Barn", address="1015 West Airline Highway", zip="50677")
    assert (mine.name, mine.address, mine.zip) == ("Barn", "1015 West Airline Highway", "50677")


def test_only_its_creator_changes_a_venue(monkeypatch):
    mine = _venue("My Barn", "1 Main St", "Waverly", creator=ME)
    with pytest.raises(HTTPException) as refused:
        _change(monkeypatch, mine, [], caller=uuid4(), address="2 Main St")
    assert refused.value.status_code == 403 and mine.address == "1 Main St"


# ── Deleting one from the directory ──────────────────────────────────────────

def _delete(monkeypatch, db, role="SHOW_MANAGER"):
    monkeypatch.setattr(venues, "INTERNAL_API_KEY", "k")
    asyncio.run(venues.delete_venue(uuid4(), x_api_key="k", x_user_id=str(ME), x_user_role=role, db=db))


def test_a_venue_with_a_show_is_not_deleted(monkeypatch):
    db = FakeDb([(uuid4(),)], venue=_venue("Arena", creator=ME))
    with pytest.raises(HTTPException) as refused:
        _delete(monkeypatch, db, role="ADMIN")
    assert refused.value.status_code == 409 and db.deleted == []


def test_a_venue_on_another_companys_list_is_not_deleted_by_its_creator(monkeypatch):
    db = FakeDb([], [(uuid4(),)], venue=_venue("Arena", creator=ME))
    with pytest.raises(HTTPException) as refused:
        _delete(monkeypatch, db)
    assert refused.value.status_code == 409 and db.deleted == []


def test_a_venue_nobody_else_uses_is_deleted_by_its_creator(monkeypatch):
    venue = _venue("Arena", creator=ME)
    db = FakeDb([], [], venue=venue)
    _delete(monkeypatch, db)
    assert db.deleted == [venue]
