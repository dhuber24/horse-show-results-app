"""When a membership runs out (migration 232).

A membership keeps one date, `expires_at`, judged against the show's last day
wherever a show reads it (never today, migration 117). NULL there means
*unknown*, not current -- which is why a breed membership must have one
(`people._require_expiry_for_breed`).

**A life membership has no date and never lapses** (`is_life`): AQHA sells one
(GEN117), and until this a life member had to type a made-up date to satisfy
the breed rule. A membership is a life one or has a date, never both.

**An association may say how its memberships run** (`associations.membership_term`):
`calendar_year` where every membership ends December 31 (PtHA, ApHC, NRHA),
which the add form starts the date at, or `from_purchase` (AQHA, APHA). Only a
starting value: whatever date is typed is the one kept.

Display only, as the card's year is (`membership_cards`): nothing here refuses
an entry.
"""
from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import HTTPException

CALENDAR_YEAR = "calendar_year"
FROM_PURCHASE = "from_purchase"


def lapsed(expires_at: Optional[date], is_life: bool, as_of: Optional[date]) -> Optional[bool]:
    """Whether a membership has lapsed by `as_of` (the show's last day): False
    for a life membership, None where there is no date or no day to judge it
    against -- "we do not know" is not "current"."""
    if is_life:
        return False
    if expires_at is None or as_of is None:
        return None
    return expires_at < as_of


def new_dates(is_life: bool, expires_at: Optional[date]) -> tuple[bool, Optional[date]]:
    """A new membership's life tick and date, refused when it says both."""
    if is_life and expires_at is not None:
        raise HTTPException(422, "A life membership has no expiry date. Tick Life or give a date, not both.")
    return bool(is_life), expires_at


def changed_dates(row, fields: dict) -> Optional[tuple[bool, Optional[date]]]:
    """What a PATCH makes a membership's life tick and date, or None where it
    sent neither.

    A date sent alone ends a life membership, and ticking Life clears the date:
    each is what the person changing it meant. Sending both, a date and Life,
    is refused.
    """
    if "is_life" not in fields and "expires_at" not in fields:
        return None
    expires_at = fields["expires_at"] if "expires_at" in fields else row.expires_at
    if "is_life" in fields and fields["is_life"] is not None:
        is_life = bool(fields["is_life"])
        if is_life and "expires_at" not in fields:
            expires_at = None
    else:
        is_life = bool(row.is_life) and expires_at is None
    return new_dates(is_life, expires_at)
