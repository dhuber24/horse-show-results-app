"""What an exhibitor may do for themselves at a show, and until when.

Self-registration used to close the moment a show went ACTIVE: from then on
every added class and every scratch went through the show office, which at a
running show means somebody walking to the office window to drop a Sunday class
their horse is too tired for. So the exhibitor's two class doors --
`POST /shows/{id}/register` and `DELETE /shows/{id}/register/entries/{id}` --
stay open while the show is under way wherever the show office says they may
(below), and this module is what keeps them from reaching into classes the ring
has already dealt with.

**Entering and scratching both close when the class starts** -- when the
scorekeeper or gate steward presses Start on it at the in-gate. From then on the
horses are in the ring or going in order, so a late entry or a scratch is
sorted out at the gate and made by the office (the desk's delete takes any
entry, as it always has). Start is the only thing that marks a class started: a
show that never presses it leaves its classes open to exhibitors while they are
in the ring, and making sure it is used is the show's to do.

**Posted results lock a class whatever the gate says.** A class is completed
once the gate has finished it or its results are posted, and either one closes
it to exhibitors for good -- a change then is not a change of plan but a change
to a class that has been judged, and only the show office may make one. An
entry that already has a placing or a score on a judge's card cannot be
scratched by the exhibitor either, even at a show that skipped Start: deleting
the entry would delete the score with it.

**Two of the cut-offs are the show office's to answer, for every show**
(migration 159), on setup Step 1 and before the show can be published:

* **The last day to sign up online** (`shows.entry_deadline`, inclusive), any day
  up to the show's last. **The show starting does not close it** (the owner's
  call, 2026-12-14): a walk-up with an account signs up at a running show like
  anybody else, which is what lets its office see their details
  (`exhibitor_reach.py`). It closes after its day, or once the show is marked
  Completed. After it, somebody not yet signed up asks the office, which moves
  the day or types them in as somebody new. It closes *new* sign-ups only:
  somebody already signed up keeps their registration to amend until the show
  starts, and while it runs for as long as sign-up is open
  (`registration_open`). Unanswered, sign-up stays open until the show starts.
* **How late classes may be entered and scratched** (`shows.self_entry_closes`):
  until each class starts (`class_start`, the rules above, while the show runs
  too), through a day the office names (`on_date` with
  `shows.self_entry_closes_on`, inclusive, migration 206 -- the rules above
  apply until then, a running show included) or never (`office_only`,
  migration 185: exhibitors still sign up online, but the office makes every
  class entry and scratch). Unanswered reads as `class_start`, which is what
  every show did before the question was asked. `show_start` (until the status
  turns ACTIVE) was the second answer until migration 206 turned it into a
  date; it is no longer offered but is still read.

**A show its office can't work takes nobody new**, whatever those two answers say
(`show_companies.signup_paused`; the owner, 2026-12-30 and 31): no sign-up, no class
entry and no futurity entry at one locked because its organization's Pro ended, or
frozen by an unpaid Pro+ renewal, until that is put right. An entry there would be a
bill with no office behind it. Cancelling, scratching and withdrawing go on as before.
The reason given is not a day gone by, and says nothing of the organization's plan.

"The show starts" is the status turning ACTIVE, the same moment the self-cancel
window reads it as (`cancellations.SELF_CANCEL_STATUSES`) -- not the calendar,
because the office opens the show on the morning it runs.

Pure functions against plain attributes, like the merge module's decisions, so
the rules are pinned by tests without a database.
"""
from __future__ import annotations

from datetime import date
from typing import Optional
from class_numbers import class_label

# The show statuses in which an exhibitor may enter and scratch their own
# classes, at a show whose classes stay open until each one starts. Signing up
# may be open in either too (`signup_open`). Stalls already booked, back numbers
# and futurity entries are PUBLISHED-only: by the time a show is running the
# stall chart is drawn and the numbers are on backs.
SELF_ENTRY_STATUSES = frozenset({"PUBLISHED", "ACTIVE"})

# The answers to "how late may exhibitors enter and scratch their own classes"
# (`shows.self_entry_closes`, migrations 159 and 185). Mirrors the column's CHECK.
CLASS_START = "class_start"
SHOW_START = "show_start"  # no longer offered (migration 206); still read
OFFICE_ONLY = "office_only"
ON_DATE = "on_date"
SELF_ENTRY_CLOSES = (CLASS_START, SHOW_START, OFFICE_ONLY, ON_DATE)


def self_entry_statuses(closes: Optional[str]) -> frozenset:
    """The statuses in which this show's class doors are open.

    None at all for `office_only`. Unanswered is `class_start`: what every show
    did before the question.
    """
    if closes == OFFICE_ONLY:
        return frozenset()
    return frozenset({"PUBLISHED"}) if closes == SHOW_START else SELF_ENTRY_STATUSES


def class_entry_open(
    status: Optional[str],
    closes: Optional[str],
    closes_on: Optional[date] = None,
    as_of: Optional[date] = None,
) -> bool:
    """Whether an exhibitor may enter or scratch their own classes at all now.

    The per-class rules below still apply on top: this is the show's door, they
    are each class's. An `on_date` show is open **through** its day, inclusive,
    like the sign-up deadline, measured in the server's calendar; one with no
    day stored reads as `class_start`.
    """
    if status not in self_entry_statuses(closes):
        return False
    if closes == ON_DATE and closes_on is not None:
        return (as_of or date.today()) <= closes_on
    return True


def signup_open(
    status: Optional[str], entry_deadline: Optional[date], as_of: Optional[date] = None
) -> bool:
    """Whether somebody not yet signed up may still sign up online.

    **Inclusive of the deadline day** -- "entries close the 15th" takes an entry
    on the 15th, the same reading the self-cancel cut-off gives its deadline.
    Measured against today, like that cut-off, in the server's calendar.

    A running show takes sign-ups through the day its office named. One that
    never named a day takes none once it starts.
    """
    if status not in SELF_ENTRY_STATUSES:
        return False
    if entry_deadline is None:
        return status == "PUBLISHED"
    return (as_of or date.today()) <= entry_deadline


def registration_open(
    status: Optional[str], entry_deadline: Optional[date], as_of: Optional[date] = None
) -> bool:
    """Whether an exhibitor may change their details, memberships and horses for
    this show: until it starts, and while it runs for as long as somebody may
    still sign up, so that a horse forgotten at sign-up can still be added.

    Not their stalls, shavings and camping once they are signed up at a running
    show (`bookings_closed_refusal`).
    """
    return status == "PUBLISHED" or signup_open(status, entry_deadline, as_of)


def registration_window(show, as_of: Optional[date] = None, *, paused: bool = False) -> dict:
    """What the screens print about the two cut-offs, and whether each is open.

    `signup_open`, `signup_paused`, `registration_open` and `class_entry_open` are
    the only fields that decide anything; the rest is so a screen can say when and
    why without recomputing the rule and drifting from it.

    `paused` is a locked or frozen show's (`show_companies.signup_paused`): it shuts sign-up
    and entering a class, and leaves `class_entry_open` for scratching one.
    """
    return {
        "signup_open": not paused and signup_open(show.status, show.entry_deadline, as_of),
        "signup_paused": paused,
        "registration_open": registration_open(show.status, show.entry_deadline, as_of),
        "signup_deadline": show.entry_deadline,
        "class_entry_open": class_entry_open(
            show.status, show.self_entry_closes, show.self_entry_closes_on, as_of
        ),
        "class_entry_closes": show.self_entry_closes or CLASS_START,
        # The day an `on_date` show's class doors close after; null otherwise.
        "class_entry_closes_on": (
            show.self_entry_closes_on if show.self_entry_closes == ON_DATE else None
        ),
        "answered": registration_answered(
            show.entry_deadline, show.self_entry_closes, show.self_entry_closes_on
        ),
    }


def registration_answered(
    entry_deadline: Optional[date], closes: Optional[str], closes_on: Optional[date]
) -> bool:
    """Both questions answered -- an `on_date` answer only with its day."""
    if not (entry_deadline and closes):
        return False
    return closes != ON_DATE or closes_on is not None


def bookings_closed_refusal() -> dict:
    """The 409 for somebody already signed up changing what they booked at a
    running show. The first sign-up books what it likes; after that the stall
    chart is drawn and the nights may be slept in, so a change is the office's."""
    return {
        "code": "BOOKINGS_CLOSED",
        "message": (
            "You're signed up. The show is under way, so the show office changes "
            "stalls, shavings and camping now."
        ),
    }


def registration_closed_refusal() -> dict:
    """The 403 for changing a registration at a running show whose sign-up has
    closed (`registration_open`)."""
    return {
        "code": "REGISTRATION_CLOSED",
        "message": (
            "The show is under way and online sign-up has closed, so the show "
            "office changes registrations now."
        ),
    }


def signup_closed_refusal(show) -> dict:
    """The 403 for a new sign-up after the deadline."""
    # "After", because the deadline day itself was still open.
    closed = (
        f"Online sign-up for this show closed after {show.entry_deadline:%B} "
        f"{show.entry_deadline.day}."
        if show.entry_deadline is not None
        else "Online sign-up for this show has closed."
    )
    return {
        "code": "SIGNUP_CLOSED",
        "message": f"{closed} Message the show office to ask whether they're still taking entries.",
    }


def signup_paused_refusal() -> dict:
    """The 403 for a new sign-up, class entry or futurity entry at a locked or frozen show."""
    return {
        "code": "SIGNUP_PAUSED",
        "message": (
            "This show isn't taking sign-ups or new entries right now. Message the "
            "show office to ask when it will."
        ),
    }


def futurity_entry_open(closes: Optional[str]) -> bool:
    """Whether an exhibitor may file or withdraw their own futurity entries.

    The futurity step is PUBLISHED-only whatever the answer (the loader sees to
    that). At a show whose office makes every class change (`office_only`) it is
    shut too: the office enters the futurity classes and files the futurity
    entry with them, in one press, so the exhibitor's step would only be a
    second place to change what the office set up -- and the futurity entry is
    what prices those classes.
    """
    return closes != OFFICE_ONLY


def futurity_entry_closed_refusal() -> dict:
    """The 403 for a futurity entry or withdrawal at an office-only show."""
    return {
        "code": "CLASS_ENTRY_CLOSED",
        "message": (
            "At this show the show office makes every class entry and scratch, "
            "futurity entries included. Send them a message to enter or withdraw "
            "a horse."
        ),
    }


def class_entry_closed_refusal(
    closes: Optional[str] = None, closes_on: Optional[date] = None
) -> dict:
    """The 403 for a class entry or scratch once this show's class doors shut."""
    if closes == ON_DATE and closes_on is not None:
        # "After", because the day itself was still open.
        return {
            "code": "CLASS_ENTRY_CLOSED",
            "message": (
                f"Online class changes for this show closed after {closes_on:%B} "
                f"{closes_on.day}. Ask the show office to enter or scratch a class."
            ),
        }
    if closes == OFFICE_ONLY:
        return {
            "code": "CLASS_ENTRY_CLOSED",
            "message": (
                "At this show the show office makes every class entry and scratch. "
                "Send them a message to enter or scratch a class."
            ),
        }
    return {
        "code": "CLASS_ENTRY_CLOSED",
        "message": (
            "The show is under way, and from its first day the show office makes "
            "every class change. Ask at the office to enter or scratch a class."
        ),
    }


def class_completed(cls) -> bool:
    """The gate has finished this class, or its results are posted."""
    return cls.gate_status == "done" or cls.results_published_at is not None


def class_under_way(cls) -> bool:
    """In the ring now: started at the gate and not yet finished."""
    return cls.gate_status == "in_progress" and not class_completed(cls)


def _label(cls) -> str:
    return class_label(cls)


def entry_refusal(cls) -> Optional[dict]:
    """Why an exhibitor may not enter this class themselves, or None."""
    if class_completed(cls):
        return {
            "code": "CLASS_COMPLETED",
            "message": f"{_label(cls)} has already been run.",
        }
    if class_under_way(cls):
        return {
            "code": "CLASS_UNDER_WAY",
            "message": (
                f"{_label(cls)} is already under way. Ask at the in-gate or the "
                "show office about a late entry."
            ),
        }
    return None


def scratch_refusal(cls, has_result: bool) -> Optional[dict]:
    """Why an exhibitor may not scratch themselves from this class, or None.

    Closed from Start on, like entering, and for good once it is finished or
    posted.
    """
    if class_completed(cls):
        return {
            "code": "CLASS_COMPLETED",
            "message": (
                f"{_label(cls)} is finished, so only the show office can take "
                "you out of it now."
            ),
        }
    if class_under_way(cls):
        return {
            "code": "CLASS_UNDER_WAY",
            "message": (
                f"{_label(cls)} has started, so only the show office can take "
                "you out of it now. Ask at the in-gate or the show office."
            ),
        }
    if has_result:
        return {
            "code": "RESULT_RECORDED",
            "message": (
                f"A result is already recorded for this entry in {_label(cls)}, "
                "so only the show office can take you out of it now."
            ),
        }
    return None


def futurities_without_entry(covering_futurities, show_entry_id, horse_id) -> list:
    """The futurities judging a class that this horse has no futurity entry in.

    A futurity class carries no price of its own -- the horse's futurity entry
    (its category, office fee and any membership) prices it -- so a class entry
    with no futurity entry behind it is billed nothing. Before the show the
    exhibitor files the futurity entry on the futurity step; once it is running
    that step is closed and a futurity entry is the office's to take, so a live
    show's class door refuses a futurity class the horse has no futurity entry
    in rather than creating an entry the desk would have to chase. Satisfied by
    a futurity entry in any one of the covering futurities, the way a side pot
    is.

    Not a nomination: that is the futurity's own eligibility process, run
    outside any show, and GaitDesk never takes or checks one.
    """
    if not covering_futurities:
        return []
    for futurity in covering_futurities:
        for enrollment in futurity.entries:
            if enrollment.show_entry_id == show_entry_id and enrollment.horse_id == horse_id:
                return []
    return list(covering_futurities)
