"""Folding two exhibitor records into one.

The registration desk has been able to put a *person* on a show twice for as
long as it has existed, because an exhibitor record and a person are not the
same thing. An account deleted and made again leaves the old record behind
(`exhibitors.user_id` is ``ON DELETE SET NULL``); an office that types a walk-up
in without finding their profile first makes a second; and since migration 140
the office types people in deliberately, so the commonest duplicate of all is
the one this app creates on purpose — the office's record of somebody, and then
the record that appears when that person finally signs up for themselves.

`DeskClient` has grouped same-name records under one roster entry since the
desk was built, and its note ended "If they are the same person, remove the one
that should not be here." Removal was the only honest thing to offer, because
everything the wrong record holds — entries, a back number, paperwork
sign-offs, a bill — went with it. This module is the other answer: move all of
it onto the record that is staying, then remove what is left.

Two rules shape the whole thing.

**A name is never why a merge happens.** Nothing here decides that two records
are one person; it does what somebody has decided. `merge_candidates` ranks
suggestions and says why each is a suggestion, and the strongest reason it can
offer -- an email address the office wrote down matching the one an account was
opened with -- is still only a reason to ask.

**Nothing is dropped to make the move fit.** Every table that points at an
exhibitor has to land somewhere, and the handful with a uniqueness rule -- one
membership per association, one signature per waiver, one roster row per show --
are folded rather than deleted, so the surviving record ends up holding the
better of the two answers. The one thing a merge genuinely discards is a
duplicate of something the survivor already had.
"""

from __future__ import annotations

from datetime import date
from typing import Mapping, Optional
from uuid import UUID

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from models import (
    Entry,
    EntryTeamMember,
    Exhibitor,
    ExhibitorCompetitionCard,
    ExhibitorDocument,
    ExhibitorHorse,
    ExhibitorRegistration,
    Association,
    CertificateRead,
    Horse,
    HorseAccessRequest,
    JointMembershipRequest,
    Show,
    ShowContactMessage,
    ShowEntry,
    ShowEntryReservation,
    ShowPairNumber,
    ShowPayment,
    ShowRegistrationDraft,
    ShowRegistrationProfile,
    ShowStallGroupInvite,
    ShowStallGroupMember,
    ShowVerification,
    ShowWaiverSignature,
    SidePotEntry,
    SidePotPayout,
    User,
)
from membership_cards import card_end, card_label, copy_card, eligibility_name, set_type, type_label
from stall_groups import tidy_groups

# Profile columns an office record may hold and an account record may not, or
# the other way about. A merge fills the survivor's blanks and never overwrites
# an answer it already has -- the record somebody chose to keep is the one whose
# details they were looking at.
_PROFILE_FIELDS = (
    "email",
    "phone",
    "address",
    "city",
    "state",
    "zip",
    "date_of_birth",
    "emergency_contact_name",
    "emergency_contact_phone",
    "parent_guardian_name",
    "parent_guardian_phone",
    "amateur_card_number",
    "amateur_card_expiry",
    "amateur_novice_codes",
    "created_by_user_id",
)


def normalize_name(value: Optional[str]) -> str:
    return " ".join((value or "").split()).lower()


def normalize_email(value: Optional[str]) -> str:
    return (value or "").strip().lower()


# ── The three decisions a merge makes ─────────────────────────────────────────
#
# Pulled out of the statements that carry them out, and written against plain
# attributes rather than mapped rows, so they can be tested without a database.
# Everything else in this module is a move; these are the only places a merge
# chooses between two answers, and they are the places to get wrong.


def is_live(row) -> bool:
    """On the roster: signed up and not cancelled. `cancellations.is_on_roster`,
    restated here only so this module stays importable without it."""
    return row.registered_at is not None and row.cancelled_at is None


def adopt_standing(keep, remove) -> None:
    """The surviving roster row takes the better standing of the two.

    What a roster row answers is whether this person is entered at this show,
    and when one person has two of them, one of the two rows is the answer.

    A **live sign-up wins outright** — over a shell row a secretary opened while
    adding an entry by hand, and over a cancelled one. Somebody who cancelled
    under an old record and signed up again under a new one is entered, and a
    merge that read their cancellation as the surviving answer would take them
    off the stall chart on the strength of a tidy-up.

    A **back number is adopted only where the survivor has none.** The number on
    somebody's back at the show is the one the office issued them, and where
    both rows carry one the office is looking at both and has chosen which
    record to keep — so this does not overrule them.
    """
    if is_live(remove) and not is_live(keep):
        keep.registered_at = remove.registered_at
        keep.cancelled_at = None
        keep.cancelled_by_user_id = None
        keep.cancellation_reason = None
    elif keep.registered_at is None and remove.registered_at is not None:
        keep.registered_at = remove.registered_at

    if keep.back_number is None:
        keep.back_number = remove.back_number
    if keep.preferred_back_number is None:
        keep.preferred_back_number = remove.preferred_back_number
    for field in ("arrival_date", "departure_date", "registration_notes", "stall_request"):
        if getattr(keep, field) is None:
            setattr(keep, field, getattr(remove, field))


def merge_reservation(held, incoming) -> None:
    """Two bookings of one fee become one: add the quantities, keep the earlier date.

    Added rather than one of them chosen, because both were booked — four stalls
    under one record and two under the other is six stalls the show has set
    aside, and picking either number alone is a stall somebody arrives to find
    they have not got.

    `reserved_at` is what selects between a fee's early rate and its standard
    one, so the survivor keeps the **earlier** of the two dates. Repricing an
    April booking at a July date because the office tidied somebody's records is
    the one outcome an early rate exists to promise against.
    """
    held.quantity = (held.quantity or 0) + (incoming.quantity or 0)
    if incoming.reserved_at and (held.reserved_at is None or incoming.reserved_at < held.reserved_at):
        held.reserved_at = incoming.reserved_at


def fill_profile_blanks(keep, remove) -> list[str]:
    """Fill the survivor's empty fields from the record going, and nothing else.

    Never overwrites an answer the survivor already has: the record somebody
    chose to keep is the one whose details they were looking at when they chose
    it. Returns the fields it filled, so a caller can say what it took.
    """
    filled: list[str] = []
    for field in _PROFILE_FIELDS:
        if getattr(keep, field, None) in (None, "") and getattr(remove, field, None) not in (None, ""):
            setattr(keep, field, getattr(remove, field))
            filled.append(field)
    return filled


async def account_email(exhibitor: Exhibitor, db: AsyncSession) -> Optional[str]:
    """The address to judge this record by: the account's, or what the office wrote.

    A linked record's authority is `users.email` -- that is the address somebody
    signs in with. `exhibitors.email` is what a member of staff copied off a
    paper entry blank, which is all there is for a record with no account.
    """
    if exhibitor.user_id is not None:
        user = await db.get(User, exhibitor.user_id)
        if user and user.email:
            return normalize_email(user.email)
    return normalize_email(exhibitor.email) or None


def holds_email(exhibitor, user, email: Optional[str]) -> bool:
    """Is this address written anywhere on this record?

    Either half counts: the account's address is what the person signs in with,
    and `exhibitors.email` is what an office wrote down for them -- which a merge
    can leave on the record beside the account's. Both are the person telling
    somebody where to reach them. A blank address never matches, so a record
    with no email is not "on file" under a form's empty box.
    """
    key = normalize_email(email)
    if not key:
        return False
    account = normalize_email(user.email) if user is not None else ""
    return key in (account, normalize_email(exhibitor.email))


async def records_with_email(
    email: Optional[str],
    db: AsyncSession,
    *,
    limit: int = 5,
) -> list[tuple[Exhibitor, Optional[User]]]:
    """Every exhibitor record this address is on, oldest first.

    What the desk asks before it types somebody in. A name match is no evidence
    of anything, but an address is the person themselves, so a walk-up given as
    danjhuber@hotmail.com is almost always the Dan Huber whose account signs in
    with it -- and creating a second record for him is exactly the duplicate
    `merge_exhibitors` exists to clean up afterwards. Almost, not always: a
    youth is entered under a parent's address all the time, which is why this
    finds and the caller asks rather than either refusing.
    """
    key = normalize_email(email)
    if not key:
        return []
    result = await db.execute(
        select(Exhibitor, User)
        .outerjoin(User, User.id == Exhibitor.user_id)
        .where(
            or_(
                func.lower(func.btrim(Exhibitor.email)) == key,
                func.lower(func.btrim(User.email)) == key,
            )
        )
        .order_by(Exhibitor.created_at)
        .limit(limit)
    )
    return [(row, user) for row, user in result.all() if holds_email(row, user, key)]


# ── Suggesting a merge ────────────────────────────────────────────────────────


async def merge_candidates(
    exhibitor: Exhibitor,
    db: AsyncSession,
    *,
    limit: int = 10,
) -> list[dict]:
    """Other records that might be this same person, strongest reason first.

    Two reasons, and they are not equally good. An **email** match is the office
    having written down the address somebody later opened an account with, which
    is about as close to evidence as this app gets without asking anybody. A
    **name** match is what the desk has always grouped on and is no evidence at
    all -- there are two Sarah Johnsons at plenty of shows -- but it is the only
    thing available when the office took a name and nothing else, and it is what
    staff standing in front of the person can settle in a second.

    Ranked rather than filtered: a caller showing one suggestion should show the
    email one, and a caller showing a list wants the name ones underneath it.
    """
    email = await account_email(exhibitor, db)
    name_key = normalize_name(exhibitor.full_name)

    conditions = []
    if name_key:
        conditions.append(func.lower(func.btrim(Exhibitor.full_name)) == name_key)
    if email:
        conditions.append(func.lower(Exhibitor.email) == email)
        conditions.append(func.lower(User.email) == email)
    if not conditions:
        return []

    result = await db.execute(
        select(Exhibitor, User)
        .outerjoin(User, User.id == Exhibitor.user_id)
        .where(Exhibitor.id != exhibitor.id, or_(*conditions))
        .limit(limit * 4)
    )

    candidates: list[dict] = []
    for row, user in result.all():
        row_email = normalize_email(user.email if user and user.email else row.email)
        by_email = bool(email) and row_email == email
        by_name = bool(name_key) and normalize_name(row.full_name) == name_key
        if not (by_email or by_name):
            continue
        candidates.append(
            {
                "exhibitor_id": row.id,
                "full_name": row.full_name,
                "email": row_email or None,
                "has_account": row.user_id is not None,
                "office_record": row.user_id is None and row.created_by_user_id is not None,
                "matched_on": "email" if by_email else "name",
                "created_at": row.created_at,
            }
        )

    candidates.sort(key=lambda c: (0 if c["matched_on"] == "email" else 1, c["full_name"].lower()))
    return candidates[:limit]


# ── What a merge would move ───────────────────────────────────────────────────


async def merge_summary(exhibitor_id: UUID, db: AsyncSession) -> dict:
    """What this record is carrying, in the terms the desk talks about.

    Shown before the press, and returned after it, so the confirmation and the
    confirmation-afterwards are the same figures rather than two counts that can
    disagree. Deliberately the things a person would miss -- their classes,
    their number, their horses, their money -- and not a row count per table.
    """
    entries = await db.execute(
        select(func.count()).select_from(Entry).where(Entry.exhibitor_id == exhibitor_id)
    )
    shows = await db.execute(
        select(func.count()).select_from(ShowEntry).where(ShowEntry.exhibitor_id == exhibitor_id)
    )
    # Once each: a horse typed in at the desk is both owned and on their profile.
    linked = select(ExhibitorHorse.horse_id).where(ExhibitorHorse.exhibitor_id == exhibitor_id)
    horses = await db.execute(
        select(func.count())
        .select_from(Horse)
        .where(or_(Horse.owner_exhibitor_id == exhibitor_id, Horse.id.in_(linked)))
    )
    memberships = await db.execute(
        select(func.count())
        .select_from(ExhibitorRegistration)
        .where(ExhibitorRegistration.exhibitor_id == exhibitor_id)
    )
    signatures = await db.execute(
        select(func.count())
        .select_from(ShowWaiverSignature)
        .where(ShowWaiverSignature.exhibitor_id == exhibitor_id)
    )
    payments = await db.execute(
        select(func.coalesce(func.sum(ShowPayment.amount_cents), 0))
        .select_from(ShowPayment)
        .join(ShowEntry, ShowEntry.id == ShowPayment.show_entry_id)
        .where(ShowEntry.exhibitor_id == exhibitor_id)
    )
    return {
        "shows": int(shows.scalar_one()),
        "class_entries": int(entries.scalar_one()),
        "horses": int(horses.scalar_one()),
        "memberships": int(memberships.scalar_one()),
        "signatures": int(signatures.scalar_one()),
        "payments_cents": int(payments.scalar_one() or 0),
    }



# ── Where the two records disagree ────────────────────────────────────────────
#
# A merge never overwrites a value the kept record already has, and it fills
# the kept record's blanks from the other. What it may not do on its own is
# pick between two *different* values -- two phone numbers, two back numbers at
# the same show, two APHA numbers. Each of those is listed here and the show
# office says which is right (`choices`, keyed by `key`); the desk refuses the
# merge until every one is answered.
#
# Not listed, because they are not one value against another: bookings (added
# together), standing on a roster (a live sign-up wins), the login (moves
# across), and rows that say the same thing twice -- a waiver signed under both
# records, a draft, a show's copy of the profile.

KEPT = "kept"
OTHER = "other"

_PROFILE_LABELS = {
    "email": "Email",
    "phone": "Phone",
    "address": "Address",
    "city": "City",
    "state": "State",
    "zip": "ZIP",
    "date_of_birth": "Date of birth",
    "emergency_contact_name": "Emergency contact",
    "emergency_contact_phone": "Emergency contact phone",
    "parent_guardian_name": "Parent or guardian",
    "parent_guardian_phone": "Parent or guardian phone",
    "amateur_card_number": "Amateur card number",
    "amateur_card_expiry": "Amateur card expires",
    "amateur_novice_codes": "Amateur novice codes",
}
_PHONE_FIELDS = frozenset({"phone", "emergency_contact_phone", "parent_guardian_phone"})

# One person's row at one show, where both records have one at the same show.
_SHOW_ENTRY_LABELS = {
    "back_number": "Back number",
    "preferred_back_number": "Requested back number",
    "arrival_date": "Arriving",
    "departure_date": "Leaving",
    "stall_request": "Stabling request",
    "registration_notes": "Registration notes",
}


def _blank(value) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _same(field: str, a, b) -> bool:
    """The same answer written two ways is not a disagreement: case and spacing
    in text, punctuation in a phone number."""
    if isinstance(a, str) and isinstance(b, str):
        if field in _PHONE_FIELDS:
            return "".join(ch for ch in a if ch.isdigit()) == "".join(ch for ch in b if ch.isdigit())
        return " ".join(a.split()).casefold() == " ".join(b.split()).casefold()
    return a == b


def _shown(value) -> str:
    return value.isoformat() if isinstance(value, date) else str(value)


def field_conflicts(
    keep,
    remove,
    labels: Mapping[str, str],
    prefix: str,
    context: Optional[str] = None,
) -> list[dict]:
    """The fields both rows fill in, with different answers."""
    found: list[dict] = []
    for field, label in labels.items():
        a, b = getattr(keep, field, None), getattr(remove, field, None)
        if _blank(a) or _blank(b) or _same(field, a, b):
            continue
        found.append({
            "key": f"{prefix}{field}",
            "label": label,
            "context": context,
            "kept_value": _shown(a),
            "other_value": _shown(b),
        })
    return found


def _expiry(row):
    """When a membership runs out, as a merge compares it: "life" for a life
    membership (migration 232), else its date, or None for not given."""
    return "life" if getattr(row, "is_life", False) else row.expires_at


def _membership_text(row, association=None) -> str:
    """A membership in one line, for the office to choose between two. What the
    rider holds on it goes by the association's own name (migration 245)."""
    parts = [(row.member_number or "").strip() or "no number"]
    if getattr(row, "is_joint", False):
        # The number is somebody else's (migration 246).
        parts.append("joint membership")
    kind = type_label(row)
    if kind:
        parts.append(kind)
    expiry = _expiry(row)
    if expiry == "life":
        parts.append("life membership")
    elif expiry:
        parts.append(f"expires {expiry.isoformat()}")
    card = card_label(row)
    if card:
        # The rider card with the day it runs out (migration 233): "Rider Card:
        # Amateur to 2026-12-31".
        end = _card_ends(row)
        parts.append(
            f"{eligibility_name(association)}: {card}" + (f" {'for' if end == 'life' else 'to'} {end}" if end else "")
        )
    return " · ".join(parts)


def _card_ends(row) -> Optional[str]:
    """When a membership's rider card runs out, as a merge compares it."""
    end = card_end(row)
    if end.is_life:
        return "life"
    return end.ends_on.isoformat() if end.ends_on else None


def _same_card(row, other) -> bool:
    kept, theirs = card_label(row), card_label(other)
    return kept is not None and theirs is not None and _same("card_name", kept, theirs)


def cards_clash(keep_row, remove_row) -> bool:
    """Whether two memberships with one association say different things about
    their type, their rider card, or when the card they both name runs out
    (migrations 230, 233). A rider holds one card at a time, so of two different
    ones the office says which."""
    kept, other = type_label(keep_row), type_label(remove_row)
    if kept and other and kept != other:
        return True
    if card_label(keep_row) is None or card_label(remove_row) is None:
        return False
    if not _same_card(keep_row, remove_row):
        return True
    ours, theirs = _card_ends(keep_row), _card_ends(remove_row)
    return bool(ours and theirs and ours != theirs)


def fill_membership(row, other) -> None:
    """Fill the blanks on the membership that stands from the one that goes:
    its number, date and type, its rider card, and the date of the same card
    held without one."""
    if _blank(row.member_number):
        # Whose number it is goes with it (migration 246).
        row.member_number, row.is_joint = other.member_number, bool(getattr(other, "is_joint", False))
    if getattr(other, "is_joint_primary", False) and not getattr(row, "is_joint", False):
        # People are on it (migration 247), whichever record said so.
        row.is_joint_primary = True
    if _expiry(row) is None:
        row.expires_at, row.is_life = other.expires_at, bool(getattr(other, "is_life", False))
    if type_label(row) is None and type_label(other) is not None and not getattr(row, "is_joint", False):
        set_type(row, other.membership_type)
    if card_label(row) is None:
        copy_card(row, other)
    elif _same_card(row, other) and _card_ends(row) is None:
        row.card_expires_at = other.card_expires_at


def membership_choice(keep_row, remove_row) -> Optional[str]:
    """For one association both records hold a membership with: `OTHER` where
    the kept one is blank and the other is not (filling a blank), None where
    they agree, and `"conflict"` where both say something different -- another
    type, rider card or card date included."""
    if cards_clash(keep_row, remove_row):
        return "conflict"
    kept_number, other_number = keep_row.member_number, remove_row.member_number
    kept_expiry, other_expiry = _expiry(keep_row), _expiry(remove_row)
    if _blank(other_number) and other_expiry is None:
        return None
    if _blank(kept_number) and not _blank(other_number):
        return OTHER
    if not _blank(kept_number) and not _blank(other_number) and not _same("member_number", kept_number, other_number):
        return "conflict"
    # One says the number is theirs and the other that it is somebody else's
    # they are joined to (migration 246).
    if not _blank(kept_number) and not _blank(other_number) and (
        bool(getattr(keep_row, "is_joint", False)) != bool(getattr(remove_row, "is_joint", False))
    ):
        return "conflict"
    if kept_expiry is None:
        return OTHER if other_expiry is not None else None
    if other_expiry is not None and other_expiry != kept_expiry:
        return "conflict"
    return None


async def _memberships_by_association(db: AsyncSession, exhibitor_id: UUID) -> dict:
    rows = await db.execute(
        select(ExhibitorRegistration).where(ExhibitorRegistration.exhibitor_id == exhibitor_id)
    )
    return {row.association_id: row for row in rows.scalars().all()}


async def merge_conflicts(keep: Exhibitor, remove: Exhibitor, db: AsyncSession) -> list[dict]:
    """Every place the two records give different answers, for the office to
    settle before a merge. Profile first, then each shared show, then each
    shared membership."""
    conflicts = field_conflicts(keep, remove, _PROFILE_LABELS, "profile.")

    keep_rows = await db.execute(select(ShowEntry).where(ShowEntry.exhibitor_id == keep.id))
    keep_by_show = {row.show_id: row for row in keep_rows.scalars().all()}
    remove_rows = await db.execute(select(ShowEntry).where(ShowEntry.exhibitor_id == remove.id))
    shared = [row for row in remove_rows.scalars().all() if row.show_id in keep_by_show]
    if shared:
        names = dict(
            (await db.execute(
                select(Show.id, Show.name).where(Show.id.in_([row.show_id for row in shared]))
            )).all()
        )
        for row in shared:
            conflicts += field_conflicts(
                keep_by_show[row.show_id], row, _SHOW_ENTRY_LABELS,
                f"show.{row.show_id}.", context=names.get(row.show_id),
            )

    kept_memberships = await _memberships_by_association(db, keep.id)
    other_memberships = await _memberships_by_association(db, remove.id)
    clashing = [
        association_id
        for association_id, row in other_memberships.items()
        if association_id in kept_memberships
        and membership_choice(kept_memberships[association_id], row) == "conflict"
    ]
    if clashing:
        associations = {
            row.id: row
            for row in (await db.execute(
                select(Association.id, Association.code, Association.eligibility_name)
                .where(Association.id.in_(clashing))
            )).all()
        }
        for association_id in clashing:
            association = associations.get(association_id)
            conflicts.append({
                "key": f"membership.{association_id}",
                "label": f"{association.code if association else 'Association'} membership",
                "context": None,
                "kept_value": _membership_text(kept_memberships[association_id], association),
                "other_value": _membership_text(other_memberships[association_id], association),
            })
    return conflicts


def unanswered(conflicts: list[dict], choices: Mapping[str, str]) -> list[dict]:
    """The conflicts `choices` does not settle."""
    return [c for c in conflicts if choices.get(c["key"]) not in (KEPT, OTHER)]


# ── Doing it ──────────────────────────────────────────────────────────────────


async def _keep_co_ownership(db: AsyncSession, keep_id: UUID, remove_id: UUID) -> None:
    """Where both records ride one horse, the link that stands takes what only
    the other said: that they co-own it, and how they are related to its owner
    (migration 246)."""
    rows = await db.execute(
        select(ExhibitorHorse).where(ExhibitorHorse.exhibitor_id.in_([keep_id, remove_id]))
    )
    links = list(rows.scalars().all())
    kept = {link.horse_id: link for link in links if link.exhibitor_id == keep_id}
    for link in links:
        stands = kept.get(link.horse_id)
        if link.exhibitor_id != remove_id or stands is None:
            continue
        stands.is_co_owner = bool(stands.is_co_owner or link.is_co_owner)
        stands.relationship_to_owner = stands.relationship_to_owner or link.relationship_to_owner
    await db.flush()


async def _move_joint_requests(db: AsyncSession, keep_id: UUID, remove_id: UUID) -> None:
    """Joint membership requests (migration 247) follow the person, asked or
    answered. A record has one open per association, so where both have one the
    kept record's stands and the other is withdrawn."""
    open_ones = (
        JointMembershipRequest.accepted_at.is_(None)
        & JointMembershipRequest.declined_at.is_(None)
        & JointMembershipRequest.withdrawn_at.is_(None)
    )
    kept = select(JointMembershipRequest.association_id).where(
        JointMembershipRequest.requester_exhibitor_id == keep_id, open_ones
    )
    await db.execute(
        update(JointMembershipRequest)
        .where(
            JointMembershipRequest.requester_exhibitor_id == remove_id,
            open_ones,
            JointMembershipRequest.association_id.in_(kept),
        )
        .values(withdrawn_at=func.now())
        .execution_options(synchronize_session=False)
    )
    for column in (JointMembershipRequest.requester_exhibitor_id, JointMembershipRequest.answered_by_exhibitor_id):
        await db.execute(
            update(JointMembershipRequest)
            .where(column == remove_id)
            .values({column.key: keep_id})
            .execution_options(synchronize_session=False)
        )


async def _move_unique_children(
    db: AsyncSession,
    model,
    keys: tuple[str, ...],
    keep_id: UUID,
    remove_id: UUID,
) -> int:
    """Repoint rows at `keep`, dropping the ones it already has an answer for.

    One membership per association, one competition card per division, one
    signature per waiver, one horse per link, one draft per show: in every case
    the duplicate says exactly what the survivor's own row already says, so the
    row that goes is a copy rather than a fact. Returns how many were dropped,
    because a merge that silently discarded something should be able to say so.
    """
    kept = await db.execute(
        select(*[getattr(model, k) for k in keys]).where(model.exhibitor_id == keep_id)
    )
    held = {tuple(row) for row in kept.all()}
    if held:
        incoming = await db.execute(
            select(model.id, *[getattr(model, k) for k in keys]).where(
                model.exhibitor_id == remove_id
            )
        )
        duplicate_ids = [row[0] for row in incoming.all() if tuple(row[1:]) in held]
        if duplicate_ids:
            await db.execute(delete(model).where(model.id.in_(duplicate_ids)))
    else:
        duplicate_ids = []

    await db.execute(
        update(model)
        .where(model.exhibitor_id == remove_id)
        .values(exhibitor_id=keep_id)
        .execution_options(synchronize_session=False)
    )
    return len(duplicate_ids)


async def _fold_show_entry(
    db: AsyncSession,
    keep: ShowEntry,
    remove: ShowEntry,
    take: frozenset[str] = frozenset(),
) -> None:
    """Two roster rows for one person at one show become one.

    `show_entries` is unique on `(show_id, exhibitor_id)`, so this is the only
    place a merge cannot simply repoint. Everything hanging off the row moves
    across -- reservations, payments, pot buy-ins, futurity entries -- and
    the survivor takes **the better standing of the two**, because the question
    the roster answers is whether this person is entered, and one of the two
    rows is the answer.

    So a live sign-up beats a shell row a secretary opened, and beats a
    cancelled one: somebody who cancelled under an old record and signed up
    again under a new one is entered. A back number is adopted only where the
    survivor has none -- the number on the person's back at the show is the one
    the office issued them, and if both rows carry one the office is looking at
    both and picked which record to keep.

    `take` is the fields where the office chose the other row's answer
    (`merge_conflicts`). They are set last, once the other row is gone, so a
    back number taken from it never sits on two rows of the show at once.
    """
    taken = {field: getattr(remove, field) for field in take}
    # Money first: a payment must never be the thing that fails to move.
    await db.execute(
        update(ShowPayment)
        .where(ShowPayment.show_entry_id == remove.id)
        .values(show_entry_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    # A run's buy-in in a pot paid on time (migration 205) is unique on its run,
    # not its exhibitor, so it always moves -- keeping both people's runs is
    # what the merged exhibitor bought. A per-exhibitor buy-in moves only where
    # the kept record is not in that pot already.
    await db.execute(
        update(SidePotEntry)
        .where(
            SidePotEntry.show_entry_id == remove.id,
            or_(
                SidePotEntry.entry_id.is_not(None),
                SidePotEntry.side_pot_id.not_in(
                    select(SidePotEntry.side_pot_id).where(
                        SidePotEntry.show_entry_id == keep.id,
                        SidePotEntry.entry_id.is_(None),
                    )
                ),
            ),
        )
        .values(show_entry_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    await db.execute(delete(SidePotEntry).where(SidePotEntry.show_entry_id == remove.id))
    await db.execute(
        update(SidePotPayout)
        .where(
            SidePotPayout.show_entry_id == remove.id,
            or_(
                SidePotPayout.entry_id.is_not(None),
                SidePotPayout.side_pot_id.not_in(
                    select(SidePotPayout.side_pot_id).where(SidePotPayout.show_entry_id == keep.id)
                ),
            ),
        )
        .values(show_entry_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    await db.execute(delete(SidePotPayout).where(SidePotPayout.show_entry_id == remove.id))

    # A futurity entry is unique on (futurity_id, horse_id), which no
    # change of roster row can break -- the same horse cannot be entered
    # twice whoever holds it.
    await db.execute(
        update(_futurity_entry_model())
        .where(_futurity_entry_model().show_entry_id == remove.id)
        .values(show_entry_id=keep.id)
        .execution_options(synchronize_session=False)
    )

    await _fold_reservations(db, keep, remove)
    adopt_standing(keep, remove)

    # Clear the number before the delete so the (show_id, back_number) unique
    # index cannot see both rows holding it for the instant in between.
    remove.back_number = None
    await db.flush()
    await db.delete(remove)
    await db.flush()
    if taken:
        for field, value in taken.items():
            setattr(keep, field, value)
        await db.flush()


async def _fold_reservations(db: AsyncSession, keep: ShowEntry, remove: ShowEntry) -> None:
    """Add the quantities together, and keep the earlier booking date.

    `show_entry_reservations` is unique on `(show_entry_id, show_fee_id)`, so
    two rows for the same fee have to become one. They are added rather than one
    of them chosen, because both were booked: four stalls reserved under one
    record and two under the other is six stalls the show has set aside.

    `reserved_at` is what picks between a fee's early rate and its standard one,
    so the surviving row keeps the **earlier** of the two dates. Repricing
    somebody's April booking at a July date because the office tidied their
    records is the one outcome an early rate exists to promise against.
    """
    existing = await db.execute(
        select(ShowEntryReservation).where(ShowEntryReservation.show_entry_id == keep.id)
    )
    by_fee = {row.show_fee_id: row for row in existing.scalars().all()}

    incoming = await db.execute(
        select(ShowEntryReservation).where(ShowEntryReservation.show_entry_id == remove.id)
    )
    for row in incoming.scalars().all():
        held = by_fee.get(row.show_fee_id)
        if held is None:
            row.show_entry_id = keep.id
            continue
        merge_reservation(held, row)
        await db.delete(row)
    await db.flush()


async def _fold_pair_numbers(db: AsyncSession, keep_id: UUID, remove_id: UUID) -> int:
    """Move the record's numbers at pair-numbered shows (migration 178) across.

    `show_pair_numbers` is unique on (show, exhibitor, horse), so where both
    records hold a number on the same horse at the same show the two rows
    become one, by the rule `adopt_standing` applies to a roster row's number:
    the survivor's number stands, and the other is adopted only where the
    survivor has none. Left to the foreign key instead, the delete at the end
    of the merge would cascade every one of these away. Returns how many rows
    were folded into one the survivor already had.
    """
    held_rows = await db.execute(select(ShowPairNumber).where(ShowPairNumber.exhibitor_id == keep_id))
    held = {(row.show_id, row.horse_id): row for row in held_rows.scalars().all()}
    incoming = await db.execute(select(ShowPairNumber).where(ShowPairNumber.exhibitor_id == remove_id))

    folded = 0
    for row in incoming.scalars().all():
        mine = held.get((row.show_id, row.horse_id))
        if mine is None:
            row.exhibitor_id = keep_id
            continue
        number, asked = row.back_number, row.preferred_back_number
        # Gone before the survivor takes its number, so the (show_id,
        # back_number) unique index never sees both rows holding it.
        await db.delete(row)
        await db.flush()
        if mine.back_number is None:
            mine.back_number = number
        if mine.preferred_back_number is None:
            mine.preferred_back_number = asked
        folded += 1
    await db.flush()
    return folded


async def _fold_team_seats(db: AsyncSession, keep_id: UUID, remove_id: UUID) -> int:
    """Move the removed record's seats on teams onto the survivor (migration 192).

    `entry_team_members.exhibitor_id` cascades, so a seat left behind would go
    with the record. A seat is dropped instead of moved where it would put the
    survivor on the same team twice, or on a team they entered themselves --
    the class entries moved across before this, so a team one record entered
    with the other on it now has the survivor as both. Returns how many went.
    """
    incoming = (
        await db.execute(select(EntryTeamMember).where(EntryTeamMember.exhibitor_id == remove_id))
    ).scalars().all()
    if not incoming:
        return 0
    entry_ids = {seat.entry_id for seat in incoming}
    held = {
        entry_id
        for (entry_id,) in (
            await db.execute(
                select(EntryTeamMember.entry_id).where(
                    EntryTeamMember.exhibitor_id == keep_id,
                    EntryTeamMember.entry_id.in_(entry_ids),
                )
            )
        ).all()
    }
    entrants = dict(
        (await db.execute(select(Entry.id, Entry.exhibitor_id).where(Entry.id.in_(entry_ids)))).all()
    )
    dropped = 0
    for seat in incoming:
        if seat.entry_id in held or entrants.get(seat.entry_id) in (keep_id, remove_id):
            await db.delete(seat)
            dropped += 1
        else:
            seat.exhibitor_id = keep_id
    return dropped


async def _fold_stall_groups(db: AsyncSession, keep_id: UUID, remove_id: UUID) -> int:
    """Move the removed record's stalling-group places onto the survivor
    (migration 216). One group per exhibitor per show, so where the survivor is
    in a group at that show already, theirs stands and the other place goes --
    and where the two were in the same group and the record going led it, the
    survivor leads it now. A group left without a leader is led by its next
    member (`stall_groups.tidy_groups`). Returns how many places went."""
    incoming = (
        await db.execute(
            select(ShowStallGroupMember).where(ShowStallGroupMember.exhibitor_id == remove_id)
        )
    ).scalars().all()
    if not incoming:
        return 0
    held = {
        row.show_id: row
        for row in (
            await db.execute(
                select(ShowStallGroupMember).where(ShowStallGroupMember.exhibitor_id == keep_id)
            )
        ).scalars().all()
    }
    dropped = 0
    touched: set[UUID] = set()
    for row in incoming:
        mine = held.get(row.show_id)
        if mine is None:
            row.exhibitor_id = keep_id
            continue
        if mine.group_id == row.group_id and row.is_leader:
            row.is_leader = False
            await db.flush()
            mine.is_leader = True
        touched.add(row.group_id)
        await db.delete(row)
        dropped += 1
    await db.execute(
        update(ShowStallGroupInvite)
        .where(ShowStallGroupInvite.accepted_exhibitor_id == remove_id)
        .values(accepted_exhibitor_id=keep_id)
        .execution_options(synchronize_session=False)
    )
    await db.flush()
    await tidy_groups(db, touched)
    return dropped


def _futurity_entry_model():
    # Imported lazily: `models` imports cleanly either way, but keeping the
    # futurity tables out of this module's import list makes the dependency
    # obvious at the one place it is used.
    from models import FuturityEntry

    return FuturityEntry


async def merge_exhibitors(
    keep: Exhibitor,
    remove: Exhibitor,
    db: AsyncSession,
    choices: Optional[Mapping[str, str]] = None,
) -> dict:
    """Move everything `remove` holds onto `keep`, then delete `remove`.

    Caller-ordered on purpose: which record survives is a decision with
    consequences the app cannot weigh — an account, a longer history, the
    details somebody has just been reading — so the screens recommend and the
    person presses. The one thing that is not left to the caller is the login:
    an account on the record being removed moves to the survivor, because the
    alternative is a merge that quietly leaves somebody unable to sign in to
    their own entries.

    `choices` settles the fields both records answer differently
    (`merge_conflicts`): `OTHER` takes the other record's answer, and anything
    else -- or no answer -- keeps the survivor's. Never an overwrite the office
    did not pick. The desk requires an answer for every one; the caller checks.

    Everything runs in the caller's transaction and the caller commits, so a
    half-moved person is not a state this can leave behind.
    """
    choices = choices or {}
    if keep.id == remove.id:
        raise ValueError("An exhibitor cannot be merged into itself.")

    summary = await merge_summary(remove.id, db)

    # ── The roster, show by show ──────────────────────────────────────────────
    keep_rows = await db.execute(select(ShowEntry).where(ShowEntry.exhibitor_id == keep.id))
    keep_by_show = {row.show_id: row for row in keep_rows.scalars().all()}
    remove_rows = await db.execute(select(ShowEntry).where(ShowEntry.exhibitor_id == remove.id))

    shows_folded = 0
    for row in remove_rows.scalars().all():
        held = keep_by_show.get(row.show_id)
        if held is None:
            row.exhibitor_id = keep.id
            keep_by_show[row.show_id] = row
            continue
        prefix = f"show.{row.show_id}."
        take = frozenset(
            key[len(prefix):]
            for key, choice in choices.items()
            if choice == OTHER and key.startswith(prefix) and key[len(prefix):] in _SHOW_ENTRY_LABELS
        )
        await _fold_show_entry(db, held, row, take)
        shows_folded += 1

    # ── Everything keyed on the exhibitor directly ────────────────────────────
    await db.execute(
        update(Entry)
        .where(Entry.exhibitor_id == remove.id)
        .values(exhibitor_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    await db.execute(
        update(ExhibitorDocument)
        .where(ExhibitorDocument.exhibitor_id == remove.id)
        .values(exhibitor_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    await db.execute(
        update(CertificateRead)
        .where(CertificateRead.exhibitor_id == remove.id)
        .values(exhibitor_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    await db.execute(
        update(ShowContactMessage)
        .where(ShowContactMessage.sender_exhibitor_id == remove.id)
        .values(sender_exhibitor_id=keep.id)
        .execution_options(synchronize_session=False)
    )
    for column in (Horse.owner_exhibitor_id, Horse.created_by_exhibitor_id):
        await db.execute(
            update(Horse)
            .where(column == remove.id)
            .values({column.key: keep.id})
            .execution_options(synchronize_session=False)
        )
    for column in (
        HorseAccessRequest.requester_exhibitor_id,
        HorseAccessRequest.approver_exhibitor_id,
    ):
        await db.execute(
            update(HorseAccessRequest)
            .where(column == remove.id)
            .values({column.key: keep.id})
            .execution_options(synchronize_session=False)
        )

    await _move_joint_requests(db, keep.id, remove.id)

    duplicates = 0
    duplicates += await _fold_pair_numbers(db, keep.id, remove.id)
    duplicates += await _fold_team_seats(db, keep.id, remove.id)
    duplicates += await _fold_stall_groups(db, keep.id, remove.id)
    await _keep_co_ownership(db, keep.id, remove.id)
    duplicates += await _move_unique_children(db, ExhibitorHorse, ("horse_id",), keep.id, remove.id)
    # A membership both records hold for one association: the kept one stands,
    # unless it is blank where the other is not, or the office picked the other
    # (`merge_conflicts`). Taking the other is dropping the kept row first, so
    # the other's moves across in its place. Whichever stands takes what only
    # the other said, a rider card included.
    kept_memberships = await _memberships_by_association(db, keep.id)
    for association_id, row in (await _memberships_by_association(db, remove.id)).items():
        held = kept_memberships.get(association_id)
        if held is None:
            continue
        verdict = membership_choice(held, row)
        if verdict == OTHER or (
            verdict == "conflict" and choices.get(f"membership.{association_id}") == OTHER
        ):
            fill_membership(row, held)
            await db.delete(held)
        else:
            fill_membership(held, row)
    await db.flush()
    duplicates += await _move_unique_children(
        db, ExhibitorRegistration, ("association_id",), keep.id, remove.id
    )
    duplicates += await _move_unique_children(
        db, ExhibitorCompetitionCard, ("association_id", "division"), keep.id, remove.id
    )
    duplicates += await _move_unique_children(
        db, ShowWaiverSignature, ("waiver_id",), keep.id, remove.id
    )
    duplicates += await _move_unique_children(
        db, ShowRegistrationDraft, ("show_id",), keep.id, remove.id
    )
    # One copy of the profile per show (migration 145). Where both records hold
    # one for the same show the survivor's stands, and its horses and
    # memberships go with it by cascade -- the same rule as the draft above.
    duplicates += await _move_unique_children(
        db, ShowRegistrationProfile, ("show_id",), keep.id, remove.id
    )
    # By horse too: a class eligibility sign-off is for one of their horses
    # (migration 252), and one on another horse is not a duplicate of it.
    duplicates += await _move_unique_children(
        db, ShowVerification, ("show_id", "kind", "association_id", "horse_id"), keep.id, remove.id
    )

    # ── The profile itself ────────────────────────────────────────────────────
    for key, choice in choices.items():
        field = key[len("profile."):] if key.startswith("profile.") else None
        if choice == OTHER and field in _PROFILE_LABELS and not _blank(getattr(remove, field, None)):
            setattr(keep, field, getattr(remove, field))
    fill_profile_blanks(keep, remove)

    account_moved = False
    if keep.user_id is None and remove.user_id is not None:
        # Off the other record and flushed *before* it goes on this one:
        # `exhibitors.user_id` is unique, and setting both in one flush let the
        # survivor's UPDATE run first while the other row still held the login
        # (the lookup below autoflushes), so every merge that moved an account
        # failed with a 500.
        user_id = remove.user_id
        remove.user_id = None
        await db.flush()
        keep.user_id = user_id
        account_moved = True
        # A linked record prints the account's name -- `_sync_linked_exhibitor_name`
        # keeps them in step from then on, and the desk should not have to wait
        # for somebody to edit their profile before the two agree.
        user = await db.get(User, keep.user_id)
        if user:
            keep.full_name = f"{user.first_name} {user.last_name}".strip() or keep.full_name

    await db.flush()
    await db.delete(remove)
    await db.flush()

    return {
        "kept_exhibitor_id": keep.id,
        "kept_name": keep.full_name,
        "moved": summary,
        "shows_folded": shows_folded,
        "duplicates_dropped": duplicates,
        "account_moved": account_moved,
    }


# ── Removing a record outright ────────────────────────────────────────────────
#
# The other answer to a record that should not be here, for when there is
# nothing to fold it into: a seed leftover, a name typed in at the counter for
# somebody who never came, an office record whose person turned out to be on
# file already and has been joined. Deleting one is safe only while it holds
# nothing a show has to keep, so whether it may go is decided first, on plain
# figures, where it can be tested without a database.


def _plural(count: int, word: str, plural: Optional[str] = None) -> str:
    return f"{count} {word if count == 1 else (plural or word + 's')}"


def removal_refusal(full_name: str, has_account: bool, summary: dict) -> Optional[dict]:
    """Why this record may not be deleted, or None when it may.

    Three refusals, in the order a person would sort them out.

    **A login.** The `exhibitors` row *is* the exhibitor permission, so deleting
    it leaves an account that can no longer enter a show, and an EXHIBITOR user
    is never meant to exist without one. Closing the account under Users leaves
    this record accountless (`exhibitors.user_id` is ON DELETE SET NULL), and
    removable here.

    **Show history** -- a roster row or a class entry. Those carry back numbers,
    bills, payments and published placings, and `show_entries` and `entries`
    reference the record with no ON DELETE, so the database would refuse anyway;
    it is refused here so the answer is a sentence rather than a 500. The way
    through is a merge into the record the person really is, or taking them off
    each show at its desk, which keeps its own refusals for money and placings.

    **A signed waiver.** It is the show's record of who signed its release, and
    it cascades with the exhibitor -- a merge moves it, a delete destroys it.

    Memberships, documents and horse links are the person's own profile and go
    with the record. The horses themselves stay; see `remove_exhibitor`.
    """
    if has_account:
        return {
            "code": "HAS_ACCOUNT",
            "message": (
                f"{full_name} signs in with an account, so this record is not removed here. "
                "Close the account under Users first, which leaves the record without one."
            ),
        }

    shows = int(summary.get("shows") or 0)
    class_entries = int(summary.get("class_entries") or 0)
    if shows or class_entries:
        held = ", ".join(
            part
            for part in (
                _plural(shows, "show") if shows else "",
                _plural(class_entries, "class entry", "class entries") if class_entries else "",
            )
            if part
        )
        return {
            "code": "HAS_SHOW_HISTORY",
            "message": (
                f"{full_name} has show history on file ({held}). Back numbers, bills and "
                "results are kept, so join this record with the one it belongs with, or take "
                "them off each show at its registration desk first."
            ),
        }

    signatures = int(summary.get("signatures") or 0)
    if signatures:
        return {
            "code": "HAS_SIGNATURES",
            "message": (
                f"{full_name} has signed {_plural(signatures, 'show waiver')}. A signed waiver "
                "is the show's record of who signed it, so join this record with the one it "
                "belongs with instead of removing it."
            ),
        }

    return None


async def remove_exhibitor(exhibitor: Exhibitor, db: AsyncSession) -> None:
    """Delete a record `removal_refusal` has passed. The caller commits.

    The one thing a delete has to carry across by hand is a horse's owner. The
    class schedule and the entry list print the linked record's name first and
    `horses.owner_name` after it, so clearing `owner_exhibitor_id` alone would
    leave the horse with no owner at all. The name moves into `owner_name` where
    that is blank: the office no longer has a record of the person, and the
    horse still says who owns it.

    Both horse columns are cleared here rather than left to the foreign key.
    Migrations 008 and 033 declare them ON DELETE SET NULL, but the model does
    not, and a database whose `horses` table `create_all` made first would
    refuse the delete instead.
    """
    await db.execute(
        update(Horse)
        .where(Horse.owner_exhibitor_id == exhibitor.id)
        .values(
            owner_name=func.coalesce(func.nullif(func.trim(Horse.owner_name), ""), exhibitor.full_name),
            owner_exhibitor_id=None,
        )
        .execution_options(synchronize_session=False)
    )
    await db.execute(
        update(Horse)
        .where(Horse.created_by_exhibitor_id == exhibitor.id)
        .values(created_by_exhibitor_id=None)
        .execution_options(synchronize_session=False)
    )
    # Their stalling-group places go with the record (the foreign key
    # cascades); a group they led is led by its next member (migration 216).
    groups = (
        await db.execute(
            select(ShowStallGroupMember.group_id).where(ShowStallGroupMember.exhibitor_id == exhibitor.id)
        )
    ).scalars().all()
    await db.execute(delete(ShowStallGroupMember).where(ShowStallGroupMember.exhibitor_id == exhibitor.id))
    await db.delete(exhibitor)
    await db.flush()
    await tidy_groups(db, groups)
