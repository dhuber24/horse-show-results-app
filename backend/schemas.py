from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from sqlalchemy import inspect as sa_inspect
from typing import Annotated, Optional, Any, Literal
from datetime import date, datetime, time
from uuid import UUID

from division_names import division_label
from terms_acceptance import AcceptsTerms


# ── Associations ───────────────────────────────────────────────────────────────
# The registry of bodies a horse or person can be affiliated with, and the breed
# association a show runs under (migration 236). See models.Association.

# `saddle_club` (migration 193): a local club a rider rides for, never a
# sanctioning body -- WSCA's member saddle clubs.
AssociationType = Literal["breed", "club", "saddle_club"]
# How an association's base memberships run (`associations.membership_term`,
# migrations 232, 238): a starting value for the add form, never a rule.
MembershipTerm = Literal["calendar_year", "from_purchase", "life"]


class AssociationCreate(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=200)
    association_type: AssociationType
    is_active: bool = True


class AssociationUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    association_type: Optional[AssociationType] = None
    is_active: Optional[bool] = None
    # How its base memberships run, null where it does not say, and whether it
    # numbers its members (migrations 232, 233): kept on the admin's Breed
    # Associations and Clubs pages (2026-12-22).
    membership_term: Optional[MembershipTerm] = None
    issues_member_numbers: Optional[bool] = None
    # Its own name for what its riders hold (migration 245): AQHA's Skill Level.
    # Sent blank or null, the name is taken off and reads Rider Card.
    eligibility_name: Optional[str] = Field(default=None, max_length=200)
    # Whether exhibitors may upload its certificates to be read (migration 243).
    reads_certificates: Optional[bool] = None


class AssociationOut(BaseModel):
    id: UUID
    code: str
    name: str
    association_type: AssociationType
    is_active: bool
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class AssociationCardOut(BaseModel):
    """One row of an association's list: a rider card it issues, which the
    picker groups by the rider status it counts as, or a type of base
    membership it sells (migrations 230, 233)."""
    id: UUID
    name: str
    # Which rider status (Youth, Amateur/Non-Pro, Open) it counts as; None
    # for a card nobody rides on (NRHA General, Associate). Read by no rule yet.
    rider_status: Optional[Literal["youth", "amateur", "open"]] = None
    # When a rider card runs out (migration 233, `membership_cards`); None where
    # the association does not say, and on a membership type.
    ends: Optional[Literal["december_31", "with_membership", "with_dated_membership", "own_date"]] = None

    model_config = ConfigDict(from_attributes=True)


class AssociationListOut(AssociationOut):
    """An association as the pickers list it: the types of base membership it
    sells, the rider cards it issues -- each in its own order, and empty for a
    body whose members type their card's name -- and how its base memberships
    run, which the add form starts the date from."""
    membership_types: list[AssociationCardOut] = []
    cards: list[AssociationCardOut] = []
    membership_term: Optional[MembershipTerm] = None
    # False where members get no number, so theirs is optional (migration 233,
    # `membership_terms.numbers_members`): WSCA, MNSPHC and every saddle club.
    issues_member_numbers: bool = True
    # Its own name for the cards above (migration 245), which every screen uses
    # for them: Skill Level (AQHA), Rider Card (APHA, and where nobody has said).
    eligibility_name: str
    # The levels its classes ask, class by class (migration 240, `class_levels`):
    # AQHA's Rookie, Level 1 and Level 2. Empty for one with none.
    class_levels: list[str] = []
    # Whether an exhibitor may upload its certificate to be read right now
    # (migration 243, `extraction.certificates.reads_now`).
    reads_certificates: bool = False


RiderStatus = Literal["youth", "amateur", "open"]
CardEnds = Literal["december_31", "with_membership", "with_dated_membership", "own_date"]


class AssociationRowOut(BaseModel):
    """One row of an association's list as GaitDesk's admin keeps it
    (`association_lists`): a type of base membership or a rider card, and how
    many riders hold it -- read only as whether anyone does, since removing a
    held row has to say where they go, and never shown as a count."""
    id: UUID
    name: str
    kind: Literal["membership", "card"]
    rider_status: Optional[RiderStatus] = None
    ends: Optional[CardEnds] = None
    is_active: bool = True
    held: int = 0


class AssociationAdminOut(AssociationOut):
    """An association on the admin's Breed Associations or Clubs page: how its
    memberships run, whether it numbers its members, its own name for its rider
    cards, whether its certificates are read, and its whole list."""
    membership_term: Optional[MembershipTerm] = None
    issues_member_numbers: bool = True
    # As the admin gave it (migration 245): None where nobody has, which every
    # screen reads as Rider Card.
    eligibility_name: Optional[str] = None
    # The levels its classes ask (migration 240). GaitDesk reads them from its
    # class codes, so the page shows them and cannot change them.
    class_levels: list[str] = []
    reads_certificates: bool = False
    # Whether a reader has been built for it; without one it cannot be on.
    has_certificate_reader: bool = False
    membership_types: list[AssociationRowOut] = []
    cards: list[AssociationRowOut] = []


class AssociationRowCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    kind: Literal["membership", "card"]
    # A card's: what it counts as. A type has none (`check_rider_status`).
    rider_status: Optional[RiderStatus] = None
    # A rider card's only; null where the association does not say.
    ends: Optional[CardEnds] = None


class AssociationRowUpdate(BaseModel):
    """A change to one row. Its kind stays: a type is not a card. A field left
    out stays as it is; rider_status or ends sent as null clears it."""
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    rider_status: Optional[RiderStatus] = None
    ends: Optional[CardEnds] = None


class AssociationListOrder(BaseModel):
    """One kind's rows in their new order, every one of them, as the admin
    dropped them (`association_lists.reordered`)."""
    kind: Literal["membership", "card"]
    row_ids: list[UUID]


# ── Venues ─────────────────────────────────────────────────────────────────────

class VenueCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    address: Optional[str] = Field(default=None, max_length=300)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)

class FullVenueCreate(BaseModel):
    """A venue an office adds to the shared directory, after searching it: from
    the Venues page, or a show bill import's confirm page. Its full address is
    required: that is how the next office finds it, and how a venue already
    there is known (`company_venues.same_address`)."""
    name: str = Field(min_length=1, max_length=200)
    address: str = Field(min_length=1, max_length=300)
    city: str = Field(min_length=1, max_length=100)
    state: str = Field(min_length=1, max_length=50)
    zip: str = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def _full_address(self):
        for key in ("name", "address", "city", "state", "zip"):
            setattr(self, key, getattr(self, key).strip())
        if not all((self.name, self.address, self.city, self.state, self.zip)):
            raise ValueError("A new venue needs its name and full address: street, city, state and ZIP.")
        return self


class VenueUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    address: Optional[str] = Field(default=None, max_length=300)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)

class VenueOut(BaseModel):
    id: UUID
    name: str
    address: Optional[str]
    city: Optional[str]
    state: Optional[str]
    zip: Optional[str] = None
    created_by_user_id: Optional[UUID] = None
    created_at: datetime

    class Config:
        from_attributes = True


class VenueSearchOut(BaseModel):
    """What the admin's Venues search found: how many in all, and the first of them."""
    total: int
    venues: list[VenueOut]


class VenueSearchOptions(BaseModel):
    """What the directory can be narrowed by, and how many venues it holds."""
    total: int
    states: list[str]


# ── Shows ──────────────────────────────────────────────────────────────────────

# Sign-up may run to the end of the show (`self_entry.signup_open`). A day after
# that would never close anything. Checked here on create, and against the stored
# dates on an update in `routers/shows.update_show`.
SIGNUP_DEADLINE_AFTER_END = (
    "The last day to sign up online can be no later than the show's last day."
)
# An `on_date` answer to how late exhibitors change their own classes (migration
# 206) needs its day, and the day cannot be after the show is over.
CLASS_CHANGES_DATE_MISSING = (
    "Choose the last day exhibitors can enter and scratch their own classes online."
)
CLASS_CHANGES_DATE_AFTER_END = (
    "The last day for exhibitors' own class changes can be no later than the show's last day."
)

class ShowBreedIn(BaseModel):
    """A breed association a show runs under (migration 256), with the number and
    the region or zone that association gave it (migration 225)."""
    association_id: UUID
    show_number: Optional[str] = Field(default=None, max_length=50)
    region: Optional[str] = Field(default=None, max_length=50)

    @field_validator("show_number", "region")
    @classmethod
    def blank_is_none(cls, value: Optional[str]) -> Optional[str]:
        return (value or "").strip() or None


class ShowBreedOut(BaseModel):
    association_id: UUID
    code: str
    name: str
    show_number: Optional[str] = None
    region: Optional[str] = None


class ShowCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    venue_id: Optional[UUID] = None
    # The breed associations it runs under; none is an Open show (migrations 236,
    # 256). `breed_association_id` is one alone, from a page built before 256.
    breed_associations: Optional[list[ShowBreedIn]] = Field(default=None, max_length=50)
    breed_association_id: Optional[UUID] = None
    # The clubs that sanction it (`show_clubs`), each with no fee and no class yet.
    club_ids: list[UUID] = Field(default_factory=list, max_length=50)
    start_date: date
    end_date: date
    # The last day to sign up online (migration 123; closes sign-up since 159).
    entry_deadline: Optional[date] = None
    # How late exhibitors enter and scratch their own classes (migration 159).
    # Both are asked when a show is created and required to publish it.
    # `show_start` is no longer offered (migration 206) but still accepted, so a
    # browser holding the old page during a release does not fail.
    self_entry_closes: Optional[
        Literal["class_start", "show_start", "office_only", "on_date"]
    ] = None
    # The last day, inclusive, of an `on_date` answer (migration 206).
    self_entry_closes_on: Optional[date] = None
    # Who a back number belongs to (migration 161): one per exhibitor, one per
    # horse, or one per exhibitor per horse
    # (migration 178). Left out, the show company's default (migration 217),
    # else one per exhibitor.
    back_number_per: Optional[Literal["exhibitor", "horse", "pair"]] = None
    status: Literal["DRAFT", "PUBLISHED", "ACTIVE"] = "DRAFT"
    # An Open show's own number and region (migration 225); under a breed
    # association, the one that association gave it, above.
    show_number: Optional[str] = Field(default=None, max_length=50)
    region: Optional[str] = Field(default=None, max_length=50)
    # The company it is for, New Show's first question
    # (`show_companies.show_organizations`). Left out, the creator's default
    # company runs it.
    company_id: Optional[UUID] = None
    # Whether it takes payments online as its company does, or no cards at all
    # (`ShowOnlinePaymentsIn`).
    online_payments: Literal["organization", "off"] = "organization"

    @model_validator(mode="after")
    def validate_date_range(self):
        if self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date.")
        if self.entry_deadline and self.entry_deadline > self.end_date:
            raise ValueError(SIGNUP_DEADLINE_AFTER_END)
        if self.self_entry_closes == "on_date":
            if self.self_entry_closes_on is None:
                raise ValueError(CLASS_CHANGES_DATE_MISSING)
            if self.self_entry_closes_on > self.end_date:
                raise ValueError(CLASS_CHANGES_DATE_AFTER_END)
        else:
            # Only an `on_date` answer keeps a day.
            self.self_entry_closes_on = None
        return self

class ShowUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    venue_id: Optional[UUID] = None
    # The breed associations and the clubs, each list whole: left out, it is
    # unchanged, and an empty one is none (Open, or no clubs). A club taken off
    # takes its approval off the show's classes (`show_clubs.set_clubs`).
    breed_associations: Optional[list[ShowBreedIn]] = Field(default=None, max_length=50)
    club_ids: Optional[list[UUID]] = Field(default=None, max_length=50)
    # One alone, from a page built before migration 256: null is an Open show.
    breed_association_id: Optional[UUID] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    entry_deadline: Optional[date] = None
    self_entry_closes: Optional[
        Literal["class_start", "show_start", "office_only", "on_date"]
    ] = None
    self_entry_closes_on: Optional[date] = None
    back_number_per: Optional[Literal["exhibitor", "horse", "pair"]] = None
    status: Optional[Literal["DRAFT", "PUBLISHED", "ACTIVE", "COMPLETED"]] = None
    show_number: Optional[str] = Field(default=None, max_length=50)
    region: Optional[str] = Field(default=None, max_length=50)
    # Show Rules, Judging & Results (migration 225). Send `places_required: null`
    # for no rule.
    places_required: Optional[int] = Field(default=None, ge=1, le=20)
    ties_must_be_broken: Optional[bool] = None
    shavings_ban_outside: Optional[bool] = None
    # Every horse entered needs its own stall (migration 194). Flagged, never
    # refused -- see `stabling.stall_checks`.
    stall_per_horse_required: Optional[bool] = None
    # A stall inspection before checkout, and its optional fee (migration
    # 209). Send `stall_inspection_fee_cents: null` to charge nothing.
    stall_inspection_required: Optional[bool] = None
    stall_inspection_fee_cents: Optional[int] = Field(default=None, ge=1, le=10_000_000)
    # Stalling groups (migration 216): whether the show takes them, and the
    # last day exhibitors may change one. Send `stall_groups_close_on: null`
    # for no date (until the show starts).
    stall_groups_enabled: Optional[bool] = None
    stall_groups_close_on: Optional[date] = None
    # When exhibitors may move into their stalls (migration 181): the venue's
    # own wall-clock day and hour. A time needs a day; `update_show` checks the
    # pair as it will be stored, since either half may arrive alone.
    stalls_open_date: Optional[date] = None
    stalls_open_time: Optional[time] = None
    # General stalling notes (migration 207), for everybody who stalls. Line
    # breaks kept; blank is stored as NULL.
    stalling_notes: Optional[str] = Field(default=None, max_length=4000)
    # General show notes (migration 184). `public_notes` is printed for
    # exhibitors; `office_notes` is the office's own and is never on ShowOut --
    # it is read through GET /shows/{id}/office-notes. Blank is stored as NULL.
    public_notes: Optional[str] = Field(default=None, max_length=5000)
    office_notes: Optional[str] = Field(default=None, max_length=20000)
    # Which health papers this show requires (migration 097). Coggins is
    # universal; a CVI follows from crossing a state line and vaccinations from
    # the venue, so those two are opt-in per show.
    requires_coggins: Optional[bool] = None
    requires_health_certificate: Optional[bool] = None
    health_certificate_valid_days: Optional[int] = Field(default=None, ge=1, le=3650)
    requires_vaccination: Optional[bool] = None
    vaccination_valid_days: Optional[int] = Field(default=None, ge=1, le=3650)
    vaccination_notes: Optional[str] = Field(default=None, max_length=2000)
    # Whether the originals have to be produced at the counter (migration 138).
    requires_physical_document_check: Optional[bool] = None
    # Which of the other desk sign-offs this show's office does (migration 160).
    requires_membership_card_check: Optional[bool] = None
    requires_horse_age_check: Optional[bool] = None
    requires_registration_papers_check: Optional[bool] = None
    # Each exhibitor and their horse against the classes they entered (migration 252).
    requires_class_eligibility_check: Optional[bool] = None

    @field_validator("public_notes", "office_notes", "stalling_notes")
    @classmethod
    def blank_notes_are_none(cls, value: Optional[str]) -> Optional[str]:
        # A box cleared down to whitespace is no note, and an empty heading on
        # the show page over it would be worse than none.
        if value is None:
            return None
        value = value.strip()
        return value or None

    @model_validator(mode="after")
    def validate_date_range(self):
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date.")
        return self

class ShowOfficeNotesOut(BaseModel):
    """The show office's own notes (migration 184), read behind `show_access`.
    Not on ShowOut, because GET /shows/{id} answers anybody."""
    office_notes: Optional[str] = None


class ShowTestingFlag(BaseModel):
    """Whether a show is testing-only (migration 221). A GaitDesk admin's to
    read and set, behind `require_admin`; never on ShowOut."""
    is_testing: bool


class UserTesterFlag(BaseModel):
    """Whether an account sees testing-only shows (migration 221). A GaitDesk
    admin's to read and set; never on UserOut, which the account reads itself."""
    is_tester: bool


class ShowOut(BaseModel):
    id: UUID
    name: str
    venue: Optional[str]
    venue_id: Optional[UUID]
    # The venue's street address on one line, for the pin that opens it in a
    # maps app. Built in `routers/shows._venue_address` -- `_serialize` builds
    # this payload by hand, so it is set there too.
    venue_address: Optional[str] = None
    # The breed associations the show runs under, in order; none at an Open show
    # (migration 256). Serialized in `routers/shows._serialize` as well.
    breed_associations: list[ShowBreedOut] = Field(default_factory=list)
    # The first of them (migration 236), for a page built before 256.
    breed_association_id: Optional[UUID] = None
    breed_association_code: Optional[str] = None
    breed_association_name: Optional[str] = None
    # The breed association's code, or "OPEN": what the show type's code was,
    # kept for the release that ships 236 so a page built before it still reads
    # one. The contract migration's release removes it.
    show_type_code: Optional[str] = None
    start_date: date
    end_date: date
    entry_deadline: Optional[date] = None
    # Migration 159. Serialized in `routers/shows._serialize` as well -- see the
    # note on `showbill_source` below.
    self_entry_closes: Optional[str] = None
    # The last day of an `on_date` answer (migration 206).
    self_entry_closes_on: Optional[date] = None
    # Whether exhibitors may enter and scratch their own classes today
    # (`self_entry.class_entry_open`). Derived, like `signup_open`.
    class_entry_open: bool = False
    # Who a back number belongs to (migration 161). Serialized in `_serialize`
    # too, for the same reason.
    back_number_per: str = "exhibitor"
    # Whether somebody not yet signed up may sign up online today
    # (`self_entry.signup_open`). Derived, so every show list can send a Sign Up
    # link to the right place without opening the show.
    signup_open: bool = False
    # Taking nobody new, and no new entries, for a reason that is not its deadline: the
    # show is locked or frozen by its organization's plan (`show_companies.signup_paused`).
    signup_paused: bool = False
    status: str
    # Migration 225. Serialized in `_serialize` too -- see `showbill_source`.
    show_number: Optional[str] = None
    region: Optional[str] = None
    places_required: Optional[int] = None
    ties_must_be_broken: bool = False
    # Migration 191: the class numbers are the bill's, kept as printed. Serialized
    # in `_serialize` too -- see `showbill_source`.
    class_numbers_as_printed: bool = False
    shavings_ban_outside: bool = False
    # Migration 194. Serialized in `_serialize` too -- see `showbill_source`.
    stall_per_horse_required: bool = False
    # Migration 209. Serialized in `_serialize` too -- see `showbill_source`.
    stall_inspection_required: bool = False
    stall_inspection_fee_cents: Optional[int] = None
    # Migration 216. Serialized in `_serialize` too.
    stall_groups_enabled: bool = False
    stall_groups_close_on: Optional[date] = None
    # Migration 210: the show's Horses & Riders answers -- horses per rider
    # and riders per horse -- None until it answers. Written by the Horses &
    # Riders step (`PUT /shows/{id}/horse-rider-rules`), the only writer.
    # Serialized in `_serialize` too.
    horse_rider_rules: Optional[dict] = None
    # Migration 181. Serialized in `_serialize` too -- see `showbill_source`.
    stalls_open_date: Optional[date] = None
    stalls_open_time: Optional[time] = None
    # Migration 207: the stall rules every period shares. Serialized in
    # `_serialize` too -- see `showbill_source`.
    stalling_notes: Optional[str] = None
    # Migration 184, for exhibitors. Serialized in `_serialize` too. The
    # office's own notes are deliberately not here: this payload is public.
    public_notes: Optional[str] = None
    # Which show bill the Show Bill button opens (migration 127). Serialized in
    # `routers/shows._serialize` as well as declared here -- that function builds
    # the payload by hand, so a column named in only one of the two reads back as
    # this default whatever is stored, and the screen that loads it would then
    # report every show as using the generated bill.
    showbill_source: str = "generated"
    requires_coggins: bool = True
    requires_health_certificate: bool = False
    health_certificate_valid_days: int = 30
    requires_vaccination: bool = False
    vaccination_valid_days: int = 365
    vaccination_notes: Optional[str] = None
    # Serialized in `routers/shows._serialize` as well as declared here -- that
    # function builds the payload by hand, so a column named in only one of the
    # two reads back as this default whatever is stored.
    requires_physical_document_check: bool = True
    # Migrations 160 and 252, and the same warning: serialized in `_serialize` too.
    requires_membership_card_check: bool = True
    requires_horse_age_check: bool = True
    requires_registration_papers_check: bool = True
    requires_class_eligibility_check: bool = False
    # Club sanctioning (NSBA, WSCA, ...), for the show bill and the exhibitor's
    # show-details screen. Forward-referenced because ShowSanctioningOut belongs
    # in the sanctioning section below rather than up here; Pydantic resolves it
    # from the module namespace on first use.
    sanctioning: list["ShowSanctioningOut"] = []
    created_at: datetime

    class Config:
        from_attributes = True


# ── Show Documents / Show Bill Source ──────────────────────────────────────────

class ShowDocumentOut(BaseModel):
    """Metadata for a file the show uploaded. Never the bytes.

    The bytes come from the download endpoint, which is the only reader that
    asks for `file_data` -- see the note on the `ShowDocument` model about why
    there is no relationship from `Show` to it.
    """
    id: UUID
    document_type: str
    original_filename: str
    mime_type: str
    file_size: int
    created_at: datetime

    class Config:
        from_attributes = True


class ShowbillOut(BaseModel):
    """What the Show Bill button will actually open.

    Two fields rather than one because the choice and the file are two separate
    facts. `source` is what the show asked for; `effective_source` is what a
    reader will get. They can only disagree by way of a document deleted outside
    the endpoint that resets the column, but a page that trusted `source` alone
    would render an empty frame in that case, and an empty frame is the one
    outcome a show bill must never be.
    """
    source: Literal["generated", "uploaded"]
    effective_source: Literal["generated", "uploaded"]
    document: Optional[ShowDocumentOut] = None


class ShowMapsOut(BaseModel):
    """The show's stall map and RV / camping map (migration 182), each the
    file's metadata or null. Both keys always present, so a page can draw a
    slot for each without asking which exist."""
    stall: Optional[ShowDocumentOut] = None
    rv: Optional[ShowDocumentOut] = None


class ShowbillSourceUpdate(BaseModel):
    """Kept out of `ShowUpdate` on purpose.

    Setting it to 'uploaded' is only valid while a SHOWBILL document is on
    record, and that is a check about another table -- so it belongs beside the
    upload endpoint rather than in the general show PATCH, where the show edit
    form would also be posting it back on every unrelated save.
    """
    source: Literal["generated", "uploaded"]


# ── Show Patterns ──────────────────────────────────────────────────────────────

class ShowPatternClassOut(BaseModel):
    """A class a pattern runs -- enough to print "12 — Youth Showmanship"."""
    id: UUID
    class_number: str
    class_name: str
    class_date: date


class ShowPatternOut(BaseModel):
    """A pattern on file, and the classes that run it. Never the bytes.

    `file_uploaded_at` is when the *current* file went up, and moves when the
    file is replaced. Every reader prints it: it is how somebody who looked at a
    pattern on Thursday can tell the judge changed it on Saturday.
    """
    id: UUID
    show_id: UUID
    name: str
    notes: Optional[str] = None
    original_filename: str
    mime_type: str
    file_size: int
    created_at: Optional[datetime] = None
    file_uploaded_at: datetime
    classes: list[ShowPatternClassOut] = Field(default_factory=list)


class ShowPatternReadOut(BaseModel):
    """What reading an uploaded pattern file did (GaitDesk Pro, `pattern_reading`).

    `patterns` is every pattern on the show afterwards, in the list's order, as
    `PUT /assignments` answers, so the screen redraws from one answer. `added`
    names the ones this file made. `assigned` counts the classes it attached;
    `kept` the classes it named that already had a pattern, which it left as
    the office had them.
    """
    patterns: list[ShowPatternOut]
    added: list[UUID]
    assigned: int
    kept: int


class ShowPatternUpdate(BaseModel):
    """Renaming a pattern or changing its notes. The file is replaced on its own
    endpoint, since that is the change an exhibitor needs to be told about."""
    name: Optional[str] = Field(default=None, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=2000)


class ShowPatternAssignment(BaseModel):
    """Point classes at a pattern, or at none (`pattern_id` null).

    One class from its row on the office's class list, or a discipline's worth
    from that group's "set all". A class runs one pattern, so each class listed
    leaves whatever pattern it ran before.
    """
    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    pattern_id: Optional[UUID] = None


class ClassCardPhotoOut(BaseModel):
    """A photo of a judge's card (migration 177). Never the bytes.

    `judge_id` is the `show_judges` assignment, as on `ResultOut`; null is the
    unattributed card.
    """
    id: UUID
    class_id: UUID
    judge_id: Optional[UUID] = None
    mime_type: str
    file_size: int
    created_at: Optional[datetime] = None


# ── Sanctioned Associations ────────────────────────────────────────────────────

class SanctionedAssociationCreate(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=200)
    is_active: bool = True

class SanctionedAssociationUpdate(BaseModel):
    code: Optional[str] = Field(default=None, max_length=20)
    name: Optional[str] = Field(default=None, max_length=200)
    is_active: Optional[bool] = None

class SanctionedAssociationOut(BaseModel):
    id: UUID
    code: str
    name: str
    is_active: bool
    created_at: datetime

    class Config:
        from_attributes = True

class SanctionedAssociationRequestCreate(BaseModel):
    requested_name: str = Field(min_length=1, max_length=200)
    show_id: Optional[UUID] = None
    notes: Optional[str] = Field(default=None, max_length=1000)

class SanctionedAssociationRequestReview(BaseModel):
    action: Literal["approve", "reject"]
    code: Optional[str] = Field(default=None, max_length=20)
    notes: Optional[str] = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def code_required_on_approve(self):
        if self.action == "approve" and not (self.code and self.code.strip()):
            raise ValueError("code is required to approve a request")
        return self

class SanctionedAssociationRequestOut(BaseModel):
    id: UUID
    requested_name: str
    requested_by_user_id: Optional[UUID]
    show_id: Optional[UUID]
    status: str
    approved_association_id: Optional[UUID]
    reviewed_at: Optional[datetime]
    reviewed_by_user_id: Optional[UUID]
    notes: Optional[str]
    created_at: datetime

    class Config:
        from_attributes = True


# ── Show Sanctioning ───────────────────────────────────────────────────────────

#: How a club's sanction fee is charged (migration 133). A subset of `FeeUnit`
#: — the same words mean the same thing on a club's fee as on the show's own,
#: which is why `billing.charge_multiplier` prices both — minus
#: `per_judge_per_entry`, which is the breed body's own assessment and belongs
#: to the show's fee catalog. Mirrors `billing.CLUB_SANCTION_UNITS`.
ClubSanctionUnit = Literal[
    'per_entry',
    'per_exhibitor',
    'per_horse',
    'per_judge_per_horse',
    'per_judge_per_exhibitor',
]

# How a class's own price is charged (migration 259). `billing.CLASS_PRICE_UNITS`.
ClassPriceUnit = Literal[ClubSanctionUnit, 'per_judge_per_entry']


class ShowSanctioningItem(BaseModel):
    association_id: UUID
    fee_amount_cents: int = Field(ge=0)
    #: Defaulted rather than required, so a caller written before migration 133
    #: enrols a club charging per class — which is what every club charged.
    fee_unit: ClubSanctionUnit = 'per_entry'

class ShowSanctioningReplace(BaseModel):
    items: list[ShowSanctioningItem] = []

class ShowSanctioningOut(BaseModel):
    association_id: UUID
    code: str
    name: str
    fee_amount_cents: int
    fee_unit: ClubSanctionUnit = 'per_entry'

    class Config:
        from_attributes = True


# ── User Invites ───────────────────────────────────────────────────────────────

class UserInviteCreate(BaseModel):
    """Somebody new for a show's staff (`account_setup.py`)."""
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    role: Literal["SCRIBE", "GATE_STEWARD", "SHOW_SECRETARY"] = "SCRIBE"
    show_id: Optional[UUID] = None
    # A show secretary, onto the staff of the organization that runs the show too, and so
    # every show it runs. Not ticked, they are a guest on this show alone.
    join_organization: bool = False

class UserInviteOut(BaseModel):
    id: UUID
    email: str
    # Migration 218: an invite from My Organizations carries no name until it is
    # accepted, when it takes the one the account has.
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    role: str
    show_id: Optional[UUID]
    # Migration 169: an invite from My Organizations, into the company or its crew.
    company_id: Optional[UUID] = None
    status: str
    expires_at: datetime
    invited_by_user_id: Optional[UUID]
    created_at: datetime
    accepted_at: Optional[datetime]
    # Migration 258: whose account it confirms, one that is on the show's staff already.
    confirms_user_id: Optional[UUID] = None

    class Config:
        from_attributes = True

class StaffAddedOut(BaseModel):
    """Somebody the office put on a show by name and email, who works it now."""
    user_id: UUID
    added_name: str
    email: str
    role: str
    # The organization whose staff they joined, when that was asked for.
    joined: Optional[str] = None
    # Their account waits to be confirmed: whether the email went (None where email is
    # not set up), and its link, for the office to share when it did not -- left out when
    # the account also works somewhere this office does not (`account_setup.reach`).
    unconfirmed: bool = False
    email_sent: Optional[bool] = None
    accept_url: Optional[str] = None

class ConfirmSentOut(BaseModel):
    """The email that confirms an account, sent again."""
    email: str
    unconfirmed: bool = True
    email_sent: Optional[bool] = None
    accept_url: Optional[str] = None

class UserInviteByTokenOut(BaseModel):
    # Migration 258: the account is made already, and choosing a password confirms it.
    confirms: bool = False
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    email: str
    role: str
    show_id: Optional[UUID]
    show_name: Optional[str]
    company_name: Optional[str] = None
    expires_at: datetime
    status: str
    # Migration 218: what the page an invite from My Organizations links to needs to
    # send the person the right way (`company_invites.py`). `has_account` says
    # whether the invited address has an account -- to whoever holds the link,
    # as a stalling-group invite does. The rest is about whoever is signed in,
    # and only when somebody is.
    company_id: Optional[UUID] = None
    kind: Optional[Literal["staff", "crew"]] = None
    has_account: bool = False
    # Migration 258: that account is one a show office made, waiting to be confirmed, so
    # there is nothing to sign in to until its own email is answered.
    confirm_first: bool = False
    signed_in: bool = False
    email_matches: bool = False
    already_joined: bool = False
    account_role: Optional[str] = None
    becomes: Optional[str] = None
    refusal: Optional[str] = None

class UserInviteAcceptBody(AcceptsTerms):
    # Migration 220: the person makes their own account here, so they tick
    # the Terms box like every sign-up form (`terms_acceptance.py`).
    password: str = Field(min_length=8, max_length=200)
    # Migration 218: an invite from My Organizations has no name, so the person
    # types theirs. A show's invite has the office's and sends none.
    first_name: Optional[str] = Field(default=None, max_length=100)
    last_name: Optional[str] = Field(default=None, max_length=100)

class UserInviteJoinOut(BaseModel):
    """An invite from My Organizations, accepted by the account it was sent to."""
    company_id: UUID
    company_name: str
    kind: Literal["staff", "crew"]
    # The account's role now, and whether accepting changed it (an exhibitor
    # who took a place on the staff or crew, keeping their exhibitor record).
    role: str
    role_changed: bool


# ── Rings ──────────────────────────────────────────────────────────────────────

class RingCreate(BaseModel):
    """A new ring by name, or one of the venue's rings by id (migration 204).
    `venue_ring_id` wins; one of the two is required."""
    name: Optional[str] = Field(default=None, max_length=100)
    venue_ring_id: Optional[UUID] = None
    sort_order: Optional[int] = None

class RingUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    sort_order: Optional[int] = None
    # Migration 204: put a ring this show alone runs on the venue's list.
    save_to_venue: bool = False

class RingOut(BaseModel):
    id: UUID
    show_id: UUID
    name: str
    sort_order: Optional[int] = None
    class_count: Optional[int] = None
    venue_ring_id: Optional[UUID] = None

    class Config:
        from_attributes = True

class VenueRingOut(BaseModel):
    """A ring at the show's venue (migration 204). `show_count` is how many
    shows run it, this one included: one nobody runs can come off the list."""
    id: UUID
    venue_id: UUID
    name: str
    sort_order: Optional[int] = None
    show_count: int = 0

class RingBulkCreate(BaseModel):
    names: list[str] = Field(min_length=1)


# ── Disciplines ────────────────────────────────────────────────────────────────
# A Discipline is the overarching riding style (Western Pleasure, Hunter Under
# Saddle, Trail, ...). Formerly Division before migration 074.

ScoreType = Literal["placement", "pattern", "time"]

class DisciplineCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: Optional[int] = None
    default_score_type: ScoreType = "placement"
    # Whose event it is (migration 257, `whose.py`): a breed association or a club the
    # show runs under, or null for an open one. Left out, the breed association's at a
    # show under one, and open at any other.
    association_id: Optional[UUID] = None

class DisciplineUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    sort_order: Optional[int] = None
    default_score_type: Optional[ScoreType] = None

class DisciplineOut(BaseModel):
    id: UUID
    show_id: UUID
    name: str
    sort_order: Optional[int] = None
    default_score_type: ScoreType = "placement"
    class_count: Optional[int] = None
    # Whose it is, and that one's code; None for an open one.
    association_id: Optional[UUID] = None
    association_code: Optional[str] = None

    class Config:
        from_attributes = True

class DisciplineRowIn(BaseModel):
    """An event picked off an association's list, with how the list scores it."""
    name: str = Field(min_length=1, max_length=100)
    default_score_type: Optional[ScoreType] = None


class DisciplineBulkCreate(BaseModel):
    names: list[str] = Field(default_factory=list)
    # The same, picked off an association's list (2026-12-30).
    rows: list[DisciplineRowIn] = Field(default_factory=list)
    # As on `DisciplineCreate`, for all of them.
    association_id: Optional[UUID] = None

    @model_validator(mode="after")
    def _some(self):
        if not (self.names or self.rows):
            raise ValueError("Name at least one event.")
        return self


# ── Divisions ──────────────────────────────────────────────────────────────────
# A Division is an age/skill bracket within a Discipline (e.g. "10 & Under",
# "Walk-Trot", "Amateur"). Formerly Section before migration 074.

class _DivisionAges(BaseModel):
    # The riders' ages a division is for, in years (migration 212). None on a
    # side is no bound there.
    age_min: Optional[int] = Field(default=None, ge=1, le=120)
    age_max: Optional[int] = Field(default=None, ge=1, le=120)

    @model_validator(mode="after")
    def _ages_in_order(self):
        if self.age_min is not None and self.age_max is not None and self.age_min > self.age_max:
            raise ValueError("The youngest age is older than the oldest.")
        return self


class DivisionCreate(_DivisionAges):
    name: str = Field(min_length=1, max_length=100)
    sort_order: Optional[int] = None
    discipline_ids: list[UUID] = Field(default_factory=list)
    # Whose division it is, as on `DisciplineCreate`.
    association_id: Optional[UUID] = None

class DivisionUpdate(_DivisionAges):
    # `age_min` / `age_max` sent as null clear that side; left out, they stay.
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    sort_order: Optional[int] = None
    discipline_ids: Optional[list[UUID]] = None

class DivisionOut(BaseModel):
    id: UUID
    show_id: UUID
    name: str
    sort_order: Optional[int] = None
    class_count: Optional[int] = None
    discipline_ids: list[UUID] = Field(default_factory=list)
    age_min: Optional[int] = None
    age_max: Optional[int] = None
    # The name with its ages, for a division shown on its own: "Jr. (11-13)".
    label: Optional[str] = None
    # Whose it is, and that one's code; None for an open one.
    association_id: Optional[UUID] = None
    association_code: Optional[str] = None

    @model_validator(mode='before')
    @classmethod
    def derive_discipline_ids(cls, v):
        if isinstance(v, dict):
            return v
        disciplines = getattr(v, 'disciplines', None)
        return {
            'id': v.id,
            'show_id': v.show_id,
            'name': v.name,
            'sort_order': v.sort_order,
            'class_count': getattr(v, 'class_count', None),
            'discipline_ids': [d.id for d in (disciplines or [])],
            'age_min': getattr(v, 'age_min', None),
            'age_max': getattr(v, 'age_max', None),
            'label': division_label(v.name, getattr(v, 'age_min', None), getattr(v, 'age_max', None)),
            'association_id': getattr(v, 'association_id', None),
        }

    class Config:
        from_attributes = True

class DivisionRowIn(_DivisionAges):
    """A division picked off an association's list: the riders' ages it is for, and how
    that association counts them, left out for on January 1."""
    name: str = Field(min_length=1, max_length=100)
    age_as_of: Optional[Literal["date", "calendar_year", "show_day"]] = None


class DivisionBulkCreate(BaseModel):
    names: list[str] = Field(default_factory=list)
    # The same, picked off an association's list (2026-12-30).
    rows: list[DivisionRowIn] = Field(default_factory=list)
    discipline_ids: list[UUID] = Field(default_factory=list)
    # Whose they are, as on `DisciplineCreate`, for all of them.
    association_id: Optional[UUID] = None

    @model_validator(mode="after")
    def _some(self):
        if not (self.names or self.rows):
            raise ValueError("Name at least one division.")
        return self


# ── Standard rings, disciplines, divisions (lookup) ───────────────────────────

class StandardRingOut(BaseModel):
    id: UUID
    name: str
    sort_order: int

    class Config:
        from_attributes = True

class StandardDisciplineOut(BaseModel):
    id: UUID
    breed_association_id: Optional[UUID] = None
    name: str
    sort_order: int
    default_score_type: ScoreType = "placement"

    class Config:
        from_attributes = True

class StandardDivisionOut(BaseModel):
    id: UUID
    breed_association_id: Optional[UUID] = None
    name: str
    sort_order: int

    class Config:
        from_attributes = True


class StandardClassOut(BaseModel):
    id: UUID
    breed_association_id: UUID
    standard_discipline_id: UUID
    standard_division_id: UUID
    class_code: Optional[str] = None
    class_name: str
    default_score_type: ScoreType = "placement"
    default_entry_fee_cents: int = 0
    sort_order: int

    class Config:
        from_attributes = True


# ── Standard Setup catalog ─────────────────────────────────────────────────────

class StandardCatalogDiscipline(BaseModel):
    id: UUID
    name: str
    sort_order: int
    default_score_type: ScoreType = "placement"


class StandardCatalogDivision(BaseModel):
    id: UUID
    name: str
    sort_order: int


class StandardCatalogCell(BaseModel):
    """One (discipline × division) cell in the matrix. May contain >=1 classes."""
    standard_discipline_id: UUID
    standard_division_id: UUID
    classes: list[StandardClassOut]


class StandardCatalogOut(BaseModel):
    """Everything the Setup matrix UI needs in a single payload."""
    breed_association_id: UUID
    breed_association_code: str
    disciplines: list[StandardCatalogDiscipline]
    divisions: list[StandardCatalogDivision]
    cells: list[StandardCatalogCell]


# ── Setup apply (idempotent matrix-pick → per-show rows) ───────────────────────

class SetupApplyRing(BaseModel):
    """One ring to ensure exists on the show. If id is given, treat as existing."""
    id: Optional[UUID] = None
    name: str = Field(min_length=1, max_length=120)
    sort_order: Optional[int] = None


class SetupApplyPick(BaseModel):
    """Pick a specific standard class (creates the class + disc/div/membership)
    or pick a whole cell (creates disc/div/membership only, no class).
    """
    standard_class_id: Optional[UUID] = None
    standard_discipline_id: Optional[UUID] = None
    standard_division_id: Optional[UUID] = None

    @model_validator(mode='after')
    def _check_either(self):
        if self.standard_class_id is None and (
            self.standard_discipline_id is None or self.standard_division_id is None
        ):
            raise ValueError(
                "Must provide standard_class_id OR both standard_discipline_id and standard_division_id"
            )
        return self


class SetupApplyRequest(BaseModel):
    rings: list[SetupApplyRing] = Field(default_factory=list)
    picks: list[SetupApplyPick] = Field(default_factory=list)


class SetupApplyResult(BaseModel):
    created_ring_ids: list[UUID] = Field(default_factory=list)
    created_discipline_ids: list[UUID] = Field(default_factory=list)
    created_division_ids: list[UUID] = Field(default_factory=list)
    created_class_ids: list[UUID] = Field(default_factory=list)


# ── Classes ────────────────────────────────────────────────────────────────────

class ClassCreate(BaseModel):
    ring_id: Optional[UUID] = None
    discipline_id: UUID
    division_id: UUID
    class_name: str = Field(min_length=1, max_length=200)
    class_date: date
    status: Literal["OPEN", "CLOSED"] = "OPEN"
    # Omit to derive from discipline.default_score_type at creation time.
    score_type: Optional[ScoreType] = None
    entry_fee_cents: int = Field(default=0, ge=0)
    # Omit to derive from the class name at creation time -- a "Grand & Reserve"
    # class is called back from the qualifying classes, never entered.
    entered_by_qualification: Optional[bool] = None
    # Ridden by a team of this many riders (migration 192). Omit to derive from
    # the class name ("Tandem Bareback" is 2); send null for one rider.
    team_size: Optional[int] = Field(default=None, ge=2, le=12)

class ClassUpdate(BaseModel):
    ring_id: Optional[UUID] = None
    discipline_id: Optional[UUID] = None
    division_id: Optional[UUID] = None
    class_name: Optional[str] = Field(default=None, max_length=200)
    class_date: Optional[date] = None
    status: Optional[Literal["OPEN", "CLOSED"]] = None
    score_type: Optional[ScoreType] = None
    entry_fee_cents: Optional[int] = Field(default=None, ge=0)
    entry_fee_unit: Optional[ClassPriceUnit] = None
    # Entered by placing rather than by signing up (migration 129). Derived
    # from the class name at creation; this is how it is corrected.
    entered_by_qualification: Optional[bool] = None
    # Only on a show whose numbers are the bill's (`class_numbers_as_printed`);
    # elsewhere the number is the class's place in the running order. Blank
    # for no number.
    class_number: Optional[str] = Field(default=None, max_length=20)
    # Free to enter (migration 166). Setting it holds `entry_fee_cents` at 0;
    # pricing a free class is refused until it is unset.
    is_free: Optional[bool] = None
    # Which pattern, in the judge’s words (migration 120). The file exhibitors
    # read ahead is assigned through `show_pattern_classes` (migration 146).
    pattern_notes: Optional[str] = Field(default=None, max_length=2000)
    # Which card shape this class is judged on (migration 122). Null means the
    # scribe types a total, which is how a rail class still works.
    judging_system_id: Optional[UUID] = None
    # Ridden by a team of this many riders (migration 192); null for one rider.
    # Derived from the name when the class was created; this corrects it.
    team_size: Optional[int] = Field(default=None, ge=2, le=12)

class ClassPatternPost(BaseModel):
    """Recording that a class’s pattern has gone up.

    `posted` rather than a timestamp from the caller: the fact is that it is up
    now, and letting a client name the minute would let a class claim it met the
    one-hour rule after the fact. Setting it false takes the posting back, which
    is what a steward needs when they ticked the wrong class.
    """
    posted: bool = True
    pattern_notes: Optional[str] = Field(default=None, max_length=2000)

class ClassPatternStatus(BaseModel):
    """Whether a class’s pattern is up, and which one.

    No “how long before the class” figure: `classes` carries a date and no start
    time, so there is nothing to measure the rule’s hour back from. Reporting a
    number the app cannot derive would be worse than reporting none.
    """
    class_id: UUID
    pattern_posted_at: Optional[datetime] = None
    pattern_notes: Optional[str] = None

class ClassReorder(BaseModel):
    class_ids: list[UUID]

class ClassNumbering(BaseModel):
    """How the office numbers a show's classes: typed by hand (true) or
    system-generated down the running order (false). See `class_numbers.py`."""
    class_numbers_as_printed: bool

class ClassBulkDelete(BaseModel):
    """Classes to take off the schedule in one go.

    Capped well above any real schedule (the largest fixture here is 172
    classes) so a malformed request cannot ask the renumber to walk an
    unbounded list.
    """

    class_ids: list[UUID] = Field(min_length=1, max_length=1000)


class ClassBulkDay(BaseModel):
    """The ticked classes, and the show day they move to."""
    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    class_date: date


class ClassBulkRepeat(BaseModel):
    """The ticked classes, and the show day they run on again."""
    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    class_date: date


class ClassesRepeatedOut(BaseModel):
    class_date: date
    #: The new classes.
    class_ids: list[UUID] = Field(default_factory=list)
    #: The names left out: that day already runs a class of each.
    already: list[str] = Field(default_factory=list)


class CustomClassCreate(BaseModel):
    """*Add your own class* on a show's Classes tab: a division, an event and a class name the
    office types, on one or more of the show's days. Whose it is, is one of the show's
    associations, or nobody's for an open class."""
    model_config = ConfigDict(str_strip_whitespace=True)

    division: str = Field(min_length=1, max_length=100)
    event: str = Field(min_length=1, max_length=100)
    class_name: str = Field(min_length=1, max_length=200)
    class_dates: list[date] = Field(min_length=1, max_length=60)
    association_id: Optional[UUID] = None
    #: Must qualify: exhibitors cannot enter it themselves.
    entered_by_qualification: bool = False


class ClassBulkAssociation(BaseModel):
    """Whose the ticked classes are (`class_association.give_to`): a breed association or
    a club the show runs under, or null for open classes. Each takes the code its
    association's list has for it. Sent for one class, `association_class_code` is that
    class's code on the list, or null for none."""
    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    association_id: Optional[UUID]
    association_class_code: Optional[str] = Field(default=None, max_length=50)


class ClassBulkRing(BaseModel):
    """Classes to run in one ring, set in one go from the schedule's
    ticked rows. Capped like `ClassBulkDelete`."""

    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    ring_id: UUID


class ClassBulkTeamSize(BaseModel):
    """Classes to ride with one number of riders (migration 192), set in one go
    from the schedule's ticked rows. Null is one rider, as on a class.
    Capped like `ClassBulkDelete`."""

    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    team_size: Optional[int] = Field(default=None, ge=2, le=12)


class ClassBulkEntryFee(BaseModel):
    """One price for a group of classes, set from the Show Fees step's class
    prices ("every $20 class is now $22"), and how it is charged. Without
    `entry_fee_unit` each class keeps the one it has. Capped like
    `ClassBulkDelete`."""

    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    entry_fee_cents: int = Field(ge=0, le=10_000_000)
    entry_fee_unit: Optional[ClassPriceUnit] = None


class ClassScoringApply(BaseModel):
    """One card type, applied to one class or to every class ticked at once
    (migration 155). `judging_system_id` is the judge's-card sheet: sent (even
    as null) it is set; left out, a sheet a class already carries is kept where
    it still fits the new card type and cleared where it does not."""

    class_ids: list[UUID] = Field(min_length=1, max_length=1000)
    card_type: str
    judging_system_id: Optional[UUID] = None


class ClassSanctioningReplace(BaseModel):
    """The classes one club sanctions at this show — the whole set, every time.

    Replace rather than add/remove for the same reason `ShowSanctioningReplace`
    is: the screen holds a set of ticked boxes, and sending the set it now holds
    cannot leave a stale row behind the way a stream of deltas can.

    What the club charges comes with it (2026-12-29), so the Club Fees & Classes
    step saves one club at a time and never says which clubs the show has, which
    is Step 1's to say. A fee or a unit left out stays as it is.
    """

    class_ids: list[UUID] = Field(default_factory=list)
    fee_amount_cents: Optional[int] = Field(default=None, ge=0)
    fee_unit: Optional[ClubSanctionUnit] = None


class ClassSanctioningOut(BaseModel):
    """One club's sanctioned-class list, with the fee that makes it cost money."""

    association_id: UUID
    code: str
    name: str
    fee_amount_cents: int
    fee_unit: ClubSanctionUnit = 'per_entry'
    class_ids: list[UUID] = Field(default_factory=list)


class ClassAssociationCreate(BaseModel):
    breed_association_id: UUID
    association_class_code: Optional[str] = Field(default=None, max_length=50)

class ClassAssociationOut(BaseModel):
    id: UUID
    class_id: UUID
    breed_association_id: UUID
    breed_association_code: Optional[str] = None
    breed_association_name: Optional[str] = None
    association_class_code: Optional[str] = None
    created_at: datetime

    @model_validator(mode='before')
    @classmethod
    def extract_association(cls, v):
        if isinstance(v, dict):
            return v
        association = getattr(v, 'association', None)
        return {
            'id': v.id,
            'class_id': v.class_id,
            'breed_association_id': v.breed_association_id,
            'breed_association_code': association.code if association else None,
            'breed_association_name': association.name if association else None,
            'association_class_code': v.association_class_code,
            'created_at': v.created_at,
        }

    class Config:
        from_attributes = True

class ClassOut(BaseModel):
    id: UUID
    show_id: UUID
    ring_id: Optional[UUID]
    discipline_id: UUID
    division_id: UUID
    class_number: str
    class_name: str
    class_date: date
    status: str
    score_type: str = "placement"
    entry_fee_cents: int = 0
    # How that price is charged (migration 259): `billing.CLASS_PRICE_UNITS`.
    entry_fee_unit: str = "per_entry"
    # Entered by placing in a qualifying class rather than by signing up
    # (migration 129). The exhibitor picker drops these; the desk keeps them.
    entered_by_qualification: bool = False
    # Free to enter (migration 166): no fee, and no per-class, per-horse,
    # office or club charge counts it. See `billing.is_free_class`.
    is_free: bool = False
    # Whether its placings earn high-point points (migration 167).
    high_point_eligible: bool = True
    # Ridden by a team of this many riders (migration 192); None for one rider.
    team_size: Optional[int] = None
    gate_status: str = "pending"
    results_published_at: Optional[datetime] = None
    pattern_posted_at: Optional[datetime] = None
    pattern_notes: Optional[str] = None
    # Which card shape this class is judged on (migration 122). Null means the
    # scribe types a total, which is how a rail class still works.
    judging_system_id: Optional[UUID] = None
    # The card type the office chose (migration 155), or None. What the class is
    # actually placed by is `effective_card_type` on the class list, which
    # derives one where this is unset or no longer agrees with `score_type`.
    card_type: Optional[str] = None
    sort_order: Optional[int] = None
    associations: list[ClassAssociationOut] = []
    created_at: datetime

    class Config:
        from_attributes = True


# ── Show Fees ─────────────────────────────────────────────────────────────────

# Three families, and which one a unit belongs to is the whole of what it means
# — see the COMMENT migration 112 puts on `show_fees.unit`.
#
#   reserved  — per_stall / per_bag / per_night / per_day / per_show.
#               Quantities the exhibitor books at sign-up; billed through
#               `show_entry_reservations` and the only family that may carry an
#               early rate.
#   automatic — per_exhibitor / per_horse / per_judge_per_horse /
#               per_judge_per_exhibitor / per_judge_per_entry. Charged to every
#               exhibitor with entries, derived from their entries, their
#               distinct horses and the size of the judge panel.
#   neither   — flat / per_entry / per_class_per_horse / percent_of_entry.
#               Published price-list text; they bill nobody, because either the
#               occurrence is not derivable (`flat`) or `classes.entry_fee_cents`
#               already charges it (`per_entry` and friends).
#
# `per_judge` was split into the two compound units in migration 112: "per
# judge" alone does not say what it multiplies, and the two readings differ by
# however many horses somebody brought.
FeeUnit = Literal[
    'flat',
    'per_entry',
    'per_exhibitor',
    'per_horse',
    'per_judge_per_horse',
    'per_judge_per_exhibitor',
    # APHA SC-125.B's assessment "per entry per show (Judge)" (migration 125).
    # Distinct from `per_entry`, which is class-fee vocabulary and bills nobody.
    'per_judge_per_entry',
    'per_class_per_horse',
    'per_night',
    'per_day',
    'per_stall',
    'per_bag',
    'per_show',
    'percent_of_entry',
    # An All Day fee (migration 186): a cap on class entry fees, charged in
    # their place where they come to more. One horse or one exhibitor, each
    # show day or the whole show. See `billing.all_day_lines`.
    'all_day_per_horse',
    'all_day_per_exhibitor',
    'all_show_per_horse',
    'all_show_per_exhibitor',
]


# What a per_stall line sells (migration 194). See `stabling.stall_kind_of`.
StallKind = Literal['box', 'tie', 'tack', 'add_on']


class ShowFeeCreate(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=200)
    amount_cents: int = Field(default=0, ge=0)
    unit: FeeUnit
    notes: Optional[str] = Field(default=None, max_length=500)
    sort_order: int = 0
    # Early-bird pair. The router rejects one without the other, and rejects an
    # early rate above the standard rate — see routers/show_fees.py.
    early_amount_cents: Optional[int] = Field(default=None, ge=0)
    early_deadline: Optional[date] = None
    # The hour on the deadline day (migration 190), local wall-clock; display only.
    early_deadline_time: Optional[time] = None
    # The fewest of this line an exhibitor may reserve once they reserve any
    # (migration 128). Only meaningful on a reservable unit, which the router
    # checks -- the unit families live in billing.py, not in the schema.
    min_quantity: int = Field(default=0, ge=0, le=999)
    # Which classes this charge applies to (migration 137). Empty means the
    # whole schedule, which is the ordinary case; a list narrows it. Only
    # meaningful on an automatic or per-class unit -- the router refuses one
    # elsewhere, since the unit families live in billing.py.
    class_ids: list[UUID] = Field(default_factory=list)
    # On a per_stall line only (migration 194): what it sells, the stall
    # period it is sold for (None is the whole show), and on a tack stall the
    # horse stalls each one needs. The router refuses them on any other unit.
    # An unset kind is read from the line -- see `stabling.stall_kind_of`.
    stall_kind: Optional[StallKind] = None
    stall_period_id: Optional[UUID] = None
    horses_per_tack_stall: Optional[int] = Field(default=None, ge=1, le=20)
    # When holders may move in (migration 195), on a per-stall line -- the
    # Early Move-In Pass. Venue wall-clock; a time needs a day.
    move_in_date: Optional[date] = None
    move_in_time: Optional[time] = None
    # When that window closes (migration 203); an end needs a start.
    move_in_end_date: Optional[date] = None
    move_in_end_time: Optional[time] = None
    # Booked at most once and priced per exhibitor (migration 196); an add-on
    # such as the pass only.
    one_per_exhibitor: bool = False
    # Whose classes it counts (migration 261), on an automatic unit: one of the breed
    # associations the show runs under. None is every class.
    association_id: Optional[UUID] = None


class ShowFeeUpdate(BaseModel):
    code: Optional[str] = Field(default=None, max_length=64)
    label: Optional[str] = Field(default=None, max_length=200)
    amount_cents: Optional[int] = Field(default=None, ge=0)
    unit: Optional[FeeUnit] = None
    notes: Optional[str] = Field(default=None, max_length=500)
    sort_order: Optional[int] = None
    early_amount_cents: Optional[int] = Field(default=None, ge=0)
    early_deadline: Optional[date] = None
    # The hour on the deadline day (migration 190), local wall-clock; display only.
    early_deadline_time: Optional[time] = None
    min_quantity: Optional[int] = Field(default=None, ge=0, le=999)
    # Omitted leaves the scope alone; [] clears it back to the whole
    # schedule. `exclude_unset` on the update is what makes those two
    # different, the same way it does for every other field here.
    class_ids: Optional[list[UUID]] = None
    # Migration 194, per_stall lines only. Omitted leaves each alone; null
    # clears it (a kind back to "read from the line", a period back to the
    # whole show, a tack minimum to none).
    stall_kind: Optional[StallKind] = None
    stall_period_id: Optional[UUID] = None
    horses_per_tack_stall: Optional[int] = Field(default=None, ge=1, le=20)
    # Migrations 195 and 203. Omitted leaves them alone; clearing a day clears
    # its hour, and clearing the start clears the end.
    move_in_date: Optional[date] = None
    move_in_time: Optional[time] = None
    move_in_end_date: Optional[date] = None
    move_in_end_time: Optional[time] = None
    one_per_exhibitor: Optional[bool] = None
    # Omitted leaves it alone; null is back to every class.
    association_id: Optional[UUID] = None


class ShowFeeOut(BaseModel):
    id: UUID
    show_id: UUID
    code: str
    label: str
    amount_cents: int
    unit: FeeUnit
    notes: Optional[str] = None
    sort_order: int
    early_amount_cents: Optional[int] = None
    early_deadline: Optional[date] = None
    # The hour on the deadline day (migration 190), local wall-clock; display only.
    early_deadline_time: Optional[time] = None
    min_quantity: int = 0
    created_at: datetime
    # How many exhibitors have booked a quantity against this row. Filled in by
    # the staff list endpoint only; it stays 0 on the public price list, which
    # has no business reporting how many people have entered. Defaulted rather
    # than required so `from_attributes` still works on a bare ORM row.
    reserved_count: int = 0
    # The classes this charge is narrowed to, empty for the whole schedule.
    class_ids: list[UUID] = Field(default_factory=list)
    # Migration 194, on a per_stall line. `stall_kind` is what the line sells,
    # stated or read from the line (`ShowFee.stall_kind_effective`), so no
    # screen repeats the reading; null on anything not priced per stall.
    stall_kind: Optional[StallKind] = Field(
        default=None, validation_alias=AliasChoices("stall_kind_effective", "stall_kind")
    )
    stall_period_id: Optional[UUID] = None
    horses_per_tack_stall: Optional[int] = None
    # When holders may move in (migration 195): the Early Move-In Pass's own
    # day, and when that window closes (migration 203).
    move_in_date: Optional[date] = None
    move_in_time: Optional[time] = None
    move_in_end_date: Optional[date] = None
    move_in_end_time: Optional[time] = None
    # Priced and booked once per exhibitor rather than per stall (migration 196).
    one_per_exhibitor: bool = False
    # Whose classes it counts (migration 261); null is every class.
    association_id: Optional[UUID] = None
    association_code: Optional[str] = None

    @field_validator("one_per_exhibitor", mode="before")
    @classmethod
    def _unset_is_not_per_exhibitor(cls, value):
        # A row built in memory has no server default yet; unset is the
        # ordinary per-stall pass.
        return bool(value)

    class Config:
        from_attributes = True


# ── Stall periods (migration 194) ─────────────────────────────────────────────

class StallPeriodIn(BaseModel):
    """One stall period as the Lodging step sends it. `id` names a period
    already on the show; none makes a new one. Wall-clock at the venue."""
    id: Optional[UUID] = None
    name: str = Field(min_length=1, max_length=60)
    move_in_date: date
    move_in_time: Optional[time] = None
    move_out_date: date
    move_out_time: Optional[time] = None
    move_out_note: Optional[str] = Field(default=None, max_length=200)
    # Move-in notes for exhibitors for this period (migration 199). Line breaks
    # kept, edges trimmed; blank is NULL.
    move_in_notes: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("move_in_notes")
    @classmethod
    def blank_move_in_notes_are_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None


class StallPeriodsPut(BaseModel):
    """The show's whole list, in order. A period left out is deleted, and any
    stall line sold for it becomes a whole-show line."""
    periods: list[StallPeriodIn] = Field(default_factory=list, max_length=12)


class StallPeriodOut(BaseModel):
    id: UUID
    show_id: UUID
    name: str
    move_in_date: date
    move_in_time: Optional[time] = None
    move_out_date: date
    move_out_time: Optional[time] = None
    move_out_note: Optional[str] = None
    move_in_notes: Optional[str] = None
    sort_order: int

    class Config:
        from_attributes = True


class StallCheckOut(BaseModel):
    """One thing about an exhibitor's stalls the show would want to know
    (`stabling.stall_checks`). A flag, never a refusal. The fields used depend
    on `code`."""
    code: Literal["HORSE_STALLS_SHORT", "TACK_STALL_HORSES", "PASS_WITHOUT_STALL"]
    # HORSE_STALLS_SHORT: the days these horses show on fewer horse stalls.
    dates: list[date] = Field(default_factory=list)
    horses: list[str] = Field(default_factory=list)
    stalls: Optional[int] = None
    # TACK_STALL_HORSES: the tack stall line, its period, and the shortfall.
    show_fee_id: Optional[UUID] = None
    label: Optional[str] = None
    period: Optional[str] = None
    tack_stalls: Optional[int] = None
    horses_per_tack_stall: Optional[int] = None
    horse_stalls: Optional[int] = None
    # PASS_WITHOUT_STALL: the passes booked, and whether one covers them all.
    passes: Optional[int] = None
    one_per_exhibitor: Optional[bool] = None
    # The stalling group whose stalls and horses were counted (migration 216),
    # or None where they are one exhibitor's.
    group: Optional[str] = None


# ── Show Judges ────────────────────────────────────────────────────────────────

class JudgeAssociationOut(BaseModel):
    id: UUID
    code: str
    name: str

    class Config:
        from_attributes = True


# One of a judge's types, and one of their certifications, as their association
# words it. Two lists, neither needing the other (migration 242).
JudgeTypeName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
JudgeCertificationName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class JudgeCardDetails(BaseModel):
    """What an association's own list says of a judge it has carded (migration 265)."""
    association_id: UUID
    judge_number: Optional[str] = Field(default=None, max_length=50)
    status: Optional[str] = Field(default=None, max_length=100)
    year_approved: Optional[int] = Field(default=None, ge=1900, le=2100)
    shows_judged: Optional[int] = Field(default=None, ge=0, le=100_000)
    listed_on: Optional[date] = None

    class Config:
        from_attributes = True


class JudgeCreate(BaseModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: Optional[str] = Field(default=None, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=50)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    country: Optional[str] = Field(default=None, max_length=100)
    judge_types: list[JudgeTypeName] = Field(default_factory=list, max_length=50)
    certifications: list[JudgeCertificationName] = Field(default_factory=list, max_length=50)
    association_ids: list[UUID] = []
    phone2: Optional[str] = Field(default=None, max_length=50)
    address: Optional[str] = Field(default=None, max_length=300)
    postal_code: Optional[str] = Field(default=None, max_length=20)
    cards: list[JudgeCardDetails] = Field(default_factory=list, max_length=50)


class JudgeUpdate(BaseModel):
    first_name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    last_name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    email: Optional[str] = Field(default=None, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=50)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    country: Optional[str] = Field(default=None, max_length=100)
    # Each the whole list when sent; left alone when not.
    judge_types: Optional[list[JudgeTypeName]] = Field(default=None, max_length=50)
    certifications: Optional[list[JudgeCertificationName]] = Field(default=None, max_length=50)
    association_ids: Optional[list[UUID]] = None
    phone2: Optional[str] = Field(default=None, max_length=50)
    address: Optional[str] = Field(default=None, max_length=300)
    postal_code: Optional[str] = Field(default=None, max_length=20)
    # The details of the cards named; a card not named keeps its own.
    cards: Optional[list[JudgeCardDetails]] = Field(default=None, max_length=50)
    is_active: Optional[bool] = None


class JudgeOut(BaseModel):
    id: UUID
    first_name: str
    last_name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    country: Optional[str] = None
    judge_types: list[str] = []
    certifications: list[str] = []
    is_active: bool = True
    associations: list[JudgeAssociationOut] = []
    phone2: Optional[str] = None
    # A GaitDesk admin's alone to read.
    address: Optional[str] = None
    postal_code: Optional[str] = None
    cards: list[JudgeCardDetails] = []
    # The login, if this judge has one (migration 135). `user_email` is the
    # address they sign in with and is not `email` above, which is the contact
    # address the show office holds for them.
    user_id: Optional[UUID] = None
    user_email: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class JudgeSearchOut(BaseModel):
    """What a registry search found: how many in all, and the first of them."""
    total: int
    judges: list[JudgeOut]


class JudgeSearchOptions(BaseModel):
    """What the registry can be narrowed by, and how many judges it holds."""
    total: int
    active: int
    judge_types: list[str]
    states: list[str]


class JudgeUserCreate(BaseModel):
    """Give a registry judge a login (migration 135).

    The name is read off the registry row rather than accepted here — the judge
    already exists and the account is for that person, so a second spelling of
    their name would be a second person as far as every screen is concerned.
    `email` is optional only because the registry row may already carry one;
    with neither there is nothing to sign in with.
    """
    email: Optional[str] = Field(default=None, max_length=200)
    password: str = Field(min_length=8, max_length=200)


class ShowJudgeCreate(BaseModel):
    """Assign an existing registry judge to the show. Details are read from the
    registry — the show never restates them."""
    judge_id: UUID
    sort_order: int = 0


class ShowJudgeUpdate(BaseModel):
    sort_order: Optional[int] = None


class PublicShowJudgeOut(BaseModel):
    """A show's judges as the program lists them — names only.

    Placings are published per judge, so the public results screens need to
    label the columns. That needs the name and nothing else: email and phone
    stay on the staff endpoint.
    """
    id: UUID
    judge_id: UUID
    first_name: str
    last_name: str
    sort_order: Optional[int] = None

    class Config:
        from_attributes = True


class ShowJudgeOut(BaseModel):
    id: UUID
    show_id: UUID
    judge_id: UUID
    # Flattened from the registry for display; not stored on show_judges.
    first_name: str
    last_name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    country: Optional[str] = None
    judge_types: list[str] = []
    certifications: list[str] = []
    associations: list[JudgeAssociationOut] = []
    sort_order: Optional[int] = None
    created_at: datetime

    class Config:
        from_attributes = True


# ── Users ──────────────────────────────────────────────────────────────────────

class UserCreate(BaseModel):
    role: str = Field(min_length=1, max_length=20)
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: EmailStr

class UserOut(BaseModel):
    id: UUID
    role: str
    first_name: str
    last_name: str
    full_name: str
    email: str
    last_login_at: Optional[datetime] = None
    is_approved: bool
    created_at: datetime

    class Config:
        from_attributes = True


class AdminUserOut(UserOut):
    """UserOut and what only a GaitDesk admin reads about an account: whether it
    sees testing-only shows (migration 221). For the admin's list of users."""
    is_tester: bool = False


class UserSearchOut(BaseModel):
    """What the admin's Users search found: how many in all, and the first of them."""
    total: int
    users: list[AdminUserOut]


class UserRoleCount(BaseModel):
    role: str
    users: int


class UserSearchOptions(BaseModel):
    """How many accounts there are, how many of each role, and how many are
    waiting for approval."""
    total: int
    pending: int
    roles: list[UserRoleCount]


class StaffPickOut(BaseModel):
    """A person in a staff picker: who they are, and the address that tells two
    people of one name apart. Not `UserOut`: when somebody last signed in and
    whether their account is locked are an admin's to know."""
    id: UUID
    role: str
    first_name: str
    last_name: str
    full_name: str
    email: str

    class Config:
        from_attributes = True


# ── Horse Documents ─────────────────────────────────────────────────────────────

DOC_TYPE_LABELS = {
    'COGGINS': 'Coggins Test (EIA)',
    'VACCINATION': 'Vaccination Records',
    'HEALTH_CERTIFICATE': 'Health Certificate (CVI)',
    'REGISTRATION': 'Registration & Membership',
}

# ── Exhibitor Documents ──────────────────────────────────────────────────────────

EXHIBITOR_DOC_TYPE_LABELS = {
    'MEMBERSHIP_CARD': 'Membership Card',
    'AMATEUR_CARD': 'Amateur Card',
    'YOUTH_CARD': 'Youth Card',
    'MEDICAL': 'Medical Documentation',
    'IDENTIFICATION': 'Identification',
    'OTHER': 'Other',
}

class ExhibitorDocumentOut(BaseModel):
    id: UUID
    exhibitor_id: UUID
    document_type: str
    document_type_label: Optional[str] = None
    original_filename: str
    mime_type: str
    file_size: int
    issue_date: Optional[date] = None
    expiry_date: Optional[date] = None
    association_id: Optional[UUID] = None
    association_code: Optional[str] = None
    association_name: Optional[str] = None
    association_type: Optional[AssociationType] = None
    uploaded_by_user_id: Optional[UUID] = None
    created_at: datetime

    @model_validator(mode='before')
    @classmethod
    def add_label(cls, v):
        if isinstance(v, dict):
            return v
        assoc = getattr(v, 'association', None)
        return {
            'id': v.id,
            'exhibitor_id': v.exhibitor_id,
            'document_type': v.document_type,
            'document_type_label': EXHIBITOR_DOC_TYPE_LABELS.get(v.document_type, v.document_type),
            'original_filename': v.original_filename,
            'mime_type': v.mime_type,
            'file_size': v.file_size,
            'issue_date': v.issue_date,
            'expiry_date': v.expiry_date,
            'association_id': v.association_id,
            'association_code': assoc.code if assoc else None,
            'association_name': assoc.name if assoc else None,
            'association_type': assoc.association_type if assoc else None,
            'uploaded_by_user_id': v.uploaded_by_user_id,
            'created_at': v.created_at,
        }

    class Config:
        from_attributes = True


class ExhibitorDocumentUpdate(BaseModel):
    association_id: Optional[UUID] = None
    issue_date: Optional[date] = None
    expiry_date: Optional[date] = None
    clear_association: bool = False
    clear_issue_date: bool = False
    clear_expiry_date: bool = False


class HorseDocumentOut(BaseModel):
    id: UUID
    horse_id: UUID
    document_type: str
    document_type_label: Optional[str] = None
    original_filename: str
    mime_type: str
    file_size: int
    issue_date: Optional[date] = None
    expiry_date: Optional[date] = None
    # Which registry a certificate is from, where that is known (migration 243).
    association_id: Optional[UUID] = None
    uploaded_by_user_id: Optional[UUID] = None
    created_at: datetime

    @model_validator(mode='before')
    @classmethod
    def add_label(cls, v):
        if isinstance(v, dict):
            return v
        return {
            'id': v.id,
            'horse_id': v.horse_id,
            'document_type': v.document_type,
            'document_type_label': DOC_TYPE_LABELS.get(v.document_type, v.document_type),
            'original_filename': v.original_filename,
            'mime_type': v.mime_type,
            'file_size': v.file_size,
            'issue_date': v.issue_date,
            'expiry_date': v.expiry_date,
            'association_id': v.association_id,
            'uploaded_by_user_id': v.uploaded_by_user_id,
            'created_at': v.created_at,
        }

    class Config:
        from_attributes = True


# ── Show bill imports (migration 141) ────────────────────────────────────────────

class ShowBillImportOut(BaseModel):
    """One read of an uploaded show bill, as the review screen polls it.

    `extracted` is what the model read and `resolved` is what the app matched
    it to -- judges, venue, clubs, the breed body, each class's discipline. The
    two stay apart so the screen can show what the bill *said* next to what it
    is about to *do*. Both are None until the read has succeeded.
    """
    id: UUID
    status: str
    message: Optional[str] = None
    original_filename: str
    # Supporting documents read with the bill, in the order chosen
    # (migration 201): a rules and information sheet, a futurity form.
    supporting_filenames: list[str] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    show_id: Optional[UUID] = None
    # The company it was uploaded for (migration 253). None on one from before.
    company_id: Optional[UUID] = None
    extracted: Optional[dict] = None
    resolved: Optional[dict] = None
    # The show notes and office notes the confirm page starts from
    # (`showbill_draft`): `{"public_notes", "office_notes"}`.
    drafted: Optional[dict] = None


class ShowBillImportShow(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    # None is an Open show, whose number and region are its own (as `ShowCreate`).
    breed_associations: list[ShowBreedIn] = Field(default_factory=list, max_length=50)
    start_date: date
    end_date: date
    entry_deadline: Optional[date] = None
    show_number: Optional[str] = Field(default=None, max_length=50)
    region: Optional[str] = Field(default=None, max_length=50)
    # None for what the bill does not say, where the organization's own answer
    # stands (`company_show_defaults`).
    shavings_ban_outside: Optional[bool] = None
    requires_coggins: Optional[bool] = None
    requires_health_certificate: Optional[bool] = None
    health_certificate_valid_days: Optional[int] = Field(default=None, ge=1, le=365)
    requires_vaccination: Optional[bool] = None
    # Which vaccinations, as the bill words it -- the Paperwork step's notes.
    vaccination_notes: Optional[str] = Field(default=None, max_length=2000)
    # The stall rules every period shares, as the bill words them -- the
    # Lodging step's General stalling notes (migration 207).
    stalling_notes: Optional[str] = Field(default=None, max_length=4000)
    public_notes: Optional[str] = Field(default=None, max_length=5000)
    office_notes: Optional[str] = Field(default=None, max_length=20000)
    # The company that runs it, when the confirm page asked (as `ShowCreate`).
    company_id: Optional[UUID] = None

    @model_validator(mode="after")
    def validate_date_range(self):
        if self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date.")
        return self


class ShowBillImportVenue(BaseModel):
    """An existing venue by id, or a new one by name -- `venue_id` wins."""
    venue_id: Optional[UUID] = None
    name: Optional[str] = Field(default=None, max_length=200)
    address: Optional[str] = Field(default=None, max_length=300)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)


class ShowBillImportJudge(BaseModel):
    """A registry judge by id, or a new one by name.

    `association_ids` are the new judge's cards. They are ignored for a
    registry pick: editing a registry judge is admin-only, and one show's bill
    is not the place to rewrite a record every show that judge worked shares.
    """
    judge_id: Optional[UUID] = None
    first_name: Optional[str] = Field(default=None, max_length=100)
    last_name: Optional[str] = Field(default=None, max_length=100)
    email: Optional[str] = Field(default=None, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=50)
    association_ids: list[UUID] = Field(default_factory=list)


class ShowBillImportClub(BaseModel):
    association_id: UUID
    fee_amount_cents: int = Field(default=0, ge=0)
    fee_unit: ClubSanctionUnit = "per_entry"


class ShowBillImportClass(BaseModel):
    class_date: date
    # The number as the bill printed it ("12", "5N"); blank where it printed
    # none, as for a Grand & Reserve class. Kept verbatim (migration 191).
    class_number: Optional[str] = Field(default=None, max_length=20)
    class_name: str = Field(min_length=1, max_length=200)
    discipline: Optional[str] = Field(default=None, max_length=100)
    bracket: Optional[str] = Field(default=None, max_length=100)
    # Whose class it is, None for an open one, and its code on that association's
    # list (`showbill_classes`).
    association_id: Optional[UUID] = None
    class_code: Optional[str] = Field(default=None, max_length=50)
    entry_fee_cents: int = Field(default=0, ge=0)
    club_association_ids: list[UUID] = Field(default_factory=list)
    entered_by_qualification: bool = False


class ShowBillImportFee(BaseModel):
    label: str = Field(min_length=1, max_length=200)
    amount_cents: int = Field(default=0, ge=0)
    unit: FeeUnit
    notes: Optional[str] = Field(default=None, max_length=500)
    early_amount_cents: Optional[int] = Field(default=None, ge=0)
    early_deadline: Optional[date] = None
    min_quantity: int = Field(default=0, ge=0, le=999)


class ShowBillImportFuturityTier(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    amount_cents: int = Field(default=0, ge=0)
    sort_order: int = 0


class ShowBillImportFuturity(BaseModel):
    """A futurity the bill runs, as `FuturityCreate` takes one; its classes by
    their index in `classes`, since none of them exists yet."""
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    entry_deadline: Optional[date] = None
    late_fee_cents: int = Field(default=0, ge=0)
    office_fee_member_cents: int = Field(default=0, ge=0)
    office_fee_nonmember_cents: int = Field(default=0, ge=0)
    entry_instructions: Optional[str] = Field(default=None, max_length=8000)
    award_notice: Optional[str] = Field(default=None, max_length=8000)
    rules_notice: Optional[str] = Field(default=None, max_length=8000)
    refund_policy: Optional[str] = Field(default=None, max_length=8000)
    fee_tiers: list[ShowBillImportFuturityTier] = Field(default_factory=list, max_length=20)
    class_indexes: list[int] = Field(default_factory=list)

    @model_validator(mode="after")
    def _late_fee_needs_deadline(self):
        if self.late_fee_cents and self.entry_deadline is None:
            raise ValueError(f"The {self.name} futurity's late fee needs an entry deadline.")
        return self


class ShowBillImportSidePot(BaseModel):
    """A side pot the bill runs, as `SidePotCreate` takes one, with the default
    payout schedule; its classes by their index in `classes`.

    `scoring_method` is `fastest_time` for a pot paid on the time of a run the
    exhibitor makes in one of its classes (a barrel sidepot, migration 205),
    with its Ds; otherwise the default `sum_placings` and the D fields unused.
    """
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    entry_fee_cents: int = Field(default=1000, ge=0)
    payback_percent: int = Field(default=100, ge=0, le=100)
    scoring_method: Literal["sum_placings", "fastest_time"] = "sum_placings"
    added_money_cents: int = Field(default=0, ge=0)
    d_count: int = Field(default=1, ge=1, le=10)
    d_split_ms: int = Field(default=500, gt=0, le=60000)
    class_indexes: list[int] = Field(min_length=1)


class ShowBillImportStall(BaseModel):
    """One stall type a period sells, as the Lodging step prices it: a
    `per_stall` line with its `stall_kind`, sold for its period."""
    kind: Literal["box", "tie", "tack"]
    amount_cents: int = Field(ge=0)
    early_amount_cents: Optional[int] = Field(default=None, ge=0)
    early_deadline: Optional[date] = None
    horses_per_tack_stall: Optional[int] = Field(default=None, ge=1, le=99)
    notes: Optional[str] = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _early_pair(self):
        if (self.early_amount_cents is None) != (self.early_deadline is None):
            raise ValueError("A stall's early price needs both an amount and a day.")
        if self.early_amount_cents is not None and self.early_amount_cents > self.amount_cents:
            raise ValueError("A stall's early price must be no more than its standard price.")
        if self.horses_per_tack_stall and self.kind != "tack":
            raise ValueError("Only a tack stall needs a number of horses.")
        return self


class ShowBillImportPass(BaseModel):
    """A period's Early Move-In Pass, as the Lodging step sells it."""
    label: Optional[str] = Field(default=None, max_length=200)
    amount_cents: int = Field(ge=0)
    move_in_date: Optional[date] = None
    move_in_time: Optional[time] = None
    move_in_end_date: Optional[date] = None
    move_in_end_time: Optional[time] = None
    one_per_exhibitor: bool = False
    notes: Optional[str] = Field(default=None, max_length=500)


class ShowBillImportStallPeriod(BaseModel):
    """A window the bill sells stalls for, with its prices and pass, as the
    Lodging step's *Stalls & move-in* card sets one. Held to `StallPeriodIn`'s
    limits."""
    name: str = Field(min_length=1, max_length=60)
    move_in_date: date
    move_in_time: Optional[time] = None
    move_out_date: date
    move_out_time: Optional[time] = None
    move_out_note: Optional[str] = Field(default=None, max_length=200)
    move_in_notes: Optional[str] = Field(default=None, max_length=2000)
    stalls: list[ShowBillImportStall] = Field(default_factory=list, max_length=3)
    early_move_in_pass: Optional[ShowBillImportPass] = None

    @model_validator(mode="after")
    def _out_after_in(self):
        if self.move_out_date < self.move_in_date:
            raise ValueError("A stall period cannot move out before it moves in.")
        return self


class ShowBillImportDivision(_DivisionAges):
    name: str = Field(min_length=1, max_length=100)


class ShowBillImportApply(BaseModel):
    """The show a read becomes, as `showbill_draft.draft_from_read` builds it.

    The payload is the record `show_bill_imports.accepted` keeps of what the
    show was made from.
    """
    show: ShowBillImportShow
    venue: Optional[ShowBillImportVenue] = None
    judges: list[ShowBillImportJudge] = Field(default_factory=list, max_length=30)
    clubs: list[ShowBillImportClub] = Field(default_factory=list, max_length=20)
    classes: list[ShowBillImportClass] = Field(default_factory=list, max_length=1000)
    fees: list[ShowBillImportFee] = Field(default_factory=list, max_length=100)
    futurities: list[ShowBillImportFuturity] = Field(default_factory=list, max_length=10)
    side_pots: list[ShowBillImportSidePot] = Field(default_factory=list, max_length=30)
    # The riders' ages the bill states for its divisions (migration 212),
    # matched to the divisions the classes make by `division_key`.
    divisions: list["ShowBillImportDivision"] = Field(default_factory=list, max_length=200)
    attach_showbill: bool = True
    # The windows the bill sells stalls for, with their prices, on the Lodging step.
    stall_periods: list[ShowBillImportStallPeriod] = Field(default_factory=list, max_length=10)


class ShowBillNewJudge(BaseModel):
    """A judge added from the confirm page, after searching the directory for
    them. An email or a phone is required: it is what tells two people of one
    name apart, and a judge added with neither is the duplicate the registry
    can never be cleaned of."""
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: Optional[str] = Field(default=None, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=50)
    association_ids: list[UUID] = Field(default_factory=list)

    @model_validator(mode="after")
    def _contact(self):
        self.email = (self.email or "").strip() or None
        self.phone = (self.phone or "").strip() or None
        if not (self.email or self.phone):
            raise ValueError(
                f"Add an email or a phone for {self.first_name.strip()} {self.last_name.strip()} "
                "-- it is how the registry tells two judges of one name apart."
            )
        return self


class ShowBillJudgeChoice(BaseModel):
    """What the confirm page settled for one judge the bill names: a registry
    judge, a new one, or left off the show (a name misread as a judge)."""
    judge_id: Optional[UUID] = None
    new: Optional[ShowBillNewJudge] = None
    leave_off: bool = False

    @model_validator(mode="after")
    def _one(self):
        if sum((self.judge_id is not None, self.new is not None, self.leave_off)) != 1:
            raise ValueError("Pick each judge from the directory, add them, or leave them off.")
        return self


class ShowBillVenueChoice(BaseModel):
    venue_id: Optional[UUID] = None
    new: Optional[FullVenueCreate] = None

    @model_validator(mode="after")
    def _one(self):
        if (self.venue_id is None) == (self.new is None):
            raise ValueError("Pick the venue from the directory, or add it.")
        return self


class ShowBillClassIs(BaseModel):
    """Whose a class is, None for an open one, and its code there."""
    association_id: Optional[UUID] = None
    code: Optional[str] = Field(default=None, max_length=50)


class ShowBillLinesIn(BaseModel):
    """The breed associations and clubs checked on the confirm page."""
    breed_association_ids: list[UUID] = Field(default_factory=list, max_length=50)
    club_ids: list[UUID] = Field(default_factory=list, max_length=50)


class ShowBillLineOut(BaseModel):
    """What one class on the bill makes at a show under those, and what on the bill
    says so (`showbill_classes.Line`). Nearly always one class; one for each breed
    association where the bill runs it for two."""
    classes: list[ShowBillClassIs]
    why: str


class ShowBillImportStart(BaseModel):
    """What a person settles on the confirm page before a show is created from
    its read: the show's name, dates, breed associations and clubs, who each
    judge the bill names is, which venue it is held at, and the two notes drafted
    from the read. Everything else is the read, created as a DRAFT -- see
    `showbill_draft.py`."""
    name: str = Field(min_length=1, max_length=200)
    # The breed associations it runs under; none is an Open show (migration 256).
    breed_association_ids: list[UUID] = Field(default_factory=list, max_length=50)
    # The clubs that sanction it; left out, the ones the bill names.
    club_ids: Optional[list[UUID]] = Field(default=None, max_length=50)
    start_date: date
    end_date: date
    attach_showbill: bool = True
    judges: list[ShowBillJudgeChoice] = Field(default_factory=list, max_length=30)
    venue: Optional[ShowBillVenueChoice] = None
    public_notes: Optional[str] = Field(default=None, max_length=5000)
    office_notes: Optional[str] = Field(default=None, max_length=20000)
    # The company the show is for; left out, the one the bill was uploaded for
    # (migration 253), else the caller's default.
    company_id: Optional[UUID] = None
    # Whose each class is and its code, for the ones the office changed on the confirm
    # page, by the class's place on the bill. The rest are as `showbill_classes` settles
    # them, which is what the page showed.
    classes: dict[int, Annotated[list[ShowBillClassIs], Field(min_length=1, max_length=50)]] = Field(
        default_factory=dict
    )
    # From a page built before 2026-12-30: each breed association's code for each
    # class on the bill, in the bill's order, None for none.
    class_codes: dict[UUID, Annotated[list[Optional[str]], Field(max_length=2000)]] = Field(default_factory=dict)

    @model_validator(mode="before")
    @classmethod
    def one_breed_association(cls, data: Any) -> Any:
        """A page built before migration 256 sends one breed association, and
        class codes for that one alone."""
        if not isinstance(data, dict) or "breed_association_ids" in data:
            return data
        one, codes = data.get("breed_association_id"), data.get("class_codes")
        if isinstance(codes, dict):
            return data
        return {
            **data,
            "breed_association_ids": [one] if one else [],
            "class_codes": {one: codes} if one and codes is not None else {},
        }

    @model_validator(mode="after")
    def validate_date_range(self):
        if self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date.")
        self.public_notes = (self.public_notes or "").strip() or None
        self.office_notes = (self.office_notes or "").strip() or None
        return self


# ── Show companies (migration 142) ────────────────────────────────────────────

class ShowCompanyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=5000)


class ShowCompanyUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=5000)
    # Migration 157: days before a show's first day that exhibitors stop being
    # able to cancel their own registration. 0 is until the show starts.
    self_cancel_days_before: Optional[int] = Field(default=None, ge=0, le=90)
    # Migration 168: GaitDesk Basic or GaitDesk Pro; 169 adds Free. Pro+ is a
    # paid year, recorded with `ProPlusRecordIn`, not a value here.
    plan: Optional[Literal["free", "basic", "pro"]] = None
    # The draft shows moving down from Pro deletes, as it named them (`plan_moves.py`).
    delete_shows: list[UUID] = Field(default_factory=list, max_length=500)


class ShowCompanyMemberAdd(BaseModel):
    user_id: UUID


class ShowCompanyMemberOut(BaseModel):
    user_id: UUID
    full_name: str
    email: str
    role: str
    added_at: Optional[datetime] = None


class ShowCompanyFeatureOut(BaseModel):
    """One registered paid feature and whether this company's plan includes it
    today -- every feature is listed, so the admin screen shows what Pro adds.
    A plan is the only way to a feature since migration 170."""
    key: str
    label: str
    description: str
    plan: str
    enabled: bool
    included_in_plan: bool = False
    # Migration 144: the company has asked for this feature and is waiting on
    # GaitDesk. Cleared by switching it on, or by an admin dismissing it.
    requested_at: Optional[datetime] = None
    requested_by_user_id: Optional[UUID] = None
    requested_by_name: Optional[str] = None
    requested_by_email: Optional[str] = None


class ShowCompanyJoinRequestOut(BaseModel):
    """Somebody waiting to be added (migration 143): they typed this
    organization's name at sign-up, or (migration 149) somebody in the company
    asked for them from My Organizations Staff."""
    user_id: UUID
    full_name: str
    email: str
    role: str
    requested_at: Optional[datetime] = None
    # "signup" or "company" -- who started it.
    source: str = "signup"
    # The company member who stands behind it, and when.
    vouched_by_name: Optional[str] = None
    vouched_at: Optional[datetime] = None


class GrantOut(BaseModel):
    """A plan given to a company for free (migration 179): a comp or a trial."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    plan: str
    kind: str
    starts_on: date
    ends_on: Optional[date] = None
    note: Optional[str] = None


class ShowCompanyOut(BaseModel):
    grants: list[GrantOut] = []
    # The one covering today, if any.
    active_grant_id: Optional[UUID] = None
    id: UUID
    name: str
    notes: Optional[str] = None
    created_at: Optional[datetime] = None
    # Set when the company is one independent person's own (migration 143).
    owner_user_id: Optional[UUID] = None
    # Migration 157: when exhibitors stop cancelling themselves. 0 is until the
    # show starts.
    self_cancel_days_before: int = 0
    # Migration 168: the plan the company is on, and what it is charged per
    # exhibitor on a show's roster.
    plan: str = "basic"
    plan_label: str = "GaitDesk Basic"
    plan_rate_cents: int = 0
    # Migration 169: what it is on today -- Pro+ while a paid year covers it,
    # else `plan` -- and the years it has paid for, newest last.
    effective_plan: str = "basic"
    effective_plan_label: str = "GaitDesk Basic"
    subscriptions: list["SubscriptionOut"] = Field(default_factory=list)
    # Migration 175: the company is on Pro+ and renews it, rather than moving
    # to `plan` when its year ends -- and, while that renewal is unpaid, the
    # day it lapsed (its unfinished shows frozen since).
    renews_pro_plus: bool = False
    pro_plus_lapsed_since: Optional[date] = None
    # The company has asked for Pro+ and is waiting on GaitDesk.
    pro_plus_requested_at: Optional[datetime] = None
    pro_plus_requested_by_name: Optional[str] = None
    pro_plus_requested_by_email: Optional[str] = None
    members: list[ShowCompanyMemberOut] = Field(default_factory=list)
    features: list[ShowCompanyFeatureOut] = Field(default_factory=list)
    join_requests: list[ShowCompanyJoinRequestOut] = Field(default_factory=list)


class ShowCompanyRef(BaseModel):
    id: UUID
    name: str
    # The caller's own company, named after them -- so a locked button can say
    # "your account" rather than print the caller's name back at them.
    personal: bool = False


class FeatureInfoOut(BaseModel):
    key: str
    label: str
    plan: str
    description: str = ""


class PlanInfoOut(BaseModel):
    """One GaitDesk plan (migration 168), as `show_companies.PLANS` has it."""
    key: str
    label: str
    rate_cents: int
    features: list[str]
    includes: list[str]
    # Migration 169.
    annual_cents: int = 0
    sets_up_shows: bool = True
    self_serve: bool = False
    # Migration 179: a price change on the way -- choosing a plan is agreeing to
    # its price, and the Terms promise notice of a raise on My Organizations.
    upcoming_cents: Optional[int] = None
    upcoming_on: Optional[date] = None


class SubscriptionOut(BaseModel):
    """One paid GaitDesk Pro+ year (migration 169)."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    plan: str
    starts_on: date
    ends_on: date
    # Migration 264: its own last day, where a GaitDesk admin has extended it.
    extended_from: Optional[date] = None
    price_cents: int
    payment_method: Optional[str] = None
    payment_reference: Optional[str] = None
    # Migration 171: the day it was paid for; NULL while it is owed.
    payment_received_on: Optional[date] = None
    created_at: Optional[datetime] = None
    renewal_reminder_sent_at: Optional[datetime] = None


class ProPlusRecordIn(BaseModel):
    """Start a Pro+ year (migration 169), paid for or not (171). Left out, the
    dates are the next year (from today, or from the day after the current
    year ends) and the price is the plan's. A price of 0 is a complimentary
    year. `payment_received` false starts it now with the price owed."""
    starts_on: Optional[date] = None
    ends_on: Optional[date] = None
    price_cents: Optional[int] = Field(default=None, ge=0, le=10_000_000)
    payment_received: bool = True
    payment_method: Optional[str] = Field(default=None, max_length=100)
    payment_reference: Optional[str] = Field(default=None, max_length=200)


class ProPlusPaymentIn(BaseModel):
    """A Pro+ year's payment arriving after the year started (migration 171).
    Left out, it was received today."""
    payment_received_on: Optional[date] = None
    payment_method: Optional[str] = Field(default=None, max_length=100)
    payment_reference: Optional[str] = Field(default=None, max_length=200)


class ProPlusExtendIn(BaseModel):
    """How many days a GaitDesk admin adds to a Pro+ year (migration 264)."""
    days: int = Field(ge=1, le=3650)


class UsageSubscriptionOut(BaseModel):
    """A Pro+ year on a company's usage statement."""
    id: UUID
    starts_on: date
    ends_on: date
    price_cents: int
    # Migration 171: NULL while the year is owed.
    payment_received_on: Optional[date] = None
    # Migration 172: the invoice it is on, when one that is not void has it.
    invoice_id: Optional[UUID] = None
    invoice_label: Optional[str] = None


class ShowPlanOut(BaseModel):
    """Which plan a show is on and what that lets its office use -- what a
    show's page reads to decide whether to offer a Pro screen. Never the
    enforcement: each gated endpoint asks `require_show_feature` itself."""
    plan: str
    plan_label: str
    features: list[str]
    # The show's own company, when it has one. NULL is a show from before
    # migration 156 that is on its managers' companies' plans.
    company_id: Optional[UUID] = None
    company_name: Optional[str] = None
    # The caller works for that company, so a locked door can ask for the
    # upgrade on its behalf; a guest secretary cannot.
    can_request_upgrade: bool = False
    # Migration 175: set while the show is frozen by its company's unpaid Pro+
    # renewal -- what the show's pages say in place of the page.
    frozen_message: Optional[str] = None
    # That is because it was made on Pro and its company isn't on Pro any more
    # (`show_companies.show_needs_pro`). A draft can be deleted instead.
    needs_pro: bool = False


class UsageShowOut(BaseModel):
    """One show's line on a company's usage statement."""
    show_id: UUID
    show_name: str
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    status: str
    exhibitor_count: int
    rate_cents: int
    amount_cents: int
    # Migration 169: the plan the show is invoiced at -- the highest the
    # company held across its dates, or Pro+ when a paid year covers its start.
    billing_plan: str = "basic"
    billing_plan_label: str = "GaitDesk Basic"
    # Migration 172: the invoice it is on, when one that is not void has it.
    invoice_id: Optional[UUID] = None
    invoice_label: Optional[str] = None
    # Migration 173: that invoice is paid, or a bank payment is on its way.
    invoice_settled: bool = False


class CompanyUsageOut(BaseModel):
    """What GaitDesk invoices a show company: each of its shows' billable
    exhibitors at the company's plan rate (migration 168)."""
    company_id: UUID
    company_name: str
    plan: str
    plan_label: str
    rate_cents: int
    shows: list[UsageShowOut]
    exhibitor_count: int
    amount_cents: int
    # Migration 169: the Pro+ years paid for, each its own line.
    subscriptions: list[UsageSubscriptionOut] = Field(default_factory=list)


# ── Online payments and GaitDesk invoices (migration 172) ──────────────────


class GaitDeskInvoiceLineOut(BaseModel):
    id: UUID
    kind: Literal["show", "pro_plus"]
    show_id: Optional[UUID] = None
    subscription_id: Optional[UUID] = None
    description: str
    billing_plan: Optional[str] = None
    exhibitor_count: Optional[int] = None
    rate_cents: Optional[int] = None
    amount_cents: int


class GaitDeskInvoiceOut(BaseModel):
    """A GaitDesk invoice to a show company, net 30."""
    id: UUID
    number: int
    # "GD-00042": how the invoice is named everywhere it is printed.
    label: str
    company_id: Optional[UUID] = None
    company_name: str
    issued_on: date
    due_on: date
    amount_cents: int
    # void | paid | processing | overdue | open -- `billing.invoice_status`.
    status: str
    note: Optional[str] = None
    paid_on: Optional[date] = None
    payment_method: Optional[str] = None
    payment_reference: Optional[str] = None
    # The processing fee a credit card payer paid on top; never in amount_cents.
    card_fee_cents: int = 0
    voided_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    lines: list[GaitDeskInvoiceLineOut] = Field(default_factory=list)


class GaitDeskInvoiceCreate(BaseModel):
    """Lines chosen off the usage statement. Priced by the statement, never
    sent: an invoice cannot disagree with what it was issued from."""
    show_ids: list[UUID] = Field(default_factory=list, max_length=200)
    subscription_ids: list[UUID] = Field(default_factory=list, max_length=20)
    note: Optional[str] = Field(default=None, max_length=1000)
    # Defaults to today; due 30 days later.
    issued_on: Optional[date] = None


class GaitDeskInvoicePaymentIn(BaseModel):
    """An admin recording a payment that did not come through the app -- a
    check or a wire, usually."""
    method: Literal["check", "wire", "ach", "card", "other"]
    reference: Optional[str] = Field(default=None, max_length=200)
    # Defaults to today.
    paid_on: Optional[date] = None


class PaymentSetupOut(BaseModel):
    """What the browser needs to draw the card and bank form for one payment.
    `stripe_account` is set when the payment goes to a show company's own
    account rather than to GaitDesk."""
    publishable_key: str
    stripe_account: Optional[str] = None
    amount_cents: int
    # Whether a credit card payer pays the processing fee on top, and the rate
    # it is worked out from -- so the form can say so before anything is typed.
    # To a show company, its own rate (migration 219); to GaitDesk, Stripe's.
    pass_card_fees: bool
    card_percent_bp: int
    card_fixed_cents: int
    # The most the fee may be, as a share of the amount: 3% on GaitDesk's own
    # payments; None on a show company's, whose fee is exactly what it set.
    card_fee_cap_bp: Optional[int] = None


class PaymentTokenIn(BaseModel):
    """What the payer entered, as a Stripe ConfirmationToken. The card's type
    and funding are read off it on the server, never sent."""
    confirmation_token: str = Field(min_length=3, max_length=255)
    # The total the payer was shown. A payment is refused if the amount owed
    # changed in between, rather than charging a figure nobody agreed to.
    expected_total_cents: Optional[int] = None


class PaymentQuoteOut(BaseModel):
    amount_cents: int
    card_fee_cents: int
    total_cents: int
    method_type: Optional[str] = None
    card_funding: Optional[str] = None


class PaymentResultOut(BaseModel):
    """`succeeded`: paid. `processing`: a bank payment, settled in a few days
    -- including one waiting on its microdeposit, when `verification_url` is
    Stripe's page for entering it. `requires_action`: the bank wants the payer
    to confirm; the browser finishes it with `client_secret`."""
    status: str
    payment_intent_id: str
    client_secret: Optional[str] = None
    total_cents: int
    verification_url: Optional[str] = None


class SettleUpShowOut(BaseModel):
    show_id: UUID
    show_name: str
    end_date: Optional[date] = None
    exhibitor_count: int
    rate_cents: int
    amount_cents: int
    billing_plan_label: str
    invoice_id: Optional[UUID] = None
    invoice_label: Optional[str] = None


class SettleUpOut(BaseModel):
    """The finished shows a company must pay for before it sets up another
    (migration 173). `blocked` is the same answer the show-creation gate
    gives; `message` is what it says."""
    blocked: bool
    message: Optional[str] = None
    shows: list[SettleUpShowOut] = Field(default_factory=list)
    # Shows not yet on any invoice -- the company can have one issued now.
    can_issue_invoice: bool = False


class ProPlusOfferOut(BaseModel):
    """Buying a Pro+ year on My Organizations (migration 173)."""
    price_cents: int
    starts_on: date
    ends_on: date
    # Online payment is set up; without it the company asks and an admin
    # records the year once it is paid for.
    can_buy_online: bool
    # A bank payment for a year is on its way.
    pending: bool = False


class OnlinePaymentsOut(BaseModel):
    """A show company's own Stripe account, as My Organizations shows it."""
    # Stripe is set up for GaitDesk at all.
    configured: bool
    # The company's plan includes online payments (GaitDesk Pro or Pro+).
    plan_allows: bool
    connected: bool
    charges_enabled: bool
    # Migration 222: the company's switch. Off, no show takes a payment online
    # unless its own setup says so.
    accepts_online_payments: bool
    # Which account it is, for a manager whose organizations each have one.
    stripe_account_id: Optional[str] = None
    details_submitted: bool
    # Stripe is waiting on the company for more details, rather than checking
    # what it has -- read from Stripe while the account is not yet enabled.
    details_due: bool = False
    pass_card_fees: bool
    # Migration 219: the fee the company set for credit card payers -- a
    # percentage (basis points) plus a dollar amount (cents), added exactly.
    card_fee_percent_bp: int
    card_fee_fixed_cents: int
    # What Stripe charges the company for a card (2.9% + 30c unless GaitDesk's
    # environment says otherwise), for the words beside the setting.
    card_percent_bp: int
    card_fixed_cents: int


class OnlinePaymentsSettingsIn(BaseModel):
    """Anything left out is kept, so the on/off switch saves by itself without
    also saving a fee half typed beneath it."""
    # Migration 222: take exhibitors' payments online at all.
    accepts_online_payments: Optional[bool] = None
    pass_card_fees: Optional[bool] = None
    # Migration 219: the company's fee. Left out, the one on file is kept.
    # Bounded in `company_billing.card_fee_refusal`, which says what is wrong.
    # No acknowledgement is asked for: the Terms (section 8) make the company
    # responsible for the fee it collects (the owner's call, 2026-12-04).
    card_fee_percent_bp: Optional[int] = None
    card_fee_fixed_cents: Optional[int] = None


class ShowOnlinePaymentsIn(BaseModel):
    """One show's answer to taking payments online (migration 222):
    `organization` follows its company's switch, and `off` takes no cards."""
    choice: Literal["organization", "off"]


class ShowOnlinePaymentsOut(BaseModel):
    # `on` is a show switched on by itself before 2026-12-30, when that was an answer.
    choice: Literal["organization", "on", "off"]
    organization_id: Optional[UUID] = None
    organization_name: Optional[str] = None
    # What `organization` comes to today.
    organization_on: bool = False
    # Why the show can take no payment online whatever it answers -- no Stripe
    # account yet, say -- or None.
    unavailable_reason: Optional[str] = None
    # The caller works for the organization, so can open its Payment Settings.
    can_manage: bool = False


class ShowPaymentAvailabilityOut(BaseModel):
    """Whether an exhibitor can pay their balance at a show online, and if not
    why -- so the page says something true instead of showing a dead button."""
    available: bool
    reason: Optional[str] = None
    balance_cents: int = 0
    company_name: Optional[str] = None
    setup: Optional[PaymentSetupOut] = None
    # A bank payment of theirs is on its way (migration 174): the balance is
    # held until it settles or fails, rather than offered to pay again.
    bank_payment_pending: bool = False


class UpgradeRequestCreate(BaseModel):
    feature: str = Field(min_length=1, max_length=100)
    # Which of the caller's companies is asking. May be left out by somebody
    # who works for exactly one.
    company_id: Optional[UUID] = None


class UpgradeRequestOut(BaseModel):
    """A company's standing request for a paid feature (migration 144), as the
    locked button shows it -- including when a colleague pressed it first."""
    feature: str
    company_id: UUID
    company_name: str
    requested_at: Optional[datetime] = None
    requested_by_name: Optional[str] = None
    requested_by_me: bool = False


class PendingCompanyRequestsOut(BaseModel):
    """What is waiting on a GaitDesk admin, for the badge on the admin home."""
    join_requests: int
    upgrade_requests: int
    trainer_pro_requests: int = 0


class MyFeaturesOut(BaseModel):
    """What the caller's companies have between them, the companies, and every
    paid feature with the plan that includes it -- so a locked button can name
    the subscription and *whose* company is not on it, without a second copy
    of the plan name in the frontend. A screen that knows whose show it is
    asks that company instead (`ShowOrganizationOut.features`, `GET
    /shows/{id}/plan`). `upgrade_requests` are the ones already made for those
    companies, so the button says so rather than asking twice."""
    features: list[str]
    companies: list[ShowCompanyRef]
    catalog: list[FeatureInfoOut]
    upgrade_requests: list[UpgradeRequestOut] = Field(default_factory=list)
    # Migration 168: every plan, so a page can say what Pro includes without
    # spelling it a second time.
    plans: list[PlanInfoOut] = Field(default_factory=list)
    # Migration 169: whether any of the caller's companies is on a plan that
    # sets up shows. What the New Show buttons ask; creating one enforces it.
    can_set_up_shows: bool = False
    # Migration 173: online payment is set up, so Pro+ is bought on My Organizations
    # rather than asked for.
    can_pay_online: bool = False


class OrganizationSecretaryOut(BaseModel):
    """A show secretary on an organization's staff, who works every show it runs."""
    id: UUID
    full_name: str
    email: str


class ShowOrganizationOut(BaseModel):
    """A company a new show can be for, as New Show's first question offers it
    (`show_companies.ShowOrganization`), and what Step 1 fills in from it."""
    id: UUID
    name: str
    personal: bool = False
    # Why it can't set up a show yet, and the words for it. None when it can.
    blocked_by: Optional[Literal["free", "pro_plus_lapsed", "settle_up"]] = None
    blocked_message: Optional[str] = None
    # The paid features its own plan includes, such as reading a show bill:
    # what the caller's other companies have is no use to this one's shows.
    features: list[str] = Field(default_factory=list)
    # Its Show Settings for the two questions Step 1 asks (migration 217).
    entry_deadline_days_before: Optional[int] = None
    self_entry_closes: Optional[str] = None
    self_entry_days_before: Optional[int] = None
    # The venues on its own list (migration 223), which Step 1 offers first.
    venue_ids: list[UUID] = Field(default_factory=list)
    # The breed associations and clubs whose shows it puts on (migration 251),
    # which Step 1 starts with (the owner's request, 2026-12-29).
    association_ids: list[UUID] = Field(default_factory=list)
    # Its show secretaries, on every show it runs without being picked for one.
    secretaries: list[OrganizationSecretaryOut] = Field(default_factory=list)
    # What following its payment settings comes to: its switch (migration 222), and why
    # its shows can take nothing online whatever that says, or None.
    online_payments_on: bool = False
    online_payments_unavailable: Optional[str] = None


class ShowOrganizationsOut(BaseModel):
    organizations: list[ShowOrganizationOut]
    # The one a new show is for until the office picks another. None asks.
    default_id: Optional[UUID] = None


# ── Breeds ─────────────────────────────────────────────────────────────────────

class BreedCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = 0

class BreedUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    sort_order: Optional[int] = None

class BreedOut(BaseModel):
    id: UUID
    name: str
    sort_order: int
    created_at: datetime

    class Config:
        from_attributes = True


# ── Horse Colors ────────────────────────────────────────────────────────────────

class HorseColorCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = 0

class HorseColorUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    sort_order: Optional[int] = None

class HorseColorOut(BaseModel):
    id: UUID
    name: str
    sort_order: int
    created_at: datetime

    class Config:
        from_attributes = True


# Patterns are the second axis of a coat and were mixed into the colour list
# until migration 116. Same shape as a colour on purpose — it is the same kind
# of curated lookup, and mirroring it keeps one admin screen pattern, not two.
class HorsePatternCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = 0

class HorsePatternUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    sort_order: Optional[int] = None

class HorsePatternOut(BaseModel):
    id: UUID
    name: str
    sort_order: int
    created_at: datetime

    class Config:
        from_attributes = True


# ── Horse Registrations ─────────────────────────────────────────────────────────

class HorseRegistrationCreate(BaseModel):
    association_id: UUID
    registration_number: str = Field(min_length=1, max_length=100)
    # The horse's registration type with this body, e.g. Solid Paint-Bred or
    # Appendix (migration 225). Optional.
    registration_type: Optional[str] = Field(default=None, max_length=60)

class HorseRegistrationOut(BaseModel):
    id: UUID
    horse_id: UUID
    association_id: UUID
    association_code: Optional[str] = None
    association_name: Optional[str] = None
    association_type: Optional[AssociationType] = None
    registration_number: str
    registration_type: Optional[str] = None
    created_at: datetime

    @model_validator(mode='before')
    @classmethod
    def extract_association(cls, v):
        if isinstance(v, dict):
            return v
        association = getattr(v, 'association', None)
        return {
            'id': v.id,
            'horse_id': v.horse_id,
            'association_id': v.association_id,
            'association_code': association.code if association else None,
            'association_name': association.name if association else None,
            'association_type': association.association_type if association else None,
            'registration_number': v.registration_number,
            'registration_type': getattr(v, 'registration_type', None),
            'created_at': v.created_at,
        }

    class Config:
        from_attributes = True


# ── Trainers ───────────────────────────────────────────────────────────────────

class TrainerCreate(BaseModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    private_phone: Optional[str] = Field(default=None, max_length=30)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[str] = Field(default=None, max_length=200)

class TrainerUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    first_name: Optional[str] = Field(default=None, max_length=100)
    last_name: Optional[str] = Field(default=None, max_length=100)
    private_phone: Optional[str] = Field(default=None, max_length=30)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[str] = Field(default=None, max_length=200)
    business_name: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    country: Optional[str] = Field(default=None, max_length=50)
    website: Optional[str] = Field(default=None, max_length=300)
    bio: Optional[str] = Field(default=None, max_length=2000)
    social_facebook: Optional[str] = Field(default=None, max_length=200)
    social_instagram: Optional[str] = Field(default=None, max_length=200)
    social_tiktok: Optional[str] = Field(default=None, max_length=200)
    is_public: Optional[bool] = None
    safesport_completed_at: Optional[date] = None
    background_check_expires_at: Optional[date] = None
    has_liability_insurance: Optional[bool] = None

class TrainerProfileUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    first_name: Optional[str] = Field(default=None, max_length=100)
    last_name: Optional[str] = Field(default=None, max_length=100)
    private_email: Optional[EmailStr] = None
    private_phone: Optional[str] = Field(default=None, max_length=30)
    public_email: Optional[EmailStr] = None
    public_phone: Optional[str] = Field(default=None, max_length=30)
    current_password: Optional[str] = None
    business_name: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    country: Optional[str] = Field(default=None, max_length=50)
    website: Optional[str] = Field(default=None, max_length=300)
    bio: Optional[str] = Field(default=None, max_length=2000)
    social_facebook: Optional[str] = Field(default=None, max_length=200)
    social_instagram: Optional[str] = Field(default=None, max_length=200)
    social_tiktok: Optional[str] = Field(default=None, max_length=200)
    is_public: Optional[bool] = None
    safesport_completed_at: Optional[date] = None
    clear_safesport_completed_at: bool = False
    background_check_expires_at: Optional[date] = None
    clear_background_check_expires_at: bool = False
    has_liability_insurance: Optional[bool] = None
    # Trainer Registry (migration 165). Checked against trainer_registry's
    # catalogue and limits by the router, which says which value it refused.
    zip_code: Optional[str] = Field(default=None, max_length=10)
    disciplines: Optional[list[str]] = Field(default=None, max_length=40)
    video_urls: Optional[list[str]] = None
    rate_sheet: Optional[list["TrainerRateLine"]] = None


class TrainerRateLine(BaseModel):
    """One line of a trainer's advertised rate sheet, in their own words. An
    advertised price, not a charge: nothing in billing reads it."""
    service: str = Field(min_length=1, max_length=120)
    price: str = Field(min_length=1, max_length=60)
    details: Optional[str] = Field(default=None, max_length=300)

    @field_validator("service", "price", "details", mode="before")
    @classmethod
    def _strip(cls, value):
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


TrainerProfileUpdate.model_rebuild()


class TrainerBasic(BaseModel):
    """A trainer in a picker, and all any signed-in account may read of the
    registry's rows: `GET /trainers/names`. A field added here reaches every
    account, exhibitors included."""
    id: UUID
    name: str


class TrainerOut(BaseModel):
    """A trainer's whole record, with their login, private phone, home zip and
    compliance dates. Only a GaitDesk admin reads it (`GET /trainers/`)."""
    id: UUID
    user_id: Optional[UUID] = None
    first_name: str
    last_name: str
    name: str
    private_phone: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    user_email: Optional[str] = None
    business_name: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    country: Optional[str] = None
    website: Optional[str] = None
    is_public: bool = False
    safesport_completed_at: Optional[date] = None
    background_check_expires_at: Optional[date] = None
    has_liability_insurance: bool = False
    horse_count: int = 0
    created_at: datetime
    # Trainer Registry plan (migration 165), for the admin's screens.
    zip_code: Optional[str] = None
    is_pro: bool = False
    pro_until: Optional[date] = None
    pro_plan: Optional[Literal["monthly", "annual"]] = None
    pro_request_plan: Optional[Literal["monthly", "annual"]] = None
    pro_requested_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class TrainerSearchOut(BaseModel):
    """What an admin's registry search found: how many in all, and the first of them."""
    total: int
    trainers: list[TrainerOut]


class TrainerSearchOptions(BaseModel):
    """What an admin can narrow the registry by, how many trainers it holds, how
    many of them are listed, and how many are asking for Pro."""
    total: int
    listed: int
    pro_requests: int
    states: list[str]


class TrainerRegistrationCreate(BaseModel):
    association_id: UUID
    member_number: str = Field(min_length=1, max_length=100)
    status: Literal["professional", "non_pro", "general"] = "general"
    expires_at: Optional[date] = None


class TrainerRegistrationUpdate(BaseModel):
    member_number: Optional[str] = Field(default=None, min_length=1, max_length=100)
    status: Optional[Literal["professional", "non_pro", "general"]] = None
    expires_at: Optional[date] = None
    clear_expires_at: bool = False


class TrainerRegistrationOut(BaseModel):
    id: UUID
    trainer_id: UUID
    association_id: UUID
    association_code: str
    association_name: str
    association_type: Optional[AssociationType] = None
    member_number: str
    status: Literal["professional", "non_pro", "general"]
    expires_at: Optional[date] = None
    created_at: datetime

    @model_validator(mode='before')
    @classmethod
    def from_registration(cls, v):
        if isinstance(v, dict):
            return v
        association = getattr(v, 'association', None)
        return {
            'id': v.id,
            'trainer_id': v.trainer_id,
            'association_id': v.association_id,
            'association_code': association.code if association else '',
            'association_name': association.name if association else '',
            'association_type': association.association_type if association else None,
            'member_number': v.member_number,
            'status': v.status,
            'expires_at': v.expires_at,
            'created_at': v.created_at,
        }


class TrainerDocumentOut(BaseModel):
    id: UUID
    trainer_id: UUID
    document_type: str
    original_filename: str
    mime_type: str
    file_size: int
    created_at: datetime

    class Config:
        from_attributes = True


# ── Horses ─────────────────────────────────────────────────────────────────────

class HorseCreate(BaseModel):
    # name is the registered (association) name; barn_name is the optional call name.
    name: str = Field(min_length=1, max_length=200)
    barn_name: Optional[str] = Field(default=None, max_length=200)
    owner_exhibitor_id: Optional[UUID] = None
    trainer_id: Optional[UUID] = None
    trainer_name: Optional[str] = Field(default=None, max_length=200)
    trainer_phone: Optional[str] = Field(default=None, max_length=30)
    trainer_first_name: Optional[str] = Field(default=None, max_length=100)
    trainer_last_name: Optional[str] = Field(default=None, max_length=100)
    trainer_email: Optional[EmailStr] = None
    sire_name: Optional[str] = Field(default=None, max_length=200)
    dam_name: Optional[str] = Field(default=None, max_length=200)
    foaling_date: Optional[date] = None
    sex: Optional[Literal["Mare", "Gelding", "Stallion"]] = None
    breed_id: Optional[UUID] = None
    breed_ids: Optional[list[UUID]] = None
    color_id: Optional[UUID] = None
    pattern_id: Optional[UUID] = None

class HorseWithRegistrationsBase(HorseCreate):
    """A horse plus the association numbers to file with it, in one request, so
    a rejected number never leaves an orphaned horse behind. Who ends up owning
    it is left to the subclasses — that differs by who is filling the form in."""
    registrations: list[HorseRegistrationCreate] = Field(default_factory=list)


class HorseCreateWithRegistrations(HorseWithRegistrationsBase):
    # Owner selection for exhibitor self-service: exactly one of these must apply.
    # claim_ownership=True → caller is the owner.
    # owner_exhibitor_id   → existing exhibitor (from HorseCreate parent).
    # owner_first/last/email → look up or create a new owner record.
    claim_ownership: bool = False
    owner_first_name: Optional[str] = Field(default=None, max_length=100)
    owner_last_name: Optional[str] = Field(default=None, max_length=100)
    owner_email: Optional[EmailStr] = None
    # Certificates uploaded for this horse (migration 243), saved with it. Its
    # owner's only.
    certificate_read_ids: list[UUID] = Field(default_factory=list, max_length=10)


class CertificateReadOut(BaseModel):
    """A certificate just uploaded, and what was read off it."""
    id: UUID
    association_id: UUID
    status: str
    fields: dict[str, Any] = Field(default_factory=dict)
    error_message: Optional[str] = None
    filenames: list[str] = Field(default_factory=list)


class HorseUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    barn_name: Optional[str] = Field(default=None, max_length=200)
    owner_exhibitor_id: Optional[UUID] = None
    trainer_id: Optional[UUID] = None
    trainer_name: Optional[str] = Field(default=None, max_length=200)
    trainer_phone: Optional[str] = Field(default=None, max_length=30)
    trainer_first_name: Optional[str] = Field(default=None, max_length=100)
    trainer_last_name: Optional[str] = Field(default=None, max_length=100)
    trainer_email: Optional[EmailStr] = None
    sire_name: Optional[str] = Field(default=None, max_length=200)
    dam_name: Optional[str] = Field(default=None, max_length=200)
    foaling_date: Optional[date] = None
    sex: Optional[Literal["Mare", "Gelding", "Stallion"]] = None
    breed_id: Optional[UUID] = None
    breed_ids: Optional[list[UUID]] = None
    color_id: Optional[UUID] = None
    pattern_id: Optional[UUID] = None

def _horse_out_data(v) -> dict:
    """Shared ORM -> dict projection for HorseOut and its subclasses."""
    foaling_date = getattr(v, 'foaling_date', None)
    unloaded = sa_inspect(v).unloaded
    breed = None if 'breed' in unloaded else getattr(v, 'breed', None)
    breeds = [] if 'breeds' in unloaded else list(getattr(v, 'breeds', None) or [])
    if not breeds and breed:
        breeds = [breed]
    breed_ids = [b.id for b in breeds]
    breed_names = [b.name for b in breeds]
    color = getattr(v, 'color', None)
    # Guarded the way breed is, and unlike color: nothing forces a caller to
    # eager-load this, and an unloaded relationship read inside an async request
    # is a MissingGreenlet 500 rather than a missing name.
    pattern = None if 'pattern' in unloaded else getattr(v, 'pattern', None)
    owner_exhibitor = getattr(v, 'owner_exhibitor', None)
    trainer = getattr(v, 'trainer', None)
    data = {
        'id': v.id,
        'name': v.name,
        'barn_name': getattr(v, 'barn_name', None),
        'owner_exhibitor_id': v.owner_exhibitor_id,
        'owner_exhibitor_name': owner_exhibitor.full_name if owner_exhibitor else None,
        'created_by_exhibitor_id': getattr(v, 'created_by_exhibitor_id', None),
        'owner_name': getattr(v, 'owner_name', None),
        'trainer_id': getattr(v, 'trainer_id', None),
        # trainer_name is always the display name: registry takes precedence over free text
        'trainer_name': trainer.name if trainer else getattr(v, 'trainer_name', None),
        'sire_name': getattr(v, 'sire_name', None),
        'dam_name': getattr(v, 'dam_name', None),
        'foaling_date': foaling_date,
        'sex': v.sex,
        'breed_id': breed_ids[0] if breed_ids else v.breed_id,
        'breed_name': ', '.join(breed_names) if breed_names else (breed.name if breed else None),
        'breed_ids': breed_ids,
        'breed_names': breed_names,
        'color_id': v.color_id,
        'color_name': color.name if color else None,
        'pattern_id': getattr(v, 'pattern_id', None),
        'pattern_name': pattern.name if pattern else None,
        'created_at': v.created_at,
    }
    if foaling_date:
        data['age'] = max(0, datetime.now().year - foaling_date.year)
    return data


class HorseOut(BaseModel):
    id: UUID
    name: str
    barn_name: Optional[str] = None
    owner_exhibitor_id: Optional[UUID] = None
    owner_exhibitor_name: Optional[str] = None
    created_by_exhibitor_id: Optional[UUID] = None
    owner_name: Optional[str] = None
    trainer_id: Optional[UUID] = None
    trainer_name: Optional[str] = None
    sire_name: Optional[str] = None
    dam_name: Optional[str] = None
    foaling_date: Optional[date] = None
    sex: Optional[str] = None
    breed_id: Optional[UUID] = None
    breed_name: Optional[str] = None
    breed_ids: list[UUID] = Field(default_factory=list)
    breed_names: list[str] = Field(default_factory=list)
    color_id: Optional[UUID] = None
    color_name: Optional[str] = None
    pattern_id: Optional[UUID] = None
    pattern_name: Optional[str] = None
    age: Optional[int] = None
    created_at: datetime

    @model_validator(mode='before')
    @classmethod
    def compute_derived(cls, v):
        if isinstance(v, dict):
            return v
        return _horse_out_data(v)

    class Config:
        from_attributes = True


class HorseRegistryOut(BaseModel):
    """What a registry search found: how many in all, and the first of them."""
    total: int
    horses: list[HorseOut]


class RegistryBreed(BaseModel):
    id: UUID
    name: str


class HorseRegistryOptions(BaseModel):
    """What the registry can be narrowed by, and how many horses it holds."""
    total: int
    breeds: list[RegistryBreed]


class HorseRegistrationBrief(BaseModel):
    association_id: UUID
    association_code: str
    association_type: AssociationType
    registration_number: str
    registration_type: Optional[str] = None


class HorseDocumentBrief(BaseModel):
    document_type: str
    document_type_label: str
    issue_date: Optional[date] = None
    expiry_date: Optional[date] = None


class MyHorseOut(HorseOut):
    """HorseOut plus what the exhibitor profile's horse list needs to show
    readiness at a glance: association numbers and a document summary.
    Both are only populated when the router eager-loads them."""
    registrations: list[HorseRegistrationBrief] = Field(default_factory=list)
    documents: list[HorseDocumentBrief] = Field(default_factory=list)

    @model_validator(mode='before')
    @classmethod
    def compute_derived(cls, v):
        if isinstance(v, dict):
            return v
        data = _horse_out_data(v)
        unloaded = sa_inspect(v).unloaded
        regs = [] if 'registrations' in unloaded else list(getattr(v, 'registrations', None) or [])
        data['registrations'] = [
            {
                'association_id': r.association_id,
                'association_code': r.association.code if r.association else '',
                'association_type': r.association.association_type if r.association else 'breed',
                'registration_number': r.registration_number,
            }
            for r in regs
        ]
        docs = [] if 'documents' in unloaded else list(getattr(v, 'documents', None) or [])
        data['documents'] = [
            {
                'document_type': d.document_type,
                'document_type_label': DOC_TYPE_LABELS.get(d.document_type, d.document_type),
                'issue_date': d.issue_date,
                'expiry_date': d.expiry_date,
            }
            for d in docs
        ]
        return data


class CreatedHorseResult(MyHorseOut):
    """The horse an exhibitor just filed, plus — when they filed it against
    somebody else's account — the request now waiting on that owner.

    A rider naming an owner who is already on the platform does not get the
    horse on their profile outright; the owner is asked first, the same way
    linking an existing horse is. `approval_url` is always returned alongside
    the emailed copy, because delivery is best-effort (see `mailer.py`) and a
    silent SMTP failure must not strand the horse.
    """
    pending_owner_approval: bool = False
    approval_url: Optional[str] = None
    approver_name: Optional[str] = None
    approval_email_sent: Optional[bool] = None


class HorseSearchMatch(BaseModel):
    """Result row for the name-based horse search used when an exhibitor wants
    to link a horse that is already in the system."""
    horse_id: UUID
    horse_name: str
    barn_name: Optional[str] = None
    owner_name: Optional[str] = None
    sex: Optional[str] = None
    breed_name: Optional[str] = None
    registrations: list[HorseRegistrationBrief] = Field(default_factory=list)


class HorseRiderOut(BaseModel):
    exhibitor_id: UUID
    full_name: str
    # Whether they own the horse with its owner, how they are related to that
    # owner, and the associations the two are on one membership with (migration
    # 246). Left at their defaults for a reader who has nothing to do with the
    # horse.
    is_co_owner: bool = False
    relationship_to_owner: Optional[str] = None
    joint_codes: list[str] = []


class HorseRiderUpdate(BaseModel):
    """How a rider stands to a horse, as its owner says (migration 246). What is
    left out stands."""
    is_co_owner: Optional[bool] = None
    relationship_to_owner: Optional[str] = Field(default=None, max_length=200)


class HorseRiderCreate(BaseModel):
    exhibitor_id: UUID


# ── Exhibitor Registrations ───────────────────────────────────────────────────

class RiderCardIn(BaseModel):
    """The rider card on a membership (migrations 230, 233): one of the
    association's own, or its name typed where the body has no list, with the
    card's own date. `membership_cards.resolve_card`."""
    card_id: Optional[UUID] = None
    card_name: Optional[str] = Field(default=None, max_length=60)
    # Left out, the card goes with the membership where its association says it
    # does, and has no date given otherwise.
    expires_at: Optional[date] = None


class RiderCardOut(BaseModel):
    card_id: Optional[UUID] = None
    name: str
    # The date it was given, and the day it runs out: that date, or the
    # membership's where the card goes with it (`with_membership`), or for life.
    expires_at: Optional[date] = None
    ends_on: Optional[date] = None
    is_life: bool = False
    with_membership: bool = False


class ExhibitorRegistrationCreate(BaseModel):
    association_id: UUID
    # Required where the association gives its members one, which a saddle club,
    # WSCA and MNSPHC do not (migrations 193, 233): `people._member_number`.
    member_number: Optional[str] = Field(default=None, max_length=50)
    # Migration 117. NULL means unknown, not current — see the column comment.
    expires_at: Optional[date] = None
    # A life membership (migration 232): no date, never lapses. Not with a date.
    is_life: bool = False
    # On somebody else's membership (migration 246): `member_number` is then the
    # primary member's, whose date it takes. Refused until they accept
    # (migration 247, `joint_requests`).
    is_joint: bool = False
    # Their own, with others on it (migration 247). Needs a date, or Life.
    is_joint_primary: bool = False
    # What type of base membership it is, from the association's list, and the
    # rider card held on it (migration 233). Neither is ever required.
    membership_type_id: Optional[UUID] = None
    rider_card: Optional[RiderCardIn] = None

class ExhibitorRegistrationUpdate(BaseModel):
    """Correcting a membership already on file.

    Exists because the expiry became required on a breed registration: without
    it, an exhibitor whose membership row predates that rule could only satisfy it by
    deleting the membership and typing it in again. `expires_at` is sent
    explicitly, so `exclude_unset` is what tells a deliberate clear apart from a
    field the caller did not mention -- and the router refuses the clear on a
    breed body for the same reason it refuses the blank on the way in.
    """
    # Sent blank or null, the number is taken off -- refused where the
    # association gives its members one.
    member_number: Optional[str] = Field(default=None, max_length=50)
    expires_at: Optional[date] = None
    # Life (migration 232): true clears the date; a date sent alone ends it.
    is_life: Optional[bool] = None
    # Joint or their own (migration 246). Changing it needs the number it now
    # goes by: the primary member's, or theirs.
    is_joint: Optional[bool] = None
    is_joint_primary: Optional[bool] = None
    # They were warned that no longer being the primary member takes the people
    # on it off it, and went on. The profile's only: a show's copy has nobody.
    remove_joint_members: bool = False
    # Its type (migration 233); null for not given. Left out, it stands.
    membership_type_id: Optional[UUID] = None
    # The rider card on it, in place of the one it held; null takes that off.
    # Left out, the card stands.
    rider_card: Optional[RiderCardIn] = None


class JointPersonOut(BaseModel):
    """Somebody on the same membership (migration 246)."""
    # None for somebody the reader neither shares a horse nor agreed with: a
    # number is not a way to look people up.
    name: Optional[str] = None
    is_holder: bool


class ExhibitorRegistrationOut(BaseModel):
    id: UUID
    association_id: UUID
    association_code: str
    association_name: str
    association_type: Optional[AssociationType] = None
    member_number: Optional[str] = None
    expires_at: Optional[date] = None
    # A life membership (migration 232): no date, never lapses.
    is_life: bool = False
    # Its type and the rider card on it, with a date of its own (migration
    # 233). Each is None for not given.
    membership_type_id: Optional[UUID] = None
    membership_type: Optional[str] = None
    rider_card: Optional[RiderCardOut] = None
    # The association's own name for that card (migration 245).
    eligibility_name: str
    # On somebody else's membership, and who else on GaitDesk is on it: the
    # primary member, and the people joined to them (migration 246).
    is_joint: bool = False
    # Theirs, with others on it (migration 247).
    is_joint_primary: bool = False
    joint_people: list[JointPersonOut] = []

    model_config = ConfigDict(from_attributes=True)


class MembershipRemovedOut(BaseModel):
    """What taking a membership off a profile answers."""
    # The joint members it was taken from whom no email reached, by name.
    not_emailed: list[str] = []


class MembershipSavedOut(ExhibitorRegistrationOut):
    """A membership after an edit, which may have taken people off it."""
    # As on MembershipRemovedOut.
    not_emailed: list[str] = []


class JointRequestCheck(BaseModel):
    """A primary member's number, to look up before asking to join them."""
    association_id: UUID
    member_number: str = Field(max_length=50)


class JointRequestCheckOut(BaseModel):
    # found: somebody on GaitDesk has it, and can be asked. missing: nobody.
    # own: it is the asker's. pending: asked, not answered. accepted: agreed,
    # so the membership can be saved.
    state: Literal["found", "missing", "own", "pending", "accepted"]


class JointRequestCreate(JointRequestCheck):
    rider_card: Optional[RiderCardIn] = None


class SentJointRequestOut(BaseModel):
    id: UUID
    association_id: UUID
    association_code: str
    member_number: str
    state: Literal["open", "declined"]
    sent_at: datetime
    # None: no mail set up here. False: it did not send.
    email_sent: Optional[bool] = None


class ReceivedJointRequestOut(BaseModel):
    id: UUID
    association_id: UUID
    association_code: str
    member_number: str
    requested_by: str
    sent_at: datetime


class JointRequestsOut(BaseModel):
    sent: list[SentJointRequestOut] = []
    received: list[ReceivedJointRequestOut] = []


class JointRequestAnswerOut(BaseModel):
    state: Literal["accepted", "declined"]
    # The holder's own membership, now a joint one, once accepted.
    registration: Optional[ExhibitorRegistrationOut] = None

# ── Staff association certifications ──────────────────────────────────────────
#
# What a show manager or secretary is carded with, stored in
# `show_secretary_certifications` -- one row per (user, association), with the
# association's own identifier for that person where they have one.
#
# The table is named for the secretary because that is the only role that could
# record one when it was added. It is keyed on `users.id` and holds no role of
# its own, so a manager's certification is the same row shape and belongs in the
# same table; renaming it is a backward-incompatible migration of the kind that
# has taken this site down once already, for no behaviour anybody would notice.
#
# **Nothing here is verified.** A number typed in is a claim about a body this
# app has no standing with -- the same rule that makes an exhibitor's membership
# advisory rather than blocking, read from the staff side.

class StaffCertificationOut(BaseModel):
    association_id: UUID
    association_code: str
    association_name: str
    association_type: str
    secretary_id_number: Optional[str] = None
    # When they completed this body's course for show staff, where it has one
    # (migration 225).
    completed_on: Optional[date] = None


class StaffCertificationIn(BaseModel):
    association_id: UUID
    secretary_id_number: Optional[str] = Field(default=None, max_length=100)
    # Left out, the date on file stays: an older screen never sends it.
    completed_on: Optional[date] = None


class StaffCertificationsReplace(BaseModel):
    """The caller's complete certification list, not a delta.

    A replace rather than an add, because the questionnaire that writes it shows
    every row at once and unticking one is how somebody corrects a mistake --
    with an add-only endpoint that correction would have nowhere to go.
    """
    certifications: list[StaffCertificationIn] = Field(default_factory=list)


# ── Exhibitors ────────────────────────────────────────────────────────────────

class ExhibitorCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=200)
    amateur_card_number: Optional[str] = Field(default=None, max_length=50)
    amateur_card_expiry: Optional[date] = None
    amateur_novice_codes: Optional[str] = Field(default=None, max_length=200)
    date_of_birth: Optional[date] = None
    phone: Optional[str] = Field(default=None, max_length=30)
    address: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)
    emergency_contact_name: Optional[str] = Field(default=None, max_length=200)
    emergency_contact_phone: Optional[str] = Field(default=None, max_length=30)
    parent_guardian_name: Optional[str] = Field(default=None, max_length=200)
    parent_guardian_phone: Optional[str] = Field(default=None, max_length=30)

class ExhibitorUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, max_length=200)
    amateur_card_number: Optional[str] = Field(default=None, max_length=50)
    amateur_card_expiry: Optional[date] = None
    amateur_novice_codes: Optional[str] = Field(default=None, max_length=200)
    date_of_birth: Optional[date] = None
    phone: Optional[str] = Field(default=None, max_length=30)
    address: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)
    emergency_contact_name: Optional[str] = Field(default=None, max_length=200)
    emergency_contact_phone: Optional[str] = Field(default=None, max_length=30)
    parent_guardian_name: Optional[str] = Field(default=None, max_length=200)
    parent_guardian_phone: Optional[str] = Field(default=None, max_length=30)

class ExhibitorOut(BaseModel):
    id: UUID
    full_name: str
    user_id: Optional[UUID] = None
    amateur_card_number: Optional[str] = None
    amateur_card_expiry: Optional[date] = None
    amateur_novice_codes: Optional[str] = None
    date_of_birth: Optional[date] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip: Optional[str] = None
    emergency_contact_name: Optional[str] = None
    emergency_contact_phone: Optional[str] = None
    parent_guardian_name: Optional[str] = None
    parent_guardian_phone: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


# ── Folding two records of one person ─────────────────────────────────────────
#
# Reconstructed after an accidental `git checkout` of this file; the shapes are
# taken from `backend/exhibitor_merge.py`, `routers/people.py`,
# `routers/show_desk.py` and `frontend/lib/exhibitor-merge.ts`, which are the
# only readers and writers.


class ExhibitorMergeSummary(BaseModel):
    """What one exhibitor record is carrying.

    Deliberately the things a person would *miss* if the wrong record were the
    one removed -- their shows, their classes, their horses, their money -- and
    not a row count per table. A merge is chosen on these figures, so they are
    the sentence the screens read out before the press, and the same shape comes
    back after it as what moved.
    """
    shows: int = 0
    class_entries: int = 0
    horses: int = 0
    memberships: int = 0
    signatures: int = 0
    payments_cents: int = 0


class ExhibitorMergeCandidate(BaseModel):
    """A record that might be the same person, and why it is being suggested.

    `matched_on` is the whole of the evidence: `email` is an address the office
    wrote down matching the one an account was opened with, which is the best
    reason this app can offer; `name` is a shared name, which is no evidence at
    all. Both are only ever a reason to ask somebody.
    """
    exhibitor_id: UUID
    full_name: str
    email: Optional[str] = None
    has_account: bool
    office_record: bool
    matched_on: str
    created_at: datetime
    summary: Optional[ExhibitorMergeSummary] = None


class ExhibitorMergeRequest(BaseModel):
    """The record to fold in. The one in the path is the one that survives.

    `choices` answers each field the two records fill in differently
    (`exhibitor_merge.merge_conflicts`, by its `key`): `kept` for this record's
    answer, `other` for the other's. Merging at a desk requires one for every conflict.
    """
    remove_exhibitor_id: UUID
    choices: dict[str, Literal["kept", "other"]] = Field(default_factory=dict)


class ExhibitorMergeConflict(BaseModel):
    """One question both records answer, differently. `context` names the show
    for a field of one show's registration."""
    key: str
    label: str
    context: Optional[str] = None
    kept_value: str
    other_value: str


class ExhibitorMergeResult(BaseModel):
    kept_exhibitor_id: UUID
    kept_name: str
    moved: ExhibitorMergeSummary
    shows_folded: int = 0
    duplicates_dropped: int = 0
    account_moved: bool = False


class ExhibitorRegistryRow(BaseModel):
    """One row of `/admin/exhibitors` -- every exhibitor record, account or not.

    `has_account` and `office_record` are the two facts that say what a row is:
    somebody who signed up, somebody the office typed in at a desk, or a seed
    leftover that is neither.
    """
    id: UUID
    full_name: str
    email: Optional[str] = None
    has_account: bool
    office_record: bool
    created_at: datetime
    shows: int = 0
    class_entries: int = 0


class ExhibitorRegistryOut(BaseModel):
    """What a registry search found: how many in all, and the first of them."""
    total: int
    exhibitors: list[ExhibitorRegistryRow]


class ExhibitorRegistryOptions(BaseModel):
    """How many exhibitor records there are, and how many have a login."""
    total: int
    with_account: int


def blank_date(value):
    """A date box left empty arrives as "": no date."""
    return None if isinstance(value, str) and not value.strip() else value


def checked_date_of_birth(value: Optional[date]) -> Optional[date]:
    """A date of birth the office typed in: not in the future, nor before 1900."""
    if value is None:
        return None
    if value > date.today():
        raise ValueError("A date of birth cannot be in the future.")
    if value.year < 1900:
        raise ValueError("A date of birth cannot be before 1900.")
    return value


class ShowDeskExhibitorCreate(BaseModel):
    """A walk-up the app has never seen, typed in at the registration desk.

    A first and last name is the whole requirement, because that is what is on
    the paper entry blank being handed across. Email, phone and date of birth
    are whatever the office was given; no `users` row is created from this.
    """
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: Optional[str] = None
    phone: Optional[str] = None
    # What a division's rider ages are checked against (`division_ages`): a
    # walk-up typed in without one cannot be entered in a division with ages
    # unless the office enters them anyway.
    date_of_birth: Optional[date] = None
    # An email already on file is answered with `409 EMAIL_ON_FILE` naming the
    # records it belongs to. Set once staff have said this is somebody else --
    # a youth entered under a parent's address is the ordinary case.
    acknowledge_email_on_file: bool = False

    _blank_born = field_validator("date_of_birth", mode="before")(blank_date)
    _born = field_validator("date_of_birth")(checked_date_of_birth)


# ── Entries ────────────────────────────────────────────────────────────────────

# The entrant says they signed the division's statement and nothing else. The
# wording is the division's own (`divisions.attestation_text`, migration 225),
# copied into the row by the router, so a client cannot compose the sentence it
# is attesting to. `novice_eligibility` is what an entry screen from before
# migration 225 sends for the same tick.
AttestationKind = Literal["division_statement", "novice_eligibility"]


class EntryAttestationOut(BaseModel):
    kind: str
    statement: str
    attested_by_name: Optional[str] = None
    attested_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class TeamMemberOut(BaseModel):
    """One rider on a team entry other than the one who entered it (migration 192).

    Names ride along because every screen that shows a team shows it by name,
    and they are public wherever the entry is: the class page and the schedule
    already print who is in a class.
    """

    exhibitor_id: UUID
    exhibitor_name: str
    # None: they ride the team's horse, the entry's own (Tandem Bareback).
    horse_id: Optional[UUID] = None
    horse_name: Optional[str] = None
    # From 2: the rider who entered is 1.
    position: int
    # The club they ride for on this team, where not their primary (193).
    club_id: Optional[UUID] = None

    @model_validator(mode="before")
    @classmethod
    def _from_row(cls, v):
        if isinstance(v, dict):
            return v
        exhibitor = getattr(v, "exhibitor", None)
        horse = getattr(v, "horse", None)
        return {
            "exhibitor_id": v.exhibitor_id,
            "exhibitor_name": (exhibitor.full_name if exhibitor else None) or "(unnamed)",
            "horse_id": v.horse_id,
            "horse_name": horse.name if horse else None,
            "position": v.position,
        }


class TeamMemberIn(BaseModel):
    exhibitor_id: UUID
    # Omit, or send the team's own horse, for a rider on the team's horse.
    horse_id: Optional[UUID] = None
    # The club they ride for on this team, where it is not their primary club
    # (migration 193). Omit for their primary.
    club_id: Optional[UUID] = None


class TeamReplace(BaseModel):
    """The whole team but its first rider, in order -- every time.

    Replace rather than add/remove for the reason `ClassSanctioningReplace` is:
    the screen holds the list it means, and sending that list cannot leave a
    stale seat behind the way a stream of edits can. Capped at the largest team
    a class may name (`ck_classes_team_size`) less the rider who entered.
    """

    members: list[TeamMemberIn] = Field(default_factory=list, max_length=11)
    # The club the rider who entered rides for on this team, where it is not
    # their primary (migration 193).
    entrant_club_id: Optional[UUID] = None


class EntryCreate(BaseModel):
    exhibitor_id: UUID
    horse_id: UUID
    back_number: Optional[int] = None
    status: Literal["ENTERED", "WITHDRAWN"] = "ENTERED"
    relationship_to_owner: Optional[str] = Field(default=None, max_length=200)
    attestations: list[AttestationKind] = Field(default_factory=list)
    is_disqualified: bool = False
    # The side pots to buy into as part of this entry. A class a pot covers may
    # only be entered by somebody in that pot, so the opt-in travels with the
    # entry and lands in the same transaction — refusing an entry and making the
    # caller come back with a second request would leave a buy-in written
    # against a class that was never entered. Not part of the entry row: pot
    # membership hangs off `show_entries`, one buy-in however many of the pot's
    # classes are entered.
    side_pot_ids: list[UUID] = Field(default_factory=list)
    # Enter the horse even though it takes the exhibitor past the show's own
    # ceiling on horses in an individually worked class (migration 210): the
    # office making an exception to its own rule, after the refusal said it
    # could (`overridable`). Only this desk endpoint reads it; an exhibitor
    # entering online is never offered it.
    override_horse_rules: bool = False

class EntryUpdate(BaseModel):
    back_number: Optional[int] = None
    status: Optional[Literal["ENTERED", "WITHDRAWN"]] = None
    relationship_to_owner: Optional[str] = Field(default=None, max_length=200)
    is_disqualified: Optional[bool] = None

class EntryOut(BaseModel):
    id: UUID
    class_id: UUID
    exhibitor_id: UUID
    horse_id: Optional[UUID]
    back_number: Optional[int]
    status: str
    relationship_to_owner: Optional[str] = None
    attestations: list[EntryAttestationOut] = Field(default_factory=list)
    is_disqualified: bool = False
    gate_order: Optional[int] = None
    gate_checked_in: bool = False
    gate_no_show: bool = False
    created_at: datetime
    # The rest of the team, in a team class (migration 192); empty otherwise.
    # `exhibitor_id` and `horse_id` above are the team's first rider.
    team_members: list[TeamMemberOut] = Field(default_factory=list)
    # What the class's division asks that this entry has not given, as it was
    # saved (Show Rules, `division_requirements.py`). Flags, never refusals, so
    # this is how whoever entered it hears about them. Empty on every read but
    # a save. The name predates migration 225.
    association_warnings: list["AssociationValidationIssue"] = Field(default_factory=list)

    class Config:
        from_attributes = True


class CogginsOverrideAuditOut(BaseModel):
    """A show-staff bypass of the Coggins entry gate (migration 082)."""

    id: UUID
    show_id: UUID
    entry_id: Optional[UUID]
    class_id: Optional[UUID]
    horse_id: Optional[UUID]
    horse_name: str
    # Which failure was bypassed: 'missing', 'undated', or 'expired'.
    coggins_status: str
    overridden_by: Optional[UUID]
    overridden_by_name: Optional[str]
    created_at: datetime

    class Config:
        from_attributes = True


# ── Show office paperwork verification (migration 090) ─────────────────────────

VerificationKind = Literal[
    "horse_age",
    "horse_registration",
    "exhibitor_membership",
    # The office physically inspected a Coggins, CVI, or vaccination record
    # (migration 098). Keyed on the horse and the document type rather than
    # on an uploaded row, because the paper is often not in the app at all.
    "horse_health_document",
    # An exhibitor and their horse, for the classes they entered (migration 252).
    "class_eligibility",
]

HealthDocumentType = Literal["COGGINS", "VACCINATION", "HEALTH_CERTIFICATE"]

# How a single check reads back to the office:
#   verified    — signed off, and the value on file still matches the sign-off.
#   stale       — signed off, but the value on file has changed since.
#   unverified  — a value is on file and nobody has checked it against paper.
#   not_on_file — nothing to check against; the record itself is missing.
VerificationStatus = Literal["verified", "stale", "unverified", "not_on_file"]


class ShowVerificationCreate(BaseModel):
    """What to sign off on. The value verified is never sent by the client —
    the backend reads it off the record so a caller cannot attest to a number
    that is not actually on file."""

    kind: VerificationKind
    horse_id: Optional[UUID] = None
    exhibitor_id: Optional[UUID] = None
    association_id: Optional[UUID] = None
    # Which paper was inspected, for horse_health_document only.
    document_type: Optional[HealthDocumentType] = None
    # The expiry printed on the document the office was handed. The one value in
    # this request the backend does not derive, because there is nothing to
    # derive it from when the paper was never uploaded. Optional — recording an
    # inspection of an illegible or lapsed document is still worth doing, and
    # leaves the horse flagged.
    attested_expiry: Optional[date] = None
    # For class_eligibility only: the classes the desk was showing, so one
    # entered while the page was open is not signed off unseen. Only those of
    # them still entered are covered.
    class_ids: Optional[list[UUID]] = Field(default=None, max_length=1000)
    note: Optional[str] = Field(default=None, max_length=500)


class ShowVerificationOut(BaseModel):
    id: UUID
    show_id: UUID
    kind: VerificationKind
    horse_id: Optional[UUID]
    exhibitor_id: Optional[UUID]
    association_id: Optional[UUID]
    document_type: Optional[str] = None
    attested_expiry: Optional[date] = None
    verified_value: str
    note: Optional[str]
    verified_by: Optional[UUID]
    verified_by_name: Optional[str]
    created_at: datetime

    class Config:
        from_attributes = True


class CheckCardOut(BaseModel):
    """The rider card on a membership, as the office reads it (migration 233,
    `membership_cards.card_at`)."""
    name: str
    ends_on: Optional[date] = None
    is_life: bool = False
    # Whether that is before the show's last day; None where the date is not
    # known. Shown, never a flag.
    ended: Optional[bool] = None


class VerificationCheckOut(BaseModel):
    """One line on the check-in sheet.

    Everything `show_office._build_check` works out has to be named here: a
    field that is not is dropped on the way to the screen without a word, which
    is how the desk said "No expiry on file" of every membership.
    """

    kind: VerificationKind
    status: VerificationStatus
    # What the profile says right now — the number or date staff hold the paper
    # against. None means nothing is on file (status is then not_on_file).
    current_value: Optional[str] = None
    association_id: Optional[UUID] = None
    association_code: Optional[str] = None
    association_name: Optional[str] = None
    # When a membership runs out, whether that is before the show's last day
    # (None where nobody gave a date), and one held for life, which never does.
    expires_at: Optional[date] = None
    lapsed: Optional[bool] = None
    is_life: bool = False
    # A membership's type and the rider card on it (migration 233), so the
    # office knows an Amateur from an Amateur Walk-Trot. Not part of what is
    # signed off: changing either leaves a sign-off standing.
    membership_type: Optional[str] = None
    rider_card: Optional[CheckCardOut] = None
    # The association's own name for that card (migration 245), where there is one.
    eligibility_name: Optional[str] = None
    # A joint membership (migration 246), whose number is the primary member's,
    # and the people at this show on the same one. Not part of what is signed
    # off, as the type is not.
    is_joint: bool = False
    joint_people: list[JointPersonOut] = []
    # Populated once signed off; verified_value is what was on file at the time,
    # and differs from current_value exactly when the check has gone stale.
    verification_id: Optional[UUID] = None
    verified_value: Optional[str] = None
    verified_by_name: Optional[str] = None
    verified_at: Optional[datetime] = None
    note: Optional[str] = None


HealthStatus = Literal["valid", "missing", "undated", "expired"]


class HealthInspectionOut(BaseModel):
    """Whether the office physically looked at this horse's paper.

    Separate from the health status above because they answer different
    questions and can disagree in both directions. The file says whether the
    date is still good; only a person at the counter says whether the paper is
    genuine, present, and describes *this* horse. A current Coggins nobody has
    seen and a lapsed one the office has in its hand are different situations,
    and the desk needs to tell them apart.
    """

    # unverified — nobody has signed off.
    # verified   — signed off, and nothing has changed since.
    # stale      — signed off, but the documents on file have moved since.
    status: Literal["unverified", "verified", "stale"] = "unverified"
    verification_id: Optional[UUID] = None
    verified_by_name: Optional[str] = None
    verified_at: Optional[datetime] = None
    # What the expiry said on the paper staff were handed, when they recorded
    # it. This is what lets an inspection clear a flag rather than merely
    # noting that somebody looked.
    attested_expiry: Optional[date] = None
    note: Optional[str] = None


class HorseHealthCheckOut(BaseModel):
    """A horse's health paperwork standing at one show.

    Two facts on one line. `status` is derived from the documents on file and
    clears itself the moment a current one is uploaded — there is no row to
    remember to close. `inspection` is the office's sign-off that it saw the
    paper, which is a claim about a physical document and cannot be derived
    from anything.
    """

    code: str
    label: str
    status: HealthStatus
    message: str
    # The furthest-out expiry on file, so a screen can name the date it is
    # complaining about. None when nothing on file carries one.
    expiry_date: Optional[date] = None
    # True when this reads `valid` because the office inspected paper rather
    # than because a document is uploaded. Screens must not imply the app holds
    # a scan it has never been shown — and the next show, which has not seen
    # that paper, will flag the horse again.
    attested: bool = False
    # The show office's own words on what it requires — vaccinations only, and
    # only when the show filled it in.
    notes: Optional[str] = None
    # Absent on the exhibitor's own screens: whether staff have inspected the
    # paper is the office's business, and showing it would read as a second
    # thing the exhibitor has to do something about.
    inspection: Optional[HealthInspectionOut] = None


class EligibilityClassOut(BaseModel):
    class_id: UUID
    class_number: str
    class_name: str
    # Entered since the check was last signed off.
    added: bool = False


class ClassEligibilityOut(BaseModel):
    """Whether the office has confirmed that an exhibitor and this horse of
    theirs are eligible for the classes they entered (migration 252,
    `class_eligibility.build_check`). `stale` is a class entered since."""

    status: Literal["verified", "stale", "unverified"]
    classes: list[EligibilityClassOut]
    verification_id: Optional[UUID] = None
    verified_by_name: Optional[str] = None
    verified_at: Optional[datetime] = None
    note: Optional[str] = None


class HorseTieOut(BaseModel):
    """How an exhibitor stands to a horse they show (migration 246,
    `horse_relationships.HorseTies.tie`)."""
    role: Literal["owner", "co_owner", "rider"]
    # The people they own it with, or whose horse they ride.
    other_owners: list[str] = []
    # The associations they are on the owner's membership with.
    joint_codes: list[str] = []
    relationship_to_owner: Optional[str] = None


class VerificationHorseOut(BaseModel):
    horse_id: UUID
    horse_name: str
    barn_name: Optional[str] = None
    # Shown, never a check. None where their details are not the office's yet.
    tie: Optional[HorseTieOut] = None
    # The horse's number at a show that numbers horses (migration 161), and the
    # one asked for. None at a show that numbers exhibitors.
    back_number: Optional[int] = None
    preferred_back_number: Optional[int] = None
    # None where the show does not check foaling dates (migration 160), and the
    # registrations empty where it does not check papers.
    age_check: Optional[VerificationCheckOut] = None
    registrations: list[VerificationCheckOut] = Field(default_factory=list)
    # Required health papers only — a show that does not ask for a CVI gets no
    # CVI line. The derived `status` on each is excluded from `outstanding`;
    # the `inspection` on each is counted, because that one is a sign-off the
    # desk still owes.
    health: list[HorseHealthCheckOut] = Field(default_factory=list)
    # None where the show does not check class eligibility (migration 252), and
    # for a horse whose classes are all scratched.
    class_eligibility: Optional[ClassEligibilityOut] = None


class WaiverCheckOut(BaseModel):
    """One waiver, and whether this exhibitor has signed it.

    Not a `VerificationCheckOut`: there is no value to hold a signature against
    and nothing for it to go stale against. A signature is either there or it
    is not.
    """

    waiver_id: UUID
    title: str
    is_required: bool = True
    # Set on a futurity's release (migration 109), which the desk records with
    # a single "on file" tick rather than a transcribed name.
    futurity_id: Optional[UUID] = None
    status: Literal["signed", "unsigned"] = "unsigned"
    signed_name: Optional[str] = None
    signed_at: Optional[datetime] = None
    # True when staff recorded a paper blank rather than the exhibitor typing.
    on_paper: bool = False
    signed_by_guardian: bool = False
    guardian_relationship: Optional[str] = None
    recorded_by_name: Optional[str] = None


class ExhibitorEmergencyContactUpdate(BaseModel):
    """A contact taken over the counter and written to the exhibitor's profile.

    Both halves or neither. A name with no number still reads as missing
    everywhere it is checked, so accepting one would let staff type something,
    press save, and watch the row go on saying "no emergency contact" — which
    reads as the save having failed. Sending both empty clears the contact.
    """

    name: Optional[str] = Field(default=None, max_length=200)
    phone: Optional[str] = Field(default=None, max_length=30)


class EmergencyContactOut(BaseModel):
    """Who the show calls if something happens to this exhibitor.

    Read straight off the exhibitor profile (migration 041) rather than copied
    per show — a second copy would be a second, staler answer to the only
    question that matters here.
    """

    status: Literal["on_file", "missing"] = "missing"
    name: Optional[str] = None
    phone: Optional[str] = None


class ExhibitorContactOut(BaseModel):
    """How the office reaches this exhibitor away from the counter.

    Built by `show_office._build_contact`. Reference, never a check: nothing
    here counts toward `outstanding`. Declared rather than left to a dict
    because the desk's response model drops any key it does not name -- the
    Contact section read "nothing on file" for every exhibitor until this was.
    """

    # The account's address where there is one, otherwise the office's.
    email: Optional[str] = None
    email_source: Optional[Literal["account", "office"]] = None
    # Only an office address that differs from the account's.
    office_email: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip: Optional[str] = None
    guardian_name: Optional[str] = None
    guardian_phone: Optional[str] = None
    # Not a way to reach anybody, so not counted in `has_any`: here because the
    # desk's Contact form is where the office types it in, for a division's
    # rider ages to be checked against (`division_ages`).
    date_of_birth: Optional[date] = None
    has_any: bool = False


class ExhibitorContactUpdate(BaseModel):
    """Contact details the office takes over the counter. Every field optional.

    A field left out of the body is left alone; one sent blank is cleared. The
    email is the office's own (`exhibitors.email`, migration 140) -- the address
    an account signs in with is never the office's to change.
    """

    email: Optional[str] = Field(default=None, max_length=320)
    phone: Optional[str] = Field(default=None, max_length=30)
    address: Optional[str] = Field(default=None, max_length=300)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)
    guardian_name: Optional[str] = Field(default=None, max_length=200)
    guardian_phone: Optional[str] = Field(default=None, max_length=30)
    # Written to the show's copy with the rest; sent blank, it is cleared.
    date_of_birth: Optional[date] = None

    _blank_born = field_validator("date_of_birth", mode="before")(blank_date)
    _born = field_validator("date_of_birth")(checked_date_of_birth)


class VerificationExhibitorOut(BaseModel):
    exhibitor_id: UUID
    exhibitor_name: str
    # The lowest number they wear; `back_numbers` is every one -- one per horse
    # at a show that numbers horses (migration 161).
    back_number: Optional[int] = None
    back_numbers: list[int] = Field(default_factory=list)
    # NULL registered_at is a shell row a secretary created while adding an
    # entry by hand — the person is on the roster but never self-signed up.
    signed_up: bool = False
    memberships: list[VerificationCheckOut] = Field(default_factory=list)
    horses: list[VerificationHorseOut] = Field(default_factory=list)
    waivers: list[WaiverCheckOut] = Field(default_factory=list)
    emergency_contact: EmergencyContactOut = Field(default_factory=EmergencyContactOut)
    # False where they never registered for this show, so the rows above are left
    # out rather than missing (`exhibitor_reach.py`).
    details_shared: bool = True
    # The Levels they and their horses reported for this show (migration 240).
    # Reference, never a check: GaitDesk does not verify them, and they are
    # not counted in `outstanding`.
    levels: list["ShowLevelAnswerOut"] = Field(default_factory=list)
    outstanding: int = 0


class VerificationTotalsOut(BaseModel):
    checks: int = 0
    verified: int = 0
    stale: int = 0
    unverified: int = 0
    not_on_file: int = 0
    # Counted apart from the sign-offs above because they are different jobs
    # with different fixes: chasing a signature is not chasing a document.
    waivers_outstanding: int = 0
    contacts_missing: int = 0


class VerificationChecklistOut(BaseModel):
    show_id: UUID
    exhibitors: list[VerificationExhibitorOut] = Field(default_factory=list)
    totals: VerificationTotalsOut = Field(default_factory=VerificationTotalsOut)
    # Whether this show asks for the originals at the counter (migration 138).
    # False and the health rows are still listed and still signable -- the
    # office may record a paper it was handed -- but the inspection is not
    # counted as outstanding, so the desk says so rather than leaving staff to
    # wonder why a row it is showing them is not in the tally.
    requires_physical_document_check: bool = True
    # Which card and papers sign-offs this show does (migration 160). False and
    # that check is not built at all, so an empty list means "not checked here"
    # only when the flag says so.
    requires_membership_card_check: bool = True
    requires_horse_age_check: bool = True
    requires_registration_papers_check: bool = True
    # The day these checks were judged against — the show's last day. An
    # attested expiry earlier than this does not clear the horse, so the form
    # taking that date can say so as it is typed.
    paperwork_deadline: Optional[date] = None


# ── Health flags ───────────────────────────────────────────────────────────────
# Horses entered in a show whose health paperwork will not carry them through
# it. Entry does not depend on this — the flag exists so the office finds out
# while there is still time to do something about it.

class HealthFlagExhibitorOut(BaseModel):
    exhibitor_id: UUID
    exhibitor_name: str
    back_number: Optional[int] = None


class HealthFlagOut(BaseModel):
    horse_id: UUID
    horse_name: str
    barn_name: Optional[str] = None
    check: HorseHealthCheckOut
    entry_count: int = 0
    # A horse shared between exhibitors is one flag with both names on it —
    # it is one piece of paper, and chasing it twice would be chasing it twice.
    exhibitors: list[HealthFlagExhibitorOut] = Field(default_factory=list)


class HealthFlagTotalsOut(BaseModel):
    horses: int = 0
    flagged: int = 0
    missing: int = 0
    undated: int = 0
    expired: int = 0


class ShowHealthFlagsOut(BaseModel):
    show_id: UUID
    # The day the paperwork has to be good for — the show's last day.
    as_of: date
    flagged: list[HealthFlagOut] = Field(default_factory=list)
    totals: HealthFlagTotalsOut = Field(default_factory=HealthFlagTotalsOut)


# ── Waivers ────────────────────────────────────────────────────────────────────
# What a show asks exhibitors to sign, and who has signed it. Free text on the
# way in because the words come from the venue's insurer or the fair board.

class ShowWaiverCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    # Optional: plenty of shows hand out a paper release and only want the desk
    # to track who signed it, so the title is the whole of it. Stored as "" --
    # the column is NOT NULL, and an empty wording is not a missing one.
    body: str = Field(default="", max_length=20000)
    is_required: bool = True
    # NULL means show-wide, which is what every waiver written before migration
    # 109 is. Set, only that futurity's entrants are asked to sign.
    futurity_id: Optional[UUID] = None
    sort_order: int = Field(default=0, ge=0)


class ShowWaiverUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    # "" clears the wording; the title is the only part a waiver must have.
    body: Optional[str] = Field(default=None, max_length=20000)
    is_required: Optional[bool] = None
    futurity_id: Optional[UUID] = None
    sort_order: Optional[int] = Field(default=None, ge=0)


class ShowWaiverOut(BaseModel):
    id: UUID
    show_id: UUID
    title: str
    body: str
    is_required: bool
    futurity_id: Optional[UUID] = None
    futurity_name: Optional[str] = None
    sort_order: int
    created_at: datetime

    class Config:
        from_attributes = True


class WaiverSignatureCreate(BaseModel):
    """A signature. `signed_name` is the one value here the app does not derive —
    a signature is a claim a person makes, not a fact already on file."""

    signed_name: str = Field(min_length=1, max_length=200)
    signed_by_guardian: bool = False
    guardian_relationship: Optional[str] = Field(default=None, max_length=100)


class StaffWaiverSignatureCreate(WaiverSignatureCreate):
    """Staff recording a paper blank handed in at the counter. Same fact, other
    route — `on_paper` is set by the endpoint, not by the caller.

    `signed_name` may be left out, and the desk always leaves it out: every
    waiver there is one "signed" tick, and the endpoint records the
    exhibitor's own name.
    """

    signed_name: Optional[str] = Field(default=None, max_length=200)


class WaiverSignatureOut(BaseModel):
    id: UUID
    waiver_id: UUID
    exhibitor_id: UUID
    signed_name: str
    signed_by_guardian: bool
    guardian_relationship: Optional[str] = None
    signed_at: datetime
    on_paper: bool
    recorded_by_name: Optional[str] = None

    class Config:
        from_attributes = True


class ShowWaiverForExhibitorOut(ShowWaiverOut):
    """A waiver as the person being asked to sign it sees it."""

    signature: Optional[WaiverSignatureOut] = None
    # False for a futurity release when the caller has no enrollment in that
    # futurity. The waiver is still returned — somebody deciding whether to
    # enter is entitled to read what they would be agreeing to — but nothing
    # counts it against them, and the sign-up screen leaves it out of the list
    # of things they still owe.
    applies_to_me: bool = True


class StaffHorseCreate(HorseWithRegistrationsBase):
    """A horse created by show staff for an exhibitor standing at the desk.

    The owner is always the exhibitor named in the path. None of the
    owner-selection fields the self-service form uses are declared here, and the
    inherited `owner_exhibitor_id` is dropped by
    `people.build_horse_with_registrations` along with the rest of the owner
    resolution — so no request body can point the horse at somebody else.
    """


# ── Gate management ────────────────────────────────────────────────────────────

class GateEntryOut(BaseModel):
    id: UUID
    back_number: Optional[int]
    exhibitor_name: str
    horse_name: Optional[str]
    is_disqualified: bool
    gate_order: Optional[int]
    gate_checked_in: bool
    gate_no_show: bool = False


class GateOrderBody(BaseModel):
    entry_ids: list[UUID] = Field(min_length=1)


class GateCheckInBody(BaseModel):
    """Where a rider stands at the gate: checked in, a no-show, or neither.

    Both false puts the rider back to waiting. `no_show` defaults to False so a
    screen that only knows about check-in (a stale service-worker copy) still
    sends a body this accepts.
    """
    checked_in: bool
    no_show: bool = False

    @model_validator(mode="after")
    def _not_both(self):
        if self.checked_in and self.no_show:
            raise ValueError("A rider cannot be both checked in and a no-show.")
        return self


class GateCheckInResult(BaseModel):
    entry: GateEntryOut
    # Check-in can flip the class between pending and ready server-side, so
    # the response carries the class's current gate status for the UI.
    class_gate_status: str


class GateClassStatusBody(BaseModel):
    gate_status: Literal["pending", "ready", "in_progress", "done"]
    # Starting a class closes the classes in the ring ahead of it. True starts
    # it alongside them instead -- two or more classes run together -- and the
    # next ordinary start closes the whole group.
    concurrent: bool = False


# ── Results ────────────────────────────────────────────────────────────────────

ResultOutcome = Literal[
    "placed",
    "disqualified",
    "eliminated",
    "zero_score",
    "no_score",
]


class ResultCreate(BaseModel):
    entry_id: UUID
    # Optional since migration 121 — a disqualified or no-scored entry has no
    # placing. `outcome` is what says which of those a missing place means.
    place: Optional[int] = None
    raw_score: Optional[float] = None
    is_tie: bool = False
    outcome: ResultOutcome = "placed"
    outcome_note: Optional[str] = Field(default=None, max_length=1000)
    tiebreak_rank: Optional[int] = None
    notes: Optional[str] = Field(default=None, max_length=1000)
    # Which judge's card this came off — a `show_judges.id`, validated against
    # this show. Omitted means unattributed, which is what a show with no judges
    # assigned produces (migration 095).
    judge_id: Optional[UUID] = None

    @field_validator("place", "tiebreak_rank")
    @classmethod
    def positive(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v < 1:
            raise ValueError("must be 1 or greater")
        return v

class ResultUpdate(BaseModel):
    place: Optional[int] = None
    raw_score: Optional[float] = None
    is_tie: Optional[bool] = None
    outcome: Optional[ResultOutcome] = None
    outcome_note: Optional[str] = Field(default=None, max_length=1000)
    tiebreak_rank: Optional[int] = None
    notes: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("place", "tiebreak_rank")
    @classmethod
    def positive(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v < 1:
            raise ValueError("must be 1 or greater")
        return v

class ResultBulkItem(BaseModel):
    entry_id: UUID
    place: Optional[int] = None
    raw_score: Optional[float] = None
    is_tie: bool = False
    outcome: ResultOutcome = "placed"
    outcome_note: Optional[str] = Field(default=None, max_length=1000)
    tiebreak_rank: Optional[int] = None
    notes: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("place", "tiebreak_rank")
    @classmethod
    def positive(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v < 1:
            raise ValueError("must be 1 or greater")
        return v

class ResultBulkSave(BaseModel):
    """One judge's whole card for one class.

    `judge_id` sits on the envelope rather than on each item deliberately: the
    save replaces every row it owns, and the rows it owns are exactly "this
    class, this judge". Per-item judges would make the delete scope ambiguous
    and let one request wipe another judge's card.
    """
    results: list[ResultBulkItem]
    judge_id: Optional[UUID] = None

class ResultOut(BaseModel):
    id: UUID
    class_id: UUID
    entry_id: UUID
    judge_id: Optional[UUID] = None
    place: Optional[int] = None
    raw_score: Optional[float] = None
    is_tie: bool
    outcome: ResultOutcome = "placed"
    outcome_note: Optional[str] = None
    tiebreak_rank: Optional[int] = None
    notes: Optional[str]
    created_at: datetime

    class Config:
        from_attributes = True


# ── The judge's card ───────────────────────────────────────────────────────────

class JudgingPenaltyOut(BaseModel):
    """One named penalty a system recognises.

    Either a fixed `value`, or a `min_value`/`max_value` range the judge chooses
    within — about a third of AM-111.F's table is the second kind.
    """
    id: UUID
    code: Optional[str] = None
    label: str
    value: Optional[float] = None
    min_value: Optional[float] = None
    max_value: Optional[float] = None
    applies_to: str
    sort_order: int

    class Config:
        from_attributes = True


class JudgingSystemOut(BaseModel):
    id: UUID
    code: str
    name: str
    base_score: Optional[float] = None
    maneuver_min: float
    maneuver_max: float
    maneuver_step: float
    unit_label: str
    unit_count: Optional[int] = None
    score_max: Optional[float] = None
    notes: Optional[str] = None
    # 'scored' or 'equitation' (migration 155); None is offered to both.
    card_type: Optional[str] = None
    penalties: list[JudgingPenaltyOut] = []

    class Config:
        from_attributes = True


class CardManeuverIn(BaseModel):
    sequence: int = Field(ge=1)
    # None is a maneuver the judge has not marked, which is not a zero.
    score: Optional[float] = None
    label: Optional[str] = Field(default=None, max_length=200)


class CardPenaltyIn(BaseModel):
    # Optional: a penalty the judge called that nobody has loaded is still a
    # penalty, and refusing it would send the scribe hunting for the nearest
    # wrong answer.
    penalty_id: Optional[UUID] = None
    label: str = Field(min_length=1, max_length=200)
    value: float
    sequence: Optional[int] = Field(default=None, ge=1)


class JudgeCardSave(BaseModel):
    """One judge's whole worksheet for one entry.

    Replaces what it owns, like `ResultBulkSave` — the maneuvers and penalties
    sent are the card, and anything absent has been rubbed out.
    """
    judge_id: Optional[UUID] = None
    system_id: Optional[UUID] = None
    maneuvers: list[CardManeuverIn] = []
    penalties: list[CardPenaltyIn] = []
    # A human disagreeing with the arithmetic. Null clears the override and puts
    # the computed figure back.
    override_score: Optional[float] = None
    override_reason: Optional[str] = Field(default=None, max_length=1000)
    notes: Optional[str] = Field(default=None, max_length=1000)


class CardManeuverOut(BaseModel):
    sequence: int
    score: Optional[float] = None
    label: Optional[str] = None

    class Config:
        from_attributes = True


class CardPenaltyOut(BaseModel):
    penalty_id: Optional[UUID] = None
    label: str
    value: float
    sequence: Optional[int] = None

    class Config:
        from_attributes = True


class JudgeCardOut(BaseModel):
    id: UUID
    class_id: UUID
    entry_id: UUID
    judge_id: Optional[UUID] = None
    system_id: Optional[UUID] = None
    computed_score: Optional[float] = None
    override_score: Optional[float] = None
    override_reason: Optional[str] = None
    notes: Optional[str] = None
    maneuvers: list[CardManeuverOut] = []
    penalties: list[CardPenaltyOut] = []
    # What this card is worth: the override if somebody set one, else the sum.
    # Computed server-side so the scribe screen and any report read the same
    # number rather than each doing the arithmetic.
    effective_score: Optional[float] = None
    is_overridden: bool = False

    class Config:
        from_attributes = True


# ── Results Publish Gate ───────────────────────────────────────────────────────

class ClassResultsPublishIn(BaseModel):
    """Posting a class.

    `acknowledge_incomplete` posts past the show's placing-depth shortfall
    (Show Rules, `shows.places_required`) -- and the app cannot
    see a scratch, a disqualification, or a class the judge genuinely placed
    shallow. So it names the gap and lets a human say yes.
    """
    acknowledge_incomplete: bool = False
    # Separate from the flag above because it is a different question. A
    # shortfall asks "is the card finished?"; an unbroken tie asks "which of
    # these two won?", and only the judge can answer it.
    acknowledge_ties: bool = False


class ClassResultsPublishOut(BaseModel):
    """Result of posting a class's placings to the public screens."""
    class_id: UUID
    results_published_at: datetime


# ── Audit ──────────────────────────────────────────────────────────────────────

class AuditOut(BaseModel):
    id: UUID
    result_id: Optional[UUID]
    changed_by: Optional[UUID]
    old_place: Optional[int]
    new_place: Optional[int]
    # Score corrections since migration 122 — an override of a judge's card.
    old_score: Optional[float] = None
    new_score: Optional[float] = None
    changed_at: datetime

    class Config:
        from_attributes = True


# ── APHA Standard Classes ───────────────────────────────────────────────────────

class AphaStandardClassOut(BaseModel):
    code: str
    name: str
    division: str
    sort_order: int
    # Auto-derived from the class name by rules/disciplines.py — surfaced so the
    # picker can preview which Division each class will land in on bulk import.
    auto_discipline: Optional[str] = None
    auto_score_type: Optional[ScoreType] = None

    @model_validator(mode='before')
    @classmethod
    def derive_discipline(cls, v):
        if isinstance(v, dict):
            return v
        from class_names.disciplines import classify_class_name
        classified = classify_class_name(v.name)
        return {
            'code': v.code,
            'name': v.name,
            'division': v.division,
            'sort_order': v.sort_order,
            'auto_discipline': classified[0] if classified else None,
            'auto_score_type': classified[1] if classified else None,
        }

    class Config:
        from_attributes = True


def _stripe_configured() -> bool:
    # Imported here so this module never imports the payment code at load.
    from stripe_gateway import configured

    return configured()


class TrainerProfileOut(BaseModel):
    id: UUID
    user_id: Optional[UUID] = None
    first_name: str
    last_name: str
    name: str
    private_email: str
    private_phone: Optional[str] = None
    public_email: Optional[str] = None
    public_phone: Optional[str] = None
    business_name: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    country: Optional[str] = None
    website: Optional[str] = None
    bio: Optional[str] = None
    social_facebook: Optional[str] = None
    social_instagram: Optional[str] = None
    social_tiktok: Optional[str] = None
    is_public: bool = False
    safesport_completed_at: Optional[date] = None
    background_check_expires_at: Optional[date] = None
    has_liability_insurance: bool = False
    has_headshot: bool = False
    created_at: datetime
    # Trainer Registry (migration 165).
    zip_code: Optional[str] = None
    disciplines: list[str] = []
    video_urls: list[str] = []
    rate_sheet: list[TrainerRateLine] = []
    is_pro: bool = False
    pro_until: Optional[date] = None
    pro_plan: Optional[Literal["monthly", "annual"]] = None
    pro_grant: Optional[Literal["comp", "trial"]] = None
    pro_request_plan: Optional[Literal["monthly", "annual"]] = None
    pro_requested_at: Optional[datetime] = None
    # Migration 172: paying for Pro by card. `subscribed` is a Stripe
    # subscription on file (the Manage subscription button); `can_subscribe`
    # is whether online payment is set up at all -- without it the trainer
    # asks for Pro and an admin records the date, as before.
    subscribed: bool = False
    can_subscribe: bool = False

    @model_validator(mode='before')
    @classmethod
    def from_trainer(cls, v):
        if isinstance(v, dict):
            return v
        # Imported here: trainer_registry imports this module.
        from trainer_registry import is_pro

        user = getattr(v, 'user', None)
        docs = getattr(v, 'documents', None) or []
        request = getattr(v, 'pro_request', None)
        return {
            'zip_code': getattr(v, 'zip_code', None),
            'disciplines': list(getattr(v, 'disciplines', None) or []),
            'video_urls': list(getattr(v, 'video_urls', None) or []),
            'rate_sheet': list(getattr(v, 'rate_sheet', None) or []),
            'is_pro': is_pro(v),
            'pro_until': getattr(v, 'pro_until', None),
            'pro_plan': getattr(v, 'pro_plan', None),
            'pro_grant': getattr(v, 'pro_grant', None),
            'pro_request_plan': request.plan if request else None,
            'pro_requested_at': request.created_at if request else None,
            'subscribed': bool(getattr(v, 'stripe_customer_id', None) and getattr(v, 'stripe_subscription_id', None)),
            'can_subscribe': _stripe_configured(),
            'id': v.id,
            'user_id': getattr(v, 'user_id', None),
            'first_name': getattr(v, 'first_name', ''),
            'last_name': getattr(v, 'last_name', ''),
            'name': v.name,
            'private_email': user.email if user else getattr(v, 'email', None),
            'private_phone': getattr(v, 'private_phone', None),
            'public_email': getattr(v, 'email', None),
            'public_phone': getattr(v, 'phone', None),
            'business_name': getattr(v, 'business_name', None),
            'city': getattr(v, 'city', None),
            'state': getattr(v, 'state', None),
            'country': getattr(v, 'country', None),
            'website': getattr(v, 'website', None),
            'bio': getattr(v, 'bio', None),
            'social_facebook': getattr(v, 'social_facebook', None),
            'social_instagram': getattr(v, 'social_instagram', None),
            'social_tiktok': getattr(v, 'social_tiktok', None),
            'is_public': bool(getattr(v, 'is_public', False)),
            'safesport_completed_at': getattr(v, 'safesport_completed_at', None),
            'background_check_expires_at': getattr(v, 'background_check_expires_at', None),
            'has_liability_insurance': bool(getattr(v, 'has_liability_insurance', False)),
            'has_headshot': any(getattr(d, 'document_type', None) == 'HEADSHOT' for d in docs),
            'created_at': v.created_at,
        }


class TrainerPublicOut(BaseModel):
    """One Trainer Registry listing, as the public sees it. Built only by
    `trainer_registry.public_card`, which decides what each plan shows.

    Basic: the first block and nothing else. Pro: everything. No email or
    phone is on either plan, public or private (2026-12-14): a visitor reaches
    a trainer through the Contact Trainer form, which every listing carries.
    Raw compliance dates and the zip code stay out on both.
    """
    id: UUID
    first_name: str
    last_name: str
    name: str
    business_name: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    country: Optional[str] = None
    disciplines: list[str] = []
    tier: Literal["basic", "pro"] = "basic"
    # How far from the visitor's search, for a Pro listing in a near-me search.
    distance_miles: Optional[float] = None
    # The Contact Trainer form. Every listing takes messages; false only on a
    # card built for something other than the registry.
    can_contact: bool = False
    # ── Pro only ──
    bio: Optional[str] = None
    website: Optional[str] = None
    social_facebook: Optional[str] = None
    social_instagram: Optional[str] = None
    social_tiktok: Optional[str] = None
    headshot_id: Optional[UUID] = None
    logo_id: Optional[UUID] = None
    photo_ids: list[UUID] = []
    video_urls: list[str] = []
    rate_sheet: list[TrainerRateLine] = []
    safesport_current: bool = False
    background_check_current: bool = False
    has_liability_insurance: bool = False
    affiliations: list[TrainerRegistrationOut] = []


class TrainerRegistryNear(BaseModel):
    """Where a near-me search was centred. `located` is false for a zip the
    table does not know, so the page can say so instead of quietly unranking."""
    zip: Optional[str] = None
    located: bool = False


class TrainerRegistryOut(BaseModel):
    listings: list[TrainerPublicOut]
    near: Optional[TrainerRegistryNear] = None


class TrainerLeadCreate(BaseModel):
    """The Contact Trainer form. `website` is a honeypot: hidden on the page,
    so only a bot fills it in (as on the GaitDesk contact form)."""
    sender_name: str = Field(min_length=1, max_length=120)
    sender_email: EmailStr
    sender_phone: Optional[str] = Field(default=None, max_length=30)
    message: str = Field(min_length=1, max_length=4000)
    website: Optional[str] = Field(default=None, max_length=500)

    @field_validator("sender_name", "message", mode="before")
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else value


class TrainerLeadOut(BaseModel):
    id: UUID
    sender_name: str
    sender_email: str
    sender_phone: Optional[str] = None
    message: str
    status: Literal["new", "read", "archived"] = "new"
    created_at: datetime

    class Config:
        from_attributes = True


class TrainerLeadStatusUpdate(BaseModel):
    status: Literal["new", "read", "archived"]


class CompanySubscriptionOut(BaseModel):
    """One company's money on Manage Subscriptions (migration 179), read off its
    invoices and usage statement by `gaitdesk_invoices.company_money`."""
    company_id: UUID
    show_count: int = 0
    upcoming_show_count: int = 0
    open_invoice_count: int = 0
    overdue_invoice_count: int = 0
    processing_invoice_count: int = 0
    open_amount_cents: int = 0
    unsettled_show_count: int = 0
    unsettled_amount_cents: int = 0
    unpaid_year_count: int = 0
    renewal_due: bool = False
    grant_ending_soon: bool = False


class CompanyGrantIn(BaseModel):
    """Give a company a plan for free. Left blank it starts today; a comp or an
    upgrade with no `ends_on` has no end, and a trial must have one. An upgrade
    (migration 188) is to Pro, and the company still pays for its own plan."""
    plan: Literal["basic", "pro"]
    kind: Literal["comp", "trial", "upgrade"]
    starts_on: Optional[date] = None
    ends_on: Optional[date] = None
    note: Optional[str] = Field(default=None, max_length=500)


class TrainerGrantIn(BaseModel):
    """Give a trainer Pro for free, from today. A comp with no `ends_on` has no
    end, and a trial must have one."""
    kind: Literal["comp", "trial"]
    ends_on: Optional[date] = None
    note: Optional[str] = Field(default=None, max_length=500)


class TrainerSubscriptionOut(BaseModel):
    """One trainer on Manage Subscriptions, the admin's note included."""
    id: UUID
    name: str
    business_name: Optional[str] = None
    email: Optional[str] = None
    is_public: bool = False
    is_pro: bool = False
    pro_until: Optional[date] = None
    pro_plan: Optional[Literal["monthly", "annual"]] = None
    pro_grant: Optional[Literal["comp", "trial"]] = None
    pro_grant_note: Optional[str] = None
    pro_request_plan: Optional[Literal["monthly", "annual"]] = None
    pro_requested_at: Optional[datetime] = None
    pays_by_card: bool = False
    ending_soon: bool = False


class TrainerBillingOut(BaseModel):
    """How a trainer's Pro is paid for, with their card subscription as Stripe
    has it now. `read_failed` is Stripe not answering."""
    pays_by_card: bool = False
    can_manage: bool = False
    status: Optional[str] = None
    renews: Optional[bool] = None
    period_end: Optional[date] = None
    read_failed: bool = False
    pro_grant: Optional[Literal["comp", "trial"]] = None
    pro_grant_note: Optional[str] = None
    # What Pro costs a new subscriber today, for the plan picker on the panel.
    pro_prices: Optional[dict[str, int]] = None


class TrainerRenewalIn(BaseModel):
    renews: bool


class SubscriptionPriceRowOut(BaseModel):
    id: UUID
    amount_cents: int
    effective_on: date
    created_at: Optional[datetime] = None
    set_by_name: Optional[str] = None
    scheduled: bool = False


class SubscriptionPriceOut(BaseModel):
    """One of GaitDesk's prices, with its history (migration 179)."""
    key: str
    label: str
    per: str
    audience: Literal["companies", "trainers"]
    minimum_cents: int
    raise_needs_notice: bool
    current_cents: int
    upcoming_cents: Optional[int] = None
    upcoming_on: Optional[date] = None
    history: list[SubscriptionPriceRowOut] = []


class PriceChangeIn(BaseModel):
    key: str
    amount_cents: int
    effective_on: Optional[date] = None


class PriceChangeOut(BaseModel):
    prices: list[SubscriptionPriceOut]
    notice_needed: bool = False
    companies_notified: int = 0
    mail_configured: bool = False


class TrainerProRequestCreate(BaseModel):
    plan: Literal["monthly", "annual"]


class TrainerProUpdate(BaseModel):
    """An admin recording what a trainer has paid for. A null `pro_until`
    ends Pro."""
    pro_until: Optional[date] = None
    pro_plan: Optional[Literal["monthly", "annual"]] = None


class AqhaStandardClassOut(BaseModel):
    code: str
    name: str
    division: str
    sort_order: int
    source_year: Optional[int] = None
    notes: Optional[str] = None
    auto_discipline: Optional[str] = None
    auto_score_type: Optional[ScoreType] = None

    @model_validator(mode='before')
    @classmethod
    def derive_discipline(cls, v):
        if isinstance(v, dict):
            return v
        from class_names.disciplines import classify_class_name
        classified = classify_class_name(v.name)
        return {
            'code': v.code,
            'name': v.name,
            'division': v.division,
            'sort_order': v.sort_order,
            'source_year': v.source_year,
            'notes': v.notes,
            'auto_discipline': classified[0] if classified else None,
            'auto_score_type': classified[1] if classified else None,
        }

    class Config:
        from_attributes = True


# ── Schedule Builder ───────────────────────────────────────────────────────────
# Picks are (Discipline × Divisions) matrix cells. Each pick creates one class
# per selected division (or a single class if no divisions are chosen). Score
# type falls back to discipline.default_score_type when omitted.

class ScheduleBuilderPick(BaseModel):
    discipline_id: UUID
    division_ids: list[UUID] = Field(default_factory=list)
    score_type: Optional[ScoreType] = None


class ScheduleBuilderBuild(BaseModel):
    class_date: date
    ring_id: Optional[UUID] = None
    picks: list[ScheduleBuilderPick] = Field(min_length=1)


class BulkClassItem(BaseModel):
    association_code: Optional[str] = Field(default=None, min_length=1, max_length=50)
    apha_code: Optional[str] = Field(default=None, min_length=1, max_length=50)
    aqha_code: Optional[str] = Field(default=None, min_length=1, max_length=50)

    @model_validator(mode="after")
    def validate_code(self):
        if not (self.association_code or self.apha_code or self.aqha_code):
            raise ValueError("association_code is required")
        return self

    @property
    def code(self) -> str:
        return self.association_code or self.apha_code or self.aqha_code or ""


class BulkClassCreate(BaseModel):
    class_date: date
    classes: list[BulkClassItem] = Field(min_length=1)


# ── A body's class list, offered to a show (2026-12-23) ───────────────────────

class ClassCatalogRowOut(BaseModel):
    """One class on an association's list."""
    id: UUID
    #: None where the list gives its classes no code (migration 239).
    code: Optional[str] = None
    name: str
    division: str
    sort_order: int = 0
    notes: Optional[str] = None
    #: What the class is called on the show's schedule when picked
    #: (`standard_classes.show_class_names`).
    class_name: str
    #: The division and the event it goes in on this show, by their own names, and the
    #: show's record of each: None for one it would be given with the class. No event
    #: for a class whose name reads as none.
    goes_in: str
    event: Optional[str] = None
    division_id: Optional[UUID] = None
    discipline_id: Optional[UUID] = None


class ClassCatalogOut(BaseModel):
    """One body's list, as a show is offered it."""
    association_id: UUID
    association_code: str
    association_name: str
    association_type: str
    #: Whether a class picked from this list carries its code: only the breed
    #: association the show runs under, and only where the list gives codes.
    gives_codes: bool
    source_year: Optional[int] = None
    classes: list[ClassCatalogRowOut] = Field(default_factory=list)


class ClassesFromCatalogCreate(BaseModel):
    """Classes picked from the lists the show is offered, run on one day."""
    class_date: date
    catalog_ids: list[UUID] = Field(min_length=1, max_length=500)
    ring_id: Optional[UUID] = None


class ShowStandardClassOut(BaseModel):
    """One of the organization's standard classes, as this show would run it."""
    id: UUID
    name: str
    division: str
    event: str
    #: The show's record of each; None for one it would be given with the class.
    division_id: Optional[UUID] = None
    discipline_id: Optional[UUID] = None
    #: Whose class it is on this show; None for an open one.
    association_id: Optional[UUID] = None
    association_code: Optional[str] = None
    #: Its association's code, where that association's list gives one.
    class_code: Optional[str] = None


class ShowStandardClassesOut(BaseModel):
    classes: list[ShowStandardClassOut] = Field(default_factory=list)
    #: Whose classes, by code, are on the list and not for this show: APHA's, at an
    #: Open one.
    left_out: list[str] = Field(default_factory=list)


class StandardClassesOnDay(BaseModel):
    """The organization's standard classes to run on one of the show's days."""
    class_date: date
    class_ids: list[UUID] = Field(min_length=1, max_length=1000)


# ── Standard Library Class Picker ──────────────────────────────────────────────
# Quick-start picker for any show type: cartesian product of selected disciplines
# and divisions drawn from `standard_disciplines` / `standard_divisions`. The
# picker already knows each pair's discipline name, division name, and intended
# scoring, so the commit endpoint takes them verbatim — no name classification.

class ClassFromLibraryPick(BaseModel):
    discipline_name: str = Field(min_length=1, max_length=100)
    division_name: str = Field(min_length=1, max_length=100)
    default_score_type: ScoreType = "placement"


class ClassesFromLibraryCreate(BaseModel):
    class_date: date
    picks: list[ClassFromLibraryPick] = Field(min_length=1)
    ring_id: Optional[UUID] = None


class AssociationValidationIssue(BaseModel):
    severity: Literal["error", "warning"]
    code: str
    message: str
    class_id: Optional[str] = None
    class_code: Optional[str] = None
    entry_id: Optional[str] = None
    horse_id: Optional[str] = None
    exhibitor_id: Optional[str] = None


# `EntryOut` is declared long before the issue it carries.
EntryOut.model_rebuild()


class ExhibitorCreateWithUser(BaseModel):
    full_name: str = Field(min_length=1, max_length=200)
    user_id: Optional[UUID] = None
    amateur_card_number: Optional[str] = Field(default=None, max_length=50)
    amateur_card_expiry: Optional[date] = None
    amateur_novice_codes: Optional[str] = Field(default=None, max_length=200)
    date_of_birth: Optional[date] = None
    phone: Optional[str] = Field(default=None, max_length=30)
    address: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=50)
    zip: Optional[str] = Field(default=None, max_length=20)
    emergency_contact_name: Optional[str] = Field(default=None, max_length=200)
    emergency_contact_phone: Optional[str] = Field(default=None, max_length=30)
    parent_guardian_name: Optional[str] = Field(default=None, max_length=200)
    parent_guardian_phone: Optional[str] = Field(default=None, max_length=30)


# ── Side Pots ──────────────────────────────────────────────────────────────────
# A side pot is an optional money pool that spans multiple classes within a
# show. Exhibitors enter at the back-number (show_entry) level and pay a flat
# buy-in. The pot ranks its entries by combined score across the bundled classes
# and pays out per a producer-configurable schedule.
#
# A `fastest_time` pot (migration 205) is bought into one run at a time: each
# buy-in names a class entry, the run's time is its standing, lower wins, and
# the field is split into Ds behind the fastest time.

DEFAULT_SIDE_POT_PAYOUT_SCHEDULE: dict[str, list[int]] = {
    "1-3":  [100],
    "4-7":  [70, 30],
    "8-15": [60, 30, 10],
    "16+":  [40, 25, 15, 12, 8],
}

# Each D's share of a `fastest_time` pot, fastest D first, when the office has
# not said. Bills rarely print it, so the show bill import says it set these.
DEFAULT_D_PERCENTS: dict[int, list[int]] = {
    1: [100],
    2: [60, 40],
    3: [50, 30, 20],
    4: [40, 30, 20, 10],
    5: [30, 25, 20, 15, 10],
}


def default_d_percents(d_count: int) -> list[int]:
    """The shares above, or an even split (remainder to the fastest D) past 5 Ds."""
    if d_count in DEFAULT_D_PERCENTS:
        return list(DEFAULT_D_PERCENTS[d_count])
    even = [100 // d_count] * d_count
    even[0] += 100 - sum(even)
    return even


def validate_d_percents(d_percents: list[int], d_count: int) -> list[int]:
    if len(d_percents) != d_count:
        raise ValueError(f"Give one share per D: {d_count} D{'s' if d_count != 1 else ''}, {len(d_percents)} shares.")
    if any(p < 0 for p in d_percents):
        raise ValueError("A D's share cannot be negative.")
    if sum(d_percents) != 100:
        raise ValueError(f"The Ds' shares must add up to 100%, not {sum(d_percents)}%.")
    return d_percents


SidePotScoringMethod = Literal["sum_placings", "sum_scores", "fastest_time"]
SidePotEligibilityRule = Literal["all_classes", "any_class"]
SidePotStatus = Literal["open", "closed", "settled"]


def _validate_payout_schedule(v: dict[str, list[int]]) -> dict[str, list[int]]:
    if not v:
        raise ValueError("payout_schedule must have at least one band")
    for band, splits in v.items():
        if not splits:
            raise ValueError(f"payout band {band!r} must have at least one split")
        if any(p < 0 for p in splits):
            raise ValueError(f"payout band {band!r} has a negative split")
        if sum(splits) > 100:
            raise ValueError(f"payout band {band!r} sums to more than 100%")
    return v


class SidePotCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    entry_fee_cents: int = Field(default=1000, ge=0)
    payback_percent: int = Field(default=100, ge=0, le=100)
    scoring_method: SidePotScoringMethod = "sum_placings"
    eligibility_rule: SidePotEligibilityRule = "all_classes"
    payout_schedule: dict[str, list[int]] = Field(
        default_factory=lambda: dict(DEFAULT_SIDE_POT_PAYOUT_SCHEDULE)
    )
    added_money_cents: int = Field(default=0, ge=0)
    d_count: int = Field(default=1, ge=1, le=10)
    d_split_ms: int = Field(default=500, gt=0, le=60000)
    # Null takes `default_d_percents(d_count)`.
    d_percents: Optional[list[int]] = None
    class_ids: list[UUID] = Field(min_length=1)

    @field_validator("payout_schedule")
    @classmethod
    def _check_schedule(cls, v: dict[str, list[int]]) -> dict[str, list[int]]:
        return _validate_payout_schedule(v)

    @model_validator(mode="after")
    def _check_ds(self):
        if self.d_percents is None:
            self.d_percents = default_d_percents(self.d_count)
        validate_d_percents(self.d_percents, self.d_count)
        return self


class SidePotUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    entry_fee_cents: Optional[int] = Field(default=None, ge=0)
    payback_percent: Optional[int] = Field(default=None, ge=0, le=100)
    scoring_method: Optional[SidePotScoringMethod] = None
    eligibility_rule: Optional[SidePotEligibilityRule] = None
    payout_schedule: Optional[dict[str, list[int]]] = None
    status: Optional[SidePotStatus] = None
    class_ids: Optional[list[UUID]] = None
    added_money_cents: Optional[int] = Field(default=None, ge=0)
    d_count: Optional[int] = Field(default=None, ge=1, le=10)
    d_split_ms: Optional[int] = Field(default=None, gt=0, le=60000)
    # Checked against the pot's D count in the router, which knows the count
    # this update leaves the pot with.
    d_percents: Optional[list[int]] = None

    @field_validator("payout_schedule")
    @classmethod
    def _check_schedule(
        cls, v: Optional[dict[str, list[int]]]
    ) -> Optional[dict[str, list[int]]]:
        if v is None:
            return v
        return _validate_payout_schedule(v)


class SidePotClassSummary(BaseModel):
    class_id: UUID
    class_number: str
    class_name: str
    score_type: str

    class Config:
        from_attributes = True


class SidePotOut(BaseModel):
    id: UUID
    show_id: UUID
    name: str
    description: Optional[str]
    entry_fee_cents: int
    payback_percent: int
    scoring_method: SidePotScoringMethod
    eligibility_rule: SidePotEligibilityRule
    payout_schedule: dict[str, list[int]]
    status: SidePotStatus
    settled_at: Optional[datetime]
    created_at: datetime
    added_money_cents: int = 0
    d_count: int = 1
    d_split_ms: int = 500
    d_percents: list[int] = Field(default_factory=lambda: [100])
    # True for a `fastest_time` pot: bought into one run at a time, and never
    # a condition of entering its classes (`side_pot_membership`).
    per_run: bool = False
    classes: list[SidePotClassSummary] = []
    entry_count: int = 0
    paid_count: int = 0

    class Config:
        from_attributes = True


class SidePotEntryCreate(BaseModel):
    show_entry_id: Optional[UUID] = None
    back_number: Optional[int] = None
    # The run being bought in, for a `fastest_time` pot -- which takes nothing
    # else, since the run names its exhibitor (migration 205).
    entry_id: Optional[UUID] = None
    # Being in the pot *is* owing the buy-in — pot money is settled with the
    # rest of the exhibitor's bill at the end of the show, not collected per
    # entry at the desk. So `paid` defaults to true and the UI no longer asks:
    # a pot whose entries all read unpaid has a $0 pool and pays out nothing.
    # The column and PATCH stay for pots that tracked it the old way.
    paid: bool = True

    @model_validator(mode="after")
    def _require_id_or_back_number(self):
        if self.show_entry_id is None and self.back_number is None and self.entry_id is None:
            raise ValueError("Provide show_entry_id, back_number or entry_id")
        return self


class SidePotEntryUpdate(BaseModel):
    paid: Optional[bool] = None


class SidePotEntryOut(BaseModel):
    id: UUID
    side_pot_id: UUID
    show_entry_id: UUID
    back_number: Optional[int] = None
    # Every number the exhibitor wears; `back_number` is the lowest of them
    # (migration 161).
    back_numbers: list[int] = Field(default_factory=list)
    exhibitor_name: Optional[str] = None
    paid: bool
    created_at: datetime
    # The run, for a `fastest_time` pot's buy-in (migration 205).
    entry_id: Optional[UUID] = None
    run_label: Optional[str] = None

    class Config:
        from_attributes = True


class SidePotRun(BaseModel):
    """One run a `fastest_time` pot can be bought into: an entry in one of its
    classes. The pot's Entries screen picks from these (migration 205)."""

    entry_id: UUID
    show_entry_id: Optional[UUID] = None
    back_number: Optional[int] = None
    exhibitor_name: Optional[str] = None
    horse_name: Optional[str] = None
    class_id: UUID
    class_number: str
    class_name: str
    run_label: str
    joined: bool = False


class SidePotRosterEntry(BaseModel):
    """One row of the show's roster, for the pot's exhibitor picker.

    A pot entry hangs off `show_entries`, so that — not the class entry list —
    is what the picker offers. Back number may be null: the roster exists before
    numbers are handed out, and standings read the number live, so someone added
    early picks theirs up as soon as it is assigned.
    """

    show_entry_id: UUID
    back_number: Optional[int] = None
    # Every number the exhibitor wears; `back_number` is the lowest of them
    # (migration 161).
    back_numbers: list[int] = Field(default_factory=list)
    exhibitor_name: Optional[str] = None


class SidePotStanding(BaseModel):
    show_entry_id: UUID
    back_number: Optional[int] = None
    # Every number the exhibitor wears; `back_number` is the lowest of them
    # (migration 161).
    back_numbers: list[int] = Field(default_factory=list)
    exhibitor_name: Optional[str] = None
    aggregate_value: float
    place: Optional[int] = None
    is_eligible: bool
    missing_class_ids: list[UUID] = []
    paid: bool = False
    # A `fastest_time` pot's standing is a run (migration 205): the buy-in row,
    # the run, the D its time falls in, and how far behind the fastest it was.
    # `place` is then the place inside that D, and `aggregate_value` the time.
    side_pot_entry_id: Optional[UUID] = None
    entry_id: Optional[UUID] = None
    run_label: Optional[str] = None
    d_number: Optional[int] = None
    behind_ms: Optional[int] = None


class SidePotDLine(BaseModel):
    """One D of a `fastest_time` pot: where it starts, who is in it, and what
    it pays once unclaimed D money has been spread (migration 205)."""

    d_number: int
    percent: int
    from_time: Optional[float] = None
    runners: int = 0
    paid_places: int = 0
    amount_cents: int = 0


class SidePotStandingsOut(BaseModel):
    side_pot_id: UUID
    status: SidePotStatus
    scoring_method: SidePotScoringMethod
    eligibility_rule: SidePotEligibilityRule
    total_pool_cents: int
    payout_pool_cents: int
    standings: list[SidePotStanding] = []
    # Keyed by show_entry_id (and back number) for a per-exhibitor pot, and by
    # side_pot_entry_id for a `fastest_time` one, whose rows are runs.
    projected_payouts: dict[str, int] = {}
    added_money_cents: int = 0
    d_lines: list[SidePotDLine] = []
    # Pool money no place can take: every D empty, or a schedule whose shares
    # add up to less than 100%. The office decides what happens to it.
    unawarded_cents: int = 0


class SidePotPayoutOut(BaseModel):
    id: UUID
    side_pot_id: UUID
    show_entry_id: UUID
    back_number: Optional[int] = None
    # Every number the exhibitor wears; `back_number` is the lowest of them
    # (migration 161).
    back_numbers: list[int] = Field(default_factory=list)
    exhibitor_name: Optional[str] = None
    place: int
    payout_cents: int
    aggregate_value: float
    tiebreaker_notes: Optional[str]
    created_at: datetime
    entry_id: Optional[UUID] = None
    d_number: Optional[int] = None
    run_label: Optional[str] = None

    class Config:
        from_attributes = True


# ── Futurities ─────────────────────────────────────────────────────────────────
# A futurity is a named program within a show, spanning its own classes, with
# tiered per-class entry fees and Hi-Point award divisions. See migration 107
# for why it is not a `show_fees` row, and `billing.futurity_lines` for what an
# enrollment actually costs.

FuturityDivisionScoring = Literal["sum_placings", "sum_scores"]
FuturityClassScoring = Literal["counts", "best_of_group"]


class FuturityFeeTierIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    amount_cents: int = Field(default=0, ge=0)
    sort_order: int = 0


class FuturityFeeTierOut(FuturityFeeTierIn):
    id: UUID

    class Config:
        from_attributes = True


class FuturityMembershipOptionIn(BaseModel):
    """An optional club membership the futurity sells at entry (migration 109)."""

    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    amount_cents: int = Field(default=0, ge=0)
    sort_order: int = 0


class FuturityMembershipOptionOut(FuturityMembershipOptionIn):
    id: UUID

    class Config:
        from_attributes = True


class FuturityDivisionClassIn(BaseModel):
    class_id: UUID
    scoring: FuturityClassScoring = "counts"
    group_name: Optional[str] = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def _check_group(self):
        """A group name is meaningless on a class that always counts, and
        required on one competing for a slot — mirrors the DB CHECK so the
        caller gets a 422 explaining it rather than an opaque IntegrityError."""
        if self.scoring == "best_of_group" and not (self.group_name or "").strip():
            raise ValueError(
                "best_of_group needs a group_name — it names the set of classes "
                "competing for one slot."
            )
        if self.scoring == "counts" and self.group_name:
            raise ValueError("group_name only applies to best_of_group classes.")
        return self


class FuturityDivisionClassOut(BaseModel):
    class_id: UUID
    class_number: Optional[str] = None
    class_name: Optional[str] = None
    scoring: FuturityClassScoring
    group_name: Optional[str] = None

    class Config:
        from_attributes = True


class FuturityDivisionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    scoring_method: FuturityDivisionScoring = "sum_placings"
    # What the champion and reserve receive. The ranking is the computation;
    # the saddle is what the entry form advertises.
    award_name: Optional[str] = Field(default=None, max_length=200)
    reserve_award_name: Optional[str] = Field(default=None, max_length=200)
    sort_order: int = 0
    classes: list[FuturityDivisionClassIn] = Field(default_factory=list)


class FuturityDivisionOut(BaseModel):
    id: UUID
    futurity_id: UUID
    name: str
    scoring_method: FuturityDivisionScoring
    award_name: Optional[str] = None
    reserve_award_name: Optional[str] = None
    sort_order: int
    classes: list[FuturityDivisionClassOut] = []

    class Config:
        from_attributes = True


class FuturityCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    entry_deadline: Optional[date] = None
    # Display precision only. What an enrollment is charged is decided by
    # `entered_at` against the deadline *date* — see migration 109.
    entry_deadline_time: Optional[time] = None
    entry_deadline_timezone: Optional[str] = Field(default=None, max_length=60)
    late_fee_cents: int = Field(default=0, ge=0)
    office_fee_member_cents: int = Field(default=0, ge=0)
    office_fee_nonmember_cents: int = Field(default=0, ge=0)
    entry_instructions: Optional[str] = Field(default=None, max_length=8000)
    award_notice: Optional[str] = Field(default=None, max_length=8000)
    rules_notice: Optional[str] = Field(default=None, max_length=8000)
    refund_policy: Optional[str] = Field(default=None, max_length=8000)
    requires_horse_pedigree: bool = True
    class_ids: list[UUID] = Field(default_factory=list)
    fee_tiers: list[FuturityFeeTierIn] = Field(default_factory=list)
    membership_options: list[FuturityMembershipOptionIn] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_late_fee(self):
        """A late fee with no deadline can never fire — the same half-finished
        edit `show_fees` rejects for an early rate without a deadline."""
        if self.late_fee_cents and self.entry_deadline is None:
            raise ValueError(
                "A late fee needs an entry deadline — without one there is "
                "nothing for it to be late against."
            )
        return self

    @model_validator(mode="after")
    def _check_deadline_time(self):
        """Mirrors `ck_futurities_deadline_time`. A cutoff hour with no day is
        not a deadline, and the caller deserves the reason rather than an
        IntegrityError."""
        if self.entry_deadline_time is not None and self.entry_deadline is None:
            raise ValueError(
                "A deadline time needs a deadline date to qualify."
            )
        return self


class FuturityUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    entry_deadline: Optional[date] = None
    entry_deadline_time: Optional[time] = None
    entry_deadline_timezone: Optional[str] = Field(default=None, max_length=60)
    late_fee_cents: Optional[int] = Field(default=None, ge=0)
    office_fee_member_cents: Optional[int] = Field(default=None, ge=0)
    office_fee_nonmember_cents: Optional[int] = Field(default=None, ge=0)
    entry_instructions: Optional[str] = Field(default=None, max_length=8000)
    award_notice: Optional[str] = Field(default=None, max_length=8000)
    rules_notice: Optional[str] = Field(default=None, max_length=8000)
    refund_policy: Optional[str] = Field(default=None, max_length=8000)
    requires_horse_pedigree: Optional[bool] = None
    class_ids: Optional[list[UUID]] = None
    fee_tiers: Optional[list[FuturityFeeTierIn]] = None
    membership_options: Optional[list[FuturityMembershipOptionIn]] = None


class FuturityClassSummary(BaseModel):
    class_id: UUID
    class_number: str
    class_name: str
    class_date: date
    entry_fee_cents: int

    class Config:
        from_attributes = True


class FuturityWaiverSummary(BaseModel):
    """A release scoped to this futurity (migration 109).

    Read-only here: waivers are written and signed through the waiver endpoints,
    which already know about paper signatures, guardians, and the outstanding
    count. The futurity payload carries them so its own screens can show what an
    entrant is agreeing to without a second round trip.
    """

    id: UUID
    title: str
    body: str
    is_required: bool
    signature_count: int = 0

    class Config:
        from_attributes = True


class FuturityOut(BaseModel):
    id: UUID
    show_id: UUID
    name: str
    description: Optional[str]
    entry_deadline: Optional[date]
    entry_deadline_time: Optional[time] = None
    entry_deadline_timezone: Optional[str] = None
    late_fee_cents: int
    office_fee_member_cents: int
    office_fee_nonmember_cents: int
    entry_instructions: Optional[str] = None
    award_notice: Optional[str] = None
    rules_notice: Optional[str] = None
    refund_policy: Optional[str] = None
    requires_horse_pedigree: bool = True
    created_at: datetime
    classes: list[FuturityClassSummary] = []
    fee_tiers: list[FuturityFeeTierOut] = []
    membership_options: list[FuturityMembershipOptionOut] = []
    divisions: list[FuturityDivisionOut] = []
    waivers: list[FuturityWaiverSummary] = []
    entry_count: int = 0

    class Config:
        from_attributes = True


class FuturityRosterHorse(BaseModel):
    horse_id: UUID
    horse_name: str
    already_entered: bool = False


class FuturityRosterEntry(BaseModel):
    """A show roster row offered by the enroll-a-horse picker.

    Carries the horses that exhibitor has entered anywhere at this show, which
    is the practical list at the desk — a futurity horse is a horse that is
    showing. Enrolling one is no longer legal until it is in one of the
    futurity's own classes, and the enroll form books those in the same press,
    so `exhibitor_id` rides along here: the class-entry endpoint is keyed on the
    exhibitor, not on their roster row.
    """

    show_entry_id: UUID
    exhibitor_id: UUID
    back_number: Optional[int] = None
    # Every number the exhibitor wears; `back_number` is the lowest (migration 161).
    back_numbers: list[int] = Field(default_factory=list)
    exhibitor_name: Optional[str] = None
    horses: list[FuturityRosterHorse] = []


class FuturityEntryCreate(BaseModel):
    show_entry_id: UUID
    horse_id: UUID
    fee_tier_id: Optional[UUID] = None
    membership_option_id: Optional[UUID] = None
    is_member: bool = False
    # Who is showing the horse, when that is not the owner. Never the account
    # holder — that comes off `show_entries`.
    shown_by_name: Optional[str] = Field(default=None, max_length=200)
    # Defaults to today at the router rather than here, so the stored date is
    # the server's day and not whatever the client believes it is.
    entered_at: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=500)


class FuturityEntryUpdate(BaseModel):
    fee_tier_id: Optional[UUID] = None
    membership_option_id: Optional[UUID] = None
    is_member: Optional[bool] = None
    shown_by_name: Optional[str] = Field(default=None, max_length=200)
    entered_at: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=500)


class FuturityEntryOut(BaseModel):
    id: UUID
    futurity_id: UUID
    show_entry_id: UUID
    horse_id: Optional[UUID]
    horse_name: Optional[str] = None
    back_number: Optional[int] = None
    exhibitor_name: Optional[str] = None
    fee_tier_id: Optional[UUID]
    fee_tier_name: Optional[str] = None
    membership_option_id: Optional[UUID] = None
    membership_option_name: Optional[str] = None
    membership_fee_cents: int = 0
    is_member: bool
    shown_by_name: Optional[str] = None
    entered_at: date
    is_late: bool = False
    entered_class_count: int = 0
    charge_cents: int = 0
    # What the entry form demands and the horse record does not have yet:
    # foaling date, sire, dam. Reported rather than enforced on the staff path —
    # the office is taking a paper form across a counter and cannot be stopped
    # by a blank the exhibitor has to fill in at home.
    missing_horse_details: list[str] = []
    notes: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


class FuturityStanding(BaseModel):
    futurity_entry_id: UUID
    horse_id: Optional[UUID]
    horse_name: Optional[str]
    back_number: Optional[int]
    exhibitor_name: Optional[str]
    place: Optional[int]
    aggregate_value: Optional[float]
    counted: list[FuturityDivisionClassOut] = []
    missing_class_numbers: list[str] = []
    is_eligible: bool


class FuturityStandingsOut(BaseModel):
    futurity_id: UUID
    division_id: UUID
    division_name: str
    scoring_method: FuturityDivisionScoring
    standings: list[FuturityStanding]


# ── Financials ─────────────────────────────────────────────────────────────────
# What the show has billed, what the office recorded collecting, and what is
# still owed. The money itself is computed in `billing.py` — these types only
# describe the shape it comes back in.

PaymentMethod = Literal["cash", "check", "card", "transfer", "other"]


class AccountAdjustmentCreate(BaseModel):
    """An office change to what an exhibitor owes (migration 197). Positive is a
    charge, negative a credit. `recorded_by` comes from the caller's headers."""

    exhibitor_id: UUID
    amount_cents: int = Field(ge=-10_000_000, le=10_000_000)
    reason: str = Field(min_length=1, max_length=200)

    @field_validator("amount_cents")
    @classmethod
    def _adjustment_nonzero(cls, v: int) -> int:
        if v == 0:
            raise ValueError("An adjustment cannot be zero.")
        return v

    @field_validator("reason")
    @classmethod
    def _reason_said(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Say what the adjustment is for — it is printed on the bill.")
        return v


class AccountAdjustmentOut(BaseModel):
    id: UUID
    show_entry_id: UUID
    amount_cents: int
    reason: str
    recorded_by: Optional[UUID] = None
    recorded_by_name: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class AccountReservationItem(BaseModel):
    show_fee_id: UUID
    quantity: int = Field(ge=0, le=999)


class AccountReservationsReplace(BaseModel):
    """An exhibitor's whole booking as the office sets it: a line left out is
    booked at nought, as at sign-up."""
    reservations: list[AccountReservationItem] = Field(default_factory=list, max_length=200)


class ShowPaymentCreate(BaseModel):
    """Record a payment the office took. `recorded_by` is read from the caller's
    headers, never sent — the same reason a verification's value is not."""

    exhibitor_id: UUID
    # Signed: negative is a refund. Zero is rejected by the DB check and by the
    # validator below, since it is never a payment anyone needs a row for.
    amount_cents: int
    method: PaymentMethod
    reference: Optional[str] = Field(default=None, max_length=100)
    received_on: Optional[date] = None
    note: Optional[str] = Field(default=None, max_length=500)

    @field_validator("amount_cents")
    @classmethod
    def _nonzero(cls, v: int) -> int:
        if v == 0:
            raise ValueError("A payment cannot be zero. Use a negative amount to record a refund.")
        return v


class ShowPaymentOut(BaseModel):
    id: UUID
    show_entry_id: UUID
    amount_cents: int
    method: PaymentMethod
    reference: Optional[str] = None
    received_on: date
    note: Optional[str] = None
    recorded_by: Optional[UUID] = None
    recorded_by_name: Optional[str] = None
    created_at: datetime
    # Migration 172: paid online. The card fee is what a credit card payer
    # paid on top when the company passes it on -- not part of amount_cents.
    card_fee_cents: int = 0
    stripe_payment_intent_id: Optional[str] = None

    class Config:
        from_attributes = True


class BillClassChargeOut(BaseModel):
    """One per-class charge, as it lands on one class entry."""

    show_fee_id: UUID
    #: Which of the fee's lines (`BillChargeLineOut`) it is on, where the show's
    #: breed associations have different judges and it has more than one.
    judge_count: int
    judge_association_code: Optional[str] = None
    label: str
    cents: int


class BillClassLineOut(BaseModel):
    entry_id: UUID
    class_id: UUID
    # Text, like `classes.class_number` and every other schema here: a futurity
    # class is "A" and a Grand & Reserve pair is "2-3". Typed int, one lettered
    # entry 500'd the desk, Financials and My Shows for the whole show.
    class_number: str
    class_name: str
    class_date: Optional[date] = None
    horse_name: Optional[str] = None
    #: What this line charges for the class itself: 0 where an All Day fee
    #: covered it (`all_day_fee_id`), so the class lines foot to
    #: `class_fee_total_cents`. `list_fee_cents` is the class's own price.
    fee_cents: int
    list_fee_cents: int = 0
    #: The price the show set, and how it is charged (migration 259):
    #: `billing.CLASS_PRICE_UNITS`. `price_judge_count` is set where the line is
    #: so much for each judge, and `priced_once` where the price is charged over
    #: several classes, on `class_price_lines`, and this line charges nothing.
    price_unit: ClassPriceUnit = "per_entry"
    price_cents: int = 0
    price_judge_count: Optional[int] = None
    price_judge_association_code: Optional[str] = None
    priced_once: bool = False
    all_day_fee_id: Optional[UUID] = None
    all_day_label: Optional[str] = None
    sanction_cents: int
    #: The show's own per-class-entry charges counted on this entry (the breed
    #: body's per-judge assessment), itemised. Part of `charge_total_cents`, put
    #: against the class so a screen quoting a class's fee does not read $0 over
    #: a class that costs $5. See `billing.build_bill`.
    charge_cents: int = 0
    charges: list[BillClassChargeOut] = Field(default_factory=list)
    #: The office made this class free (migration 166): nothing on this line
    #: is owed, and the bill says "Free" rather than a blank.
    is_free: bool = False
    #: The class belongs to a futurity, which prices it (`futurity_lines`):
    #: a screen lists it under that futurity, not among the class entry fees.
    is_futurity: bool = False


class BillReservationLineOut(BaseModel):
    show_fee_id: UUID
    code: str
    label: str
    unit: FeeUnit
    quantity: int
    # What this exhibitor is actually charged per unit, which is the early rate
    # when they booked before the deadline. `standard_amount_cents` is kept
    # alongside so the sheet can show what the early rate saved them.
    amount_cents: int
    standard_amount_cents: int
    is_early_rate: bool
    reserved_at: date
    line_total_cents: int


class BillChargeLineOut(BaseModel):
    """One of the show's own automatic charges, applied to this exhibitor.

    As against `BillReservationLineOut`, which is a quantity they booked: a
    charge is derived from what they entered, so there is no `reserved_at` and
    no early rate to choose between. `horse_count` and `judge_count` travel with
    the line so the bill can print the arithmetic — "$5.00 × 3 judges × 2
    horses" is checkable against a paper show bill in a way "$5.00 × 6" is not.
    """

    show_fee_id: UUID
    code: str
    label: str
    unit: FeeUnit
    amount_cents: int
    horse_count: int
    judge_count: int
    # The association whose carded judges `judge_count` counts, or None when it
    # is the whole panel. See `billing.judges_counted`.
    judge_association_code: Optional[str] = None
    # The entries counted, for the arithmetic of a charge per class.
    entry_count: int = 0
    # Whose classes the fee is for, where it is one association's (migration 261).
    whose: Optional[str] = None
    #: True when the charge is levied per class entry and its money is also on
    #: the class lines (`BillClassLineOut.charges`), so a screen listing class
    #: fees knows not to list this line a second time.
    per_class: bool = False
    quantity: int
    line_total_cents: int


class BillAllDayLineOut(BaseModel):
    """One All Day fee charged in place of class entry fees (migration 186).

    Only made where the classes it covers came to more than it, so
    `class_fee_cents - line_total_cents` is what it saved. `horse_name` is set on
    a per-horse fee and `class_date` on a per-day one. See
    `billing.all_day_lines`.
    """

    show_fee_id: UUID
    code: str
    label: str
    unit: FeeUnit
    amount_cents: int
    horse_id: Optional[UUID] = None
    horse_name: Optional[str] = None
    class_date: Optional[date] = None
    class_count: int
    class_fee_cents: int
    line_total_cents: int


class BillClassPriceLineOut(BaseModel):
    """One class price an exhibitor pays once, however many of the classes at that
    price they enter (migration 259): "$50.00 per horse" on APHA's classes. The
    counts travel with it, as they do on `BillChargeLineOut`. See
    `billing.class_price_lines`.
    """

    #: Whose classes, "APHA" or "MNSPHC, WSCA"; None for open ones.
    whose: Optional[str] = None
    unit: ClassPriceUnit
    amount_cents: int
    horse_count: int
    judge_count: int
    judge_association_code: Optional[str] = None
    class_count: int
    entry_ids: list[UUID] = Field(default_factory=list)
    quantity: int
    line_total_cents: int


class BillSanctionLineOut(BaseModel):
    """One club's sanction fee, charged per horse or per exhibitor.

    The clubs that charge `per_entry` are not here: their money rides on the
    class lines as `sanction_cents`, which is where an exhibitor looks for it.
    Every count on this line is taken over that club's own approved classes and
    no others — see `billing.sanction_charge_lines`.
    """

    association_id: UUID
    code: str
    name: str
    unit: FeeUnit
    amount_cents: int
    horse_count: int
    # That club's carded judges, or the whole panel when nobody on it is carded
    # with the club -- `judge_association_code` says which.
    judge_count: int
    judge_association_code: Optional[str] = None
    entry_count: int
    quantity: int
    line_total_cents: int


class BillFuturityLineOut(BaseModel):
    """One futurity enrollment's share of the bill.

    The per-class money is `tier_amount_cents x class_count` — a futurity class
    carries no `entry_fee_cents` of its own, because the rate depends on the
    entrant's category. See `billing.futurity_charge_cents`.
    """

    futurity_id: UUID
    futurity_name: str
    futurity_entry_id: UUID
    horse_id: Optional[UUID] = None
    horse_name: Optional[str] = None
    fee_tier_name: Optional[str] = None
    tier_amount_cents: int
    class_count: int
    is_member: bool
    # The club membership bought with the entry, charged once (migration 109).
    # Separate from `is_member`, which decides the office fee: one is the card
    # they already hold, the other is a card they are buying.
    membership_name: Optional[str] = None
    membership_fee_cents: int = 0
    office_fee_cents: int
    is_late: bool
    late_fee_cents: int
    entered_at: date
    #: The class entries the per-class money covers (`class_lines[].entry_id`).
    entry_ids: list[UUID] = Field(default_factory=list)
    line_total_cents: int


class BillSidePotLineOut(BaseModel):
    """One side pot's buy-in on the exhibitor's bill.

    One line per pot however many of its classes they entered — membership is
    per `show_entries` row. On the bill at all because entering a class an open
    pot bundles is what buys somebody in, so this is money they owe without
    having chosen it separately.
    """

    side_pot_id: UUID
    name: str
    status: str
    #: How many of the show's classes this pot bundles, so the line can say what
    #: the buy-in covers rather than quoting a bare amount.
    class_count: int = 0
    #: Buy-ins on the line: 1, or the runs bought into a pot paid on time
    #: (migration 205), each charged the buy-in.
    quantity: int = 1
    line_total_cents: int


class BillAdjustmentLineOut(BaseModel):
    """An office change to what is owed (migration 197): positive a charge,
    negative a credit, and the reason printed beside it."""
    id: UUID
    reason: str
    amount_cents: int
    # `stall_inspection` for the checkout box's fee (migration 209), else None.
    kind: Optional[str] = None
    recorded_by_name: Optional[str] = None
    created_at: Optional[datetime] = None


class BillOut(BaseModel):
    """One exhibitor's charges, straight from `billing.build_bill`."""

    class_lines: list[BillClassLineOut] = Field(default_factory=list)
    reservation_lines: list[BillReservationLineOut] = Field(default_factory=list)
    adjustment_lines: list[BillAdjustmentLineOut] = Field(default_factory=list)
    charge_lines: list[BillChargeLineOut] = Field(default_factory=list)
    sanction_lines: list[BillSanctionLineOut] = Field(default_factory=list)
    futurity_lines: list[BillFuturityLineOut] = Field(default_factory=list)
    side_pot_lines: list[BillSidePotLineOut] = Field(default_factory=list)
    all_day_lines: list[BillAllDayLineOut] = Field(default_factory=list)
    class_price_lines: list[BillClassPriceLineOut] = Field(default_factory=list)
    class_fee_total_cents: int
    #: What the All Day fees charged in place of the class entry fees they
    #: covered, which `class_fee_total_cents` leaves out.
    all_day_total_cents: int = 0
    #: The class prices charged once (`class_price_lines`), left out of it too.
    class_price_total_cents: int = 0
    #: The per-class portion of the sanction money — what the class lines above
    #: already carry. `sanction_total_cents` is that plus `sanction_lines`, so a
    #: screen prints this one beside those and foots without summing anything
    #: itself. Defaulted for a payload built before migration 133.
    class_sanction_total_cents: int = 0
    sanction_total_cents: int
    reservation_total_cents: int
    charge_total_cents: int = 0
    #: The part of `charge_total_cents` carried on the class lines.
    class_charge_total_cents: int = 0
    futurity_total_cents: int = 0
    side_pot_total_cents: int = 0
    #: The office's charges less its credits (migration 197); signed.
    adjustment_total_cents: int = 0
    total_cents: int


class FinancialAccountOut(BaseModel):
    """One exhibitor's account at this show: billed, paid, and the difference."""

    exhibitor_id: UUID
    exhibitor_name: str
    show_entry_id: Optional[UUID] = None
    # The lowest number they wear; `back_numbers` is all of them -- one per
    # horse at a show that numbers horses (migration 161).
    back_number: Optional[int] = None
    back_numbers: list[int] = Field(default_factory=list)
    # False for the shell `show_entries` row a secretary creates when adding a
    # late entry by hand. Those accounts still owe money, so they belong here —
    # but the office reads them differently from a completed sign-up.
    signed_up: bool = False
    registered_at: Optional[datetime] = None
    #: Set means the registration was cancelled. The account outlives it: the
    #: bill drops to nothing while the payments stay, which is a credit the
    #: office has to go and refund.
    cancelled_at: Optional[datetime] = None
    entry_count: int = 0
    horse_count: int = 0
    bill: BillOut
    collected_cents: int = 0
    refunded_cents: int = 0
    net_paid_cents: int = 0
    # Positive means they owe the show; negative means they have overpaid.
    balance_cents: int = 0
    payments: list[ShowPaymentOut] = Field(default_factory=list)


class FinancialFeeLineOut(BaseModel):
    """How many of one fee the show sold, and for how much."""

    show_fee_id: UUID
    code: str
    label: str
    unit: FeeUnit
    quantity: int
    line_total_cents: int
    early_rate_quantity: int = 0


class FinancialChargeLineOut(BaseModel):
    """What one of the show's automatic charges has billed across the show.

    Kept apart from `FinancialFeeLineOut` rather than folded in with it. Both
    are `show_fees` rows, but the Fees Reserved report reads that list as "what
    exhibitors booked at sign-up" and foots it against `reservation_total_cents`
    — a drug fee nobody booked would leave that sheet's rows disagreeing with
    its own total.
    """

    show_fee_id: UUID
    code: str
    label: str
    unit: FeeUnit
    amount_cents: int
    quantity: int
    line_total_cents: int
    # How many exhibitors carried this charge — the count the office checks a
    # per-back-number fee against.
    exhibitors: int = 0


class FinancialTotalsOut(BaseModel):
    accounts: int = 0
    class_fee_total_cents: int = 0
    all_day_total_cents: int = 0
    class_price_total_cents: int = 0
    sanction_total_cents: int = 0
    reservation_total_cents: int = 0
    charge_total_cents: int = 0
    futurity_total_cents: int = 0
    #: Buy-ins billed to exhibitors. The same money the `side_pots` pools were
    #: funded by, counted here as what the show is owed for them.
    side_pot_total_cents: int = 0
    #: The office's adjustments, charges less credits (migration 197).
    adjustment_total_cents: int = 0
    billed_cents: int = 0
    collected_cents: int = 0
    refunded_cents: int = 0
    net_paid_cents: int = 0
    # Outstanding is the sum of what is owed, ignoring overpayments; credit is
    # the sum of the overpayments. Kept apart so one exhibitor paying twice
    # cannot make the show's arrears look smaller than they are.
    outstanding_cents: int = 0
    credit_cents: int = 0
    net_balance_cents: int = 0
    accounts_outstanding: int = 0
    accounts_paid_in_full: int = 0
    accounts_unpaid: int = 0
    fee_lines: list[FinancialFeeLineOut] = Field(default_factory=list)
    charge_lines: list[FinancialChargeLineOut] = Field(default_factory=list)


class FinancialRegistrationsOut(BaseModel):
    """The registration counts behind the money."""

    exhibitors: int = 0
    signed_up: int = 0
    # Roster rows with no completed sign-up — the shells a secretary creates
    # while entering someone by hand.
    staff_added: int = 0
    entries: int = 0
    horses: int = 0
    classes: int = 0
    classes_with_entries: int = 0


class FinancialSidePotOut(BaseModel):
    side_pot_id: UUID
    name: str
    status: SidePotStatus
    entry_fee_cents: int
    payback_percent: int
    entry_count: int = 0
    paid_count: int = 0
    buy_ins_cents: int = 0
    # Money the show adds to the pool (migration 205); already in the pool.
    added_money_cents: int = 0
    payout_pool_cents: int = 0
    paid_out_cents: int = 0
    retained_cents: int = 0


class ShowFinancialsOut(BaseModel):
    """The Financials overview for one show.

    The per-pot figures under `side_pots` are the *pools* — what each pot took,
    pays back and retains. The buy-ins behind them are also on the exhibitors'
    bills (`BillSidePotLineOut`), because entering a class an open pot bundles
    is what buys somebody in. So `side_pots[].buy_ins_cents` and the pot money
    inside `totals.billed_cents` are the same money answering two questions:
    what the pot will pay out, and what the exhibitor owes. Do not add them.
    """

    show_id: UUID
    show_name: str
    show_status: str
    currency: str = "USD"
    totals: FinancialTotalsOut = Field(default_factory=FinancialTotalsOut)
    registrations: FinancialRegistrationsOut = Field(default_factory=FinancialRegistrationsOut)
    accounts: list[FinancialAccountOut] = Field(default_factory=list)
    side_pots: list[FinancialSidePotOut] = Field(default_factory=list)
    side_pot_buy_ins_cents: int = 0
    side_pot_paid_out_cents: int = 0
    side_pot_retained_cents: int = 0


# ── Financial reports ──────────────────────────────────────────────────────────
# A small registry rather than an endpoint per report: a report is a title, a
# column list, and rows of already-formatted cells, so the frontend renders any
# of them — including ones added later — without a new page.

ReportCellAlign = Literal["left", "right"]


class ReportColumnOut(BaseModel):
    key: str
    label: str
    align: ReportCellAlign = "left"
    # Marks the column as money so the renderer can total or emphasize it.
    is_money: bool = False


class ReportDefinitionOut(BaseModel):
    slug: str
    title: str
    description: str


class ReportFilterOut(BaseModel):
    """A way the page may narrow a report — see `show_reports._filter`."""
    key: str
    label: str
    # Row keys the filter reads; a hidden key (not a column) is allowed.
    columns: list[str]
    match: Literal["words", "exact", "my_classes"] = "words"


class ReportOut(BaseModel):
    slug: str
    title: str
    description: str
    show_id: UUID
    show_name: str
    generated_at: datetime
    columns: list[ReportColumnOut] = Field(default_factory=list)
    # Cell values are strings or numbers; money arrives as integer cents and is
    # formatted by the renderer so every report formats money the same way.
    rows: list[dict[str, Any]] = Field(default_factory=list)
    # Column key → cents, rendered as a footer row when present.
    totals: dict[str, Any] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)
    # Empty for a report the page offers no filter on.
    filters: list[ReportFilterOut] = Field(default_factory=list)


# ── Registration desk ──────────────────────────────────────────────────────────
# One exhibitor's whole standing at one show: their number, their classes, their
# side pots, their paperwork, and what they owe. The desk screen does all of that
# in one conversation, so it reads it in one payload — see `routers/show_desk.py`
# for why none of these figures are computed there.


class ShowDeskAgeRuleOut(BaseModel):
    """A division's rider ages and the day they are counted on at this show
    (`division_ages.age_limits`)."""

    age_min: Optional[int] = None
    age_max: Optional[int] = None
    counted_on: date
    # How it is counted: `calendar_year`'s age is the one turned that year.
    age_as_of: Literal["date", "calendar_year", "show_day"] = "date"
    # "for riders aged 14 to 18 on January 1, 2027" -- the reason under a
    # greyed-out class.
    words: str


class ShowDeskClassOut(BaseModel):
    """A class as the desk's entry picker needs it."""

    id: UUID
    class_number: str
    class_name: str
    class_date: date
    status: str
    score_type: str
    entry_fee_cents: int = 0
    entry_fee_unit: str = "per_entry"
    # The office made it free (migration 166); the picker says so.
    is_free: bool = False
    # Riding style and age/skill bracket — the two axes the picker groups by.
    discipline_name: Optional[str] = None
    division_name: Optional[str] = None
    # What the class's division asks of an entry (Show Rules, migration 225):
    # `division_requirements.requirements_summary`. None when it asks nothing.
    requirements: Optional[dict] = None
    # The division's rider ages (`division_ages`), for the picker to grey out a
    # class its rider is outside; None for a division without ages. The desk may
    # still enter them anyway.
    age_rule: Optional[ShowDeskAgeRuleOut] = None
    entry_count: int = 0
    # Ridden by a team of this many riders (migration 192); None for one rider.
    team_size: Optional[int] = None
    # A horse may be shown more than once here, by different riders (migration
    # 213): the show's box is on and this class is ticked.
    horse_more_than_once: bool = False


class ShowDeskSidePotOut(BaseModel):
    id: UUID
    name: str
    # Surfaced as the buy-in: it is not the class fee and must not read as one.
    entry_fee_cents: int = 0
    status: str
    entry_count: int = 0
    # Which classes this pot bundles. Entering one of them means buying in, so
    # the desk's entry form has to know which classes oblige which pot before
    # the press — the same shape and the same reason as a futurity's
    # `class_ids` beside it.
    class_ids: list[UUID] = Field(default_factory=list)
    # Paid on time and bought into run by run on its own screen (migration
    # 205), so it obliges no entry and the entry form leaves it alone.
    per_run: bool = False


class ShowDeskTeamOverlapOut(BaseModel):
    """A rider on this team who also rides on another team in the class."""

    exhibitor_id: UUID
    exhibitor_name: str
    # The other team's entry, and who entered it.
    entry_id: UUID
    entrant_name: str
    # The rider entered that other team themselves.
    own_entry: bool = False


class ShowDeskEntryOut(BaseModel):
    entry_id: UUID
    class_id: UUID
    class_number: Optional[str] = None
    class_name: Optional[str] = None
    class_date: Optional[date] = None
    # Deleting a horse nulls entries.horse_id to preserve the entry history, so
    # an entry with no horse is expected rather than a broken row.
    horse_id: Optional[UUID] = None
    horse_name: Optional[str] = None
    barn_name: Optional[str] = None
    # The program columns. A linked owner exhibitor wins over the free-text
    # `horses.owner_name`, matching the public class schedule.
    owner_name: Optional[str] = None
    sire_name: Optional[str] = None
    dam_name: Optional[str] = None
    is_disqualified: bool = False
    # The rest of the team, in a team class (migration 192), and how many riders
    # are still to be named on it -- a flag for the desk, never a refusal.
    team_members: list[TeamMemberOut] = Field(default_factory=list)
    team_short: int = 0
    # The club the entrant rides for on this team, where not their primary.
    entrant_club_id: Optional[UUID] = None
    # Riders on this team who ride on another team in the same class too. Only
    # possible in a timed or pattern class, which runs one team at a time.
    team_overlaps: list[ShowDeskTeamOverlapOut] = Field(default_factory=list)
    # The pots paid on time this run is bought into (migration 205). Removing
    # the entry takes these buy-ins with it.
    run_side_pot_ids: list[UUID] = Field(default_factory=list)


class ShowDeskClubOptionOut(BaseModel):
    id: UUID
    name: str


class ShowDeskRiderClubsOut(BaseModel):
    """The saddle clubs a rider holds among those competing at this show, and
    the one(s) they ride for (migration 193). `derived`: nobody declared, and
    they hold exactly one."""

    held: list[ShowDeskClubOptionOut] = Field(default_factory=list)
    club_ids: list[UUID] = Field(default_factory=list)
    primary_id: Optional[UUID] = None
    derived: bool = False


class ShowDeskTeamRideOut(BaseModel):
    """A team this exhibitor rides on that somebody else entered (migration 192).

    The entry is the other rider's, so it is on their row of the desk and on
    their bill; this is how the teammate's own row says they ride in the class.
    """

    entry_id: UUID
    class_id: UUID
    class_number: Optional[str] = None
    class_name: Optional[str] = None
    class_date: Optional[date] = None
    # Who entered the team, and on which horse.
    entrant_id: UUID
    entrant_name: str
    # The horse this exhibitor rides on the team: their own, or None for the
    # team's horse (`team_horse_name`).
    horse_name: Optional[str] = None
    team_horse_name: Optional[str] = None


class ShowDeskExhibitorOut(BaseModel):
    exhibitor_id: UUID
    exhibitor_name: str
    # NULL until the exhibitor has a `show_entries` row. A back number and a
    # side pot entry both hang off that row, which is why the desk creates one
    # before offering either.
    show_entry_id: Optional[UUID] = None
    # The exhibitor's number. At a show that numbers horses (migration 161) the
    # numbers are on `horses[].back_number`, and this is the lowest of them;
    # `back_numbers` lists every one either way.
    back_number: Optional[int] = None
    back_numbers: list[int] = Field(default_factory=list)
    # What the exhibitor asked for at registration (migration 104). The desk
    # renders it only when it differs from `back_number` — a granted request
    # needs no comment, an overridden one is worth seeing before the exhibitor
    # asks about it at the counter.
    preferred_back_number: Optional[int] = None
    signed_up: bool = False
    # Set means the registration was called off (migration 126) — by the
    # exhibitor while registration was open, or by the office at any time.
    # They stay on the desk because their payments do, and a cancelled
    # exhibitor nobody can find is a cancelled exhibitor nobody can refund.
    cancelled_at: Optional[datetime] = None
    # Checked out at the desk (migration 200): when, and by whom. A record the
    # desk shows, never a gate.
    checked_out_at: Optional[datetime] = None
    checked_out_by_name: Optional[str] = None
    # What the exhibitor asked for when it comes to stabling -- "put me next to
    # the Smith barn" (migration 128). Its own field rather than a sentence
    # inside the general registration notes, because whoever draws the stall
    # chart reads every one of these together and nothing else.
    stall_request: Optional[str] = None
    arrival_date: Optional[date] = None
    departure_date: Optional[date] = None
    # A horse showing on a day none of their horse stalls covers, a tack stall
    # short of horses (migration 194, `stabling.stall_checks`). Flags for the
    # office to sort out -- often somebody else is paying for the stall.
    stall_checks: list[StallCheckOut] = Field(default_factory=list)
    entries: list[ShowDeskEntryOut] = Field(default_factory=list)
    # Teams somebody else entered with this exhibitor on them (migration 192).
    team_rides: list[ShowDeskTeamRideOut] = Field(default_factory=list)
    # Null where the show keeps no saddle-club standings (migration 193).
    clubs: Optional[ShowDeskRiderClubsOut] = None
    side_pot_ids: list[UUID] = Field(default_factory=list)
    # The same check rows the standalone check-in sheet renders, from the same
    # builder — "verified", "changed since sign-off", and "nothing on file" have
    # one definition and it lives in `show_office.py`.
    memberships: list[VerificationCheckOut] = Field(default_factory=list)
    horses: list[VerificationHorseOut] = Field(default_factory=list)
    waivers: list[WaiverCheckOut] = Field(default_factory=list)
    emergency_contact: EmergencyContactOut = Field(default_factory=EmergencyContactOut)
    contact: ExhibitorContactOut = Field(default_factory=ExhibitorContactOut)
    # False for an account on the roster that never registered for this show:
    # everything about them reads as blank here, and the screen says why
    # (`exhibitor_reach.hidden_at_show`).
    details_shared: bool = True
    # The Levels they and their horses reported for this show (migration 240),
    # from the check-in sheet's builder. Reference, never a check.
    levels: list["ShowLevelAnswerOut"] = Field(default_factory=list)
    paperwork_outstanding: int = 0
    # From `build_account`, never re-derived: the running total the desk reads
    # out has to match the bill the exhibitor sees on My Shows.
    billed_cents: int = 0
    net_paid_cents: int = 0
    balance_cents: int = 0
    # The itemised bill behind `billed_cents`, the same one Financials renders.
    # The Classes section quotes its class and futurity lines rather than summing
    # `entry_fee_cents` itself -- a futurity class carries $0 there, because its
    # price is the enrollment's category, so a sum read $0 for it.
    bill: Optional[BillOut] = None
    # How many payment rows are on the account, refunds included. Not the same
    # question as `net_paid_cents`: a payment and its refund net to zero and are
    # still two records of money that moved, which is what keeps the desk from
    # removing the registration they hang off (it offers the cancel instead).
    payment_count: int = 0


class ShowDeskTotalsOut(BaseModel):
    exhibitors: int = 0
    entries: int = 0
    classes: int = 0
    no_back_number: int = 0
    no_entries: int = 0
    paperwork_outstanding: int = 0
    health_alerts: int = 0
    waivers_outstanding: int = 0
    contacts_missing: int = 0


class ShowDeskFuturityPriceOut(BaseModel):
    id: UUID
    name: str
    amount_cents: int = 0


class ShowDeskFuturityOut(BaseModel):
    """A futurity as the desk needs it to enroll a horse entered in its classes.

    A class entry in a futurity class is billed nothing until the horse is
    enrolled, because the futurity's category supplies the per-class price. So
    the desk has to know which classes belong to a futurity and what the
    enrollment asks — the category, the member flag, a membership bought — to
    close that gap at the counter rather than sending staff to another screen.
    """

    id: UUID
    name: str
    class_ids: list[UUID] = Field(default_factory=list)
    fee_tiers: list[ShowDeskFuturityPriceOut] = Field(default_factory=list)
    membership_options: list[ShowDeskFuturityPriceOut] = Field(default_factory=list)
    office_fee_member_cents: int = 0
    office_fee_nonmember_cents: int = 0
    late_fee_cents: int = 0
    entry_deadline: Optional[date] = None


class ShowDeskStallGroupMemberOut(BaseModel):
    exhibitor_id: UUID
    name: str
    is_leader: bool = False
    # Signed up or added at the desk, and not cancelled: only then do their
    # stalls and horses count toward the group's. An invite accepted before
    # signing up is not.
    at_show: bool = False


class ShowDeskStallGroupOut(BaseModel):
    """A stalling group as the desk lists it (migration 216)."""

    id: UUID
    name: str
    notes: Optional[str] = None
    pays: Literal["each", "leader"] = "each"
    # In stall order: the order the group would like its stalls assigned.
    members: list[ShowDeskStallGroupMemberOut] = Field(default_factory=list)
    open_invites: int = 0


class ShowDeskOut(BaseModel):
    show_id: UUID
    show_name: str
    show_status: str
    # Whether somebody not signed up yet still can, online (`self_entry.signup_open`).
    signup_open: bool = False
    # The breed association's code; None at an Open show (migration 236).
    breed_association_code: Optional[str] = None
    # The show's saddle-club high point setup (migration 193).
    club_points: Optional[dict] = None
    # Who a back number belongs to here (migrations 161, 178): `exhibitor` puts
    # one box in each exhibitor's header, `horse` and `pair` one beside each of
    # their horses.
    back_number_per: Literal["exhibitor", "horse", "pair"] = "exhibitor"
    # Whether this show asks for the health originals at the counter
    # (migration 138). The health rows are listed either way; when false the
    # inspection sign-off is optional and is not in `paperwork_outstanding`.
    requires_physical_document_check: bool = True
    # Which card and papers sign-offs this show does (migration 160). Off, the
    # check is not on the desk at all; sent so the panel can say so rather than
    # read as a horse with nothing on file.
    requires_membership_card_check: bool = True
    requires_horse_age_check: bool = True
    requires_registration_papers_check: bool = True
    # The show inspects stalls before checkout, and what the checkout box
    # charges for it -- None is no fee (migration 209).
    stall_inspection_required: bool = False
    stall_inspection_fee_cents: Optional[int] = None
    # Stalling groups (migration 216): offered at this show, and every group.
    stall_groups_enabled: bool = False
    stall_groups: list[ShowDeskStallGroupOut] = Field(default_factory=list)
    # The day health paperwork has to still be good for — the show's last day,
    # since the horse is on the grounds all week. Sent so the inspection form
    # can say "that date does not cover this show" *before* saving a date the
    # backend will decline to clear the flag on. Derived by the backend
    # (`paperwork_deadline`), never recomputed in the browser: the desk and the
    # flag must not judge the same paper against two different deadlines.
    paperwork_deadline: Optional[date] = None
    classes: list[ShowDeskClassOut] = Field(default_factory=list)
    side_pots: list[ShowDeskSidePotOut] = Field(default_factory=list)
    futurities: list[ShowDeskFuturityOut] = Field(default_factory=list)
    exhibitors: list[ShowDeskExhibitorOut] = Field(default_factory=list)
    totals: ShowDeskTotalsOut = Field(default_factory=ShowDeskTotalsOut)


class ShowDeskExhibitorAdd(BaseModel):
    exhibitor_id: UUID


class ShowDeskRosterRow(BaseModel):
    show_entry_id: UUID
    exhibitor_id: UUID
    exhibitor_name: str
    back_number: Optional[int] = None
    signed_up: bool = False
    cancelled_at: Optional[datetime] = None


# ── Association class-code imports ──────────────────────────────────────────

class StandardClassRowOut(BaseModel):
    #: What tells the row from the others on its list: its code, or on a list
    #: without codes its division and name (`imports.class_codes.row_key`).
    #: The apply step takes the keys to retire.
    key: str
    #: None where the association's list gives its classes no code (migration 239).
    code: Optional[str] = None
    name: str
    division: str
    sort_order: int = 0
    notes: Optional[str] = None


class StandardClassChangeOut(BaseModel):
    """One class the file states differently from the catalog."""
    key: str
    code: Optional[str] = None
    before: StandardClassRowOut
    after: StandardClassRowOut
    #: Which of name / division / sort_order differ, so the reviewer can tell a
    #: renamed class from one that only moved in the running order.
    fields: list[str] = Field(default_factory=list)


class StandardClassKeptOut(BaseModel):
    """A class the file states as it was before an admin corrected it."""
    file: StandardClassRowOut
    #: None where the admin took the class off the list.
    kept: Optional[StandardClassRowOut] = None


class StandardClassListRowOut(BaseModel):
    """One class on an association's list, as Class Codes shows it to edit."""
    id: UUID
    code: Optional[str] = None
    name: str
    division: str
    notes: Optional[str] = None
    #: Typed or corrected by an admin, and who by.
    by_hand: bool = False
    edited_by_name: Optional[str] = None
    #: What the loaded file said, where the correction changed it.
    was: Optional[StandardClassRowOut] = None


class StandardClassWrite(BaseModel):
    code: Optional[str] = Field(default=None, max_length=20)
    name: str = Field(max_length=200)
    division: str = Field(max_length=100)


class StandardClassCorrection(StandardClassWrite):
    #: Whether shows' classes that carry the old code take the corrected one.
    update_shows: bool = False


class StandardClassUseOut(BaseModel):
    show_id: UUID
    show_name: str
    start_date: Optional[date] = None
    class_count: int


class StandardClassUsesOut(BaseModel):
    shows: list[StandardClassUseOut] = Field(default_factory=list)
    organization_count: int = 0


class StandardClassSavedOut(BaseModel):
    row: StandardClassListRowOut
    #: Shows' classes and organizations' standard classes given the new code.
    show_classes_updated: int = 0
    organization_classes_updated: int = 0


# How an association's PDF was read, and what an admin answered about it
# (migration 266; `imports/pdf_layout.py` says what each field is).


class ClassListHeadingOut(BaseModel):
    text: str
    division: Optional[str] = None
    answered: bool
    class_count: int
    first: str
    last: str
    lines: list[str] = Field(default_factory=list)


class ClassListCodeOut(BaseModel):
    code: str
    name: str
    heading: str
    why: Literal["twice", "misprint", "odd"]
    use: Optional[str] = None
    answered: bool


class ClassListReadingOut(BaseModel):
    headings: list[ClassListHeadingOut]
    codes: list[ClassListCodeOut]
    code_look: str
    example: str
    other_example: Optional[str] = None
    dash_in_code: Optional[bool] = None
    lines: list[str] = Field(default_factory=list)
    not_headings: list[str] = Field(default_factory=list)
    needs_answer: bool


ClassListLine = Annotated[str, Field(max_length=600)]


class ClassListHeadingAnswer(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    heading: ClassListLine
    #: None leaves its classes out.
    division: Optional[str] = Field(default=None, min_length=1, max_length=100)


class ClassListCodeAnswer(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    code: str = Field(max_length=40)
    name: ClassListLine
    heading: ClassListLine = ""
    #: The code to file the class under; None leaves it out.
    use: Optional[str] = Field(default=None, min_length=1, max_length=20)


class ClassListAnswers(BaseModel):
    code_look: str = Field(max_length=40)
    dash_in_code: Optional[bool] = None
    headings: list[ClassListHeadingAnswer] = Field(default_factory=list, max_length=500)
    lines: list[ClassListLine] = Field(default_factory=list, max_length=200)
    not_headings: list[ClassListLine] = Field(default_factory=list, max_length=200)
    codes: list[ClassListCodeAnswer] = Field(default_factory=list, max_length=500)


class StandardClassImportPreviewOut(BaseModel):
    breed_association_id: UUID
    breed_association_code: str
    filename: str
    parsed_count: int
    unchanged_count: int
    added: list[StandardClassRowOut] = Field(default_factory=list)
    changed: list[StandardClassChangeOut] = Field(default_factory=list)
    #: In the catalog, absent from this file. Nothing is retired unless the
    #: admin says so — a code an old show used still has to resolve.
    retired: list[StandardClassRowOut] = Field(default_factory=list)
    #: Corrections made by hand that this file would have undone, left standing
    #: (migration 249): what the file says, and what the list keeps.
    kept: list["StandardClassKeptOut"] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    #: Lines the reader could not place. Empty is the expected case; anything
    #: here means the association changed its layout.
    skipped: list[str] = Field(default_factory=list)
    #: How a PDF with no reader of its own was read. While it `needs_answer`,
    #: nothing is compared and the lists above are empty.
    reading: Optional[ClassListReadingOut] = None


class StandardClassImportResultOut(BaseModel):
    import_id: UUID
    breed_association_code: str
    added_count: int
    changed_count: int
    retired_count: int
    unchanged_count: int
    active_count: int


class AssociationClassImportOut(BaseModel):
    id: UUID
    breed_association_id: UUID
    breed_association_code: Optional[str] = None
    filename: str
    source_year: Optional[int] = None
    uploaded_at: datetime
    uploaded_by_name: Optional[str] = None
    added_count: int
    changed_count: int
    retired_count: int
    unchanged_count: int

    class Config:
        from_attributes = True


class StandardClassCatalogOut(BaseModel):
    breed_association_id: UUID
    breed_association_code: str
    #: breed or club: a club's list (NRHA's) is offered where it sanctions a show.
    association_type: str = "breed"
    active_count: int
    #: Of `active_count`, the classes the list gives no code (migration 239).
    uncoded_count: int = 0
    divisions: list[str] = Field(default_factory=list)
    #: It has a PDF reader of its own.
    pdf_supported: bool = False
    #: An admin has answered how its PDF is laid out (migration 266).
    pdf_learned: bool = False
    last_import: Optional[AssociationClassImportOut] = None



# ── Levels (migration 240) ────────────────────────────────────────────────────

LevelName = Literal["rookie", "level_1", "level_2"]


class LevelQuestionOut(BaseModel):
    """One Yes/No question a profile's grid can answer: in this class, is the
    exhibitor (or horse) eligible for this level? A Rookie question, and every
    horse's, has no division."""

    division: Optional[str] = None
    class_key: str
    class_name: str
    level: LevelName


class LevelAnswerOut(LevelQuestionOut):
    eligible: bool
    reported_at: Optional[datetime] = None


class AssociationLevelsOut(BaseModel):
    association_id: UUID
    association_code: str
    association_name: str
    # Its own name for these (migration 245): AQHA's Skill Level.
    eligibility_name: str
    questions: list[LevelQuestionOut]
    answers: list[LevelAnswerOut]


class LevelsOut(BaseModel):
    """A profile's Levels for one show year, for every association that levels
    its classes. `can_edit` is False for somebody reading a horse they do not
    own."""

    show_year: int
    years: list[int]
    can_edit: bool = True
    associations: list[AssociationLevelsOut]


class LevelAnswerIn(BaseModel):
    division: Optional[str] = Field(default=None, max_length=40)
    class_key: str = Field(min_length=1, max_length=200)
    level: LevelName
    # None takes the answer away.
    eligible: Optional[bool] = None


class LevelsUpdate(BaseModel):
    association_id: UUID
    show_year: int = Field(ge=2000, le=2100)
    answers: list[LevelAnswerIn] = Field(max_length=500)


class RegistrationLevelAnswerIn(BaseModel):
    """An answer given while entering classes, for a question the preview said
    a ticked class asks."""

    association_id: UUID
    subject: Literal["exhibitor", "horse"]
    horse_id: Optional[UUID] = None
    division: Optional[str] = Field(default=None, max_length=40)
    class_key: str = Field(min_length=1, max_length=200)
    level: LevelName
    eligible: bool


class ShowLevelAnswerOut(BaseModel):
    """One answer on a show's copy, for the desk and the preview."""

    association_id: UUID
    association_code: Optional[str] = None
    # The association's own name for these (migration 245): AQHA's Skill Level.
    eligibility_name: Optional[str] = None
    subject: Literal["exhibitor", "horse"]
    horse_id: Optional[UUID] = None
    horse_name: Optional[str] = None
    division: Optional[str] = None
    class_key: str
    class_name: str
    level: LevelName
    eligible: bool
    # `profile`, `registration`; the preview also says `show` for this show's copy.
    source: str
    reported_by_name: Optional[str] = None
    reported_at: Optional[datetime] = None


ShowCompanyOut.model_rebuild()
VerificationExhibitorOut.model_rebuild()
VerificationChecklistOut.model_rebuild()
ShowDeskExhibitorOut.model_rebuild()
