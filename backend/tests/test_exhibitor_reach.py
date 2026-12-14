"""Whose details a show office may see (`exhibitor_reach.py`, the owner's rule 2026-12-13).

An exhibitor registers for a published show before its office sees their information,
and only at that show, whichever organization runs it. Somebody its staff type in stays
at that show too, and only GaitDesk merges records. These pin the rule and, because
it is only as good as its list of doors, that every way onto a roster asks it or has a
stated reason not to, and that somebody already on one reads as hidden.

This suite has no Postgres, but the rule is plain SQL, so `_World` asks it of an
in-memory database.
"""
import ast
import asyncio
import importlib
from datetime import date
from functools import cache
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import APIRouter, HTTPException
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session

import dependencies
import exhibitor_reach
from dependencies import require_admin
from exhibitor_reach import (
    NOT_REGISTERED_CODE,
    assert_details_shared,
    assert_may_bring_exhibitors,
    assert_may_enter,
    caller_may_read_horse_documents,
    caller_may_reach_exhibitor,
    exhibitors_out_of_reach,
    hidden_at_show,
    people_at_show,
    reaches_everybody,
)
from exhibitor_merge import merge_summary
from models import Exhibitor
from registration_profile import DETAIL_FIELDS, ShowExhibitorView, exhibitor_views
from routers import backnumbers, entries, futurities, horse_documents, show_desk, show_office
from schemas import (
    FuturityEntryCreate,
    ShowDeskExhibitorAdd,
    ShowDeskExhibitorCreate,
    StaffHorseCreate,
)

ROUTERS = Path(__file__).resolve().parent.parent / "routers"
SHOW = uuid4()
CALLER = str(uuid4())

# ── Every door, named ─────────────────────────────────────────────────────

# Writes a roster row or an entry for somebody the caller names, so it asks first.
ASKS = {
    ("backnumbers.py", "bulk_update_back_numbers"),
    ("entries.py", "create_entry"),
    ("show_desk.py", "add_exhibitor_to_roster"),
}
# Writes one too, and here is why that is nobody new.
NOBODY_NEW = {
    ("backnumbers.py", "auto_assign_back_numbers"): "numbers people already entered at this show",
    ("payments.py", "_ensure_show_entry"): "the exhibitor paying their own balance",
    ("show_desk.py", "create_exhibitor_at_desk"): "a record it has just typed in",
    ("show_financials.py", "record_payment"): "calls _assert_exhibitor_on_roster first",
    ("show_financials.py", "_account_row"): "calls _assert_exhibitor_on_roster first (office bookings and adjustments, migration 197)",
    ("show_registration.py", "save_signup"): "the caller signing themselves up",
    ("show_registration.py", "register_for_show"): "the caller entering themselves",
}
GATES = {
    "assert_may_bring_exhibitors",
    "assert_may_enter",
    "assert_may_reach_horse",
}


@cache
def _router_functions():
    return [
        (path.name, node)
        for path in sorted(ROUTERS.glob("*.py"))
        for node in ast.parse(path.read_text(encoding="utf-8")).body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
    ]


def _calls(function) -> set[str]:
    return {n.func.id for n in ast.walk(function) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}


def test_every_writer_of_a_roster_row_or_an_entry_is_accounted_for():
    """A new door fails this until somebody decides whether it asks. That is the
    point: the rule is only as good as this list."""
    writers = {
        (name, function.name)
        for name, function in _router_functions()
        if _calls(function) & {"ShowEntry", "Entry"}
    }
    assert writers == ASKS | set(NOBODY_NEW)


def _calls_through_helpers(path: str, function) -> set[str]:
    """What a door calls, itself or through a private helper in its own router."""
    helpers = {f.name: f for name, f in _router_functions() if name == path and f.name.startswith("_")}
    seen, todo, calls = set(), [function], set()
    while todo:
        current = todo.pop()
        found = _calls(current)
        calls |= found
        for helper in found & set(helpers) - seen:
            seen.add(helper)
            todo.append(helpers[helper])
    return calls


@pytest.mark.parametrize(
    "door",
    sorted(
        ASKS | {("futurities.py", "add_entry")}
    ),
)
def test_each_door_asks(door):
    path, _ = door
    function = next(f for file, f in _router_functions() if (file, f.name) == door)
    assert _calls_through_helpers(path, function) & GATES


def test_a_payment_recorded_by_the_office_is_for_somebody_already_on_the_roster():
    function = next(f for name, f in _router_functions() if (name, f.name) == ("show_financials.py", "record_payment"))
    assert "_assert_exhibitor_on_roster" in _calls(function)


# ── A door refuses ────────────────────────────────────────────────────────


async def _nothing(*_args, **_kwargs):
    return None


class _Rows(list):
    def all(self):
        return list(self)


class _Db:
    """Answers `db.get` with a row carrying the id it was asked for, and records every
    query, and every write, so a refusal can be seen to have written nothing."""

    def __init__(self):
        self.asked = []
        self.added = []
        self.committed = False

    async def get(self, _model, row_id):
        return SimpleNamespace(
            id=row_id, user_id=None, full_name="Sam Reed", email=None, show_id=SHOW, back_number_per="exhibitor"
        )

    async def scalar(self, _query):
        return None

    async def execute(self, query):
        self.asked.append(query)
        return SimpleNamespace(scalars=_Rows, all=list, scalar_one_or_none=lambda: None, first=lambda: None)

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        pass

    async def commit(self):
        self.committed = True

    async def refresh(self, _row):
        pass


@pytest.fixture
def stranger(monkeypatch):
    """An office at a show with nobody at it: `_Db` finds no rows."""
    for module in (show_desk, backnumbers, entries):
        monkeypatch.setattr(module, "_assert_show_access", _nothing)


def _everybody_is_within_reach(monkeypatch):
    async def everybody(_db, wanted, _people):
        return set(wanted)

    monkeypatch.setattr(exhibitor_reach, "_among", everybody)


def _refused(call, db):
    with pytest.raises(HTTPException) as refused:
        asyncio.run(call)
    assert refused.value.status_code == 403
    assert refused.value.detail["code"] == NOT_REGISTERED_CODE
    assert db.added == [] and not db.committed
    return refused.value.detail["message"]


def _headers():
    return {"x_api_key": "key", "x_user_id": CALLER, "x_user_role": "SHOW_SECRETARY"}


def test_the_desk_refuses_to_add_somebody_out_of_reach(stranger, monkeypatch):
    monkeypatch.setattr(show_desk, "_get_show_or_404", _nothing)
    db = _Db()
    body = ShowDeskExhibitorAdd(exhibitor_id=uuid4())
    _refused(show_desk.add_exhibitor_to_roster(SHOW, body, db=db, **_headers()), db)


def test_a_back_number_cannot_put_somebody_out_of_reach_on_the_roster(stranger, monkeypatch):
    monkeypatch.setattr(backnumbers, "number_kind", lambda _show: backnumbers.PER_EXHIBITOR)
    db = _Db()
    body = backnumbers.BulkBackNumberUpdate(
        assignments=[backnumbers.BackNumberAssignment(exhibitor_id=uuid4(), back_number=7)]
    )
    _refused(backnumbers.bulk_update_back_numbers(SHOW, body, db=db, **_headers()), db)


def _entry_body(horse_id=None):
    return entries.EntryCreate(horse_id=horse_id or uuid4(), exhibitor_id=uuid4())


def _stub_entry_loads(monkeypatch):
    async def row(*_args, **_kwargs):
        return SimpleNamespace(status="OPEN", score_type="rail", class_name="Trail", division=None)

    for name in ("_get_show_or_404", "_get_class_or_404", "_get_horse_or_404", "_get_exhibitor_or_404"):
        monkeypatch.setattr(entries, name, row)


def test_an_entry_cannot_put_somebody_out_of_reach_on_the_show(stranger, monkeypatch):
    _stub_entry_loads(monkeypatch)
    db = _Db()
    _refused(entries.create_entry(SHOW, uuid4(), _entry_body(), db=db, **_headers()), db)


def test_an_entry_cannot_bring_a_horse_out_of_reach_under_somebody_typed_in(stranger, monkeypatch):
    """Typing a name in is free, so a person within reach proves nothing about the
    horse: the horse has to be on somebody's profile. The refusal is about the horse,
    since the person is registered."""
    _stub_entry_loads(monkeypatch)
    _everybody_is_within_reach(monkeypatch)
    db = _Db()
    message = _refused(entries.create_entry(SHOW, uuid4(), _entry_body(), db=db, **_headers()), db)
    assert "that horse" in message


def test_a_futurity_cannot_bring_a_horse_out_of_reach(stranger, monkeypatch):
    monkeypatch.setattr(futurities, "_load_futurity", _nothing)
    db = _Db()
    body = FuturityEntryCreate(show_entry_id=uuid4(), horse_id=uuid4())
    _refused(futurities.add_entry(SHOW, uuid4(), body, x_user_role="SHOW_SECRETARY", db=db), db)


def _people_on_file(monkeypatch, row):
    async def on_file(_email, _db):
        return [(row, None)]

    monkeypatch.setattr(show_desk, "records_with_email", on_file)
    monkeypatch.setattr(show_desk, "_get_show_or_404", _nothing)
    monkeypatch.setattr(show_desk, "assign_back_number_if_missing", _nothing)


def test_an_address_on_file_is_not_named_to_an_office_that_cannot_reach_it(stranger, monkeypatch):
    """Naming it would tell a stranger who an address belongs to. They get a record
    of their own, holding what they typed and nothing of the person's."""
    row = SimpleNamespace(id=uuid4(), full_name="Somebody Else", user_id=uuid4(), created_by_user_id=None)
    _people_on_file(monkeypatch, row)
    db = _Db()
    body = ShowDeskExhibitorCreate(first_name="Sam", last_name="Reed", email="taken@example.com")
    answer = asyncio.run(show_desk.create_exhibitor_at_desk(SHOW, body, db=db, **_headers()))
    assert answer["exhibitor_name"] == "Sam Reed"
    assert db.committed


def test_an_address_on_file_is_still_asked_about_for_somebody_within_reach(stranger, monkeypatch):
    row = SimpleNamespace(id=uuid4(), full_name="Somebody Known", user_id=uuid4(), created_by_user_id=None)
    _people_on_file(monkeypatch, row)
    _everybody_is_within_reach(monkeypatch)
    db = _Db()
    body = ShowDeskExhibitorCreate(first_name="Sam", last_name="Reed", email="known@example.com")
    with pytest.raises(HTTPException) as asked:
        asyncio.run(show_desk.create_exhibitor_at_desk(SHOW, body, db=db, **_headers()))
    assert asked.value.status_code == 409
    assert asked.value.detail["code"] == "EMAIL_ON_FILE"
    assert [m["full_name"] for m in asked.value.detail["matches"]] == ["Somebody Known"]
    assert db.added == []


# ── Who is within reach ───────────────────────────────────────────────────


def _no_db(*_args, **_kwargs):
    raise AssertionError("asked the database")


NO_DB = SimpleNamespace(execute=_no_db, scalar=_no_db)


def test_an_admin_reaches_everybody_at_anybodys_show():
    assert reaches_everybody("ADMIN")
    assert asyncio.run(exhibitors_out_of_reach(NO_DB, SHOW, [uuid4()], "ADMIN")) == set()
    assert asyncio.run(hidden_at_show(NO_DB, SHOW, "ADMIN")) == frozenset()


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD", "EXHIBITOR", "TRAINER"])
def test_nobody_but_an_admin_reaches_everybody(role):
    assert not reaches_everybody(role)


def test_nobody_to_check_asks_nothing():
    assert asyncio.run(exhibitors_out_of_reach(NO_DB, SHOW, [], "SHOW_SECRETARY")) == set()


@pytest.mark.parametrize("role", ["SCRIBE", "GATE_STEWARD", "EXHIBITOR", "TRAINER"])
def test_only_an_office_account_answers_to_a_company(role):
    assert not asyncio.run(caller_may_reach_exhibitor(NO_DB, CALLER, role, uuid4()))
    assert not asyncio.run(caller_may_read_horse_documents(NO_DB, CALLER, role, uuid4()))


# Only the columns the rule reads, and a merge count, so a query that came to depend on
# one more, such as whether they cancelled, fails here until somebody decides.
TABLES = {
    "shows": ("id", "company_id"),
    "show_company_members": ("company_id", "user_id"),
    "show_managers": ("show_id", "user_id"),
    "show_secretaries": ("show_id", "user_id"),
    "exhibitors": ("id", "user_id", "created_by_user_id"),
    "show_entries": ("id", "show_id", "exhibitor_id", "registered_at"),
    "classes": ("id", "show_id"),
    "entries": ("class_id", "exhibitor_id", "horse_id"),
    "horses": ("id", "owner_exhibitor_id", "created_by_exhibitor_id"),
    "exhibitor_horses": ("exhibitor_id", "horse_id"),
    "show_registration_profiles": ("id", "show_id", "exhibitor_id"),
    "show_registration_horses": ("registration_id", "horse_id"),
    "exhibitor_registrations": ("exhibitor_id",),
    "show_waivers": ("id", "show_id"),
    "show_waiver_signatures": ("waiver_id", "exhibitor_id"),
    "show_payments": ("show_entry_id", "amount_cents"),
}


class _World:
    """One organization with a spring and a fall show, and whoever a test adds. It
    stands in for the session, so every answer below is the rule's own query, run."""

    def __init__(self):
        self._db = Session(create_engine("sqlite://"))
        for table, columns in TABLES.items():
            self._db.execute(text(f"CREATE TABLE {table} ({', '.join(columns)})"))
        self.staff = uuid4()
        self.organization = self.new_organization(self.staff)
        self.spring = self.new_show(self.organization)
        self.fall = self.new_show(self.organization)

    async def execute(self, query):
        return self._db.execute(query)

    async def scalar(self, query):
        return self._db.scalar(query)

    def _put(self, table, **row):
        self._db.execute(
            text(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(f':{name}' for name in row)})"),
            {name: getattr(value, "hex", value) for name, value in row.items()},
        )

    def new_organization(self, *staff):
        company_id = uuid4()
        for user_id in staff:
            self._put("show_company_members", company_id=company_id, user_id=user_id)
        return company_id

    def new_show(self, company_id, *, secretary=None):
        show_id = uuid4()
        self._put("shows", id=show_id, company_id=company_id)
        if secretary:
            self._put("show_secretaries", show_id=show_id, user_id=secretary)
        return show_id

    def somebody_with_an_account(self, *, typed_in_by=None):
        return self._somebody(user_id=uuid4(), created_by_user_id=typed_in_by)

    def somebody_typed_in(self, by=None):
        return self._somebody(user_id=None, created_by_user_id=by or self.staff)

    def somebody_whose_account_is_closed(self):
        return self._somebody(user_id=None, created_by_user_id=None)

    def _somebody(self, **accounts):
        exhibitor_id = uuid4()
        self._put("exhibitors", id=exhibitor_id, **accounts)
        return exhibitor_id

    def registers(self, exhibitor_id, show_id, *, with_horse=None):
        self._put(
            "show_entries", id=uuid4(), show_id=show_id, exhibitor_id=exhibitor_id, registered_at="2026-06-01"
        )
        if with_horse:
            registration_id = uuid4()
            self._put("show_registration_profiles", id=registration_id, show_id=show_id, exhibitor_id=exhibitor_id)
            self._put("show_registration_horses", registration_id=registration_id, horse_id=with_horse)

    def is_put_on(self, exhibitor_id, show_id):
        """By the office: on the roster, having never registered."""
        self._put("show_entries", id=uuid4(), show_id=show_id, exhibitor_id=exhibitor_id, registered_at=None)

    def shows_in_a_class(self, exhibitor_id, horse_id, show_id):
        class_id = uuid4()
        self._put("classes", id=class_id, show_id=show_id)
        self._put("entries", class_id=class_id, exhibitor_id=exhibitor_id, horse_id=horse_id)

    def horse(self, *, owner=None, on_profile_of=None):
        horse_id = uuid4()
        self._put("horses", id=horse_id, owner_exhibitor_id=owner, created_by_exhibitor_id=None)
        if on_profile_of:
            self._put("exhibitor_horses", exhibitor_id=on_profile_of, horse_id=horse_id)
        return horse_id

    # ── What an office gets ──

    def reads(self, exhibitor_id, show_id):
        return not asyncio.run(exhibitors_out_of_reach(self, show_id, [exhibitor_id], "SHOW_SECRETARY"))

    def hidden(self, show_id):
        return asyncio.run(hidden_at_show(self, show_id, "SHOW_SECRETARY"))

    def found_by_the_add_form(self, show_id):
        return set(
            self._db.execute(select(Exhibitor.id).where(Exhibitor.id.in_(people_at_show(show_id)))).scalars()
        )

    def _allowed(self, asking):
        try:
            asyncio.run(asking)
        except HTTPException as refused:
            assert refused.status_code == 403 and refused.detail["code"] == NOT_REGISTERED_CODE
            return False
        return True

    def may_bring(self, show_id, *people):
        return self._allowed(assert_may_bring_exhibitors(self, show_id, people, "SHOW_SECRETARY"))

    def may_enter(self, exhibitor_id, horse_id, show_id):
        return self._allowed(assert_may_enter(self, show_id, exhibitor_id, horse_id, "SHOW_SECRETARY"))

    def reaches_away_from_a_show(self, exhibitor_id, staff=None):
        return asyncio.run(
            caller_may_reach_exhibitor(self, str(staff or self.staff), "SHOW_SECRETARY", exhibitor_id)
        )

    def reads_papers(self, horse_id):
        return asyncio.run(
            caller_may_read_horse_documents(self, str(self.staff), "SHOW_SECRETARY", horse_id)
        )


@pytest.fixture
def world():
    return _World()


def test_registering_for_one_show_opens_nothing_at_the_organizations_others(world):
    """The owner's rule, 2026-12-13."""
    pat = world.somebody_with_an_account()
    world.registers(pat, world.spring)
    assert world.reads(pat, world.spring)
    assert not world.reads(pat, world.fall)
    assert not world.may_bring(world.fall, pat)

    world.registers(pat, world.fall)
    assert world.reads(pat, world.fall)


def test_being_put_on_a_roster_or_in_a_class_opens_nothing(world):
    """An office did that itself. Only the exhibitor's own sign-up counts."""
    pat, lee = world.somebody_with_an_account(), world.somebody_with_an_account()
    world.is_put_on(pat, world.spring)
    world.shows_in_a_class(lee, world.horse(), world.spring)
    assert not world.reads(pat, world.spring)
    assert not world.reads(lee, world.spring)


def test_somebody_typed_in_stays_at_the_show_they_were_typed_in_at(world):
    """The owner's rule, 2026-12-13: no other show sees them, its organization's own
    among them, and nobody picks them off a list there."""
    sam = world.somebody_typed_in()
    world.is_put_on(sam, world.spring)
    assert world.reads(sam, world.spring)
    assert not world.reads(sam, world.fall)
    assert not world.may_bring(world.fall, sam)
    assert not world.may_enter(sam, world.horse(owner=sam), world.fall)
    assert world.found_by_the_add_form(world.fall) == set()


def test_once_an_account_has_a_typed_in_record_they_register_like_anybody(world):
    sam = world.somebody_with_an_account(typed_in_by=world.staff)
    world.is_put_on(sam, world.spring)
    assert not world.reads(sam, world.spring)
    assert not world.reads(sam, world.fall)
    assert world.hidden(world.spring) == {sam}


def test_what_is_left_of_a_closed_account_stays_at_the_show_it_was_at(world):
    """They filled it in themselves, so it is not the office's to carry."""
    gone = world.somebody_whose_account_is_closed()
    world.registers(gone, world.spring)
    assert world.reads(gone, world.spring)
    assert not world.reads(gone, world.fall)


def test_a_typed_name_finds_whoever_is_on_this_show_hidden_or_not(world):
    """The desk has their name on its roster. Missing here, they would be typed in a
    second time."""
    pat, lee, sam = world.somebody_with_an_account(), world.somebody_with_an_account(), world.somebody_typed_in()
    world.registers(pat, world.spring)
    world.is_put_on(lee, world.spring)
    world.is_put_on(sam, world.spring)
    assert world.hidden(world.spring) == {lee}
    assert world.found_by_the_add_form(world.spring) == {pat, lee, sam}


def test_away_from_a_show_it_is_anybody_at_a_show_the_caller_works(world):
    freelance, stranger = uuid4(), uuid4()
    hired = world.new_show(world.organization, secretary=freelance)
    pat = world.somebody_with_an_account()
    world.registers(pat, world.spring)
    assert world.reaches_away_from_a_show(pat)
    assert not world.reaches_away_from_a_show(pat, freelance)
    assert not world.reaches_away_from_a_show(pat, stranger)
    world.registers(pat, hired)
    assert world.reaches_away_from_a_show(pat, freelance)


def test_somebody_already_at_the_show_is_nobody_new(world):
    """An account the office added before this rule stays where it is, so a page of
    back numbers that names them still saves. One more name nobody knows does not."""
    there, unknown = world.somebody_with_an_account(), world.somebody_with_an_account()
    world.is_put_on(there, world.spring)
    assert world.may_bring(world.spring, there)
    assert not world.may_bring(world.spring, there, unknown)


def test_only_the_exhibitors_own_signup_says_they_registered():
    """What the rule stands on. An office adding somebody must never set it."""
    writers = set()
    for path in sorted(ROUTERS.glob("*.py")):
        for function in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for node in ast.walk(function):
                set_on_row = isinstance(node, ast.Attribute) and node.attr == "registered_at" and isinstance(node.ctx, ast.Store)
                given = isinstance(node, ast.Call) and _is_show_entry(node) and "registered_at" in {k.arg for k in node.keywords}
                if set_on_row or given:
                    writers.add((path.name, function.name))
    assert writers == {("show_registration.py", "save_signup")}


def _is_show_entry(call) -> bool:
    return isinstance(call.func, ast.Name) and call.func.id == "ShowEntry"


# ── Merging: GaitDesk's alone ─────────────────────────────────────────────

MERGING = {"merge_candidates", "merge_conflicts", "merge_exhibitors", "merge_summary"}


def _merge_doors():
    return sorted(
        (path, function.name)
        for path, function in _router_functions()
        if not function.name.startswith("_") and _calls_through_helpers(path, function) & MERGING
    )


def _guards(path, name):
    """What FastAPI asks before this endpoint runs, read off the route itself."""
    module = importlib.import_module(f"routers.{path.removesuffix('.py')}")
    routes = [
        route
        for router in vars(module).values()
        if isinstance(router, APIRouter)
        for route in router.routes
        if route.endpoint.__module__ == module.__name__ and route.endpoint.__name__ == name
    ]
    assert routes, f"{path}:{name} is not a route"
    return [{dependency.call for dependency in route.dependant.dependencies} for route in routes]


def test_the_desk_and_the_registry_are_where_records_are_merged():
    doors = _merge_doors()
    assert {
        ("show_desk.py", "list_merge_candidates_at_desk"),
        ("show_desk.py", "preview_merge_at_desk"),
        ("show_desk.py", "merge_exhibitor_at_desk"),
        ("people.py", "list_merge_candidates"),
        ("people.py", "merge_exhibitor"),
    } <= set(doors)


@pytest.mark.parametrize("door", _merge_doors())
def test_only_a_gaitdesk_admin_merges_records_or_is_told_that_one_matches(door):
    """Anybody can sign up as show staff and be approved at once, so a merge, or a list
    of matches, would be a way to somebody's profile that they never gave (the owner's
    call, 2026-12-14). A new merge door without the admin check fails here."""
    for guards in _guards(*door):
        assert require_admin in guards


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY", "SCRIBE", "GATE_STEWARD", "EXHIBITOR", "TRAINER"])
def test_that_check_refuses_every_role_but_an_admins(role, monkeypatch):
    monkeypatch.setattr(dependencies, "INTERNAL_API_KEY", "key")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(require_admin(x_api_key="key", x_user_role=role))
    assert refused.value.status_code == 403
    asyncio.run(require_admin(x_api_key="key", x_user_role="ADMIN"))


def test_a_horse_typed_in_at_the_desk_is_counted_once(world):
    """It is both theirs and on their profile."""
    sam = world.somebody_typed_in()
    world.horse(owner=sam, on_profile_of=sam)
    world.horse(on_profile_of=sam)
    assert asyncio.run(merge_summary(sam, world))["horses"] == 2


# ── Their horses ──────────────────────────────────────────────────────────


def test_a_horse_comes_to_a_show_with_somebody_registered_for_it(world):
    pat, sam = world.somebody_with_an_account(), world.somebody_typed_in()
    world.registers(pat, world.spring)
    world.is_put_on(sam, world.fall)
    owned, linked = world.horse(owner=pat), world.horse(on_profile_of=pat)
    for horse in (owned, linked):
        assert world.may_enter(pat, horse, world.spring)
        # Somebody typed in there is not a way to bring it to the other show.
        assert not world.may_enter(sam, horse, world.fall)


def test_a_horse_they_registered_or_entered_counts_at_that_show_after_they_take_it_off_their_profile(world):
    pat = world.somebody_with_an_account()
    registered, entered = world.horse(), world.horse()
    world.registers(pat, world.spring, with_horse=registered)
    world.registers(pat, world.fall)
    world.shows_in_a_class(pat, entered, world.spring)
    for horse in (registered, entered):
        assert world.may_enter(pat, horse, world.spring)
        assert not world.may_enter(pat, horse, world.fall)


def test_a_link_to_a_horse_nobody_owns_opens_no_paperwork(world):
    """Anybody can link one to their own profile, so the link says nothing about
    whose its Coggins is. It still lets the desk enter the horse."""
    pat = world.somebody_with_an_account()
    world.registers(pat, world.spring)
    nobodys, owned = world.horse(on_profile_of=pat), world.horse(owner=pat)
    assert not world.reads_papers(nobodys)
    assert world.may_enter(pat, nobodys, world.spring)
    assert world.reads_papers(owned)


def test_an_office_typing_in_a_horse_already_here_is_told_what_it_can_do(monkeypatch):
    """A walk-up too late to register is typed in, and the number on their papers is
    already on the horse they have. "Contact your show secretary" is no answer to one."""
    for name in ("_assert_show_access", "_assert_exhibitor_on_roster"):
        monkeypatch.setattr(show_office, name, _nothing)
    already_here = SimpleNamespace(name="Zips Chocolate Chip", owner_name="Pat Lee")

    async def found(_query):
        return SimpleNamespace(scalar_one_or_none=lambda: already_here)

    body = StaffHorseCreate(
        name="Zips Chocolate Chip", registrations=[{"association_id": uuid4(), "registration_number": "3245678"}]
    )
    with pytest.raises(HTTPException) as refused:
        asyncio.run(
            show_office.create_horse_for_show_exhibitor(
                SHOW, uuid4(), body, db=SimpleNamespace(execute=found), **_headers()
            )
        )
    assert refused.value.status_code == 409
    assert "Zips Chocolate Chip" in refused.value.detail
    for way_on in ("register for this show", "without that number", "contact GaitDesk"):
        assert way_on in refused.value.detail
    assert "contact your show secretary" not in refused.value.detail


# ── Somebody already at the show who never registered ─────────────────────


def test_an_account_at_the_show_that_never_registered_for_it_is_hidden_there(world):
    """Even when they registered for the organization's other show."""
    pat, lee, sam = world.somebody_with_an_account(), world.somebody_with_an_account(), world.somebody_typed_in()
    world.registers(pat, world.spring)
    world.is_put_on(pat, world.fall)
    world.shows_in_a_class(lee, world.horse(), world.fall)
    world.is_put_on(sam, world.fall)
    assert world.hidden(world.spring) == frozenset()
    assert world.hidden(world.fall) == {pat, lee}


def test_the_office_cannot_write_the_details_it_may_not_read(world):
    pat, sam = world.somebody_with_an_account(), world.somebody_typed_in()
    world.is_put_on(pat, world.spring)
    world.is_put_on(sam, world.spring)

    def write(exhibitor_id, role):
        asyncio.run(assert_details_shared(world, world.spring, exhibitor_id, role))

    with pytest.raises(HTTPException) as refused:
        write(pat, "SHOW_SECRETARY")
    assert refused.value.status_code == 403
    assert refused.value.detail["code"] == NOT_REGISTERED_CODE
    write(sam, "SHOW_SECRETARY")
    write(pat, "ADMIN")


def _exhibitor(**fields):
    private = {name: f"their {name}" for name in DETAIL_FIELDS}
    return SimpleNamespace(
        **{
            "id": uuid4(),
            "full_name": "Pat Lee",
            "email": "pat@example.com",
            "user": SimpleNamespace(email="pat-login@example.com"),
            "apha_member_number": "123",
            "registrations": ["a membership"],
            "competition_cards": ["a card"],
            "documents": ["a document"],
            **private,
            **fields,
        }
    )


def test_a_hidden_exhibitor_keeps_their_name_and_nothing_else():
    exhibitor = _exhibitor()
    view = ShowExhibitorView(exhibitor, hidden=True)
    assert view.full_name == "Pat Lee" and view.id == exhibitor.id
    for name in [*DETAIL_FIELDS, "email", "user", "apha_member_number"]:
        assert getattr(view, name) is None, name
    assert view.registrations == [] and view.competition_cards == [] and view.documents == []


def test_a_copy_made_for_this_show_is_hidden_too():
    """The office could have typed one for them before the rule."""
    copy = SimpleNamespace(
        details_saved_at=date(2026, 1, 1),
        memberships_saved_at=date(2026, 1, 1),
        memberships=["theirs here"],
        **{name: "here" for name in DETAIL_FIELDS},
    )
    view = ShowExhibitorView(_exhibitor(), copy, hidden=True)
    assert view.phone is None and view.registrations == []


def test_reports_and_exports_get_a_view_of_everybody_hidden():
    """They fall back to the row for anybody without a view, so leaving somebody
    hidden out of this would print what the desk will not show."""
    shown, hidden = _exhibitor(), _exhibitor()
    views = exhibitor_views([shown, hidden], {}, [hidden.id])
    assert set(views) == {hidden.id}
    assert views[hidden.id].hidden and views[hidden.id].phone is None


# ── A horse's paperwork ───────────────────────────────────────────────────


def _viewing(monkeypatch, *, reach, owner):
    async def may_read(*_args, **_kwargs):
        return reach

    async def is_owner(*_args, **_kwargs):
        return owner

    monkeypatch.setattr(horse_documents, "caller_may_read_horse_documents", may_read)
    monkeypatch.setattr(horse_documents, "_is_owner", is_owner)


HORSE = SimpleNamespace(id=uuid4(), owner_exhibitor_id=uuid4())


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY"])
def test_the_office_reads_the_paperwork_of_a_horse_within_its_reach(role, monkeypatch):
    _viewing(monkeypatch, reach=True, owner=False)
    asyncio.run(horse_documents._assert_can_view(HORSE, CALLER, role, None))


@pytest.mark.parametrize("role", ["SHOW_MANAGER", "SHOW_SECRETARY"])
def test_the_office_cannot_read_the_paperwork_of_a_horse_out_of_its_reach(role, monkeypatch):
    _viewing(monkeypatch, reach=False, owner=False)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(horse_documents._assert_can_view(HORSE, CALLER, role, None))
    assert refused.value.status_code == 403


def test_somebody_in_an_office_still_reads_their_own_horses_paperwork(monkeypatch):
    _viewing(monkeypatch, reach=False, owner=True)
    asyncio.run(horse_documents._assert_can_view(HORSE, CALLER, "SHOW_MANAGER", None))
