"""A rider's status, and the divisions that let in only some (migration 229).

**Every rider is one of three** (the owner's request, 2026-12-17): Youth,
Amateur/Non-Pro or Open -- one, never two. It is the rider's own answer, on
their profile (`exhibitors.rider_status`), and each show reads its own copy
first, taken with the rest of the details step (`registration_profile`): a
rider who turns professional changes it for the shows ahead.

**Which statuses may enter a division is the organizer's choice** (Show Rules >
Entry Requirements > *Rider Status*, `divisions.rider_statuses`): an Amateur
division lets in Amateur/Non-Pro riders only, so an Open rider is kept out of
its classes. Every status, the default, is stored as NULL and checks nothing.
GaitDesk never guesses it from a division's name -- the names are each
organization's own.

**It refuses, as a division's ages do** (`division_ages.py`), in the same
refusal (`HORSE_RIDER_RULE`, `rule` `rider_status`): online the class list greys
the class out beforehand (`status_reason`) and the entry is refused; the desk is
refused with `overridable` and may enter anyway (`override_horse_rules`). A
rider with no status on file is refused a division that limits it -- the
registration's details step asks for one wherever the show has such a division
(`show_limits_status`), and the desk can set it over the counter. Entries
already made are not re-checked.

Only the entry's own rider is checked: a team class's other riders are named
later (`teams.py`) and are not.
"""
from __future__ import annotations

from typing import Iterable, Optional
from uuid import UUID

from sqlalchemy import select

from class_numbers import class_label
from division_names import division_label
from exhibitor_reach import hidden_at_show
from horse_rider_rules import Breach
from models import Division
from registration_profile import ShowExhibitorView, load_copy

#: The three, in the order every screen lists them.
YOUTH = "youth"
AMATEUR = "amateur"
OPEN = "open"
RIDER_STATUSES = (YOUTH, AMATEUR, OPEN)

#: What a rider and an organizer read. "Amateur/Non-Pro" is one status under
#: both of the names shows use for it.
LABELS = {YOUTH: "Youth", AMATEUR: "Amateur/Non-Pro", OPEN: "Open"}

#: The breach's rule, beside Horses & Riders' own and `rider_age`.
RIDER_STATUS = "rider_status"


def status_label(status: Optional[str]) -> Optional[str]:
    """"Amateur/Non-Pro" for 'amateur'; None for no status, or one not known."""
    return LABELS.get(status) if status else None


def normalize_statuses(values: Optional[Iterable[str]]) -> Optional[list[str]]:
    """The statuses a save names, as `divisions.rider_statuses` stores them: in
    the page's order, each once, and None where all three may enter -- that is
    no limit at all. None in is None out. Raises ValueError for an empty list
    (a division nobody may enter) or a status that is not one of the three."""
    if values is None:
        return None
    named = set(values)
    unknown = named - set(RIDER_STATUSES)
    if unknown:
        raise ValueError(f"Unknown rider status: {', '.join(sorted(unknown))}.")
    if not named:
        raise ValueError("Tick at least one rider status that may enter the division.")
    if len(named) == len(RIDER_STATUSES):
        return None
    return [status for status in RIDER_STATUSES if status in named]


def _allowed(values) -> Optional[tuple[str, ...]]:
    """The statuses a `rider_statuses` value lets in, or None for every one."""
    if not values:
        return None
    allowed = tuple(status for status in RIDER_STATUSES if status in values)
    if not allowed or len(allowed) == len(RIDER_STATUSES):
        return None
    return allowed


def allowed_statuses(division) -> Optional[tuple[str, ...]]:
    """Which statuses may enter `division`, or None for every one -- a division
    with no answer, one saved before the column, or no division at all."""
    return _allowed(getattr(division, "rider_statuses", None) if division is not None else None)


def limits_status(division) -> bool:
    """Whether a division lets in only some rider statuses."""
    return allowed_statuses(division) is not None


def for_statuses(allowed: Iterable[str]) -> str:
    """Who a division is for: "for Amateur/Non-Pro riders", "for Youth or
    Amateur/Non-Pro riders"."""
    labels = [LABELS[status] for status in RIDER_STATUSES if status in set(allowed)]
    return f"for {' or '.join(labels)} riders"


def _label(division) -> str:
    return division_label(division.name, getattr(division, "age_min", None), getattr(division, "age_max", None))


def _theirs(status: Optional[str], who: Optional[str]) -> str:
    """The rider's status, said to them or to the office -- or what to do
    without one."""
    label = status_label(status)
    if who is None:
        return (
            f"Your rider status is {label}."
            if label
            else "Add your rider status to your registration to enter it."
        )
    return f"{who}'s rider status is {label}." if label else f"{who} has no rider status on file at this show."


def status_breach(
    division,
    status: Optional[str],
    *,
    class_label: str,
    you: bool,
    rider_name: str = "",
) -> Optional[Breach]:
    """Why this rider may not enter a class in `division`, or None.

    `you` words it for the exhibitor entering online; otherwise it is for the
    office, with the rider's name, and the desk may enter anyway."""
    allowed = allowed_statuses(division)
    if allowed is None or status in allowed:
        return None
    who = None if you else (rider_name or "This exhibitor")
    rule = f"{class_label} is in the {_label(division)} division, {for_statuses(allowed)}."
    return Breach(RIDER_STATUS, f"{rule} {_theirs(status, who)}")


def status_reason(division, status: Optional[str]) -> Optional[str]:
    """Why the exhibitor may not enter a class in `division`, for the online
    class list to grey it out with, or None where they may. The same answer the
    entry door gives (`status_breach`), worded for a line under the class."""
    allowed = allowed_statuses(division)
    if allowed is None or status in allowed:
        return None
    return f"The {_label(division)} division is {for_statuses(allowed)}. {_theirs(status, None)}"


def status_limits(division) -> Optional[dict]:
    """The statuses a division lets in, for the desk's entry form to grey out a
    class its rider may not enter -- the browser holds the rider's status
    already. None for a division open to every status."""
    allowed = allowed_statuses(division)
    if allowed is None:
        return None
    return {"allowed": list(allowed), "words": for_statuses(allowed)}


async def desk_status_breach(db, show, class_, exhibitor, role: str) -> Optional[Breach]:
    """`status_breach` for the office entering somebody: their status as this
    show reads it -- their registration's copy where it holds one, the profile
    otherwise -- and none at all for an account whose details the office may
    not read (`exhibitor_reach.hidden_at_show`), so a refusal never tells it a
    status it could not see. Reads nothing for a division open to every status."""
    division = getattr(class_, "division", None)
    if not limits_status(division):
        return None
    hidden = exhibitor.id in await hidden_at_show(db, show.id, role)
    copy = None if hidden else await load_copy(show.id, exhibitor.id, db)
    status = ShowExhibitorView(exhibitor, copy, hidden=hidden).rider_status
    return status_breach(
        division,
        status,
        class_label=class_label(class_),
        you=False,
        rider_name=exhibitor.full_name or "",
    )


async def show_limits_status(db, show_id: UUID) -> bool:
    """Whether any of a show's divisions lets in only some statuses -- where
    the registration's details step asks for one before sign-up. A division
    listing all three limits nothing, and the page never saves one."""
    rows = await db.execute(
        select(Division.rider_statuses).where(
            Division.show_id == show_id, Division.rider_statuses.is_not(None)
        )
    )
    return any(_allowed(values) is not None for (values,) in rows.all())
