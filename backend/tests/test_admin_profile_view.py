"""A GaitDesk admin works somebody's own profile screens from the admin user page.

The admin user page renders the same tabs the person sees on /profile, so the
self-service routes behind them have to let an admin act on another account --
and nobody else. Three things matter here:

- an admin reaches any exhibitor's My Horses list, everyone else only their own;
- the trainer's own save runs for an admin without the trainer's password (the
  admin does not hold it), while the trainer still confirms theirs;
- the routes added for the admin view are admin-only.

No database: a stub session stands in, as in `test_scoring_access.py`.
"""
import asyncio
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, HTTPException

from routers import my_shows, people, trainers
from dependencies import require_admin
from schemas import TrainerProfileUpdate


class StubSession:
    """Answers `get` and `execute` with fixed rows and records what was asked."""

    def __init__(self, got=None, selected=None):
        self.got = got
        self.selected = selected
        self.calls: list[str] = []
        self.committed = False

    async def get(self, *_args, **_kwargs):
        self.calls.append("get")
        return self.got

    async def execute(self, *_args, **_kwargs):
        self.calls.append("execute")
        return SimpleNamespace(scalar_one_or_none=lambda: self.selected)

    async def commit(self):
        self.committed = True

    async def rollback(self):
        pass

    async def refresh(self, *_args, **_kwargs):
        pass


EXHIBITOR_ID = uuid4()
REFUSAL = "You can only link horses to your own profile"


def profile_exhibitor(role, db, user_id=None):
    return asyncio.run(
        people._profile_exhibitor(EXHIBITOR_ID, user_id or str(uuid4()), role, db, REFUSAL)
    )


# ── My Horses: whose list may be changed ─────────────────────────────────────


def test_an_admin_reaches_any_exhibitors_horses():
    row = SimpleNamespace(id=EXHIBITOR_ID)
    db = StubSession(got=row)
    assert profile_exhibitor("ADMIN", db) is row
    # Fetched by id, never matched against the admin's own account.
    assert db.calls == ["get"]


def test_an_admin_is_told_when_the_exhibitor_is_gone():
    with pytest.raises(HTTPException) as refused:
        profile_exhibitor("ADMIN", StubSession(got=None))
    assert refused.value.status_code == 404


def test_an_exhibitor_reaches_their_own_horses():
    row = SimpleNamespace(id=EXHIBITOR_ID)
    db = StubSession(selected=row)
    assert profile_exhibitor("EXHIBITOR", db) is row
    assert db.calls == ["execute"]


@pytest.mark.parametrize("role", ["EXHIBITOR", "TRAINER", "SHOW_MANAGER", "SHOW_SECRETARY", None])
def test_nobody_else_reaches_another_exhibitors_horses(role):
    # The select filters on the caller's own user id; no row means not theirs.
    with pytest.raises(HTTPException) as refused:
        profile_exhibitor(role, StubSession(selected=None))
    assert refused.value.status_code == 403
    assert refused.value.detail == REFUSAL


# ── The trainer's own save, run by an admin ──────────────────────────────────


def make_trainer():
    user = SimpleNamespace(email="old@example.com", hashed_password=None, first_name="Pat", last_name="Lee")
    return SimpleNamespace(
        id=uuid4(),
        user_id=uuid4(),
        user=user,
        first_name="Pat",
        last_name="Lee",
        private_phone="555-867-5309",
        email=None,
        phone=None,
        is_public=False,
        has_liability_insurance=False,
        safesport_completed_at=None,
        background_check_expires_at=None,
        city=None,
        state=None,
        zip_code=None,
        disciplines=[],
    )


def save(trainer, body, confirm_password, monkeypatch):
    async def reload(user_id, db):
        return trainer

    monkeypatch.setattr(trainers, "_load_trainer_for_self", reload)
    return asyncio.run(
        trainers._apply_trainer_profile_update(
            trainer, body, BackgroundTasks(), StubSession(), confirm_password=confirm_password
        )
    )


def test_an_admin_changes_a_trainers_login_email_without_their_password(monkeypatch):
    trainer = make_trainer()
    save(trainer, TrainerProfileUpdate(private_email="new@example.com"), False, monkeypatch)
    assert trainer.user.email == "new@example.com"


def test_the_trainer_still_confirms_their_password_to_change_it(monkeypatch):
    trainer = make_trainer()
    with pytest.raises(HTTPException) as refused:
        save(trainer, TrainerProfileUpdate(private_email="new@example.com"), True, monkeypatch)
    assert refused.value.status_code == 400
    assert trainer.user.email == "old@example.com"


def test_an_admin_save_keeps_the_trainers_other_rules(monkeypatch):
    # Listing without a town, zip and discipline is refused for an admin too.
    trainer = make_trainer()
    with pytest.raises(HTTPException) as refused:
        save(trainer, TrainerProfileUpdate(is_public=True), False, monkeypatch)
    assert refused.value.status_code == 400


def test_an_admin_save_writes_the_trainers_fields(monkeypatch):
    trainer = make_trainer()
    save(
        trainer,
        TrainerProfileUpdate(business_name="  Lee Performance  ", safesport_completed_at=date(2026, 3, 1)),
        False,
        monkeypatch,
    )
    assert trainer.business_name == "Lee Performance"
    assert trainer.safesport_completed_at == date(2026, 3, 1)


# ── The routes added for the admin view are admin-only ───────────────────────


def route(router, path, method):
    for r in router.routes:
        if r.path == path and method in r.methods:
            return r
    raise AssertionError(f"{method} {path} is not routed")


@pytest.mark.parametrize(
    "router, path, method",
    [
        (my_shows.router, "/my-shows/for-user/{target_user_id}", "GET"),
        (trainers.router, "/trainers/{trainer_id}/profile", "GET"),
        (trainers.router, "/trainers/{trainer_id}/profile", "PATCH"),
    ],
)
def test_the_admin_view_routes_are_admin_only(router, path, method):
    deps = [d.call for d in route(router, path, method).dependant.dependencies]
    assert require_admin in deps


def test_the_trainers_own_horse_route_still_wins_over_the_admin_one():
    # `/me/horses/{id}` is registered first, so "me" is never read as a trainer id.
    paths = [r.path for r in trainers.router.routes if "DELETE" in getattr(r, "methods", set())]
    assert paths.index("/trainers/me/horses/{horse_id}") < paths.index("/trainers/{trainer_id}/horses/{horse_id}")
