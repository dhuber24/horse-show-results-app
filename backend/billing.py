"""What an exhibitor owes a show, in one place.

Three screens quote the same money — the class-registration screen, the
sign-up screen, and the My Shows bill — and they must not disagree. Everything
that turns entries and reservations into cents lives here so there is one
answer rather than three implementations of it.

Nothing here collects payment. The app quotes the bill the show office will
collect at the gate; `entry_fee_cents` and the `show_fees` amounts are the
secretary's numbers, reported back.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Callable, Iterable, Optional

from cancellations import is_on_roster
from whose import associations_on

# Which `show_fees` rows an exhibitor may reserve a quantity of at sign-up.
# Keyed on unit rather than a list of codes so a show that adds its own
# per-stall or per-night fee is offered without a code change here.
#
# `per_show` is the odd one and is not the same as `flat`: a flat fee is charged
# once however many you have, while per_show is charged once *per thing
# reserved*, however long the show runs. An electrical hook-up sold as "$60 for
# the weekend" is per_show — two of them cost $120, and a three-day show still
# costs $60 each. Pricing that as per_night silently doubles it on a two-day
# show, which is why the unit exists (migration 106).
#
# per_night, per_day and per_show are the three ways a venue prices the *same*
# camping spot, which is why the setup step offers them as a choice on one line
# rather than as three fee rows (migrations 108, 111). A day is not a night: a
# Friday-to-Sunday show is three days and two nights, so a per-day rate charged
# against a count of nights under-bills every camper by a day.
RESERVABLE_FEE_UNITS = ("per_stall", "per_bag", "per_night", "per_day", "per_show")

# Which of those may additionally carry an early rate.
#
# Bags are the one exception. Every other reservable line — a stall, a
# camping spot — has a real reserve-early convention on a paper show bill:
# book by a date, pay less. A bag count has no such convention; a secretary
# who set one on shavings was filling in a control that happened to be there,
# not answering a question exhibitors actually get asked. Excluded here
# rather than only in the fee editors, so a fee created any other way (the
# seed templates, a direct API call) cannot end up with one either.
EARLY_RATE_FEE_UNITS = tuple(u for u in RESERVABLE_FEE_UNITS if u != "per_bag")

# Which `show_fees` rows the show charges automatically, from what the exhibitor
# entered rather than from anything they booked (migration 112).
#
# `shows.office_charge_cents` was the only such charge the app had, and there was
# exactly one of it. A show bill routinely carries several — an office fee per
# back number, a drug fee per horse, a judge fee per judge per horse - and the
# `per_horse` / `per_judge` rows the fee editors have accepted since migration
# 060 printed on the price list and reached nobody's account. The office charge
# itself became one of these rows in migration 132, which is what `per_exhibitor`
# was added here for in the first place.
#
# `flat` is deliberately not here. A flat fee is charged once however many you
# have, and its *occurrence* is not derivable: a stall cleanout penalty applies
# to whoever left a mess, which no query answers. `per_exhibitor` is derived
# from having entries, which is the test the office charge always made.
#
# `per_class_per_horse` and `percent_of_entry` are not here, and bill nobody.
# `per_entry` was kept out too, for years, on the grounds that
# `classes.entry_fee_cents` is what charges per entry and a `per_entry` class fee
# on top of it would double every class. That held while nobody priced a class
# from the fees step. A show manager setting a show up does exactly that -- "$5
# per class", ticked against the classes it applies to -- and a unit that offered
# a class list and then billed nobody put $0 on the desk. So `per_entry` bills:
# once per class entered, in its ticked classes, *on top of* whatever the class
# row itself carries. A catalogue that restates its class prices as `per_entry`
# rows now charges them twice and has to drop the rows.
AUTOMATIC_FEE_UNITS = (
    "per_exhibitor",
    "per_horse",
    "per_judge_per_horse",
    "per_judge_per_exhibitor",
    # APHA SC-125.B, and every breed body's version of it: a fee "per entry per
    # show (Judge)" that show management collects and forwards. Neither of the
    # units above bills it -- an exhibitor with one horse in six classes owes six
    # of these, and `per_judge_per_horse` charges them one (migration 125).
    "per_judge_per_entry",
    # The show's own fee per class entered. Two horses in one class are two
    # entries and two of these, which is why there is no separate "per class,
    # per horse" charge.
    "per_entry",
)

# The units a fee is quoted "per class" in, and so the ones that may name which
# classes -- every class unless somebody narrows it. `per_entry` and
# `per_judge_per_entry` bill, and their list narrows the charge;
# `per_class_per_horse` is no longer offered and stays only so rows priced with
# it still read, as price-list text that bills nobody.
PER_CLASS_FEE_UNITS = (
    "per_entry",
    "per_judge_per_entry",
    "per_class_per_horse",
)

# The All Day fee (migration 186): a cap on class entry fees, not a charge on
# top of them. The show office works it out by hand -- add up what the exhibitor
# owes per class, and if that comes to more than the All Day fee, charge the All
# Day fee instead -- so whichever is lower is derivable from the entries, and
# `all_day_lines` derives it. It used to be `flat` (billed nobody) on the
# reading that the exhibitor elects it; read the way offices price it, nothing
# is elected.
#
# The unit says what one cap covers: one horse or one exhibitor, on each show
# day (classes grouped by `class_date`) or across the whole show. The fee's
# class list (migration 137) says which classes -- a show runs one cap for its
# breed classes and another for its All-Breed ones, and unlike every automatic
# charge a cap may cover club-sanctioned classes, because an All-Breed All Day
# fee is exactly that.
ALL_DAY_FEE_UNITS = (
    "all_day_per_horse",
    "all_day_per_exhibitor",
    "all_show_per_horse",
    "all_show_per_exhibitor",
)


# The automatic units charged once for each class entry, and so the only ones
# whose money can be put against a class line on the bill -- a per-horse or
# per-exhibitor charge belongs to no class in particular. See
# `charge_cents_per_entry` and `build_bill`.
PER_ENTRY_CHARGE_UNITS = ("per_entry", "per_judge_per_entry")


def charge_cents_per_entry(unit: str, amount_cents: int, judge_count: int) -> int:
    """What one counted class entry owes of a per-entry charge."""
    if unit == "per_judge_per_entry":
        return amount_cents * judge_count
    if unit == "per_entry":
        return amount_cents
    return 0


def has_early_rate(fee) -> bool:
    """Whether this fee actually offers an early rate.

    The discounted amount and the deadline are a pair. One without the other is
    a half-finished edit in the fee editor, not a price — treating it as one
    would either give the discount away forever or never.

    Read here as well as guarded on the way in (same reasoning as
    `reservations.required_quantity`): a value stored on a bag fee before
    `EARLY_RATE_FEE_UNITS` existed must not go on quoting a discount from a
    control no screen offers any more.
    """
    if fee.unit not in EARLY_RATE_FEE_UNITS:
        return False
    return fee.early_amount_cents is not None and fee.early_deadline is not None


def early_rate_is_open(fee, on: Optional[date] = None) -> bool:
    """Whether a booking made on `on` (default today) still gets the early rate.

    This is the *quoting* question — what an exhibitor would pay if they
    reserved right now. What an existing booking pays is settled by
    `fee_rate_cents` against the date it was booked.
    """
    return has_early_rate(fee) and (on or date.today()) <= fee.early_deadline


def fee_rate_cents(fee, booked_on: Optional[date] = None) -> int:
    """Price of one unit of this fee for a booking dated `booked_on`.

    `booked_on` is `show_entry_reservations.reserved_at` — the day the
    exhibitor actually reserved — and defaults to today only when quoting a
    booking that doesn't exist yet. Never pass today's date for a booking that
    already exists: the point of an early rate is that it does not change out
    from under someone once the deadline passes.
    """
    return fee.early_amount_cents if early_rate_is_open(fee, booked_on) else fee.amount_cents


# Which units a club's sanction fee may be charged in (migration 133).
#
# The same vocabulary the show's own automatic charges use, minus the one that
# does not belong to a club: `per_judge_per_entry` is the breed body's own
# per-entry assessment (APHA SC-125.B and its kin), which lives in the show's
# own fee catalog, and a club billing per class entered is what `per_entry`
# already is here.
#
# `per_entry` is first because it is the original behaviour and the default:
# every club priced before migration 133 charges per class it approves, and
# nothing about that show's money moves.
CLUB_SANCTION_UNITS = (
    "per_entry",
    "per_exhibitor",
    "per_horse",
    "per_judge_per_horse",
    "per_judge_per_exhibitor",
)


# How a class's own price is charged (`classes.entry_fee_unit`, migration 259): the
# units a club's fee has, and one a club's has not, the price of an entry for each judge.
#
# The first two are what one entry pays, and are on its class line (`class_fee_cents`).
# The others belong to no single class: "$50 per horse" on forty classes is $50 for the
# horse, not $50 for each class it goes in, so they are charged once over the classes
# priced together (`class_price_lines`), as a club's are over the classes it approves.
CLASS_PRICE_UNITS = (*CLUB_SANCTION_UNITS, "per_judge_per_entry")


def sanction_fee_unit(row) -> str:
    """How this club's fee is charged, defaulting to the pre-133 behaviour.

    `getattr` rather than a plain read, for the reason `membership_fee_cents`
    uses one: every test stub and every caller written before the column
    existed hands over a row without it, and a club that predates the unit must
    go on billing per class rather than raising.
    """
    return getattr(row, "fee_unit", None) or "per_entry"


def carded_judge_count(show, association_id=None, code=None) -> tuple[int, Optional[str]]:
    """How many judges a per-judge fee for one association multiplies by.

    Returns (count, code): the judges on this show's panel carded with that
    association (`judge_associations`), and the association's code when the
    count was narrowed to them -- or the whole panel and None when it was not.

    "Per judge" on a club's fee means that club's judges. The MNSPHC show runs
    four APHA judges, two of them also carded WSCA, and a WSCA fee priced per
    judge was multiplying by all four. The carding on the judge registry is the
    only record of who judges for whom, so that is what is counted.

    **A panel with nobody carded for the association counts whole.** A regional
    club like MNSPHC cards no judges at all -- its All Breed classes are judged
    by whoever is on the panel -- and a registry where nobody has recorded
    carding yet is the same shape. Counting zero there would silently drop a
    fee from every bill; counting the panel is what every bill did before this.
    The code on the line is what tells the two cases apart on a printed bill.
    """
    judges, judges_code = _carded_judges(show, association_id, code)
    return len(judges), judges_code


def _carded_judges(show, association_id=None, code=None) -> tuple[frozenset[int], Optional[str]]:
    """`carded_judge_count`, saying which judges: their places on the panel."""
    panel = list(getattr(show, "judges", None) or [])
    whole = frozenset(range(len(panel)))
    if association_id is None and not code:
        return whole, None
    carded = frozenset(
        place
        for place, assignment in enumerate(panel)
        if any(
            (association_id is not None and getattr(association, "id", None) == association_id)
            or (bool(code) and getattr(association, "code", None) == code)
            for association in (getattr(getattr(assignment, "judge", None), "associations", None) or [])
        )
    )
    return (carded, code) if carded else (whole, None)


def judges_counted(show, classes: Iterable) -> tuple[int, Optional[str]]:
    """The judge count the show's own automatic charges multiply by for these classes,
    and whose judges they are where they are one association's.

    A class is judged by the judges carded with the association whose class it is
    (`whose.py`): a WSCA-only judge added to an APHA panel for the All Breed classes
    does not judge an APHA entry. An open class is nobody's in particular, so its
    judges are the whole panel, and so are those of a class whose association the show
    no longer runs under.

    A horse shown in one of APHA's classes and one of AQHA's is judged by both, each
    judge counted once.
    """
    on_show = associations_on(show)
    judges = [
        _carded_judges(show, i, on_show[i]) if i in on_show else _carded_judges(show)
        for i in {getattr(cls, "division_association_id", None) for cls in classes} or {None}
    ]
    return len(frozenset().union(*(places for places, _ in judges))), judges[0][1] if len(judges) == 1 else None


def class_carries_sanction(cls, association_id) -> bool:
    """Whether this club is one of the clubs that approves this class."""
    return any(
        row.association_id == association_id
        for row in (getattr(cls, "sanctioning", None) or [])
    )


def sanction_rates(show) -> dict:
    """What each club this show carries charges per class it sanctions.

    `{association_id: fee_amount_cents}`, read off `show_sanctioning` — the
    amount the manager set in setup Step 5 and which the public show bill has
    always printed as "$2.00 per class". Clubs with no fee set are kept out, so
    a show that enrolled a club without pricing it bills nothing rather than
    zero-value lines.

    **Clubs charging `per_entry` only**, since migration 133. A club charging
    per horse or per exhibitor is not a rate any class line can carry — it is
    one charge against the exhibitor however many of that club's classes they
    entered — and it bills through `sanction_charge_lines` instead. A club
    reaching both would be charged twice, which is why the filter is here and
    not at the caller: `class_sanction_cents` is called per class, from two
    routers, and a filter it has to remember is one somebody will forget.

    "This show is NSBA sanctioned" is a `show_sanctioning` row (migration 080),
    never the breed association the show runs under.
    """
    return {
        s.association_id: s.fee_amount_cents
        for s in (show.sanctioning or [])
        if (s.fee_amount_cents or 0) > 0 and sanction_fee_unit(s) == "per_entry"
    }


def is_free_class(cls) -> bool:
    """Whether the show office made this class free to enter (migration 166).

    Free means the entry costs nothing, and this is the one place that says
    what "nothing" covers: the class's own fee (held at 0 on the row), a
    club's sanction fee on it (`class_sanction_cents`, `sanction_charge_lines`)
    and every one of the show's automatic charges (`fee_counts_class`) -- so an
    entry here counts toward no per-class, per-horse, per-exhibitor or
    per-judge charge, and somebody entered only in free classes owes nothing.
    A $0 class is not the same thing: it may be unpriced, and it still counts
    toward the office charge.

    A side pot buy-in is not a fee and is not waived; a futurity class cannot
    be made free, because the futurity prices it. `getattr` for the reason
    `sanction_fee_unit` uses one: a stub written before the column has none.
    """
    return bool(getattr(cls, "is_free", False))


def class_sanction_cents(cls, rates: dict) -> int:
    """The club sanction fees one entry in this class owes.

    Summed over the clubs that actually sanction *this class*
    (`class_sanctioning`, migration 113) rather than applied to every class at a
    sanctioned show — an NSBA show runs plenty of classes NSBA has nothing to do
    with, and the exhibitor entering one of those owes nothing on it. A
    dual-sanctioned class legitimately carries both clubs' fees. A free class
    (`is_free_class`) owes neither.

    `rates` comes from `sanction_rates(show)` and is passed in rather than
    re-derived per class: the caller is already looping entries, and re-reading
    `show.sanctioning` inside the loop is how a bill ends up quoting a different
    number than the screen it was opened from.
    """
    if is_free_class(cls):
        return 0
    total = 0
    for row in (getattr(cls, "sanctioning", None) or []):
        total += rates.get(row.association_id, 0)
    return total


def class_fee_unit(cls) -> str:
    """How this class's price is charged: `CLASS_PRICE_UNITS`, per entry unless the
    show said otherwise."""
    return getattr(cls, "entry_fee_unit", None) or "per_entry"


def _priced_for(cls) -> frozenset:
    """Whose class this is, for its price: its association's, or that of the clubs that
    approve an open one. Empty for a class that is nobody's in particular."""
    association_id = getattr(cls, "division_association_id", None)
    if association_id is not None:
        return frozenset([association_id])
    return frozenset(row.association_id for row in getattr(cls, "sanctioning", None) or [])


def class_price_judges(show, cls) -> tuple[int, Optional[str]]:
    """The judges a class's own price multiplies by, and whose they are where they are
    one association's.

    Those who judge it (`judges_counted`): its association's, or the whole panel for an
    open class. An open class that a club approves is judged by that club's judges, as
    the club's own fee on it counts them (`carded_judge_count`).
    """
    approving = _priced_for(cls) if getattr(cls, "division_association_id", None) is None else ()
    if not approving:
        return judges_counted(show, [cls])
    on_show = associations_on(show)
    judges = [_carded_judges(show, club, on_show.get(club)) for club in approving]
    return len(frozenset().union(*(places for places, _ in judges))), judges[0][1] if len(judges) == 1 else None


def class_fee_cents(show, cls) -> int:
    """What one entry in this class pays for the class itself.

    Nothing where the class is free (`is_free_class`), and nothing where its price is
    charged once over several classes: that money is on a line of its own, and an entry
    adds to it only where it is the exhibitor's first, or the horse's
    (`class_price_lines`).
    """
    if is_free_class(cls):
        return 0
    unit = class_fee_unit(cls)
    if unit == "per_entry":
        return cls.entry_fee_cents
    if unit == "per_judge_per_entry":
        return cls.entry_fee_cents * class_price_judges(show, cls)[0]
    return 0


def is_priced_once(cls) -> bool:
    """Whether this class's price is charged over the classes priced with it, not for
    each entry."""
    return (
        class_fee_unit(cls) not in PER_ENTRY_CHARGE_UNITS
        and (cls.entry_fee_cents or 0) > 0
        and not is_free_class(cls)
    )


def class_price_lines(show, entries: Iterable) -> tuple[list[dict], int]:
    """The class prices one exhibitor pays once, however many of the classes they enter.

    Returns (lines, total_cents): a line for each association's classes at one price and
    one unit that this exhibitor entered. "$50.00 per horse" on APHA's classes and on
    AQHA's is two prices, since nothing is shared between associations (`whose.py`), and
    a horse shown in both owes both.

    An All Day fee does not cover these classes. It replaces what a day of entries adds
    up to, and these have one price for all of them already.
    """
    priced: dict = {}
    for entry in entries:
        cls = entry.class_
        if cls is not None and is_priced_once(cls):
            priced.setdefault((_priced_for(cls), class_fee_unit(cls), cls.entry_fee_cents), []).append(entry)

    on_show = associations_on(show) if priced else {}
    lines: list[dict] = []
    total = 0
    for (whose, unit, amount), group in priced.items():
        horse_count = len({entry.horse_id for entry in group if entry.horse_id})
        judge_count, judge_code = class_price_judges(show, group[0].class_)
        quantity = charge_multiplier(unit, horse_count, judge_count, len(group))
        if quantity <= 0:
            continue
        lines.append(
            {
                # Whose classes these are, "APHA" or "MNSPHC, WSCA", and None for open ones.
                "whose": ", ".join(sorted(on_show[i] for i in whose if i in on_show)) or None,
                "unit": unit,
                "amount_cents": amount,
                "horse_count": horse_count,
                "judge_count": judge_count,
                "judge_association_code": judge_code,
                "class_count": len(group),
                # Which class lines this is the price of.
                "entry_ids": [entry.id for entry in group],
                "quantity": quantity,
                "line_total_cents": amount * quantity,
            }
        )
        total += amount * quantity
    return lines, total


def sanction_charge_lines(
    show,
    entries: Iterable,
) -> tuple[list[dict], int]:
    """The club sanction fees that are charged per exhibitor, not per class.

    Returns (lines, total_cents), one line per club whose `fee_unit` is
    something other than `per_entry` (migration 133). `per_entry` money is not
    here: it rides on the class lines through `class_sanction_cents`, which is
    where an exhibitor looks for it, and putting a club in both lists would
    charge it twice.

    **Every count is taken over that club's own approved classes and nothing
    else.** A club sanctions a list of classes, not a schedule
    (`class_sanctioning`, migration 113), so an "all-day fee per horse" is per
    horse the exhibitor brought *to that club's classes* — counting the horse
    they trailered in for one APHA halter class would charge for a relationship
    that horse does not have. This is the rule migration 131 settled for the
    breed body's own charges, read from the other side: `charge_lines` counts
    everything a club has *not* taken on, and this counts what one club has.

    `charge_multiplier` is shared with those charges rather than reimplemented,
    so "per judge, per horse" cannot come to mean one thing on a show fee and
    another on a club's. It returns 0 for `per_entry`, which is the second
    guard on the double-charge above.

    A per-judge club fee multiplies by **that club's judges** -- the panel
    judges carded with it -- not by the whole panel. See `carded_judge_count`.

    An entry in a free class (`is_free_class`) is in nobody's count: the show
    office made it free, and a club's per-horse fee reaching it would bill the
    one entry the office said costs nothing.
    """
    entry_list = [e for e in entries if e.class_ is not None and not is_free_class(e.class_)]

    lines: list[dict] = []
    total = 0
    for row in (show.sanctioning or []):
        unit = sanction_fee_unit(row)
        amount = row.fee_amount_cents or 0
        if unit == "per_entry" or amount <= 0:
            continue
        club_entries = [
            e for e in entry_list if class_carries_sanction(e.class_, row.association_id)
        ]
        horse_count = len({e.horse_id for e in club_entries if e.horse_id})
        association = getattr(row, "association", None)
        judge_count, judge_code = carded_judge_count(
            show,
            association_id=row.association_id,
            code=association.code if association is not None else None,
        )
        quantity = charge_multiplier(
            unit,
            horse_count,
            judge_count,
            len(club_entries),
            has_relevant_entries=bool(club_entries),
        )
        if quantity <= 0:
            continue
        line_total = amount * quantity
        lines.append(
            {
                "association_id": row.association_id,
                # Same tolerance `sanction_rates` has always had: a row whose
                # association went missing is a half-finished registry edit,
                # and it must not take a bill down with it.
                "code": association.code if association is not None else "",
                "name": association.name if association is not None else "",
                "unit": unit,
                "amount_cents": amount,
                # Both counts travel with the line for the reason they do on a
                # `charge_lines` row: "$45.00 x 4 judges x 1 horse" is checkable
                # against a paper show bill in a way "$180.00" is not.
                "horse_count": horse_count,
                "judge_count": judge_count,
                # Set when the count is that club's carded judges rather than
                # the whole panel, so the bill can say "2 WSCA judges".
                "judge_association_code": judge_code,
                "entry_count": len(club_entries),
                "quantity": quantity,
                "line_total_cents": line_total,
            }
        )
        total += line_total
    return lines, total


def is_club_sanctioned_class(cls) -> bool:
    """Whether this class runs under a club rather than the show's own body.

    A dual-sanctioned show's "All Breed" classes — WSCA, MNSPHC and the like —
    carry their own entry fee already (`classes.entry_fee_cents`) and are not
    reported to the breed association at all: they are a different class, not
    the same class with a second fee stacked on. `class_sanctioning`
    (migration 113) is exactly the list of classes a club has taken on, so a
    class with a row there is one; everything else — including a class with no
    catalog code, like a Grand & Reserve callback — is presumed to belong to
    the show's own breed body, the way it always has.
    """
    return bool(getattr(cls, "sanctioning", None))


def is_futurity_class(cls) -> bool:
    """Whether this class belongs to a futurity programme.

    A futurity prices its own classes by category, so the show's per-class fees
    leave them out -- the same classes the fees step leaves off the list a fee
    is ticked against. `Class.is_futurity_class` is loaded with the class.
    """
    return bool(getattr(cls, "is_futurity_class", False))


def breed_association_entry_count(entries: Iterable) -> int:
    """How many of these entries are in the breed association's own classes.

    What a breed body's own per-entry assessment (`per_judge_per_entry`, e.g.
    APHA SC-125.B) is counted against. That fee is the breed body's own levy,
    forwarded to *them* — a class run entirely under a club's rules, that the
    breed body never sees a result from, owes it nothing. Club-sanctioned
    classes already carry their own separate fee (`is_club_sanctioned_class`);
    stacking the breed body's assessment on top would be charging for a
    relationship that class does not have.

    Every other automatic charge (`per_horse`, `per_judge_per_horse`, the
    office charge) stays counted against every entry regardless of which
    classes they are in — those are the show's own charges, not a specific
    association's, and a show requires them of everybody who shows up exactly
    the way it always has.
    """
    return sum(
        1
        for entry in entries
        if entry.class_ is not None and not is_club_sanctioned_class(entry.class_)
    )


def scoped_class_ids(fee) -> Optional[set]:
    """The classes this fee is restricted to, or None for the whole schedule.

    Migration 137. **No rows means every class**, not no class: almost every fee
    at almost every show applies to the whole schedule, so the absence of rows
    has to be the ordinary case -- and reading it the other way would zero every
    bill at every show that predates the feature.

    Only automatic units have a count for this to narrow, and an All Day fee
    (migration 186) the classes it caps -- see `all_day_counts_class`. A reserved fee bills
    from a quantity somebody booked and a price-list row bills nobody. A
    per-class price-list row (`per_entry`, `per_class_per_horse`) may carry a
    class list (`PER_CLASS_FEE_UNITS`), but only for the show bill to print, so
    this re-checks the unit on read: billing must never start reading a list
    that was stored to be published.
    """
    if fee.unit not in AUTOMATIC_FEE_UNITS and fee.unit not in ALL_DAY_FEE_UNITS:
        return None
    rows = getattr(fee, "scoped_classes", None) or []
    if not rows:
        return None
    return {r.class_id for r in rows}


def charge_multiplier(
    unit: str,
    horse_count: int,
    judge_count: int,
    entry_count: int = 0,
    has_relevant_entries: bool = True,
) -> int:
    """How many of an automatic fee one exhibitor owes.

    The unit names both halves of the multiplication on purpose. "Per judge"
    alone does not say what it multiplies, and the readings differ by however
    many horses somebody brought or classes they entered — three judges at $5 is
    $15, $30 or $90 — which is the same trap `per_night` / `per_day` exist to
    close. A unit this does not recognise returns 0 rather than guessing: it is a
    price-list row, not a charge.

    `entry_count` defaults to 0 so a caller that predates `per_judge_per_entry`
    bills that unit at nothing rather than at a wrong multiple. Under-billing a
    fee nobody has created yet is recoverable; over-billing every exhibitor at
    a show is not.

    `has_relevant_entries` is what makes a *scoped* charge (see
    `charge_lines`) bill nothing to an exhibitor with none of the entries it
    counts — a `per_exhibitor` or `per_judge_per_exhibitor` fee has no count
    of its own to zero out otherwise. Defaults to True so every unscoped
    charge, which is most of them, is unaffected: `has_entries` at the
    `charge_lines` level already guarantees this is true whenever multiplying
    would matter.
    """
    if unit == "per_exhibitor":
        return 1 if has_relevant_entries else 0
    if unit == "per_horse":
        return horse_count
    if unit == "per_judge_per_exhibitor":
        return judge_count if has_relevant_entries else 0
    if unit == "per_judge_per_horse":
        return judge_count * horse_count
    if unit == "per_judge_per_entry":
        return judge_count * entry_count
    return 0


def fee_counts_class(fee, cls) -> bool:
    """Whether one of the show's automatic fees counts an entry in this class.

    The scoping `charge_lines` applies, for one class, so a screen quoting a
    class before it is entered (`per_class_charges`) and the bill charging it
    afterwards cannot disagree: never a club-sanctioned class, never a free one
    (migration 166 -- no fee of any unit counts it, so an exhibitor entered only
    in free classes owes no office or per-horse charge either), only one
    association's classes where the fee is that association's (migration 261: an
    "AQHA fee" counts no horse that is only in APHA's classes or open ones),
    only the fee's own classes where it names some (migration 137), and a
    per-class fee never a futurity class, which the futurity prices.
    """
    if cls is None or is_club_sanctioned_class(cls) or is_free_class(cls):
        return False
    whose = getattr(fee, "association_id", None)
    if whose is not None and getattr(cls, "division_association_id", None) != whose:
        return False
    scoped = scoped_class_ids(fee)
    if scoped is not None and cls.id not in scoped:
        return False
    if fee.unit in PER_ENTRY_CHARGE_UNITS and is_futurity_class(cls):
        return False
    return True


def per_class_charges(fees: Iterable, cls, judge_count: int) -> list[dict]:
    """The show's per-class fees one entry in this class would be charged.

    For quoting a class before it is entered -- the class picker used to say
    "No entry fee" over a $0 class that a "$5 per judge, per class" fee then
    billed. Same rule and same per-entry arithmetic as `build_bill`'s
    attribution to class lines, so the quote is what the bill will say.
    """
    out = []
    for fee in fees:
        if (
            fee.unit not in PER_ENTRY_CHARGE_UNITS
            or fee.amount_cents <= 0
            or not fee_counts_class(fee, cls)
        ):
            continue
        cents = charge_cents_per_entry(fee.unit, fee.amount_cents, judge_count)
        if cents > 0:
            out.append({"show_fee_id": fee.id, "label": fee.label, "cents": cents})
    return out


def charge_lines(
    fees: Iterable,
    entries: Iterable,
    judge_count: int,
    judge_association_code: Optional[str] = None,
) -> tuple[list[dict], int]:
    """Itemize the show's own automatic charges for one exhibitor.

    Returns (lines, total_cents). Nothing is charged to somebody with no
    entries — the rule the office charge always applied, and for the same
    reason: a signed-up exhibitor who has not entered a class has not incurred
    the show's per-horse costs.

    A fee priced at zero produces no line. `POST /shows/{id}/fees/seed` writes
    several fee templates at $0 for the secretary to fill in, and a column of
    $0.00 rows on every exhibitor's bill is noise that teaches people to skim
    it.

    There is no early rate here, and `_assert_early_rate_valid` refuses to store
    one on these units: an early rate is chosen by the day a line was *booked*,
    and nothing books these.

    A fee may also name **its own classes** (`show_fee_classes`, migration 137),
    in which case every count it multiplies is taken over those classes alone
    and an exhibitor who entered none of them owes nothing. No rows means the
    whole schedule, which is what almost every fee at almost every show wants.
    This narrows and never widens: the club-sanctioned exclusion above still
    applies on top, so naming a WSCA class in a breed body's assessment does not
    make the assessment reach it. It exists because "not a club-sanctioned
    class" was the only scope the app had, and a real catalogue is drawn on far
    finer lines than that -- an "APHA Youth class" rate, an "All Breed WSCA"
    rate, and two All Day fees split Open/Amateur against Youth were all billing
    every exhibitor whatever they had entered.

    Or it may be **one association's** (`show_fees.association_id`, migration 261): an
    "AQHA fee" and an "APHA fee" at a show for both each count their own classes. The
    judges of a fee per judge follow from the classes it counts (`judges_counted`).

    Every automatic charge counts only the breed association's own classes —
    a class a club like WSCA or MNSPHC sanctions outright already carries its
    own separate entry fee (`is_club_sanctioned_class`) and is not reported to
    (or paid for by) the breed body at all. Found on a real show bill: a
    hand-built `per_horse` "APHA All Day fee" whose own notes read "APHA
    classes only... All Breed (MNSPHC or WSCA) classes... are not included" —
    the secretary had worked out the scope by hand because nothing on the row
    could say it. This used to be an opt-in flag (migration 130); it is not
    one any more, because there was never a real case for the other choice —
    a show with no club sanctioning set up (most shows) has no club-sanctioned
    classes to exclude, so scoping is a no-op there and changes nothing.
    `per_judge_per_entry` (SC-125.B and its kin) always worked this way, by
    definition; every other automatic unit now works the same way, by default,
    with nothing to configure.
    """
    entry_list = list(entries)
    if not entry_list:
        return [], 0

    lines: list[dict] = []
    total = 0
    for fee in fees:
        if fee.unit not in AUTOMATIC_FEE_UNITS or fee.amount_cents <= 0:
            continue
        scoped = scoped_class_ids(fee)
        # Which entries this fee counts: `fee_counts_class`, the one statement
        # of the rule, shared with the class picker's quote. Never a
        # club-sanctioned class; only the fee's own classes where it names some
        # (migration 137 -- no rows is the whole schedule, so this narrows an
        # unscoped charge not at all); and a per-class fee never a futurity
        # class, which the futurity prices and the fees step does not offer.
        fee_entries = [e for e in entry_list if fee_counts_class(fee, e.class_)]
        fee_horses = len({e.horse_id for e in fee_entries if e.horse_id})
        fee_count = len(fee_entries)
        if fee.unit == "per_entry":
            # Counted here rather than in `charge_multiplier`, which returns 0
            # for `per_entry` on purpose: a club's per-class sanction fee bills
            # through `sanction_rates`, and that zero is what stops
            # `sanction_charge_lines` billing it a second time.
            quantity = fee_count
        else:
            quantity = charge_multiplier(
                fee.unit,
                fee_horses,
                judge_count,
                fee_count,
                has_relevant_entries=fee_count > 0,
            )
        if quantity <= 0:
            continue
        line_total = fee.amount_cents * quantity
        lines.append(
            {
                "show_fee_id": fee.id,
                "code": fee.code,
                "label": fee.label,
                "unit": fee.unit,
                "amount_cents": fee.amount_cents,
                # Both counts travel with the line so the bill can show the
                # arithmetic — "$5.00 x 3 judges x 2 horses" is checkable
                # against a paper bill in a way "$5.00 x 6" is not. They are
                # this fee's own counts, not the exhibitor's: a charge scoped
                # to the Youth classes has to print the youth entries it was
                # actually multiplied by, or the arithmetic on the bill does
                # not foot.
                "horse_count": fee_horses,
                "judge_count": judge_count,
                # The association whose carded judges `judge_count` is, or None
                # for the whole panel -- see `judges_counted`.
                "judge_association_code": judge_association_code,
                "entry_count": fee_count,
                # Whose classes the fee is for, "AQHA", or None for every class.
                "whose": getattr(fee, "association_code", None),
                # Whether this line was narrowed, so a bill can say so rather
                # than leaving somebody to wonder why the counts differ from
                # the line above.
                "is_scoped": scoped is not None,
                # Charged once per class entry, so `build_bill` puts it against
                # the class lines it was counted on (`PER_ENTRY_CHARGE_UNITS`).
                "per_class": fee.unit in PER_ENTRY_CHARGE_UNITS,
                # Which entries this line counted. Read by `build_bill` to do
                # that, and removed there -- it is not part of the bill.
                "entry_ids": [e.id for e in fee_entries],
                "quantity": quantity,
                "line_total_cents": line_total,
            }
        )
        total += line_total
    return lines, total


def _judged_alike(show, unit: str, entries: list) -> list[tuple[list, int, Optional[str]]]:
    """An exhibitor's entries with the judges one fee counts for them (`judges_counted`),
    apart where that differs between them: a fee per judge for each class, or for each
    horse, with classes of several associations or open ones. One group for everything
    else."""

    def judged(some: list) -> tuple[int, Optional[str]]:
        return judges_counted(show, [entry.class_ for entry in some])

    if unit not in ("per_judge_per_entry", "per_judge_per_horse"):
        return [(entries, *judged(entries))]
    charged: dict = {}
    for place, entry in enumerate(entries):
        # By its place, not its id: an entry being made has none yet.
        charged.setdefault(place if unit == "per_judge_per_entry" else entry.horse_id, []).append(entry)
    alike: dict = {}
    for once in charged.values():
        alike.setdefault(judged(once), []).extend(once)
    return [(group, *judges) for judges, group in alike.items()]


def show_charge_lines(show, entries: Iterable) -> tuple[list[dict], int]:
    """`charge_lines` for one exhibitor at this show, with its own fees and judges.

    A fee has more than one line where its classes are not all judged by the same
    judges, "x 3 APHA judges" and "x 2 AQHA judges", so that each still foots.
    `show` needs its `fees` and `judges` loaded, and each judge's associations.
    """
    entry_list = [entry for entry in entries if entry.class_ is not None]
    lines: list[dict] = []
    total = 0
    for fee in show.fees or []:
        counted = [entry for entry in entry_list if fee_counts_class(fee, entry.class_)]
        for group, judge_count, judge_code in _judged_alike(show, fee.unit, counted):
            fee_lines, cents = charge_lines([fee], group, judge_count, judge_code)
            lines.extend(fee_lines)
            total += cents
    return lines, total


def all_day_counts_class(fee, cls) -> bool:
    """Whether an All Day fee covers an entry in this class.

    Its own class list where it names one, every class where it does not.
    **Club-sanctioned classes are covered** -- unlike every automatic charge --
    because a show's All-Breed All Day fee caps exactly those. A free class and
    a futurity class carry no class entry fee to replace, so they are left out
    rather than counted at $0.
    """
    if cls is None or is_free_class(cls) or is_futurity_class(cls):
        return False
    scoped = scoped_class_ids(fee)
    return scoped is None or cls.id in scoped


def all_day_lines(show, entries: Iterable) -> tuple[list[dict], dict]:
    """Apply the show's All Day fees to one exhibitor's class entry fees.

    Returns (lines, covered), where `covered` maps each entry id an All Day fee
    replaced to that line. One line per horse or per exhibitor (the unit), per
    show day or for the whole show (the unit again), and only where the class
    entry fees it covers come to **more** than the All Day fee -- the office's
    own rule. Where they come to the same or less, the classes are charged one
    by one and no line is made: nothing changes, so nothing is said.

    Only what the entries pay for the classes themselves is replaced
    (`class_fee_cents`). An association's assessment, a club's sanction fee, the
    show's per-class charges, side pots and futurities are charged in full on
    top, which is what the MNSPHC bill says of its own All Day fees ("does not
    include APHA fees"), and so is a price charged once over several classes
    (`class_price_lines`).

    An entry is covered by one All Day fee at most. Fees are taken in the show's
    fee order, and an entry an earlier fee covered is not counted again by a
    later one whose class list overlaps -- two caps never stack on one class.

    A per-horse cap groups the entries with no horse together, rather than
    leaving them out: an entry without a horse is still a class somebody paid
    for.
    """
    entry_list = [e for e in entries if e.class_ is not None]
    lines: list[dict] = []
    covered: dict = {}
    for fee in show.fees or []:
        if fee.unit not in ALL_DAY_FEE_UNITS or fee.amount_cents <= 0:
            continue
        per_horse = fee.unit.endswith("_per_horse")
        per_day = fee.unit.startswith("all_day_")
        groups: dict = {}
        for entry in entry_list:
            cls = entry.class_
            if entry.id in covered or not all_day_counts_class(fee, cls):
                continue
            if class_fee_cents(show, cls) <= 0:
                continue
            key = (
                entry.horse_id if per_horse else None,
                cls.class_date if per_day else None,
            )
            groups.setdefault(key, []).append(entry)
        for (horse_id, day), group in groups.items():
            replaced = sum(class_fee_cents(show, e.class_) for e in group)
            if replaced <= fee.amount_cents:
                continue
            horse = getattr(group[0], "horse", None) if per_horse else None
            line = {
                "show_fee_id": fee.id,
                "code": fee.code,
                "label": fee.label,
                "unit": fee.unit,
                "amount_cents": fee.amount_cents,
                "horse_id": horse_id,
                "horse_name": horse.name if horse is not None else None,
                "class_date": day,
                "class_count": len(group),
                # What the covered classes would have cost one by one, so the
                # bill can say what the All Day fee saved.
                "class_fee_cents": replaced,
                "line_total_cents": fee.amount_cents,
            }
            lines.append(line)
            for entry in group:
                covered[entry.id] = line
    lines.sort(
        key=lambda l: (
            l["horse_name"] or "",
            l["class_date"] or date.min,
            l["label"] or "",
        )
    )
    return lines, covered


def futurity_charge_cents(
    futurity,
    entry,
    entered_class_count: int,
) -> tuple[int, bool]:
    """What one futurity enrollment costs, and whether it was taken late.

    A futurity does not price its classes on the class row — the rate depends
    on which category the entrant qualifies for, which `classes.entry_fee_cents`
    cannot know, so a futurity class carries zero there and the tier supplies
    the price (migration 107). The charge is therefore:

        tier rate x classes entered
            + office fee
            + late fee x classes entered
            + the club membership they bought with the entry, if any

    Lateness is decided by `entry.entered_at`, the day the enrollment was
    taken, and never by today — the same rule as `fee_rate_cents`. Pricing off
    "now" would drop a late fee on every existing enrollment the moment the
    deadline passed.

    The membership (migration 109) is charged once per enrollment and is
    independent of `is_member`: the office fee follows the card the entrant
    already holds, while this is a card they are buying at the desk. Somebody
    joining on the day legitimately pays the non-member office fee *and* the
    membership — which is what the paper form does — and the two questions are
    asked separately for exactly that reason.
    """
    tier_rate = entry.fee_tier.amount_cents if entry.fee_tier is not None else 0
    office = (
        futurity.office_fee_member_cents
        if entry.is_member
        else futurity.office_fee_nonmember_cents
    )
    is_late = (
        futurity.entry_deadline is not None
        and entry.entered_at is not None
        and entry.entered_at > futurity.entry_deadline
    )
    late = futurity.late_fee_cents * entered_class_count if is_late else 0
    membership = membership_fee_cents(entry)
    return tier_rate * entered_class_count + office + late + membership, is_late


def membership_fee_cents(entry) -> int:
    """What the club membership bought with this enrollment costs, or zero.

    `getattr` rather than a plain attribute read because every caller that
    predates migration 109 — and every test stub — hands over an enrollment
    without the relationship, and a futurity that sells no membership must
    total exactly what it did before.
    """
    option = getattr(entry, "membership_option", None)
    return option.amount_cents if option is not None else 0


def futurity_lines(futurities: Iterable, entries: Iterable) -> tuple[list[dict], int]:
    """Itemize the caller's futurity enrollments against their class entries.

    `futurities` are Futurity rows for this show with `futurity_classes`,
    `fee_tiers` and `entries` loaded; `entries` are the exhibitor's Entry rows.
    Only enrollments belonging to the exhibitor's own `show_entries` row are
    charged, which is what `show_entry_ids` filters on at the caller.

    Returns (lines, total_cents). An enrollment whose horse has not been put in
    any of the futurity's classes still owes the office fee — the club took the
    paperwork — but no per-class money.
    """
    entry_list = list(entries)
    lines: list[dict] = []
    total = 0
    for futurity in futurities:
        futurity_class_ids = {fc.class_id for fc in futurity.futurity_classes}
        for enrollment in futurity.entries:
            entered = [
                e
                for e in entry_list
                if e.horse_id is not None
                and e.horse_id == enrollment.horse_id
                and e.class_id in futurity_class_ids
            ]
            charge, is_late = futurity_charge_cents(futurity, enrollment, len(entered))
            tier = enrollment.fee_tier
            membership = getattr(enrollment, "membership_option", None)
            lines.append(
                {
                    "futurity_id": futurity.id,
                    "futurity_name": futurity.name,
                    "futurity_entry_id": enrollment.id,
                    "horse_id": enrollment.horse_id,
                    "horse_name": (
                        enrollment.horse.name
                        if getattr(enrollment, "horse", None)
                        else None
                    ),
                    "fee_tier_name": tier.name if tier is not None else None,
                    "tier_amount_cents": tier.amount_cents if tier is not None else 0,
                    "class_count": len(entered),
                    "is_member": enrollment.is_member,
                    "membership_name": (
                        membership.name if membership is not None else None
                    ),
                    "membership_fee_cents": membership_fee_cents(enrollment),
                    "office_fee_cents": (
                        futurity.office_fee_member_cents
                        if enrollment.is_member
                        else futurity.office_fee_nonmember_cents
                    ),
                    "is_late": is_late,
                    "late_fee_cents": (
                        futurity.late_fee_cents * len(entered) if is_late else 0
                    ),
                    "entered_at": enrollment.entered_at,
                    # The class entries the per-class money is for, so a bill
                    # can list the classes under the futurity that priced them.
                    "entry_ids": [e.id for e in entered],
                    "line_total_cents": charge,
                }
            )
            total += charge
    return lines, total


def side_pot_lines(side_pots: Iterable) -> tuple[list[dict], int]:
    """Itemize the buy-ins for the pots this exhibitor is in.

    `side_pots` are SidePot rows the exhibitor has a `side_pot_entries` row in —
    the caller filters them, the way it filters `futurities`.

    One buy-in per pot, however many of the pot's classes they entered, because
    membership hangs off `show_entries` rather than off a class entry -- except
    a pot paid on time, which is bought into run by run (migration 205): the
    caller passes it once per run, and it is one line with a `quantity`.
    **Every pot they are in is charged, whatever its status and whatever `paid` says.**
    Status decides whether a pot can *oblige* an entry, not whether an existing
    membership is owed; and `paid` is a flag the UI never sets (it defaults
    true), so billing only the unpaid rows would make the bill jump by a figure
    nothing on any screen explains.
    """
    lines: list[dict] = []
    total = 0
    by_pot: dict = {}
    for pot in side_pots:
        if pot.id in by_pot:
            by_pot[pot.id][1] += 1
        else:
            by_pot[pot.id] = [pot, 1]
    for pot, quantity in sorted(by_pot.values(), key=lambda pq: (pq[0].name or "").lower()):
        line_total = pot.entry_fee_cents * quantity
        lines.append(
            {
                "side_pot_id": pot.id,
                "name": pot.name if quantity == 1 else f"{pot.name} × {quantity} runs",
                "status": pot.status,
                "class_count": len(pot.pot_classes),
                "quantity": quantity,
                "line_total_cents": line_total,
            }
        )
        total += line_total
    return lines, total


def build_bill(
    show,
    entries: Iterable,
    reservations: Iterable,
    futurities: Iterable = (),
    side_pots: Iterable = (),
    adjustments: Iterable = (),
) -> dict:
    """Itemize one exhibitor's charges at one show.

    `entries` are Entry rows with `class_` and (optionally) `horse` loaded;
    `reservations` are ShowEntryReservation rows with `show_fee` loaded;
    `futurities` are Futurity rows carrying only *this* exhibitor's enrollments
    (the caller filters them — see `show_office._load_financials`).

    `futurities` defaults to empty so every existing caller keeps working and a
    show with no futurity is unchanged down to the key set.

    `side_pots` are the pots this exhibitor has bought into. They are on the
    bill because entering a class an open pot bundles *is* the buy-in
    (`side_pot_membership`): the money is no longer a decision somebody makes at
    the pot's own screen, it is a consequence of an entry, and a charge nobody
    chose has to appear on the bill they are handed. This reverses the older
    rule that kept pot money out of `build_bill` — that rule's reason was that
    folding buy-ins into a balance would make Financials disagree with My Shows,
    which is only true while the two read different things. Both read this.

    `adjustments` are the office's changes to what is owed (migration 197): a
    signed amount and a reason each, positive a charge and negative a credit --
    the cleaning fee for a stall nobody checked out, the difference when box
    stalls ran out and somebody got a tie stall. In the total like every other
    line, so a credit lowers the bill rather than reading as money paid back.
    """
    rates = sanction_rates(show)

    class_lines: list[dict] = []
    class_fee_total = 0
    class_sanction_total = 0

    entry_list = list(entries)
    # The All Day fees (migration 186), worked out before the class lines
    # because they decide what each class line charges: a class an All Day fee
    # covers charges no entry fee of its own, and the All Day fee is charged
    # once instead. `fee_cents` stays what the line *charges*, so every screen
    # that adds up class lines keeps footing; `list_fee_cents` is the class's
    # own price, for saying what was replaced.
    all_day_line_list, all_day_covered = all_day_lines(show, entry_list)
    all_day_total = sum(line["line_total_cents"] for line in all_day_line_list)
    for entry in entry_list:
        cls = entry.class_
        if cls is None:
            continue
        sanction = class_sanction_cents(cls, rates)
        list_fee = class_fee_cents(show, cls)
        # The price as the show set it, where the line above is not simply that:
        # so much for each judge, or charged once (`class_price_lines`).
        unit = class_fee_unit(cls)
        by_judges = (None, None)
        if unit == "per_judge_per_entry" and not is_free_class(cls):
            by_judges = class_price_judges(show, cls)
        all_day = all_day_covered.get(entry.id)
        fee = 0 if all_day is not None else list_fee
        class_lines.append(
            {
                "entry_id": entry.id,
                "class_id": cls.id,
                "class_number": cls.class_number,
                "class_name": cls.class_name,
                "class_date": cls.class_date,
                "horse_name": entry.horse.name if getattr(entry, "horse", None) else None,
                "fee_cents": fee,
                "list_fee_cents": list_fee,
                "price_unit": unit,
                "price_cents": 0 if is_free_class(cls) else cls.entry_fee_cents,
                "price_judge_count": by_judges[0],
                "price_judge_association_code": by_judges[1],
                "priced_once": is_priced_once(cls),
                # The All Day fee this class's entry fee went into, if any.
                "all_day_fee_id": all_day["show_fee_id"] if all_day else None,
                "all_day_label": all_day["label"] if all_day else None,
                "sanction_cents": sanction,
                # So a bill can say "Free" rather than leave a blank that reads
                # as a price nobody has set.
                "is_free": is_free_class(cls),
                # A futurity prices its classes itself (`futurity_lines`), so
                # this line's fee is 0 and the class is listed under its
                # futurity instead of among the class entry fees.
                "is_futurity": is_futurity_class(cls),
            }
        )
        class_fee_total += fee
        class_sanction_total += sanction

    # The class prices charged once over several classes (migration 259). Class money, and
    # beside `class_fee_total_cents` as the All Day fees are: those lines charge nothing.
    class_price_line_list, class_price_total = class_price_lines(show, entry_list)

    reservation_lines: list[dict] = []
    reservation_total = 0
    for reservation in reservations:
        fee = reservation.show_fee
        if fee is None or reservation.quantity <= 0:
            continue
        # Priced off the day this line was booked, not today — see
        # fee_rate_cents. `amount_cents` is what the exhibitor is charged;
        # `standard_amount_cents` is kept alongside it so the bill can show
        # what the early rate saved them.
        rate = fee_rate_cents(fee, reservation.reserved_at)
        line_total = rate * reservation.quantity
        reservation_lines.append(
            {
                "show_fee_id": fee.id,
                "code": fee.code,
                "label": fee.label,
                "unit": fee.unit,
                "quantity": reservation.quantity,
                "amount_cents": rate,
                "standard_amount_cents": fee.amount_cents,
                "is_early_rate": rate != fee.amount_cents,
                "reserved_at": reservation.reserved_at,
                "line_total_cents": line_total,
            }
        )
        reservation_total += line_total

    # The show's own automatic charges (migration 112), the office charge now
    # among them (migration 132 — it was a column on `shows` until it became an
    # ordinary `per_exhibitor` / `per_horse` fee row). `show.fees` and
    # `show.judges` are read off the Show row, the way `sanctioning` already is,
    # so every caller must eager-load both. An unloaded relationship raises
    # MissingGreenlet in an async request, which is loud; defaulting to "this
    # show has no fees" would silently under-bill an entire show, which is not.
    #
    # A per-judge charge counts the breed body's own judges, and a club's
    # per-judge fee counts that club's -- never simply the panel, which on a
    # dual-sanctioned show is both bodies' judges together.
    charge_line_list, charge_total = show_charge_lines(show, entry_list)
    # The clubs that charge per horse or per exhibitor rather than per class
    # (migration 133). Their money is club sanction money like any other, so it
    # totals into `sanction_total_cents` and every screen that reads that figure
    # keeps footing; `class_sanction_total_cents` is kept beside it so a bill
    # can print the per-class portion without summing these in the browser.
    sanction_line_list, sanction_charge_total = sanction_charge_lines(show, entry_list)
    futurity_line_list, futurity_total = futurity_lines(futurities, entry_list)
    side_pot_line_list, side_pot_total = side_pot_lines(side_pots)

    # A charge levied per class entry -- the breed body's per-judge assessment --
    # is also money against each class it counted, and the desk prints a class's
    # fee off its line. Before this the line carried only the class's own entry
    # fee, so an entry at a $0 class with a $5 per-judge, per-class assessment
    # read $0 while the same bill billed $5. Attributed here rather than in the
    # browser, so a screen quotes the split instead of re-deriving the scoping
    # (club-sanctioned exclusion, `show_fee_classes`) that decided it. Nothing is
    # added to the total: this is where `charge_total` already went.
    charges_by_entry: dict = {}
    for line in charge_line_list:
        entry_ids = line.pop("entry_ids", [])
        if not line["per_class"]:
            continue
        per_entry_cents = charge_cents_per_entry(
            line["unit"], line["amount_cents"], line["judge_count"]
        )
        for entry_id in entry_ids:
            charges_by_entry.setdefault(entry_id, []).append(
                {
                    "show_fee_id": line["show_fee_id"],
                    # Which of the fee's lines, where it has more than one.
                    "judge_count": line["judge_count"],
                    "judge_association_code": line["judge_association_code"],
                    "label": line["label"],
                    "cents": per_entry_cents,
                }
            )
    class_charge_total = 0
    for class_line in class_lines:
        charges = charges_by_entry.get(class_line["entry_id"], [])
        class_line["charges"] = charges
        class_line["charge_cents"] = sum(c["cents"] for c in charges)
        class_charge_total += class_line["charge_cents"]

    adjustment_line_list = [
        {
            "id": adjustment.id,
            "reason": adjustment.reason,
            "amount_cents": adjustment.amount_cents,
            "kind": getattr(adjustment, "kind", None),
            "recorded_by_name": getattr(adjustment, "recorded_by_name", None),
            "created_at": getattr(adjustment, "created_at", None),
        }
        for adjustment in adjustments
    ]
    adjustment_total = sum(line["amount_cents"] for line in adjustment_line_list)

    return {
        "class_lines": class_lines,
        "reservation_lines": reservation_lines,
        "adjustment_lines": adjustment_line_list,
        "charge_lines": charge_line_list,
        "sanction_lines": sanction_line_list,
        "futurity_lines": futurity_line_list,
        "side_pot_lines": side_pot_line_list,
        "all_day_lines": all_day_line_list,
        "class_price_lines": class_price_line_list,
        # What the class entry fees charged one by one -- the classes an All
        # Day fee covered are not in it; `all_day_total_cents` is what replaced
        # them.
        "class_fee_total_cents": class_fee_total,
        "all_day_total_cents": all_day_total,
        # The class prices charged once, which `class_fee_total_cents` leaves out too.
        "class_price_total_cents": class_price_total,
        "class_sanction_total_cents": class_sanction_total,
        "sanction_total_cents": class_sanction_total + sanction_charge_total,
        "reservation_total_cents": reservation_total,
        "charge_total_cents": charge_total,
        # The part of `charge_total_cents` put against class lines above, so a
        # screen can print class money and the remaining charges side by side
        # and still foot without summing lines itself.
        "class_charge_total_cents": class_charge_total,
        "futurity_total_cents": futurity_total,
        "side_pot_total_cents": side_pot_total,
        # Signed: the office's charges less its credits (migration 197).
        "adjustment_total_cents": adjustment_total,
        "total_cents": (
            class_fee_total
            + all_day_total
            + class_price_total
            + class_sanction_total
            + sanction_charge_total
            + reservation_total
            + charge_total
            + futurity_total
            + side_pot_total
            + adjustment_total
        ),
    }


# ── What was collected ─────────────────────────────────────────────────────────
#
# `build_bill` says what an exhibitor owes. Everything below turns that plus the
# recorded payments into a balance, and rolls a show's accounts into one set of
# figures for the Financials screen. It lives here for the same reason the bill
# does: the show's revenue total and the exhibitor's own bill must not be two
# implementations that disagree.


def payment_totals_cents(payments: Iterable) -> dict:
    """Split an account's payment rows into money in, money back, and the net.

    `amount_cents` is signed — a refund is a negative row (see migration 096) —
    so the net is what settles the balance while the two gross figures are what
    the office reconciles the drawer against. A day that took $600 and refunded
    $100 is not the same day as one that took $500, and the summary must be able
    to say so.
    """
    collected = sum(p.amount_cents for p in payments if p.amount_cents > 0)
    refunded = sum(-p.amount_cents for p in payments if p.amount_cents < 0)
    return {
        "collected_cents": collected,
        "refunded_cents": refunded,
        "net_paid_cents": collected - refunded,
    }


def build_account(
    show,
    entries: Iterable,
    reservations: Iterable,
    payments: Iterable,
    futurities: Iterable = (),
    side_pots: Iterable = (),
    adjustments: Iterable = (),
) -> dict:
    """One exhibitor's standing at one show: billed, paid, and the difference.

    The bill comes from `build_bill` untouched, so what Financials shows an
    exhibitor owes is character-for-character what My Shows shows them.
    """
    bill = build_bill(show, entries, reservations, futurities, side_pots, adjustments)
    totals = payment_totals_cents(payments)
    return {
        "bill": bill,
        **totals,
        "balance_cents": bill["total_cents"] - totals["net_paid_cents"],
    }


def summarize_accounts(accounts: Iterable) -> dict:
    """Roll every account at a show into one set of figures.

    Outstanding and credit are tracked separately rather than as one signed
    number. Summing balances would net one exhibitor's overpayment against
    another's arrears and report less owed than actually is — the office needs
    "$1,840 still to collect", not a figure quietly reduced by someone who paid
    twice. `net_balance_cents` is kept alongside for the books, where the netted
    figure is the right one.
    """
    totals = {
        "accounts": 0,
        "class_fee_total_cents": 0,
        "all_day_total_cents": 0,
        "class_price_total_cents": 0,
        "sanction_total_cents": 0,
        "reservation_total_cents": 0,
        "charge_total_cents": 0,
        "futurity_total_cents": 0,
        "side_pot_total_cents": 0,
        "adjustment_total_cents": 0,
        "billed_cents": 0,
        "collected_cents": 0,
        "refunded_cents": 0,
        "net_paid_cents": 0,
        "outstanding_cents": 0,
        "credit_cents": 0,
        "accounts_outstanding": 0,
        "accounts_paid_in_full": 0,
        "accounts_unpaid": 0,
    }
    # Per-fee rollup: how many stalls the show actually sold, and for how much.
    # Keyed by fee id so a show's own custom fee is included with no change here.
    fee_lines: dict = {}
    # The automatic charges are rolled up separately rather than folded into
    # `fee_lines`. Both are `show_fees` rows, but the Fees Reserved report reads
    # `fee_lines` as "what exhibitors booked at sign-up" and foots it against
    # `reservation_total_cents` — mixing in a drug fee nobody booked would leave
    # that sheet's rows disagreeing with its own total.
    charge_rollup: dict = {}

    for account in accounts:
        bill = account["bill"]
        totals["accounts"] += 1
        for key in (
            "class_fee_total_cents",
            "all_day_total_cents",
            "class_price_total_cents",
            "sanction_total_cents",
            "reservation_total_cents",
            "charge_total_cents",
            "futurity_total_cents",
            "side_pot_total_cents",
            "adjustment_total_cents",
        ):
            # .get, because an account built before futurities existed — or by
            # a caller that passes no futurities — has no such key, and a show
            # with none must roll up to zero rather than raise.
            totals[key] += bill.get(key, 0)
        totals["billed_cents"] += bill["total_cents"]
        totals["collected_cents"] += account["collected_cents"]
        totals["refunded_cents"] += account["refunded_cents"]
        totals["net_paid_cents"] += account["net_paid_cents"]

        balance = account["balance_cents"]
        if balance > 0:
            totals["outstanding_cents"] += balance
            totals["accounts_outstanding"] += 1
            if account["net_paid_cents"] == 0:
                totals["accounts_unpaid"] += 1
        elif balance < 0:
            totals["credit_cents"] += -balance
            totals["accounts_paid_in_full"] += 1
        else:
            totals["accounts_paid_in_full"] += 1

        for line in bill["reservation_lines"]:
            fee = fee_lines.setdefault(
                line["show_fee_id"],
                {
                    "show_fee_id": line["show_fee_id"],
                    "code": line["code"],
                    "label": line["label"],
                    "unit": line["unit"],
                    "quantity": 0,
                    "line_total_cents": 0,
                    "early_rate_quantity": 0,
                },
            )
            fee["quantity"] += line["quantity"]
            fee["line_total_cents"] += line["line_total_cents"]
            if line["is_early_rate"]:
                fee["early_rate_quantity"] += line["quantity"]

        # An exhibitor once for a fee, though one bill can have two lines of it.
        charged = set()
        for line in bill.get("charge_lines", []):
            charge = charge_rollup.setdefault(
                line["show_fee_id"],
                {
                    "show_fee_id": line["show_fee_id"],
                    "code": line["code"],
                    "label": line["label"],
                    "unit": line["unit"],
                    "amount_cents": line["amount_cents"],
                    "quantity": 0,
                    "line_total_cents": 0,
                    "exhibitors": 0,
                },
            )
            charge["quantity"] += line["quantity"]
            charge["line_total_cents"] += line["line_total_cents"]
            charge["exhibitors"] += line["show_fee_id"] not in charged
            charged.add(line["show_fee_id"])

    totals["net_balance_cents"] = totals["billed_cents"] - totals["net_paid_cents"]
    totals["fee_lines"] = sorted(fee_lines.values(), key=lambda f: f["label"] or "")
    totals["charge_lines"] = sorted(
        charge_rollup.values(), key=lambda f: f["label"] or ""
    )
    return totals


def side_pot_money(pot, paid_entry_count: int, payouts: Iterable) -> dict:
    """A pot's own money: what it took, what it pays back, and the show's cut.

    This is the *pool*, not a charge. The buy-ins are on each exhibitor's bill
    now that entering a bundled class is what buys them in (`side_pot_lines`),
    so `buy_ins_cents` here and the pot money inside `billed_cents` are the same
    money counted for two different purposes — do not add them together. What
    this function answers is what the pot pays out, which no bill can say: the
    pool is whatever `payback_percent` does not keep.

    It counts `paid_entry_count` where the bill charges every member, and the
    two are meant to differ. A pot row marked unpaid is money the office is
    still chasing, which the bill must go on asking for and the pool must not
    pay out.
    """
    taken = pot.entry_fee_cents * paid_entry_count
    kept = taken - (taken * pot.payback_percent) // 100
    # Added money is the show's own, paid into the pool on top of the buy-ins'
    # payback (migration 205), so it raises the pool without touching what the
    # show keeps of the buy-ins.
    added = getattr(pot, "added_money_cents", 0) or 0
    pool = taken - kept + added
    paid_out = sum(p.payout_cents for p in payouts)
    return {
        "buy_ins_cents": taken,
        "added_money_cents": added,
        "payout_pool_cents": pool,
        "paid_out_cents": paid_out,
        "retained_cents": kept,
    }


def reservable_fees(fees: Iterable) -> list:
    """The show's fee rows an exhibitor picks quantities of, in the secretary's
    configured order."""
    return [f for f in fees if f.unit in RESERVABLE_FEE_UNITS]


def offers_lodging(fees: Iterable) -> bool:
    """Whether the show sells anything to book at sign-up -- stalls, shavings,
    camping.

    False is a show whose Lodging & Boarding step was skipped or left empty, and
    registration then has no stalls step at all: finishing the horses step is
    the sign-up. Read off the fee rows rather than the setup skip, because a
    skip only counts while the step is empty -- this is that emptiness.
    """
    return any(f.unit in RESERVABLE_FEE_UNITS for f in fees)


def automatic_fees(fees: Iterable) -> list:
    """The show's fee rows that bill without anyone asking for them.

    The other half of `reservable_fees`, and what the fee editors filter on so a
    charge the show applies to everybody is never offered as something to book.
    """
    return [f for f in fees if f.unit in AUTOMATIC_FEE_UNITS]


def find_fee(fees: Iterable, fee_id) -> Optional[object]:
    for fee in fees:
        if fee.id == fee_id:
            return fee
    return None


# ── What GaitDesk charges a show company (migration 168) ──────────────────────


def billable_exhibitor_count(show_entries: Iterable) -> int:
    """The exhibitors a show is charged for: everybody on its roster.

    `cancellations.is_on_roster`: signed up, and not cancelled. A shell row the
    office made for a late entry and a cancelled registration are nobody the
    show ran.
    """
    return sum(1 for se in show_entries if is_on_roster(se))


def platform_usage(exhibitor_count: int, rate_cents: int) -> dict:
    """One show's line on a company's GaitDesk usage statement: its billable
    exhibitors at the plan's rate.

    Not on any exhibitor's bill, and never taken out of an exhibitor's payment:
    this is what GaitDesk invoices the show company, net 30
    (`gaitdesk_invoices.py`).
    """
    exhibitors = max(0, int(exhibitor_count))
    return {
        "exhibitor_count": exhibitors,
        "rate_cents": rate_cents,
        "amount_cents": exhibitors * rate_cents,
    }


# ── Paying online: the card processing fee (migration 172) ────────────────────

# Visa's ceiling on a credit card surcharge, in basis points: 3% of the amount,
# or the merchant's actual cost when that is lower. Mastercard's is higher, so
# Visa's is the one that binds.
CARD_FEE_CAP_BP = 300

# How long a show company has to pay a GaitDesk invoice.
INVOICE_NET_DAYS = 30


def card_fee_cents(amount_cents: int, percent_bp: int, fixed_cents: int, cap_bp: int = CARD_FEE_CAP_BP) -> int:
    """The processing fee a credit card payer is charged on top of
    `amount_cents`, when whoever is paid passes the fee on.

    Grossed up so the payee nets the whole amount: the processor takes its
    percentage of the fee too, so the fee is (amount x rate + fixed) / (1 -
    rate), rounded up a cent. Capped at `cap_bp` of the amount -- a surcharge
    may never exceed the card network's ceiling, so below about $2,300 at
    2.9% + 30c the cap binds and the payee absorbs the last few cents.
    """
    if amount_cents <= 0 or percent_bp < 0 or fixed_cents < 0:
        return 0
    numerator = amount_cents * percent_bp + fixed_cents * 10_000
    denominator = 10_000 - percent_bp
    if denominator <= 0:
        return 0
    grossed_up = -(-numerator // denominator)  # ceiling division, in integers
    cap = amount_cents * cap_bp // 10_000
    return max(0, min(grossed_up, cap))


# The most a show company may enter for its own card fee (migration 219). Not
# a ceiling on the fee -- the company decides it, and answers for the card
# networks' and its state's limits -- but a guard against a slip of the
# keyboard: "29" typed for 2.9% would add 29% to every credit card payment.
COMPANY_CARD_FEE_MAX_BP = 1_000  # 10%
COMPANY_CARD_FEE_MAX_FIXED_CENTS = 5_000  # $50


def company_card_fee_cents(amount_cents: int, percent_bp: int, fixed_cents: int) -> int:
    """A show company's own card fee on an exhibitor's payment (migration
    219): its percentage of `amount_cents`, rounded to the nearest cent, plus
    its dollar amount -- exactly as the company set them.

    Unlike `card_fee_cents` it is neither grossed up nor capped. The company
    is the merchant and decides what to charge, and the payer sees the fee
    before paying; what Stripe actually takes is between Stripe and the
    company.
    """
    if amount_cents <= 0:
        return 0
    percent_part = (amount_cents * max(0, percent_bp) + 5_000) // 10_000
    return percent_part + max(0, fixed_cents)


def surcharge_applies(method_type: Optional[str], card_funding: Optional[str]) -> bool:
    """Is this payment method one a fee may be added to? A **credit** card only.

    Network rules and federal law forbid surcharging a debit or prepaid card,
    and a bank payment (ACH) costs at most a few dollars, which the payee
    absorbs. A card whose funding the processor reports as unknown is treated
    as debit -- the safe reading.
    """
    return method_type == "card" and card_funding == "credit"


def payment_quote(
    amount_cents: int,
    method_type: Optional[str],
    card_funding: Optional[str],
    pass_fee: bool,
    percent_bp: int,
    fixed_cents: int,
    fee_rule: Callable[[int, int, int], int] = card_fee_cents,
) -> dict:
    """What one online payment of `amount_cents` costs the payer: the amount,
    the card fee on top (zero unless the payee passes it on and this is a
    credit card), and the total charged.

    `fee_rule` works the fee out from the amount and the rate: GaitDesk's own,
    grossed up and capped (`card_fee_cents`, the default), or a show
    company's, exactly as it set it (`company_card_fee_cents`)."""
    fee = fee_rule(amount_cents, percent_bp, fixed_cents) if pass_fee and surcharge_applies(
        method_type, card_funding
    ) else 0
    return {
        "amount_cents": amount_cents,
        "card_fee_cents": fee,
        "total_cents": amount_cents + fee,
    }


def invoice_due_on(issued_on: date, net_days: int = INVOICE_NET_DAYS) -> date:
    return issued_on + timedelta(days=net_days)


def invoice_status(invoice, today: date) -> str:
    """Where a GaitDesk invoice stands: `void`, `paid`, `processing` (a bank
    payment started and not yet settled), `overdue` (unpaid past its due date)
    or `open`."""
    if invoice.voided_at is not None:
        return "void"
    if invoice.paid_on is not None:
        return "paid"
    if invoice.payment_pending_at is not None:
        return "processing"
    if invoice.due_on < today:
        return "overdue"
    return "open"
