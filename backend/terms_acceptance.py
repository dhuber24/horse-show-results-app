"""Agreeing to the Terms of Service when somebody makes their own account
(migration 220).

Every form where a person makes their own account -- exhibitor, show manager
or secretary, trainer, and an emailed invite -- has a required box, "I agree to
the Terms of Service and Privacy Policy". The request carries `accept_terms`
(the box) and `terms_version` (the Terms' effective date, `TERMS_EFFECTIVE`,
which the web server stamps on the way through, so the browser cannot name a
version), and the account keeps both with the moment it was made.

Why: until migration 220 nobody was asked; the Terms said using the Service
was accepting them, with a link in the footer. A show company's responsibility
for the card fee it charges (Terms section 8, migration 219) rests on the
Terms alone, so the agreement has to be one somebody can show was made.

The text of each version is not stored here: every published version is a
commit of `frontend/lib/legal/terms.ts`, findable by its `TERMS_EFFECTIVE`.

An account an admin makes for somebody else (a judge's login, Manage Users)
records nothing: nobody ticked anything.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import HTTPException
from pydantic import BaseModel, Field

TERMS_NOT_ACCEPTED = "Tick the box to agree to the Terms of Service and Privacy Policy."


class AcceptsTerms(BaseModel):
    """The two fields every self sign-up request carries."""
    accept_terms: bool = False
    # Stamped by the web server from `TERMS_EFFECTIVE`, never typed.
    terms_version: Optional[str] = Field(default=None, max_length=40)


def terms_acceptance(body: AcceptsTerms) -> dict:
    """The new account's `terms_accepted_at` and `terms_version`, to pass to
    `User(...)` -- or a 422 when the box was not ticked. Called before anything
    else in the request, so nothing is written for a refusal."""
    version = (body.terms_version or "").strip()
    if not body.accept_terms or not version:
        raise HTTPException(422, TERMS_NOT_ACCEPTED)
    return {"terms_accepted_at": datetime.now(timezone.utc), "terms_version": version}
