"""Cancelling a show registration, and who is allowed to.

An exhibitor may call off their own registration while registration is open --
the show is PUBLISHED -- **up to a cut-off the show company chooses**
(`show_companies.self_cancel_days_before`, migration 157). 0, the default, is
until the show starts; 14 is the fortnight this app used to impose on everybody.
From the cut-off on, and always once the show is running, the answer is the
show office, from the desk -- which is never on a clock.

Why the company and not the app: a club that draws its stall chart a fortnight
out needs the fortnight, and a small open show taking day-haul entries does not.
Either way nothing about the money is decided by the person leaving -- a
cancellation keeps every payment on the row as a credit for the office to
refund, and the desk sees the cancellation on the roster.

Two things live here so that the router, the desk and the screens cannot
disagree about either:

* **Who is on the roster.** `registered_at IS NOT NULL AND cancelled_at IS NULL`.
  Cancelling marks the row rather than deleting it (migration 126), so every
  reader that used to ask "is `registered_at` set?" is now asking half a
  question -- a cancelled registration would still answer yes.
* **The window.** The show's status -- the same door the rest of registration
  goes through (`_load_published_show_or_403`) -- and the company's cut-off,
  measured against *today*, unlike health paperwork, which is judged as of the
  show's last day: a cancellation is about how much notice the office is
  getting right now.
"""
from datetime import date, timedelta
from typing import Optional

from sqlalchemy import func, select
from stall_groups import leave_show


#: The show statuses in which an exhibitor cancels their own registration:
#: registration open. From ACTIVE on, the show office does it at the desk.
SELF_CANCEL_STATUSES = frozenset({"PUBLISHED"})

#: The furthest out a company may set its cut-off (the column's CHECK). Further
#: than this is a policy of taking no online cancellations at all.
MAX_SELF_CANCEL_DAYS_BEFORE = 90


def is_on_roster(show_entry) -> bool:
    """Whether this `show_entries` row is a live registration.

    A NULL `registered_at` is the shell row a secretary creates while adding a
    late entry by hand; a set `cancelled_at` is a registration that has been
    called off. Neither is somebody the show is expecting.
    """
    if show_entry is None:
        return False
    return show_entry.registered_at is not None and show_entry.cancelled_at is None


def is_cancelled(show_entry) -> bool:
    return show_entry is not None and show_entry.cancelled_at is not None


def self_cancel_deadline(start_date: Optional[date], days_before: int) -> Optional[date]:
    """The last day an exhibitor may cancel themselves, under a company cut-off.

    None when there is no cut-off (`days_before` 0: until the show starts,
    which is a status rather than a date) or no start date to count back from.
    """
    if not days_before or start_date is None:
        return None
    return start_date - timedelta(days=days_before)


def may_self_cancel(
    show_status: Optional[str],
    start_date: Optional[date] = None,
    days_before: int = 0,
    as_of: Optional[date] = None,
) -> bool:
    """Whether the exhibitor may still cancel their own registration.

    Registration has to be open, and -- where the company set a cut-off -- the
    deadline not passed. **Inclusive of the deadline day**: "at least fourteen
    days' notice" is met by cancelling exactly fourteen days out, and an
    off-by-one sends somebody to the telephone on the last day the button was
    theirs.

    Refusing is the safe direction everywhere else: a status nothing
    recognises, or a cut-off with no start date to count back from, is the
    office's -- the office can always cancel, and an exhibitor wrongly allowed
    to has already gone.
    """
    if show_status not in SELF_CANCEL_STATUSES:
        return False
    if not days_before:
        return True
    deadline = self_cancel_deadline(start_date, days_before)
    if deadline is None:
        return False
    return (as_of or date.today()) <= deadline


def cancellation_window(
    show_status: Optional[str],
    start_date: Optional[date],
    days_before: int = 0,
    as_of: Optional[date] = None,
) -> dict:
    """What the screens print beside the cancel control.

    `self_service` is the only field that decides anything; the rest is so a
    screen can say *why* without recomputing the rule and drifting from it.
    """
    today = as_of or date.today()
    return {
        "self_service": may_self_cancel(show_status, start_date, days_before, today),
        "days_until_show": (start_date - today).days if start_date else None,
        # The company's cut-off, and the day it falls on; 0 and None mean
        # until the show starts.
        "days_before": days_before,
        "deadline": self_cancel_deadline(start_date, days_before),
    }


async def self_cancel_days_before(show, db) -> int:
    """The cut-off of the company running this show (migration 157).

    0 for a show with no company -- every show created before migration 156
    until its office picks one -- which is until the show starts, what every
    show did before companies chose. One scalar query rather than a
    relationship on `Show`, so no loader has to remember to eager-load it.
    """
    company_id = getattr(show, "company_id", None)
    if company_id is None:
        return 0
    from models import ShowCompany  # local, as in `_drop_bookings`

    days = await db.scalar(
        select(ShowCompany.self_cancel_days_before).where(ShowCompany.id == company_id)
    )
    return days or 0


class CancellationBlocked(Exception):
    """Something hangs off this registration that a cancellation must not erase.

    Raised rather than returned so neither caller can forget to check it. The
    router turns it into a 409 with `code` on it; the message is written for the
    person reading the screen, staff or exhibitor.
    """

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def registration_blocker(
    *,
    paid_out: bool,
    in_settled_pot: bool,
    competed: bool,
    has_payments: bool = False,
    action: str = "cancelled",
) -> Optional[CancellationBlocked]:
    """Why this registration may not be cancelled or removed, or None if it may.

    Shared by cancelling and removing, which differ in exactly one fact: a
    cancellation keeps the row, so the payments on it survive and are no
    reason to refuse, while a removal deletes the row and would take them with
    it. So only the removal passes `has_payments`. `action` is the word the
    message uses, since an exhibitor cancelling their own registration reads
    these too.

    A settled pot is refused whether or not it paid this exhibitor anything.
    Settling is irreversible and every pot endpoint enforces it; clearing an
    entry out of one here would change the pool of a pot whose payouts are
    already written against the old one.
    """
    if paid_out:
        return CancellationBlocked(
            "SIDE_POT_SETTLED",
            "This exhibitor has been paid out of a settled side pot, so the "
            f"registration cannot be {action}. The show secretary handles it "
            "from here.",
        )
    if in_settled_pot:
        return CancellationBlocked(
            "SIDE_POT_SETTLED",
            "This exhibitor is in a side pot that has already been settled, so "
            f"the registration cannot be {action}.",
        )
    if competed:
        return CancellationBlocked(
            "RESULTS_RECORDED",
            "A placing has already been recorded against one of these entries, "
            f"so the registration cannot be {action}. Contact the show "
            "secretary.",
        )
    if has_payments:
        return CancellationBlocked(
            "PAYMENTS_RECORDED",
            "This exhibitor has payments recorded at this show, and removing "
            "the registration would delete them. Cancel it instead — that drops "
            "their classes and stalls and keeps the payments on their account "
            "to refund.",
        )
    return None


async def _drop_bookings(show_entry, show_id, db, *, removing: bool) -> None:
    """Refuse if the registration has competed; otherwise drop what it booked.

    What goes: class entries, stall/shavings/camping reservations, futurity
    enrollments and side pot buy-ins. All four are things the show would
    otherwise still be holding for somebody who is not coming, and all four are
    priced, so leaving any of them would bill somebody who is not there. Their
    seats on other riders' teams go too (migration 192) -- unpriced, since the
    rider who entered the team pays, but a team that names somebody who is not
    coming is one the desk would otherwise read as full.

    The caller decides what happens to the `show_entries` row afterwards and
    commits. `show_entry` must arrive with `reservations`, `side_pot_entries`
    (and `payments`, when `removing`) eager-loaded.
    """
    from sqlalchemy import select

    from models import (
        Class,
        Entry,
        EntryTeamMember,
        FuturityEntry,
        Result,
        SidePot,
        SidePotEntry,
        SidePotPayout,
    )

    payout = await db.execute(
        select(SidePotPayout.id).where(SidePotPayout.show_entry_id == show_entry.id).limit(1)
    )
    settled_pot = await db.execute(
        select(SidePotEntry.id)
        .join(SidePot, SidePot.id == SidePotEntry.side_pot_id)
        .where(SidePotEntry.show_entry_id == show_entry.id, SidePot.status == "settled")
        .limit(1)
    )

    entries_result = await db.execute(
        select(Entry)
        .join(Class, Entry.class_id == Class.id)
        .where(Class.show_id == show_id, Entry.exhibitor_id == show_entry.exhibitor_id)
    )
    entries = list(entries_result.scalars().all())

    # Their seats on teams somebody else entered (migration 192). The entry is
    # the other rider's and stays; the seat goes with everything else this
    # registration held. A team with a result already rode with them on it.
    seats_result = await db.execute(
        select(EntryTeamMember)
        .join(Entry, Entry.id == EntryTeamMember.entry_id)
        .join(Class, Class.id == Entry.class_id)
        .where(Class.show_id == show_id, EntryTeamMember.exhibitor_id == show_entry.exhibitor_id)
    )
    seats = list(seats_result.scalars().all())

    competed = False
    rode_in = [e.id for e in entries] + [seat.entry_id for seat in seats]
    if rode_in:
        scored = await db.execute(
            select(Result.id)
            .where(Result.entry_id.in_(rode_in))
            .limit(1)
        )
        competed = scored.scalar_one_or_none() is not None

    blocker = registration_blocker(
        paid_out=payout.scalar_one_or_none() is not None,
        in_settled_pot=settled_pot.scalar_one_or_none() is not None,
        competed=competed,
        has_payments=bool(show_entry.payments) if removing else False,
        action="removed" if removing else "cancelled",
    )
    if blocker:
        raise blocker

    # `await db.delete(...)` rather than the sync call: cascading to
    # `entry_attestations` and de-associating `results` are relationship loads,
    # and an unawaited one inside an async session is a MissingGreenlet.
    for entry in entries:
        await db.delete(entry)
    for seat in seats:
        await db.delete(seat)

    futurity_result = await db.execute(
        select(FuturityEntry).where(FuturityEntry.show_entry_id == show_entry.id)
    )
    for futurity_entry in futurity_result.scalars().all():
        await db.delete(futurity_entry)

    # Through the relationships rather than a bulk DELETE: both are
    # delete-orphan collections on the row, and clearing them is what tells the
    # identity map the objects are gone.
    show_entry.reservations.clear()
    show_entry.side_pot_entries.clear()


async def cancel_registration(show_entry, show_id, cancelled_by_user_id, reason, db):
    """Call off a registration: drop what it booked, keep the record of it.

    One implementation for both doors — the exhibitor cancelling their own
    while registration is open, and the show office cancelling from the desk
    at any time. The *permission* differs between the two and is decided by the
    callers; what a cancellation actually does must not.

    What stays: the `show_entries` row, its back number, and every
    `show_payments` row hanging off it. Deleting the row would cascade the
    payments away, and money that moved is not undone by an exhibitor changing
    their plans — what is left is a bill of nothing against whatever was paid,
    which reads as a credit on the office's own screen and is exactly the
    prompt to refund it.

    Refuses outright once a placing or a settled pot exists: at that point the
    exhibitor did not cancel, they competed, and the answer is the secretary's
    to work out rather than a button's.
    """
    await _drop_bookings(show_entry, show_id, db, removing=False)

    show_entry.cancelled_at = func.now()
    show_entry.cancelled_by_user_id = cancelled_by_user_id
    show_entry.cancellation_reason = (reason or "").strip() or None

    await db.commit()


async def remove_registration(show_entry, show_id, db):
    """Take somebody off the show entirely, however they got on it.

    The office's delete, beside the cancel. Cancelling is for a registration
    that was real and whose money has to be settled; this is for one the show
    wants gone — a duplicate, a test sign-up, somebody entered under the wrong
    person, a sign-up nobody paid for that the office would rather not carry as
    a cancelled row. It used to refuse anyone who had signed themselves up, so
    the office had no way to remove a self-registration at all.

    Everything the registration booked goes (see `_drop_bookings`) and then the
    row itself. **Refused while payments are on it**, because the row cascades
    to `show_payments` and a refund is a negative payment, never a deletion —
    the answer there is to cancel, which keeps the money on their account.
    Refused on a placing or a settled pot for the same reason a cancellation is.
    """
    await _drop_bookings(show_entry, show_id, db, removing=True)
    # Out of their stalling group too (migration 216): a membership is kept
    # through a cancellation, which can be undone, but not past a removal. A
    # group that loses its leader is led by the next member.
    await leave_show(db, show_id, show_entry.exhibitor_id)
    await db.delete(show_entry)
    await db.commit()
