"""Agreeing to the Terms of Service when somebody makes their own account
(migration 220).

* the box must be ticked and a version stamped, or the account is refused
  with a 422 before anything is written;
* every road by which a person makes their own account asks for it: the
  exhibitor, show manager, show secretary and trainer sign-ups, and an
  emailed invite;
* the account keeps the moment and the version.
"""
import asyncio
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

from routers.auth import (
    ShowManagerRegister,
    ShowSecretaryRegister,
    TrainerRegister,
    UserRegister,
    register_show_manager,
    register_show_secretary,
    register_trainer,
    register_user,
)
from routers.user_invites import accept_invite
from schemas import UserInviteAcceptBody
from terms_acceptance import TERMS_NOT_ACCEPTED, AcceptsTerms, terms_acceptance

VERSION = "December 4, 2026"
PERSON = {"email": "jane@example.com", "password": "correct-horse", "first_name": "Jane", "last_name": "Smith"}


def test_a_ticked_box_records_when_and_which_version():
    before = datetime.now(timezone.utc)
    terms = terms_acceptance(AcceptsTerms(accept_terms=True, terms_version=f"  {VERSION} "))
    assert terms["terms_version"] == VERSION
    assert before <= terms["terms_accepted_at"] <= datetime.now(timezone.utc)


@pytest.mark.parametrize(
    "accept, version",
    [(False, VERSION), (True, None), (True, "   "), (False, None)],
    ids=["box not ticked", "no version stamped", "blank version", "neither"],
)
def test_no_account_without_the_box_ticked_and_a_version(accept, version):
    with pytest.raises(HTTPException) as refused:
        terms_acceptance(AcceptsTerms(accept_terms=accept, terms_version=version))
    assert refused.value.status_code == 422
    assert refused.value.detail == TERMS_NOT_ACCEPTED


def _unwrapped(endpoint):
    # The sign-ups are rate limited; the limiter's wrapper wants a real
    # request, and the refusal comes before it would matter.
    return getattr(endpoint, "__wrapped__", endpoint)


@pytest.mark.parametrize(
    "endpoint, body",
    [
        (register_user, UserRegister(**PERSON)),
        (register_show_manager, ShowManagerRegister(**PERSON)),
        (register_show_secretary, ShowSecretaryRegister(**PERSON)),
        (register_trainer, TrainerRegister(**PERSON, private_phone="555-0100")),
    ],
    ids=["exhibitor", "show manager", "show secretary", "trainer"],
)
def test_every_sign_up_refuses_an_account_without_the_terms(endpoint, body):
    # db=None: the refusal must come before anything touches the database.
    with pytest.raises(HTTPException) as refused:
        asyncio.run(_unwrapped(endpoint)(request=None, body=body, background=None, db=None))
    assert refused.value.status_code == 422


def test_an_invite_refuses_an_account_without_the_terms():
    body = UserInviteAcceptBody(password="correct-horse", first_name="Jane", last_name="Smith")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(accept_invite(token="tok", body=body, background=None, db=None))
    assert refused.value.status_code == 422


@pytest.mark.parametrize("model", [UserRegister, ShowManagerRegister, ShowSecretaryRegister, TrainerRegister, UserInviteAcceptBody])
def test_every_sign_up_request_carries_the_box(model):
    assert issubclass(model, AcceptsTerms)
