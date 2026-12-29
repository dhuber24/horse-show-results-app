"""What a new show starts with, when its company has said (migration 217).

A show company sets these once on My Organizations' Show Settings tab and Show
Rules page (back numbers, the membership and papers checks, and judging), and every
show it sets up afterwards starts from them. **They are copied, never read
again**: a show's own setup changes its copy, and changing a default changes no
show that exists -- unlike the self-cancel cut-off (migration 157) and the card
fee, which are company policy read live at every show.

Both ways a show is made call `apply_to_new_show`: `POST /shows` (Step 1) and a
show bill's Create. What the bill itself says wins over a default -- the bill
is the show's own word, and the office checks the draft against it -- so on
that path a default fills only what the read never sets, or left blank.

Step 1 asks the sign-up deadline and the class-change window on the page, and
prefills both from these (`GET /users/me/show-organizations`); what the
office sends there is what the show gets. A caller that sends neither gets the
defaults here.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models import Show, ShowCompanyShowDefaults

# The `shows` columns a default is copied onto, one for one. A show bill reads
# the first group itself, so a bill's draft keeps what it read.
BILL_READS = (
    "shavings_ban_outside",
    "requires_coggins",
    "requires_health_certificate",
    "health_certificate_valid_days",
    "requires_vaccination",
    "vaccination_notes",
)
NEVER_READ_OFF_A_BILL = (
    "vaccination_valid_days",
    "requires_physical_document_check",
    "requires_membership_card_check",
    "requires_horse_age_check",
    "requires_registration_papers_check",
    "requires_class_eligibility_check",
    "stall_per_horse_required",
    "stall_inspection_required",
    "stall_inspection_fee_cents",
    "stall_groups_enabled",
    # Show Rules, Judging & Results (migration 225).
    "places_required",
    "ties_must_be_broken",
)


async def load_defaults(db: AsyncSession, company_id: Optional[UUID]) -> Optional[ShowCompanyShowDefaults]:
    """The company's row, or None: a company that never saved any (and a show
    with no company) starts from the app's own defaults."""
    if company_id is None:
        return None
    return await db.get(ShowCompanyShowDefaults, company_id)


async def defaults_of(db: AsyncSession, company_ids: list[UUID]) -> dict[UUID, ShowCompanyShowDefaults]:
    """`load_defaults` for several companies, by company id. One that never
    saved any is left out."""
    if not company_ids:
        return {}
    rows = await db.execute(
        select(ShowCompanyShowDefaults).where(ShowCompanyShowDefaults.company_id.in_(company_ids))
    )
    return {row.company_id: row for row in rows.scalars()}


def entry_deadline_for(defaults: Optional[ShowCompanyShowDefaults], start: date) -> Optional[date]:
    if defaults is None or defaults.entry_deadline_days_before is None:
        return None
    return start - timedelta(days=defaults.entry_deadline_days_before)


def self_entry_for(
    defaults: Optional[ShowCompanyShowDefaults], start: date, end: date
) -> tuple[Optional[str], Optional[date]]:
    """The class-change window a default gives a show of these dates. An
    `on_date` default is days before the first day, and never later than the
    last day (`ShowCreate` refuses that)."""
    if defaults is None or defaults.self_entry_closes is None:
        return None, None
    if defaults.self_entry_closes != "on_date":
        return defaults.self_entry_closes, None
    closes_on = start - timedelta(days=defaults.self_entry_days_before or 0)
    return "on_date", min(closes_on, end)


def apply_to_new_show(
    show: Show,
    defaults: Optional[ShowCompanyShowDefaults],
    *,
    from_bill: bool = False,
    back_number_per: Optional[str] = None,
) -> None:
    """Copy the company's defaults onto a show not yet flushed.

    `back_number_per` is what the caller chose, when it chose; otherwise the
    default. The sign-up deadline and the class-change window are filled only
    where the caller left them empty."""
    show.back_number_per = back_number_per or (defaults.back_number_per if defaults else None) or "exhibitor"
    if defaults is None:
        return

    fields = NEVER_READ_OFF_A_BILL if from_bill else NEVER_READ_OFF_A_BILL + BILL_READS
    for name in fields:
        setattr(show, name, getattr(defaults, name))
    if not show.public_notes and defaults.public_notes:
        show.public_notes = defaults.public_notes

    if show.entry_deadline is None:
        show.entry_deadline = entry_deadline_for(defaults, show.start_date)
    if not show.self_entry_closes:
        show.self_entry_closes, show.self_entry_closes_on = self_entry_for(
            defaults, show.start_date, show.end_date
        )
