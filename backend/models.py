import uuid
from datetime import date, datetime
from sqlalchemy import (
    Column, Text, Date, Time, Boolean, Integer, SmallInteger, LargeBinary, ForeignKey,
    ForeignKeyConstraint, Table, TIMESTAMP, UniqueConstraint, CheckConstraint,
    Index, Identity, Numeric, func, event, select, text, exists
)
from sqlalchemy.dialects.postgresql import ARRAY, UUID, JSONB
from sqlalchemy.orm import column_property, deferred, relationship
from database import Base


def _split_person_name(value: str | None) -> tuple[str, str]:
    name = (value or "").strip()
    if not name:
        return "", ""
    first, _, rest = name.partition(" ")
    return first.strip(), rest.strip()


def _compose_person_name(first_name: str | None, last_name: str | None) -> str:
    return " ".join(part for part in ((first_name or "").strip(), (last_name or "").strip()) if part)


horse_breeds = Table(
    "horse_breeds",
    Base.metadata,
    Column("horse_id", UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), primary_key=True),
    Column("breed_id", UUID(as_uuid=True), ForeignKey("breeds.id", ondelete="CASCADE"), primary_key=True),
)

judge_associations = Table(
    "judge_associations",
    Base.metadata,
    Column("judge_id", UUID(as_uuid=True), ForeignKey("judges.id", ondelete="CASCADE"), primary_key=True),
    Column("association_id", UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), primary_key=True),
    # What the association's own list says of them (migration 265). `JudgeAssociationCard`.
    Column("judge_number", Text, nullable=True),
    Column("status", Text, nullable=True),
    Column("year_approved", Integer, nullable=True),
    Column("shows_judged", Integer, nullable=True),
    Column("listed_on", Date, nullable=True),
)


#: The rider status a membership card is filed under (migration 230,
#: `association_cards.rider_status`): Youth, Amateur/Non-Pro or Open.
RIDER_STATUS_CHECK = "rider_status IS NULL OR rider_status IN ('youth', 'amateur', 'open')"


class Association(Base):
    """A sanctioning/registry body a horse or person can be affiliated with.

    A 'breed' row is also what a show runs under (`Show.breed_association_id`,
    migration 236, in place of the show types): an AQHA show and an AQHA
    registration are different facts about the same body.

    `association_type` splits the registry two ways:
      - 'breed' — breed registries (AQHA, APHA, ApHC, FQHR, PtHA)
      - 'club'  — club/sanctioning bodies (NSBA, WSCA, NRHA)
      - 'saddle_club' — a local club a rider belongs to and rides for (migration
        193): WSCA's member saddle clubs. Kept out of every list that means a
        sanctioning body, which reads 'club'. The show office may add one.

    There is deliberately no row for OPEN: "Open" is the absence of a breed
    association, not a body anyone holds a membership with.
    """
    __tablename__ = "associations"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    code = Column(Text, nullable=False, unique=True)
    name = Column(Text, nullable=False)
    association_type = Column(
        Text,
        CheckConstraint(
            "association_type IN ('breed', 'club', 'saddle_club')", name="ck_associations_type"
        ),
        nullable=False,
    )
    is_active = Column(Boolean, nullable=False, server_default="true")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # How its base memberships run (migrations 232, 233, 238): 'calendar_year' --
    # they all end December 31 (PtHA, ApHC, NSBA, MNSPHC), which the add form
    # starts the date at -- 'from_purchase', from the day each was bought
    # (AQHA, APHA, NRHA, FQHR), or 'life', which starts the form with Life
    # ticked; NULL where nobody has said.
    membership_term = Column(
        Text,
        CheckConstraint(
            "membership_term IS NULL OR membership_term IN ('calendar_year', 'from_purchase', 'life')",
            name="ck_associations_membership_term",
        ),
        nullable=True,
    )
    # Whether it gives its members a number (migration 233): False for WSCA and
    # MNSPHC, whose members may leave it blank. Ask `membership_terms.numbers_members`,
    # which knows that a saddle club never does.
    issues_member_numbers = Column(Boolean, nullable=False, server_default="true", default=True)
    # Its own name for what a rider holds with it that says which classes they
    # may show in (migration 245): Skill Level (AQHA), Rider Card (APHA). NULL
    # where nobody has given one. Ask `membership_cards.eligibility_name`, which
    # reads that as Rider Card.
    eligibility_name = Column(
        Text,
        CheckConstraint(
            "eligibility_name IS NULL OR length(btrim(eligibility_name)) BETWEEN 1 AND 40",
            name="ck_associations_eligibility_name",
        ),
        nullable=True,
    )
    # GaitDesk's admin lets exhibitors upload its certificates to be read
    # (migration 243). Ask `extraction.certificates.reads_now`, which knows
    # whether a reader is built.
    reads_certificates = Column(Boolean, nullable=False, server_default="false", default=False)
    # The body a saddle club belongs to -- WSCA (migration 193).
    member_of_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True
    )
    # Who added it, where a show office added a saddle club (migration 193).
    created_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Its list, in its own order: the types of base membership it sells and the
    # rider cards it issues (migrations 230, 233); empty for a body with no
    # list, whose members type their card's name. Loaded only where
    # asked for (`selectinload`): associations are read everywhere, the cards
    # by the few screens that offer them.
    cards = relationship(
        "AssociationCard",
        order_by="AssociationCard.sort_order",
        lazy="raise",
        viewonly=True,
    )


class AssociationCard(Base):
    """One row of an association's own list (migrations 230, 233): a type of
    base membership it sells (`kind` `membership` -- APHA's Individual, AQHA's
    General) or a rider card it issues on top of one (`card` -- APHA's Amateur
    Walk-Trot).

    The exhibitor picks theirs on each membership, so the show office sees the
    exact card rather than just "a member". Each association's list is the one
    its own pages and rule book give; a body with none (WSCA, a saddle club)
    takes a card's name as typed text instead (`card_name` on the membership).

    `rider_status` is which of the three rider statuses (Youth, Amateur/Non-Pro,
    Open) a card counts as, NULL for one nobody rides on. A type has none, a
    Youth one included (the owner, 2026-12-22). No rule reads it.

    GaitDesk's admin keeps the list (the Breed Associations and Clubs pages,
    2026-12-22, `association_lists`). A row riders hold is removed only once
    they are moved to another row of its kind, or to none. `is_active` false
    still leaves a row off the pickers, but nothing sets it now.
    """
    __tablename__ = "association_cards"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
    name = Column(Text, nullable=False)
    rider_status = Column(Text, nullable=True)
    # A type of base membership, or a rider card on one (migration 233).
    kind = Column(Text, nullable=False, server_default="card")
    # When a rider card runs out, by its association's rule (migration 233,
    # `membership_cards`): 'december_31', 'with_membership',
    # 'with_dated_membership' or 'own_date'; NULL where the association does
    # not say, and on a type, whose date is the membership's. Replaced `runs`.
    ends = Column(Text, nullable=True)
    sort_order = Column(Integer, nullable=False, server_default="0")
    is_active = Column(Boolean, nullable=False, server_default="true")
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        # A name once among its kind: a type and a card may share one
        # (migration 237).
        UniqueConstraint("association_id", "kind", "name", name="uq_association_cards_association_kind_name"),
        CheckConstraint("kind IN ('membership', 'card')", name="ck_association_cards_kind"),
        CheckConstraint(
            "ends IS NULL OR (kind = 'card' AND ends IN "
            "('december_31', 'with_membership', 'with_dated_membership', 'own_date'))",
            name="ck_association_cards_ends",
        ),
        CheckConstraint(RIDER_STATUS_CHECK, name="ck_association_cards_rider_status"),
        CheckConstraint(
            "kind = 'card' OR rider_status IS NULL",
            name="ck_association_cards_type_status",
        ),
        CheckConstraint("length(btrim(name)) BETWEEN 1 AND 60", name="ck_association_cards_name"),
    )


#: A membership holds one of its association's cards or a typed card name --
#: never both -- and a typed name is 1 to 60 characters (migration 230).
MEMBERSHIP_CARD_CHECK = (
    "(card_id IS NULL OR card_name IS NULL) "
    "AND (card_name IS NULL OR length(btrim(card_name)) BETWEEN 1 AND 60)"
)

#: A life membership has no date (migration 232).
MEMBERSHIP_LIFE_CHECK = "NOT is_life OR expires_at IS NULL"
# A joint membership is known by its primary member's number (migration 246).
MEMBERSHIP_JOINT_CHECK = "NOT is_joint OR length(btrim(coalesce(member_number, ''))) > 0"
# On somebody else's, or their own with others on it (migration 247): not both.
MEMBERSHIP_PRIMARY_CHECK = "NOT (is_joint AND is_joint_primary)"
_JOINT_REQUEST_OPEN = "accepted_at IS NULL AND declined_at IS NULL AND withdrawn_at IS NULL"


# There is no `ShowType` (migration 236): a show runs under a breed association
# (`Show.breed_association_id`) or, with none, is Open. Every type but OPEN was
# the `associations` row of the same code, and its `config` was never read. The
# `show_types` table and every `show_type_id` column are unmapped, and dropped
# by the contract migration after 236.

# There is no `ShowCategory` (migration 124): APHA's show categories and the
# judge panels they allow were the association's rules, and GaitDesk enforces
# none (2026-12-14, migration 225). Migration 226 dropped the table.


class Venue(Base):
    __tablename__ = "venues"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False)
    address = Column(Text)
    city = Column(Text)
    state = Column(Text)
    # Migration 163. Sent in the show payload's one-line address so the pin
    # beside a show can open the venue in a maps app (`shows._venue_address`).
    zip = Column(Text)
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    shows = relationship("Show", back_populates="venue_rel")
    # `venue_admins` (migration 003) is no longer mapped: a list of secretaries
    # per venue that nothing ever read. A secretary works a show through
    # `show_secretaries` or the show's company (`show_access.py`). Migration 215
    # drops the table.


class Show(Base):
    __tablename__ = "shows"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False)
    venue_id = Column(UUID(as_uuid=True), ForeignKey("venues.id"), nullable=True)
    # The first of the breed associations the show runs under; NULL is an Open show
    # (migration 236, in place of its show type). `ShowBreedAssociation` has them all
    # (migration 256). Read through `breed_associations.show_breeds`, written by
    # `set_breeds`.
    breed_association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id"), nullable=True)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    # The day entries close (migration 123) -- since migration 159 the last day
    # an exhibitor may sign up online, after which they ask the office
    # (`self_entry.signup_open`). It still does not fire the `post_entry` fee.
    entry_deadline = Column(Date, nullable=True)
    # How late an exhibitor may enter and scratch their own classes (migration
    # 159): `class_start`, `on_date` (through `self_entry_closes_on`, migration
    # 206) or `office_only` (never; migration 185) -- `show_start`, no longer
    # offered, is still read. NULL is not answered and reads as `class_start`.
    # Read through `self_entry.class_entry_open`.
    self_entry_closes = Column(Text, nullable=True)
    # The last day, inclusive, of an `on_date` answer (migration 206); NULL
    # for every other answer.
    self_entry_closes_on = Column(Date, nullable=True)
    # Who a back number belongs to at this show (migration 161): `exhibitor`,
    # one per person on `show_entries.back_number`; `horse`, one per horse on
    # `show_horse_numbers`; or `pair`, one per
    # exhibitor per horse on `show_pair_numbers` (migration 178). Read through
    # `backnumbers.back_numbers_for_show`, never by picking a column directly.
    back_number_per = Column(Text, nullable=False, server_default="exhibitor", default="exhibitor")
    # `offers_clinic` (migration 124) is gone: whether a clinic runs alongside
    # the show is the office's to track, and the SC-105.C.3 exemption it switched
    # is text on the readiness panel. Migration 215 drops the column.
    status = Column(Text, nullable=False, default="DRAFT")
    # The number the association the show runs under gave it, and that body's
    # region or zone as it writes it (migration 225): the first one's, where it
    # runs under several (migration 256). They replaced `apha_show_number`,
    # `aqha_show_number` and `apha_zone`, which migration 226 dropped.
    show_number = Column(Text, nullable=True)
    region = Column(Text, nullable=True)
    # Show Rules (migration 225): how deep each judge places before a class is
    # posted -- NULL for no rule -- and whether a tie must be broken first. The
    # organizer's own answers, off unless set; `routers/results.py` reads them.
    places_required = Column(SmallInteger, nullable=True)
    ties_must_be_broken = Column(Boolean, nullable=False, server_default="false", default=False)
    # The class numbers are the show bill's, stored as printed (migration 191),
    # rather than 1..N down the running order. See `class_numbers.py`.
    class_numbers_as_printed = Column(Boolean, nullable=False, server_default="false")
    shavings_ban_outside = Column(Boolean, nullable=False, server_default="false")
    # When exhibitors may arrive and move into their stalls (migration 181).
    # Wall-clock values at the venue, printed as typed -- not an instant, so not
    # a TIMESTAMPTZ and not formatted into the reader's zone. The time is
    # optional; a time with no date is refused by a CHECK.
    stalls_open_date = Column(Date, nullable=True)
    stalls_open_time = Column(Time, nullable=True)
    # Every horse entered needs its own stall (migration 194). The office's
    # choice, and a flag, never a refusal: `stabling.stall_checks` tells an
    # exhibitor (and the desk) when their horse stalls do not cover each horse
    # on each day it shows, because who pays for whose stall is often somebody
    # else and only the office can sort that out.
    stall_per_horse_required = Column(Boolean, nullable=False, server_default="false")
    # A stall inspection before checkout (migration 209), and what the desk
    # charges for it when it ticks the box at checkout -- NULL is no fee. The
    # charge is an office charge tagged `stall_inspection`; never a gate.
    stall_inspection_required = Column(Boolean, nullable=False, server_default="false")
    stall_inspection_fee_cents = Column(Integer, nullable=True)
    # General stalling notes (migration 207): the stall rules every exhibitor
    # who stalls must know, whatever period they book -- unloading, stall
    # assignments, barn office hours, bedding, checking out. Typed at the top of
    # the Lodging step and printed above the stall periods, each of which keeps
    # its own `move_in_notes`. Line breaks kept; blank is NULL.
    stalling_notes = Column(Text, nullable=True)
    # Stalling groups (migration 216): the office offers them, and the last day
    # exhibitors may change one (inclusive; NULL is until the show starts).
    # Turned off, groups are kept and ignored -- the stall checks go back to
    # one exhibitor at a time. See `stall_groups.py`.
    stall_groups_enabled = Column(Boolean, nullable=False, server_default="false")
    stall_groups_close_on = Column(Date, nullable=True)
    # Whether team-class placings also count toward the division (individual)
    # high point, each rider with the horse they rode (migration 208). Off, a
    # team class earns Team High Point only. Read by `high_point.load_cards`.
    team_points_in_divisions = Column(Boolean, nullable=False, server_default="false")
    # General show notes (migration 184), both written on Step 1. `public_notes`
    # is for exhibitors and rides the public show payload onto the show page and
    # the generated bill. `office_notes` is the office's own and must never reach
    # `_serialize`, which answers anybody: it is read only through
    # GET /shows/{id}/office-notes, behind `show_access`.
    public_notes = Column(Text, nullable=True)
    office_notes = Column(Text, nullable=True)
    # Which show bill `/shows/{id}/showbill` renders (migration 127): the one the
    # app generates from this show's own classes, judges and fees, or a file the
    # show uploaded. Only ever 'uploaded' while a SHOWBILL row exists in
    # `show_documents` -- the pair is enforced in the router, because a CHECK
    # cannot see another table, and deleting the document resets this column in
    # the same transaction. A button pointing at a file nobody uploaded is the
    # one failure this column could introduce.
    showbill_source = Column(Text, nullable=False, server_default="generated")
    # Which health papers this show requires (migration 097). Coggins is
    # universal; a CVI follows from crossing a state line and vaccinations from
    # the venue, so those two are off unless the show says otherwise. The
    # *_valid_days windows are counted from the document's issue_date and only
    # apply when the document carries no expiry of its own.
    requires_coggins = Column(Boolean, nullable=False, server_default="true")
    requires_health_certificate = Column(Boolean, nullable=False, server_default="false")
    health_certificate_valid_days = Column(Integer, nullable=False, server_default="30")
    requires_vaccination = Column(Boolean, nullable=False, server_default="false")
    vaccination_valid_days = Column(Integer, nullable=False, server_default="365")
    vaccination_notes = Column(Text, nullable=True)
    # Whether the originals have to be produced at the counter (migration 138).
    # The columns above say which papers this show requires; this one says
    # whether the upload settles it. True -- every show's behaviour before this
    # -- means the desk owes an inspection sign-off per required document, which
    # is the only thing that answers "does this paper describe this horse". A
    # show that accepts the file as sufficient sets it false, and the health
    # rows stay visible and signable but stop being counted as outstanding.
    requires_physical_document_check = Column(Boolean, nullable=False, server_default="true")
    # Which of the other desk sign-offs this show's office does (migration 160):
    # membership cards, a horse's foaling date, its registration papers. True --
    # every show's behaviour before this -- builds and counts the check; false
    # drops it from the desk entirely, because unlike a health inspection a
    # sign-off on these clears nothing and a row nobody is asked to do is only
    # clutter.
    requires_membership_card_check = Column(Boolean, nullable=False, server_default="true")
    requires_horse_age_check = Column(Boolean, nullable=False, server_default="true")
    requires_registration_papers_check = Column(Boolean, nullable=False, server_default="true")
    # Whether the office also confirms that each exhibitor and their horse are
    # eligible for the classes they entered (migration 252). False, unlike the
    # three above: no show did this check before the column.
    requires_class_eligibility_check = Column(Boolean, nullable=False, server_default="false")
    # The show company that runs this show (migration 156). Its managers and
    # secretaries work the show with no per-show row -- see `show_access.py`.
    # NULL: staffed by `show_managers` / `show_secretaries` alone, which is every
    # show created before the column, until its office chooses a company.
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="SET NULL"), nullable=True)
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    # It was made while its organization was on Pro or Pro+ (migration 260), which
    # deletes it if the organization moves to Basic while it is a draft
    # (`plan_moves.py`). The server's own: on no payload.
    made_on_pro = Column(Boolean, nullable=False, server_default="false", default=False)
    # A testing-only (demo) show (migration 221): listed only to GaitDesk
    # admins and `User.is_tester` accounts -- its own office included. Hidden
    # from lists, not locked -- see `testing_visibility.py`.
    is_testing = Column(Boolean, nullable=False, server_default="false", default=False)
    # Migration 222: this show's own answer to taking payments online. NULL
    # follows the company's switch (`ShowCompany.accepts_online_payments`);
    # read both through `show_companies.online_payments_on`. Its own route
    # (`/shows/{id}/online-payments`), so not in `ShowOut` or `_serialize`.
    online_payments = Column(Boolean, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    venue_rel = relationship("Venue", back_populates="shows")
    # `lazy="selectin"` so the hand-built show payload never lazy-loads it, plus
    # one reason this relationship learned the hard way. Two routers load the same Show row
    # in one request with `populate_existing=True` and *different* loader
    # options -- the desk asked for the show type, `show_financials` asks for
    # `fees` / `judges` / `sanctioning` -- and a refresh erases every
    # relationship the second query did not name. So whichever ran first lost
    # its eager load, and the desk's read of it became lazy IO inside an async
    # request. A selectin load rides along on every refresh, so no caller has
    # to know.
    breed_association = relationship("Association", lazy="selectin")
    # Every breed association it runs under, the one above first (migration 256).
    breed_associations = relationship(
        "ShowBreedAssociation",
        lazy="selectin",
        order_by="ShowBreedAssociation.sort_order",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    created_by = relationship("User", foreign_keys=[created_by_user_id])
    # There is no `affiliations` (migration 236): `show_affiliations` named
    # other show types offered in some classes, and no screen ever wrote it.
    rings = relationship("Ring", back_populates="show", cascade="all, delete")
    disciplines = relationship("Discipline", back_populates="show", cascade="all, delete")
    divisions = relationship("Division", back_populates="show", cascade="all, delete")
    classes = relationship("Class", back_populates="show", cascade="all, delete")
    show_secretaries = relationship("ShowSecretary", back_populates="show", cascade="all, delete")
    show_scribes = relationship("ShowScribe", back_populates="show", cascade="all, delete")
    show_gate_stewards = relationship("ShowGateSteward", back_populates="show", cascade="all, delete")
    show_managers = relationship("ShowManager", back_populates="show", cascade="all, delete")
    show_entries = relationship("ShowEntry", back_populates="show", cascade="all, delete")
    side_pots = relationship("SidePot", back_populates="show", cascade="all, delete")
    futurities = relationship("Futurity", back_populates="show", cascade="all, delete")
    fees = relationship("ShowFee", back_populates="show", cascade="all, delete", order_by="ShowFee.sort_order")
    judges = relationship("ShowJudge", back_populates="show", cascade="all, delete", order_by="ShowJudge.sort_order")
    sanctioning = relationship("ShowSanctioning", back_populates="show", cascade="all, delete-orphan", lazy="selectin")
    # The show's Horses & Riders rules and their numbers (migration 210).
    # `lazy="selectin"` because both entry doors and the public show payload
    # read them: they are rules exhibitors are held to. The database cascades
    # the delete.
    horse_rider_rules = relationship(
        "HorseRiderRules", lazy="selectin", uselist=False, cascade="all, delete-orphan", passive_deletes=True
    )
    horse_rider_limits = relationship(
        "HorseRiderLimit", lazy="selectin", cascade="all, delete-orphan", passive_deletes=True
    )
    waivers = relationship(
        "ShowWaiver", back_populates="show", cascade="all, delete", order_by="ShowWaiver.sort_order"
    )

    __table_args__ = (
        CheckConstraint(
            "places_required IS NULL OR places_required BETWEEN 1 AND 20", name="ck_shows_places_required"
        ),
    )


class ShowDocument(Base):
    """A file the show uploaded about itself: its own show bill, and since
    migration 182 its stall map and RV / camping map.

    Shaped after `horse_documents` and `trainer_documents`: bytes in the row,
    MIME sniffed from the magic bytes rather than trusted from the client, and
    the uploader recorded.

    **There is deliberately no relationship from `Show` to here.** `_serialize`
    builds the show payload by hand for every row of the show list, so a
    `lazy="selectin"` relationship would pull a multi-megabyte BYTEA column into
    memory for every show on the browse screen, and a lazy one would be
    MissingGreenlet inside an async request. Readers that only need the metadata
    select the columns they want by name; the download endpoint is the one place
    that asks for `file_data`.
    """

    __tablename__ = "show_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    document_type = Column(
        Text,
        CheckConstraint(
            "document_type IN ('SHOWBILL', 'STALL_MAP', 'RV_MAP')",
            name="ck_show_documents_type",
        ),
        nullable=False,
    )
    original_filename = Column(Text, nullable=False)
    file_data = Column(LargeBinary, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("show_id", "document_type", name="show_documents_show_type_uniq"),
    )


class ShowPattern(Base):
    """A pattern the show put on file for exhibitors to read (migration 146).

    Shaped after `ShowDocument` -- bytes in the row, MIME sniffed from the magic
    bytes -- but many per show and named, because a show runs a dozen patterns.
    Replacing the file keeps the row and its class assignments and moves
    `file_uploaded_at`, which every reader prints: a judge who changes a pattern
    leaves one current file here, never two.

    `file_data` is deferred, and nothing relates to this model, for the reason
    `ShowDocument` gives: a list of patterns must not drag a dozen images through
    memory. Readers select the columns they need by name; the download endpoint
    is the one place that asks for the bytes. See `routers/show_patterns.py`.
    """

    __tablename__ = "show_patterns"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    # What an exhibitor reads ("Showmanship Pattern 2"). Unique per show,
    # case-insensitively, by show_patterns_show_name_uniq in the migration.
    name = Column(Text, nullable=False)
    notes = Column(Text, nullable=True)
    original_filename = Column(Text, nullable=False)
    file_data = deferred(Column(LargeBinary, nullable=False))
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # When the current file went up; moves on a replacement.
    file_uploaded_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class ShowPatternClass(Base):
    """Which pattern a class runs (migration 146).

    Keyed on the class: a class runs one pattern, and one pattern often runs a
    dozen classes. A table rather than `classes.pattern_id` so the hottest table
    in the app gains no column a running release could fail to map. The class and
    the pattern belong to the same show -- enforced in the router.
    """

    __tablename__ = "show_pattern_classes"

    class_id = Column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), primary_key=True
    )
    pattern_id = Column(
        UUID(as_uuid=True), ForeignKey("show_patterns.id", ondelete="CASCADE"), nullable=False
    )
    assigned_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Named as the migration names it, so whichever of `create_all` and the
    # migration gets there first, the other finds it rather than adding a twin.
    __table_args__ = (
        Index("show_pattern_classes_pattern_idx", "pattern_id"),
    )


class ClassCardPhoto(Base):
    """A photo of a judge's card, attached to its class (migration 177).

    The scribe types the total; the card -- every maneuver, penalty and note in
    the judge's hand -- is photographed from the scribe screen and read here.
    One row per photo: a panel of three is three, a card on two sheets is two.
    `judge_id` is the `show_judges` assignment, as on `Result.judge_id`, and
    NULL is the unattributed card. Never replaced in place, so an id always
    names the same bytes and a reader may cache them.

    Public only once the class is posted -- the card is the placings. `file_data`
    is deferred and nothing relates to this model, the `ShowPattern` rule. See
    `routers/card_photos.py`.
    """

    __tablename__ = "class_card_photos"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_id = Column(UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False)
    judge_id = Column(UUID(as_uuid=True), ForeignKey("show_judges.id", ondelete="SET NULL"), nullable=True)
    file_data = deferred(Column(LargeBinary, nullable=False))
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("class_card_photos_class_idx", "class_id"),
    )


class PointSystem(Base):
    """A named high-point chart (migration 147), made by a show organizer.

    Each association scores placings its own way, usually scaled by class size,
    so the chart is data rather than code and none is seeded (migration 224
    removed the ones 151 had). `association_id`
    only labels whose rules it follows. Read through `backend/high_point.py`.

    Owned by a show company (migration 148): only its members see or use it,
    and GaitDesk admins see every one. GaitDesk ships none of its own
    (migration 224): `ck_point_systems_has_owner` requires a company or a show.

    Or owned by one show (migration 153): `show_id` set is that show's own
    chart, copied from a template on its High Point page. Never a library
    system -- no company, never offered elsewhere, deleted with the show.
    """

    __tablename__ = "point_systems"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Unique within its owner, case-insensitively, by
    # point_systems_company_name_uniq in migration 148.
    name = Column(Text, nullable=False)
    company_id = Column(
        UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="SET NULL"), nullable=True
    )
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True
    )
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=True)
    notes = Column(Text, nullable=True)
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    updated_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    association = relationship("Association", lazy="selectin")
    company = relationship("ShowCompany", lazy="selectin")
    awards = relationship(
        "PointSystemAward",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="[PointSystemAward.min_entries, PointSystemAward.place]",
    )


class PointSystemAward(Base):
    """One cell of a chart: from a class of `min_entries` horses up, `place`
    earns `points`. The largest band at or below the class size applies."""

    __tablename__ = "point_system_awards"

    point_system_id = Column(
        UUID(as_uuid=True), ForeignKey("point_systems.id", ondelete="CASCADE"), primary_key=True
    )
    min_entries = Column(Integer, primary_key=True)
    place = Column(Integer, primary_key=True)
    # NUMERIC because association charts award half points.
    points = Column(Numeric(7, 2), nullable=False)

    # How many places a row may pay depends on where the next row starts
    # (`high_point.place_limits`), so the router enforces it; migration 152
    # dropped the CHECK that 150 added for the stricter rule.


class ShowPointSystem(Base):
    """Which points system the show's own high point uses (migration 147).

    A table rather than a column on `shows`, for migration 146's reason. No row
    means the show has no high point, and its leaderboard says so.
    """

    __tablename__ = "show_point_systems"

    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True)
    # NO ACTION rather than RESTRICT since migration 153: deleting a show takes
    # this row and the show's own chart in one statement.
    point_system_id = Column(UUID(as_uuid=True), ForeignKey("point_systems.id"), nullable=False)
    chosen_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    chosen_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


class Circuit(Base):
    """A season circuit: several shows added up under its own points system.

    Managed by whoever created it, or a GaitDesk admin; a show is added only by
    somebody who works that show. Both rules live in `routers/high_point.py`.
    """

    __tablename__ = "circuits"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False)
    season = Column(Text, nullable=True)
    point_system_id = Column(
        UUID(as_uuid=True), ForeignKey("point_systems.id", ondelete="RESTRICT"), nullable=True
    )
    notes = Column(Text, nullable=True)
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    point_system = relationship("PointSystem", lazy="selectin")
    circuit_shows = relationship("CircuitShow", cascade="all, delete-orphan", lazy="selectin")


class CircuitShow(Base):
    """One show counting toward a circuit."""

    __tablename__ = "circuit_shows"

    circuit_id = Column(UUID(as_uuid=True), ForeignKey("circuits.id", ondelete="CASCADE"), primary_key=True)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True)
    added_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    added_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("circuit_shows_show_idx", "show_id"),
    )


class Ring(Base):
    __tablename__ = "rings"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=True)
    # Migration 204. The venue ring this show ring is; NULL is a ring this show
    # alone runs. See `venue_rings.py`.
    venue_ring_id = Column(
        UUID(as_uuid=True), ForeignKey("venue_rings.id", ondelete="SET NULL"), nullable=True
    )

    show = relationship("Show", back_populates="rings")
    classes = relationship("Class", back_populates="ring")


class VenueRing(Base):
    """A ring or arena at a venue (migration 204), offered to every show held
    there. A show copies it into its own `rings`; classes never point here."""
    __tablename__ = "venue_rings"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    venue_id = Column(UUID(as_uuid=True), ForeignKey("venues.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


discipline_divisions = Table(
    "discipline_divisions",
    Base.metadata,
    Column("discipline_id", UUID(as_uuid=True),
           ForeignKey("disciplines.id", ondelete="CASCADE"), primary_key=True),
    Column("division_id", UUID(as_uuid=True),
           ForeignKey("divisions.id", ondelete="CASCADE"), primary_key=True),
    Column("sort_order", Integer, nullable=True),
)


class Discipline(Base):
    """Per-show riding style (Western Pleasure, Hunter Under Saddle, Trail, ...).
    Formerly known as Division before migration 074."""
    __tablename__ = "disciplines"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=True)
    default_score_type = Column(Text, nullable=False, server_default="placement")
    # The breed association or club whose event it is (migration 257); NULL is an
    # open one. Never shared: a class is in a division of the same one (`whose.py`).
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)

    show = relationship("Show", back_populates="disciplines")
    classes = relationship("Class", back_populates="discipline")
    divisions = relationship(
        "Division",
        secondary=discipline_divisions,
        back_populates="disciplines",
        order_by="Division.sort_order",
    )


#: A division's age date is a real day of the year (Feb 29 allowed): migration 225.
AGE_DATE_CHECK = (
    "age_date_month BETWEEN 1 AND 12 AND age_date_day BETWEEN 1 AND "
    "CASE WHEN age_date_month = 2 THEN 29 WHEN age_date_month IN (4, 6, 9, 11) THEN 30 ELSE 31 END"
)


class Division(Base):
    """Per-show age/skill bracket (Youth 14-18, Novice Amateur, Walk-Trot, ...),
    scoped to one or more Disciplines via discipline_divisions. Formerly known
    as Section before migration 074."""
    __tablename__ = "divisions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=True)
    # The riders' ages this division is for, in years (migration 212): NULL
    # for no bound on that side, both NULL for none stated. Printed beside the
    # name where a division is shown on its own -- `division_names.division_label`
    # -- and, wherever one is typed, a requirement an entry's rider must meet,
    # their age counted as `age_as_of` says (migration 225, `division_ages.py`):
    # on a date the organizer chooses (`date`: `age_date_month`/`_day`, in the
    # show's year or, with `age_date_year_before`, the year before it), by the
    # age turned during the show's year, or on the show's first day.
    age_min = Column(SmallInteger, nullable=True)
    age_max = Column(SmallInteger, nullable=True)
    age_as_of = Column(Text, nullable=False, server_default="date", default="date")
    age_date_month = Column(SmallInteger, nullable=False, server_default="1", default=1)
    age_date_day = Column(SmallInteger, nullable=False, server_default="1", default=1)
    age_date_year_before = Column(Boolean, nullable=False, server_default="false", default=False)
    # Show Rules: what an entry in this division needs (migration 225), each the
    # organizer's own and off unless set -- the horse's relationship to its
    # owner, and a statement signed in the organizer's words. See
    # `division_requirements.py`.
    requires_relationship_to_owner = Column(Boolean, nullable=False, server_default="false", default=False)
    attestation_text = Column(Text, nullable=True)
    # A card of a named kind ("Amateur"): retired for now (2026-12-17). Kept as
    # the organizer typed it, offered and checked nowhere.
    required_card = Column(Text, nullable=True)
    # The breed association or club whose division it is (migrations 256 and 257);
    # NULL is an open one. A class in it is that one's (`whose.py`).
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)

    __table_args__ = (
        UniqueConstraint("show_id", "name", name="uq_divisions_show_name"),
        CheckConstraint("age_min IS NULL OR age_min BETWEEN 1 AND 120", name="ck_divisions_age_min"),
        CheckConstraint("age_max IS NULL OR age_max BETWEEN 1 AND 120", name="ck_divisions_age_max"),
        CheckConstraint(
            "age_min IS NULL OR age_max IS NULL OR age_min <= age_max", name="ck_divisions_age_order"
        ),
        CheckConstraint("age_as_of IN ('date', 'calendar_year', 'show_day')", name="ck_divisions_age_as_of"),
        CheckConstraint(AGE_DATE_CHECK, name="ck_divisions_age_date"),
    )

    show = relationship("Show", back_populates="divisions")
    classes = relationship("Class", back_populates="division")
    disciplines = relationship(
        "Discipline",
        secondary=discipline_divisions,
        back_populates="divisions",
        order_by="Discipline.sort_order",
    )


class HorseRiderRules(Base):
    """A show's Horses & Riders answers (migration 210): how it limits horses
    per rider and riders per horse -- no rule, or a number by division, by
    event (discipline), or by both. The numbers are `HorseRiderLimit` rows;
    `horse_rider_rules.py` says what each answer allows. No row: not answered,
    which is no rules."""

    __tablename__ = "horse_rider_rules"

    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True)
    horses_per_rider = Column(Text, nullable=False, server_default="none")
    riders_per_horse = Column(Text, nullable=False, server_default="none")
    # Under each answer, one number for every division or event (`_count`,
    # NULL no limit) or a different one for each (`_each`, the
    # `HorseRiderLimit` rows) (migration 214). One number is kept on the rule so
    # a division the show adds later is under it too.
    horses_per_rider_each = Column(Boolean, nullable=False, server_default="false")
    horses_per_rider_count = Column(SmallInteger, nullable=True)
    riders_per_horse_each = Column(Boolean, nullable=False, server_default="false")
    riders_per_horse_count = Column(SmallInteger, nullable=True)
    # The show allows a horse more than once in the classes it has ticked
    # (`Class.horse_more_than_once`) -- a fun class two riders share a horse in
    # (migration 213). The ticks are kept while this is off.
    horse_more_than_once = Column(Boolean, nullable=False, server_default="false")
    # The most classes one horse goes in, whoever rides it: on one show day (by
    # each class's date) and over the whole show (migration 228). NULL: no limit.
    classes_per_horse_day = Column(SmallInteger, nullable=True)
    classes_per_horse_show = Column(SmallInteger, nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        CheckConstraint(
            "horses_per_rider IN ('none', 'division', 'discipline', 'division_discipline', 'show')",
            name="ck_horse_rider_rules_horses_per_rider",
        ),
        CheckConstraint(
            "riders_per_horse IN ('none', 'division', 'discipline', 'division_discipline', 'show')",
            name="ck_horse_rider_rules_riders_per_horse",
        ),
        CheckConstraint(
            "horses_per_rider_count IS NULL OR horses_per_rider_count BETWEEN 1 AND 99",
            name="ck_horse_rider_rules_horses_per_rider_count",
        ),
        CheckConstraint(
            "riders_per_horse_count IS NULL OR riders_per_horse_count BETWEEN 1 AND 99",
            name="ck_horse_rider_rules_riders_per_horse_count",
        ),
        CheckConstraint(
            "classes_per_horse_day IS NULL OR classes_per_horse_day BETWEEN 1 AND 99",
            name="ck_horse_rider_rules_classes_per_horse_day",
        ),
        CheckConstraint(
            "classes_per_horse_show IS NULL OR classes_per_horse_show BETWEEN 1 AND 99",
            name="ck_horse_rider_rules_classes_per_horse_show",
        ),
    )


class HorseRiderLimit(Base):
    """One number in a show's Horses & Riders rules (migration 210): the most
    horses per rider, or riders per horse, in one division, one discipline, or
    one discipline within a division. Kept whichever way the show answers, so
    switching back brings it back; read only for the answer that matches its
    shape."""

    __tablename__ = "horse_rider_limits"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    rule = Column(Text, nullable=False)
    division_id = Column(UUID(as_uuid=True), ForeignKey("divisions.id", ondelete="CASCADE"), nullable=True)
    discipline_id = Column(UUID(as_uuid=True), ForeignKey("disciplines.id", ondelete="CASCADE"), nullable=True)
    max_count = Column(SmallInteger, nullable=False)

    __table_args__ = (
        CheckConstraint(
            "rule IN ('horses_per_rider', 'riders_per_horse')", name="ck_horse_rider_limits_rule"
        ),
        CheckConstraint("max_count BETWEEN 1 AND 99", name="ck_horse_rider_limits_max_count"),
        CheckConstraint(
            "division_id IS NOT NULL OR discipline_id IS NOT NULL", name="ck_horse_rider_limits_scope"
        ),
        Index(
            "uq_horse_rider_limits",
            "show_id",
            "rule",
            text("COALESCE(division_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("COALESCE(discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            unique=True,
        ),
    )


class ClassConflictRule(Base):
    """Classes that conflict at a show (migration 228): an entry in group A
    rules out group B, and one in B rules out A -- for the same rider, the same
    horse, or the same rider on the same horse (`applies_to`). Each group is a
    set of divisions and events (`ClassConflictMember`); with `b_every_other`
    group B is every class not in group A. `horse_rider_rules.py` checks it."""

    __tablename__ = "class_conflict_rules"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False, index=True)
    applies_to = Column(Text, nullable=False, server_default="rider", default="rider")
    b_every_other = Column(Boolean, nullable=False, server_default="false", default=False)
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    members = relationship(
        "ClassConflictMember", cascade="all, delete-orphan", passive_deletes=True, lazy="selectin"
    )

    __table_args__ = (
        CheckConstraint("applies_to IN ('rider', 'horse', 'pair')", name="ck_class_conflict_rules_applies_to"),
    )


class ClassConflictMember(Base):
    """One division or one event in a group of a `ClassConflictRule`."""

    __tablename__ = "class_conflict_members"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    rule_id = Column(UUID(as_uuid=True), ForeignKey("class_conflict_rules.id", ondelete="CASCADE"), nullable=False)
    side = Column(Text, nullable=False)
    division_id = Column(UUID(as_uuid=True), ForeignKey("divisions.id", ondelete="CASCADE"), nullable=True)
    discipline_id = Column(UUID(as_uuid=True), ForeignKey("disciplines.id", ondelete="CASCADE"), nullable=True)

    __table_args__ = (
        CheckConstraint("side IN ('a', 'b')", name="ck_class_conflict_members_side"),
        CheckConstraint("(division_id IS NULL) <> (discipline_id IS NULL)", name="ck_class_conflict_members_one"),
        Index(
            "uq_class_conflict_members",
            "rule_id",
            "side",
            text("COALESCE(division_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("COALESCE(discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            unique=True,
        ),
    )

class StandardRing(Base):
    __tablename__ = "standard_rings"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False, unique=True)
    sort_order = Column(Integer, nullable=False, default=0)


standard_discipline_divisions = Table(
    "standard_discipline_divisions",
    Base.metadata,
    Column("standard_discipline_id", UUID(as_uuid=True),
           ForeignKey("standard_disciplines.id", ondelete="CASCADE"), primary_key=True),
    Column("standard_division_id", UUID(as_uuid=True),
           ForeignKey("standard_divisions.id", ondelete="CASCADE"), primary_key=True),
    Column("sort_order", Integer, nullable=True),
)


class StandardDiscipline(Base):
    """Curated discipline lookup used by setup pickers. Formerly StandardDivision
    before migration 074."""
    __tablename__ = "standard_disciplines"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # NULL is generic (migration 236, in place of show_type_id).
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=True
    )
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)
    default_score_type = Column(Text, nullable=False, server_default="placement")

    divisions = relationship(
        "StandardDivision",
        secondary=standard_discipline_divisions,
        back_populates="disciplines",
    )


class StandardDivision(Base):
    """Curated age/skill bracket lookup used by setup pickers. Formerly
    StandardSection before migration 074."""
    __tablename__ = "standard_divisions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # NULL is generic (migration 236, in place of show_type_id).
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=True
    )
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)

    __table_args__ = (
        UniqueConstraint(
            "breed_association_id",
            "name",
            name="standard_divisions_breed_association_name_uniq",
            postgresql_nulls_not_distinct=True,
        ),
    )

    disciplines = relationship(
        "StandardDiscipline",
        secondary=standard_discipline_divisions,
        back_populates="divisions",
    )


class StandardClass(Base):
    """Canonical per-breed-association class catalog for the Setup matrix picker.

    Each row pairs a class to a (standard_division, standard_section) cell in
    the standard library matrix. Picking a class in the UI creates the
    per-show division/section/membership/class rows in one apply call.
    """
    __tablename__ = "standard_classes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Migration 236, in place of show_type_id.
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
    standard_discipline_id = Column(UUID(as_uuid=True), nullable=False)
    standard_division_id = Column(UUID(as_uuid=True), nullable=False)
    class_code = Column(Text, nullable=True)
    class_name = Column(Text, nullable=False)
    default_score_type = Column(Text, nullable=False, server_default="placement")
    default_entry_fee_cents = Column(Integer, nullable=False, server_default="0")
    sort_order = Column(Integer, nullable=False, server_default="0")
    source_year = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        ForeignKeyConstraint(
            ["standard_discipline_id", "standard_division_id"],
            ["standard_discipline_divisions.standard_discipline_id",
             "standard_discipline_divisions.standard_division_id"],
            name="fk_standard_classes_discipline_division_pair",
            onupdate="CASCADE",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "breed_association_id", "class_code",
            name="standard_classes_breed_association_code_uniq",
            postgresql_nulls_not_distinct=True,
        ),
    )


class Class(Base):
    __tablename__ = "classes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    ring_id = Column(UUID(as_uuid=True), ForeignKey("rings.id"), nullable=True)
    discipline_id = Column(UUID(as_uuid=True), ForeignKey("disciplines.id"), nullable=False)
    division_id = Column(UUID(as_uuid=True), ForeignKey("divisions.id", ondelete="RESTRICT"), nullable=False)
    class_number = Column(Text, nullable=False)
    class_name = Column(Text, nullable=False)
    class_date = Column(Date, nullable=False)
    status = Column(Text, nullable=False, default="OPEN")
    score_type = Column(Text, nullable=False, server_default="placement")
    entry_fee_cents = Column(Integer, nullable=False, server_default="0")
    # How that price is charged (migration 259): for every entry, for each judge, or once
    # over the classes priced together. See `billing.CLASS_PRICE_UNITS`.
    entry_fee_unit = Column(Text, nullable=False, server_default="per_entry")
    # Entered by placing, not by signing up (migration 129). A Grand & Reserve
    # Champion halter class calls back the first and second from each qualifying
    # class, so there is nothing to enter at registration time. Seeded from the
    # class name by `class_names.disciplines.entered_by_qualification` when the class
    # is created and owned by whoever edits the class thereafter -- the same
    # derive-then-store shape as `score_type`. Exhibitor self-registration
    # refuses these; the desk still enters them, because the office knows who
    # was called back and the app does not.
    entered_by_qualification = Column(Boolean, nullable=False, server_default="false")
    # The show office's word that entering this class costs nothing (migration
    # 166). `entry_fee_cents` is held at 0 while it is set (a CHECK), and
    # `billing.is_free_class` keeps the entry out of every per-class, per-horse,
    # per-exhibitor and club charge -- see `billing.fee_counts_class`.
    is_free = Column(Boolean, nullable=False, server_default="false")
    # Whether this class's placings earn high-point points (migration 167).
    # True for every class unless the office leaves it out; `high_point.load_cards`
    # reads it, so the show's leaderboard and every circuit agree.
    high_point_eligible = Column(Boolean, nullable=False, server_default="true")
    # Ticked on the Horses & Riders step (migration 213): a horse may be shown
    # more than once here, by different riders, while the show's own box
    # (`HorseRiderRules.horse_more_than_once`) is on. See `horse_rider_rules.py`.
    horse_more_than_once = Column(Boolean, nullable=False, server_default="false")
    # Ridden by a team of this many riders (migration 192): Tandem Bareback 2,
    # 4-In-A-Line 4. NULL is an ordinary class. Seeded from the class name by
    # `class_names.disciplines.team_size` when the class is created and the office's
    # to correct after -- the derive-then-store shape `entered_by_qualification`
    # has. The entry stays the team's (the rider who entered it, their horse,
    # their number, one fee); `entry_team_members` names the rest. See
    # `backend/teams.py`.
    team_size = Column(SmallInteger, nullable=True)
    gate_status = Column(Text, nullable=False, server_default="pending")
    # NULL = results are a staff-only draft; timestamp = posted to the public
    # /live and /results screens. See migration 094.
    results_published_at = Column(TIMESTAMP(timezone=True), nullable=True)
    # When the judge posted this class's pattern, and which pattern it was
    # (migration 120). Every pattern class in the rule book requires it at least
    # an hour before the class. This is the posting at the in-gate, which stays
    # the official copy. The file exhibitors read ahead lives in `show_patterns`
    # (migration 146), assigned through `show_pattern_classes` -- an upload a week
    # before the show is not a posting and does not set this.
    pattern_posted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    pattern_notes = Column(Text, nullable=True)
    # Which card shape this class is judged on (migration 122). NULL means the
    # scribe types a total, which is how every class worked before this and how
    # a rail class still works.
    judging_system_id = Column(
        UUID(as_uuid=True), ForeignKey("judging_systems.id", ondelete="SET NULL"), nullable=True
    )
    # How the class is placed, as the office chose it (migration 155): placing,
    # scored, equitation or timed. Written with `score_type` by the Scoring step;
    # NULL -- or a value that disagrees with `score_type` -- is derived. Read
    # through `card_types.effective_card_type`, never directly.
    card_type = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    show = relationship("Show", back_populates="classes")
    ring = relationship("Ring", back_populates="classes")
    discipline = relationship("Discipline", back_populates="classes")
    division = relationship("Division", back_populates="classes")
    sort_order = Column(Integer, nullable=True)

    entries = relationship("Entry", back_populates="class_", cascade="all, delete")
    results = relationship("Result", back_populates="class_", cascade="all, delete")
    associations = relationship(
        "ClassAssociation",
        back_populates="class_",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    # `lazy="selectin"` for the same reason `associations` is: this is read on
    # every path that prices a class — the bill, the registration quote, the
    # public schedule — and an unloaded relationship in an async request is a
    # MissingGreenlet 500 rather than a wrong number. Loading it with the class
    # costs one extra SELECT and removes the eager-load footgun from every
    # caller.
    sanctioning = relationship(
        "ClassSanctioning",
        back_populates="class_",
        cascade="all, delete-orphan",
        lazy="selectin",
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["discipline_id", "division_id"],
            ["discipline_divisions.discipline_id", "discipline_divisions.division_id"],
            name="fk_classes_discipline_division_pair",
            onupdate="CASCADE",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "team_size IS NULL OR team_size BETWEEN 2 AND 12",
            name="ck_classes_team_size",
        ),
    )
    side_pot_classes = relationship(
        "SidePotClass", back_populates="class_", cascade="all, delete-orphan"
    )
    futurity_classes = relationship(
        "FuturityClass", back_populates="class_", cascade="all, delete-orphan"
    )
    futurity_division_classes = relationship(
        "FuturityDivisionClass", back_populates="class_", cascade="all, delete-orphan"
    )


class ClassSanctioning(Base):
    """Which clubs sanction this class.

    A club approves a list of classes, not a whole show: an NSBA-sanctioned
    show runs plenty of classes NSBA has nothing to do with, and an exhibitor
    entering one of those owes no sanction fee on it. A row here means the class
    carries that club's `show_sanctioning` fee, in whatever unit that row names.

    `ClassAssociation` below answers a different question: the breed
    association's *class code*, for catalog imports.
    """

    __tablename__ = "class_sanctioning"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_id = Column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False
    )
    association_id = Column(
        UUID(as_uuid=True),
        ForeignKey("associations.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("class_id", "association_id", name="class_sanctioning_uniq"),
    )

    class_ = relationship("Class", back_populates="sanctioning")
    association = relationship("Association", lazy="selectin")


class ClassAssociation(Base):
    """A class's code in a breed association's catalog."""
    __tablename__ = "class_associations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_id = Column(UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False)
    # Whose catalog the code is in (migration 236, in place of show_type_id).
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
    association_class_code = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint(
            "class_id", "breed_association_id", name="class_associations_class_breed_association_uniq"
        ),
    )

    class_ = relationship("Class", back_populates="associations")
    association = relationship("Association", lazy="selectin")


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    role = Column(Text, nullable=False)
    full_name = Column(Text, nullable=False)
    first_name = Column(Text, nullable=False)
    last_name = Column(Text, nullable=False)
    email = Column(Text, unique=True, nullable=False)
    hashed_password = Column(Text, nullable=True)
    last_login_at = Column(TIMESTAMP(timezone=True), nullable=True)
    is_approved = Column(Boolean, nullable=False, default=True)
    # When somebody completed an association's course for show staff is
    # `ShowSecretaryCertification.completed_on` (migration 225), in place of
    # `aqha_management_workshop_completed_at`, which migration 226 dropped.
    # Self-serve password reset. question/hash are a pair (DB CHECK); the two
    # throttle columns gate the reset route only, never the password login.
    security_question = Column(Text, nullable=True)
    security_answer_hash = Column(Text, nullable=True)
    security_answer_set_at = Column(TIMESTAMP(timezone=True), nullable=True)
    security_answer_failed_attempts = Column(Integer, nullable=False, default=0, server_default="0")
    security_answer_locked_until = Column(TIMESTAMP(timezone=True), nullable=True)
    # Migration 220: when the person ticked "I agree to the Terms of Service"
    # making their own account, and the Terms' effective date then
    # (`terms_acceptance.py`). NULL before 220, and on an account an admin made.
    terms_accepted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    terms_version = Column(Text, nullable=True)
    # Migration 221: sees testing-only shows (`Show.is_testing`) in every list
    # of shows. Set by a GaitDesk admin, and shown to nobody else.
    is_tester = Column(Boolean, nullable=False, server_default="false", default=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    audits = relationship("ResultAudit", back_populates="changed_by_user")
    # `exhibitors` points at `users` twice since migration 140 -- the account
    # this record belongs to, and the staff member who typed it in -- so both
    # sides of the account link name their column or SQLAlchemy cannot tell
    # which join it is.
    exhibitor = relationship(
        "Exhibitor",
        back_populates="user",
        uselist=False,
        foreign_keys="Exhibitor.user_id",
    )
    secretary_shows = relationship("ShowSecretary", back_populates="user", cascade="all, delete")
    scribe_shows = relationship("ShowScribe", back_populates="user", cascade="all, delete")
    gate_steward_shows = relationship("ShowGateSteward", back_populates="user", cascade="all, delete")
    manager_shows = relationship("ShowManager", back_populates="user", cascade="all, delete")
    secretary_certifications = relationship("ShowSecretaryCertification", back_populates="user", cascade="all, delete")
    trainer_profile = relationship("Trainer", back_populates="user", uselist=False, passive_deletes=True)


class ShowSecretary(Base):
    __tablename__ = "show_secretaries"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("show_id", "user_id"),)

    show = relationship("Show", back_populates="show_secretaries")
    user = relationship("User", back_populates="secretary_shows")


class ShowScribe(Base):
    __tablename__ = "show_scribes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("show_id", "user_id"),)

    show = relationship("Show", back_populates="show_scribes")
    user = relationship("User", back_populates="scribe_shows")


class ShowGateSteward(Base):
    __tablename__ = "show_gate_stewards"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("show_id", "user_id"),)

    show = relationship("Show", back_populates="show_gate_stewards")
    user = relationship("User", back_populates="gate_steward_shows")


class Breed(Base):
    __tablename__ = "breeds"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False, unique=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    horses = relationship("Horse", back_populates="breed")
    registered_horses = relationship("Horse", secondary=horse_breeds, back_populates="breeds")


class HorseColor(Base):
    __tablename__ = "horse_colors"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False, unique=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    horses = relationship("Horse", back_populates="color")


class HorsePattern(Base):
    """Spotting patterns — the second axis of a coat, independent of its color.

    Migration 116. Tobiano, Overo, Tovero, Sabino and the six Appaloosa patterns
    all sat in `horse_colors` beside Bay and Buckskin, so recording that a horse
    is a Bay Tobiano meant choosing which half to lose. APHA describes the two as
    separate things and a registration certificate states both.
    """
    __tablename__ = "horse_patterns"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False, unique=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    horses = relationship("Horse", back_populates="pattern")


class Trainer(Base):
    __tablename__ = "trainers"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    name = Column(Text, nullable=False)
    first_name = Column(Text, nullable=False)
    last_name = Column(Text, nullable=False)
    private_phone = Column(Text, nullable=True)
    phone = Column(Text, nullable=True)
    email = Column(Text, nullable=True)

    business_name = Column(Text, nullable=True)
    city = Column(Text, nullable=True)
    state = Column(Text, nullable=True)
    country = Column(Text, nullable=False, server_default="US")
    website = Column(Text, nullable=True)
    bio = Column(Text, nullable=True)
    social_facebook = Column(Text, nullable=True)
    social_instagram = Column(Text, nullable=True)
    social_tiktok = Column(Text, nullable=True)
    is_public = Column(Boolean, nullable=False, server_default="false")

    safesport_completed_at = Column(Date, nullable=True)
    background_check_expires_at = Column(Date, nullable=True)
    has_liability_insurance = Column(Boolean, nullable=False, server_default="false")

    # Trainer Registry (migration 165). Where they work, for the near-me search
    # -- never shown publicly -- and what they train (trainer_registry
    # .TRAINER_DISCIPLINES).
    zip_code = Column(Text, nullable=True)
    disciplines = Column(ARRAY(Text), nullable=False, server_default="{}")
    # Pro listing content: anybody may fill it in, only a Pro listing shows it.
    video_urls = Column(ARRAY(Text), nullable=False, server_default="{}")
    # [{"service": ..., "price": ..., "details": ...}] -- the trainer's own
    # words, shown as typed. Advertised prices, not charges: nothing bills off it.
    rate_sheet = Column(JSONB, nullable=False, server_default="[]")
    # Pro is on through this date and Basic after it (trainer_registry.is_pro);
    # an admin sets it once the trainer has paid. `pro_plan` is what they pay for.
    pro_until = Column(Date, nullable=True)
    pro_plan = Column(
        Text,
        CheckConstraint("pro_plan IS NULL OR pro_plan IN ('monthly', 'annual')", name="ck_trainers_pro_plan"),
        nullable=True,
    )
    # Migration 172: the Stripe customer and subscription paying for Pro. Each
    # paid renewal moves `pro_until` (`payment_events.py`); cancelling stops
    # moving it, so Pro still lapses on its own.
    stripe_customer_id = Column(Text, nullable=True)
    stripe_subscription_id = Column(Text, nullable=True)
    # Migration 179: `comp` or `trial` when `pro_until` was given rather than
    # paid for (9999-12-31 is no end, `trainer_registry.PRO_NO_END`). Paying or
    # an admin recording a paid date clears it.
    pro_grant = Column(
        Text,
        CheckConstraint("pro_grant IS NULL OR pro_grant IN ('comp', 'trial')", name="ck_trainers_pro_grant"),
        nullable=True,
    )
    pro_grant_note = Column(Text, nullable=True)
    pro_grant_reminder_sent_at = Column(TIMESTAMP(timezone=True), nullable=True)

    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    user = relationship("User", back_populates="trainer_profile")
    horses = relationship("Horse", back_populates="trainer", passive_deletes=True)
    registrations = relationship(
        "TrainerRegistration", back_populates="trainer", cascade="all, delete-orphan"
    )
    documents = relationship(
        "TrainerDocument", back_populates="trainer", cascade="all, delete-orphan"
    )
    pro_request = relationship(
        "TrainerProRequest", back_populates="trainer", uselist=False, cascade="all, delete-orphan"
    )


class TrainerProRequest(Base):
    """A trainer asking for Trainer Registry Pro (migration 165). One per
    trainer; an admin recording a paid-through date deletes it, as switching a
    company's feature on deletes its upgrade request."""
    __tablename__ = "trainer_pro_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trainer_id = Column(UUID(as_uuid=True), ForeignKey("trainers.id", ondelete="CASCADE"), nullable=False)
    plan = Column(
        Text,
        CheckConstraint("plan IN ('monthly', 'annual')", name="ck_trainer_pro_requests_plan"),
        nullable=False,
    )
    requested_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("trainer_id", name="uq_trainer_pro_requests_trainer"),)

    trainer = relationship("Trainer", back_populates="pro_request")


class TrainerLead(Base):
    """A message from the Contact Trainer button on a listing (migration 165;
    every listing since 2026-12-14, Basic included). Stored in the trainer's
    inbox, and the trainer is emailed a notice best-effort. Everything in it
    is whatever the visitor typed."""
    __tablename__ = "trainer_leads"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trainer_id = Column(UUID(as_uuid=True), ForeignKey("trainers.id", ondelete="CASCADE"), nullable=False)
    sender_name = Column(Text, nullable=False)
    sender_email = Column(Text, nullable=False)
    sender_phone = Column(Text, nullable=True)
    message = Column(Text, nullable=False)
    # new / read / archived, as a show's messages (migration 176).
    status = Column(Text, nullable=False, server_default="new")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


@event.listens_for(User, "before_insert")
@event.listens_for(User, "before_update")
def _sync_user_name_parts(mapper, connection, target: User) -> None:
    if not (target.first_name or "").strip() and not (target.last_name or "").strip():
        target.first_name, target.last_name = _split_person_name(target.full_name)
    target.full_name = _compose_person_name(target.first_name, target.last_name)


@event.listens_for(Trainer, "before_insert")
@event.listens_for(Trainer, "before_update")
def _sync_trainer_name_parts(mapper, connection, target: Trainer) -> None:
    if not (target.first_name or "").strip() and not (target.last_name or "").strip():
        target.first_name, target.last_name = _split_person_name(target.name)
    target.name = _compose_person_name(target.first_name, target.last_name)


class TrainerRegistration(Base):
    __tablename__ = "trainer_registrations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trainer_id = Column(UUID(as_uuid=True), ForeignKey("trainers.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    member_number = Column(Text, nullable=False)
    status = Column(
        Text,
        CheckConstraint("status IN ('professional', 'non_pro', 'general')"),
        nullable=False,
        server_default="general",
    )
    expires_at = Column(Date, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("trainer_id", "association_id", name="uq_trainer_registrations_trainer_association"),
    )

    trainer = relationship("Trainer", back_populates="registrations")
    association = relationship("Association")


class TrainerDocument(Base):
    __tablename__ = "trainer_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trainer_id = Column(UUID(as_uuid=True), ForeignKey("trainers.id", ondelete="CASCADE"), nullable=False)
    document_type = Column(
        Text,
        CheckConstraint(
            "document_type IN ('HEADSHOT', 'LOGO', 'PHOTO')",
            name="trainer_documents_document_type_check",
        ),
        nullable=False,
    )
    original_filename = Column(Text, nullable=False)
    file_data = Column(LargeBinary, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    trainer = relationship("Trainer", back_populates="documents")


class Horse(Base):
    __tablename__ = "horses"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # The registered (association) name — what the horse is entered and published
    # under. barn_name is the optional stable/call name (migration 081).
    name = Column(Text, nullable=False)
    barn_name = Column(Text, nullable=True)
    owner_exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id"), nullable=True)
    created_by_exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id"), nullable=True)
    # Who actually pressed create. Show staff creating a horse for an exhibitor
    # at the desk have no exhibitor record of their own, so created_by_exhibitor_id
    # cannot attribute them (migration 090).
    created_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    owner_name = Column(Text, nullable=True)
    trainer_id = Column(UUID(as_uuid=True), ForeignKey("trainers.id", ondelete="SET NULL"), nullable=True)
    trainer_name = Column(Text, nullable=True)
    sire_name = Column(Text, nullable=True)
    dam_name = Column(Text, nullable=True)
    foaling_date = Column(Date, nullable=True)
    sex = Column(Text, CheckConstraint("sex IN ('Mare', 'Gelding', 'Stallion')"), nullable=True)
    breed_id = Column(UUID(as_uuid=True), ForeignKey("breeds.id"), nullable=True)
    color_id = Column(UUID(as_uuid=True), ForeignKey("horse_colors.id"), nullable=True)
    # Coat pattern, independent of colour (migration 116). A Paint is a colour
    # AND a pattern — "Bay Tobiano" — and one column could only hold one of them.
    pattern_id = Column(UUID(as_uuid=True), ForeignKey("horse_patterns.id"), nullable=True)
    # A registration type is `HorseRegistration.registration_type` (migration
    # 225), in place of `is_solid_paint_bred`, which migration 226 dropped.
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    entries = relationship("Entry", back_populates="horse", passive_deletes=True)
    exhibitor_horses = relationship("ExhibitorHorse", back_populates="horse", cascade="all, delete")
    breed = relationship("Breed", back_populates="horses")
    breeds = relationship("Breed", secondary=horse_breeds, back_populates="registered_horses")
    color = relationship("HorseColor", back_populates="horses")
    pattern = relationship("HorsePattern", back_populates="horses")
    trainer = relationship("Trainer", back_populates="horses")
    registrations = relationship("HorseRegistration", back_populates="horse", cascade="all, delete")
    documents = relationship("HorseDocument", back_populates="horse", cascade="all, delete")
    owner_exhibitor = relationship("Exhibitor", foreign_keys=[owner_exhibitor_id])
    created_by_exhibitor = relationship("Exhibitor", foreign_keys=[created_by_exhibitor_id])
    created_by_user = relationship("User", foreign_keys=[created_by_user_id])


class Exhibitor(Base):
    __tablename__ = "exhibitors"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    full_name = Column(Text, nullable=False)
    # The address the office took at the counter (migration 140), never a login.
    # `phone` has always lived here; an email has not, because it lives on
    # `users` -- which a person the office typed in does not have. Where
    # `user_id` is set, that account's email is the authority and this is what
    # somebody wrote on a paper entry blank.
    email = Column(Text, nullable=True)
    # Which staff member typed this person in at a registration desk (migration
    # 140), the same column `horses.created_by_user_id` carries for the same
    # reason. NULL means the row came from an account signing up, or predates
    # the column. It is what tells a real accountless exhibitor apart from the
    # accountless seed data the name pickers exclude.
    created_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Every membership is an `ExhibitorRegistration` (migrations 080, 225); the
    # old `apha_member_number` / `apha_member_expiry` went with migration 226.
    amateur_card_number = Column(Text, nullable=True)
    amateur_card_expiry = Column(Date, nullable=True)
    amateur_novice_codes = Column(Text, nullable=True)
    date_of_birth = Column(Date, nullable=True)
    phone = Column(Text, nullable=True)
    address = Column(Text, nullable=True)
    city = Column(Text, nullable=True)
    state = Column(Text, nullable=True)
    zip = Column(Text, nullable=True)
    emergency_contact_name = Column(Text, nullable=True)
    emergency_contact_phone = Column(Text, nullable=True)
    parent_guardian_name = Column(Text, nullable=True)
    parent_guardian_phone = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    user = relationship("User", back_populates="exhibitor", foreign_keys=[user_id])
    entries = relationship("Entry", back_populates="exhibitor")
    exhibitor_horses = relationship("ExhibitorHorse", back_populates="exhibitor", cascade="all, delete")
    registrations = relationship("ExhibitorRegistration", back_populates="exhibitor", cascade="all, delete")
    competition_cards = relationship("ExhibitorCompetitionCard", back_populates="exhibitor", cascade="all, delete")
    documents = relationship("ExhibitorDocument", back_populates="exhibitor", cascade="all, delete")


class ExhibitorHorse(Base):
    __tablename__ = "exhibitor_horses"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    # How this exhibitor is entitled to show this horse (migration 128), asked
    # where a division's Show Rules require it (migration 225). A fact about the person and the horse, not about
    # the class, so it is answered once here and copied onto every entry rather
    # than picked from a list of twenty-five on each one.
    #
    # Here rather than on `horses` because two people may show the same horse
    # and their relationships to its owner are different answers.
    relationship_to_owner = Column(Text, nullable=True)
    # Owns the horse together with its owner of record (migration 246), as that
    # owner says. Recorded only: it gives no access (`horse_relationships`).
    is_co_owner = Column(Boolean, nullable=False, server_default="false", default=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("exhibitor_id", "horse_id"),)

    exhibitor = relationship("Exhibitor", back_populates="exhibitor_horses")
    horse = relationship("Horse", back_populates="exhibitor_horses")


class HorseAccessRequest(Base):
    """Consent, pending, for a horse changing hands (migration 087).

    `kind='link'` is someone asking the owner to put their horse on that
    person's profile; `kind='transfer'` is the owner handing ownership over.
    Either way `approver_exhibitor_id` is whoever must press the button, so
    approve/decline is one code path rather than two.
    """
    __tablename__ = "horse_access_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    token = Column(Text, nullable=False, unique=True)
    kind = Column(Text, nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    horse_name = Column(Text, nullable=False)
    requester_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    requested_by_name = Column(Text, nullable=False)
    approver_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    approver_name = Column(Text, nullable=False)
    approver_email = Column(Text, nullable=True)
    status = Column(Text, nullable=False, server_default="pending")
    message = Column(Text, nullable=True)
    email_sent = Column(Boolean, nullable=True)
    expires_at = Column(TIMESTAMP(timezone=True), nullable=False)
    responded_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Declared here as well as in the migration, and named to match it: startup
    # create_all races the migration runner, and a table it creates first makes
    # the migration's CREATE TABLE IF NOT EXISTS a no-op. Constraints that live
    # only in the SQL are silently lost on those databases (migration 089).
    __table_args__ = (
        CheckConstraint(
            "kind IN ('link', 'transfer')", name="ck_horse_access_requests_kind"
        ),
        CheckConstraint(
            "status IN ('pending', 'approved', 'declined', 'cancelled', 'expired')",
            name="ck_horse_access_requests_status",
        ),
    )

    horse = relationship("Horse")
    requester = relationship("Exhibitor", foreign_keys=[requester_exhibitor_id])
    approver = relationship("Exhibitor", foreign_keys=[approver_exhibitor_id])


_HORSE_INVITE_OPEN = "accepted_at IS NULL AND declined_at IS NULL AND withdrawn_at IS NULL"


class HorseInvite(Base):
    """An owner's emailed invite to ride their horse, or to take it over
    (migration 235).

    Sent to an address, GaitDesk account or not; only the account under that
    address may accept it (`horse_invites.addressed_to`). `kind='rider'` puts
    the horse on the invitee's profile as one they ride; `kind='transfer'`
    makes them the owner. Only the token's SHA-256 is kept. One open invite
    per horse, kind and address, and one open transfer per horse. It stops
    working once the horse has another owner.
    """
    __tablename__ = "horse_invites"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    kind = Column(Text, nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    email = Column(Text, nullable=False)
    token_hash = Column(Text, nullable=False)
    invited_by_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    # Kept beside the id, so the invite still says who sent it after that
    # account is gone.
    invited_by_name = Column(Text, nullable=False)
    message = Column(Text, nullable=True)
    # NULL: no mail set up (a laptop); False: tried and failed.
    email_sent = Column(Boolean, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    sent_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    expires_at = Column(TIMESTAMP(timezone=True), nullable=False)
    accepted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    accepted_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    declined_at = Column(TIMESTAMP(timezone=True), nullable=True)
    withdrawn_at = Column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint("kind IN ('rider', 'transfer')", name="ck_horse_invites_kind"),
        CheckConstraint(
            "email = lower(btrim(email)) AND position('@' in email) > 1",
            name="ck_horse_invites_email",
        ),
        CheckConstraint(
            "message IS NULL OR char_length(message) <= 500", name="ck_horse_invites_message"
        ),
        Index("uq_horse_invites_token", "token_hash", unique=True),
        Index(
            "uq_horse_invites_open",
            "horse_id",
            "kind",
            "email",
            unique=True,
            postgresql_where=text(_HORSE_INVITE_OPEN),
        ),
        Index(
            "uq_horse_invites_open_transfer",
            "horse_id",
            unique=True,
            postgresql_where=text(f"kind = 'transfer' AND {_HORSE_INVITE_OPEN}"),
        ),
        Index("ix_horse_invites_email", "email", postgresql_where=text(_HORSE_INVITE_OPEN)),
        Index("ix_horse_invites_horse", "horse_id"),
    )

    horse = relationship("Horse")


class ExhibitorRegistration(Base):
    __tablename__ = "exhibitor_registrations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    # NULL where the association gives its members none: a saddle club
    # (migration 193), WSCA and MNSPHC (233). `membership_terms.numbers_members`.
    member_number = Column(Text, nullable=True)
    # When the base membership lapses (migration 117). NULL means unknown, not
    # current. Judged against the show's end date wherever it is read — never
    # against today, the same rule health paperwork follows. The rider card on
    # it has a date of its own (`card_expires_at`).
    expires_at = Column(Date, nullable=True)
    # What type it is, from the association's own list -- Individual, Youth --
    # or NULL for not given (migration 233).
    membership_type_id = Column(
        UUID(as_uuid=True), ForeignKey("association_cards.id", ondelete="SET NULL"), nullable=True
    )
    # The rider card on it (migration 230): one of the association's own, or
    # its name typed where the body has no list. Never both; neither is "not
    # given". One at a time, so a new card takes the old one's place.
    card_id = Column(
        UUID(as_uuid=True), ForeignKey("association_cards.id", ondelete="SET NULL"), nullable=True
    )
    card_name = Column(Text, nullable=True)
    # The card's own date (migration 233). NULL is "with the membership" where
    # the card's `ends` says so, else not given: `membership_cards.card_end`.
    card_expires_at = Column(Date, nullable=True)
    # A life membership (migration 232): no date, and never lapses.
    is_life = Column(Boolean, nullable=False, server_default="false", default=False)
    # On somebody else's membership (migration 246): `member_number` is the
    # primary member's, and ties the two together (`horse_relationships`).
    is_joint = Column(Boolean, nullable=False, server_default="false", default=False)
    # The other side of one (migration 247): their own, with others on it.
    is_joint_primary = Column(Boolean, nullable=False, server_default="false", default=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("exhibitor_id", "association_id", name="uq_exhibitor_registrations_exhibitor_association"),
        CheckConstraint(MEMBERSHIP_CARD_CHECK, name="ck_exhibitor_registrations_card"),
        CheckConstraint(MEMBERSHIP_LIFE_CHECK, name="ck_exhibitor_registrations_life"),
        CheckConstraint(MEMBERSHIP_JOINT_CHECK, name="ck_exhibitor_registrations_joint"),
        CheckConstraint(MEMBERSHIP_PRIMARY_CHECK, name="ck_exhibitor_registrations_joint_primary"),
    )

    exhibitor = relationship("Exhibitor", back_populates="registrations")
    association = relationship("Association")
    # Wanted with the row wherever it is read, as the show's copy wants its
    # association: an unloaded relationship in an async request is a
    # MissingGreenlet rather than a slow query.
    membership_type = relationship("AssociationCard", foreign_keys=[membership_type_id], lazy="selectin")
    card = relationship("AssociationCard", foreign_keys=[card_id], lazy="selectin")


class JointMembershipRequest(Base):
    """Somebody asks the primary member of a membership to be put on it
    (migration 247, `joint_requests.py`).

    Addressed to the number: whoever has it as their own with the association
    answers, signed in. Accepting writes the asker's joint membership, with the
    rider card kept here until then, and marks the holder's as a joint one.
    """
    __tablename__ = "joint_membership_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, server_default=text("gen_random_uuid()"))
    requester_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False
    )
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    # As typed, and as `horse_relationships.member_key` compares it.
    member_number = Column(Text, nullable=False)
    member_key = Column(Text, nullable=False)
    card_id = Column(
        UUID(as_uuid=True), ForeignKey("association_cards.id", ondelete="SET NULL"), nullable=True
    )
    card_name = Column(Text, nullable=True)
    card_expires_at = Column(Date, nullable=True)
    # NULL: no mail set up (a laptop); False: tried and failed.
    email_sent = Column(Boolean, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    accepted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    declined_at = Column(TIMESTAMP(timezone=True), nullable=True)
    withdrawn_at = Column(TIMESTAMP(timezone=True), nullable=True)
    answered_by_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        CheckConstraint("member_key ~ '^[0-9A-Z]+$'", name="ck_joint_membership_requests_key"),
        Index(
            "uq_joint_membership_requests_open",
            "requester_exhibitor_id",
            "association_id",
            unique=True,
            postgresql_where=text(_JOINT_REQUEST_OPEN),
        ),
        Index("ix_joint_membership_requests_number", "association_id", "member_key"),
        Index("ix_joint_membership_requests_answered_by", "answered_by_exhibitor_id"),
    )

    requester = relationship("Exhibitor", foreign_keys=[requester_exhibitor_id])
    association = relationship("Association")
    card = relationship("AssociationCard", foreign_keys=[card_id], lazy="selectin")


class ExhibitorCompetitionCard(Base):
    """A card the exhibitor holds for one division, for one competition year.

    **Replaced by the card on each membership** (migration 230, `membership_cards`):
    nothing reads this table any more, and only a merge writes it, moving a
    person's rows with them. It stays until a later migration copies again what
    was added before that release reached production, then drops it -- the
    225/226 pattern.

    Competition cards (an Amateur card, a Novice card) run 1 January to
    31 December and are renewed annually, so **there is no expiry column** -- it
    is 31 December of `valid_year`.
    Storing a date would let a card claim to lapse in June, and the desk would be
    reading it off a screen that looked authoritative. Renewing is raising the
    year.

    One row per (exhibitor, association, division): somebody legitimately holds
    an Amateur card and a Novice Amateur card in the same year, and holds them
    with a particular body. This is the shape migration 117 had to unpick for
    membership numbers, arrived at first this time.
    """
    __tablename__ = "exhibitor_competition_cards"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    # The card's kind, in the words the show office uses ("Amateur", "Novice
    # Youth") -- free text since migration 225. Rows from before then hold
    # upper-case codes ("NOVICE_AMATEUR"); migration 230 moved them as words.
    division = Column(Text, nullable=False)
    # Often NULL: many cards carry the member's own number.
    card_number = Column(Text, nullable=True)
    valid_year = Column(Integer, nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint(
            "exhibitor_id", "association_id", "division",
            name="uq_exhibitor_competition_cards_exhibitor_association_division",
        ),
        CheckConstraint("valid_year BETWEEN 1900 AND 2100", name="ck_exhibitor_competition_cards_valid_year"),
    )

    exhibitor = relationship("Exhibitor", back_populates="competition_cards")
    association = relationship("Association")


#: `horse_numbers.number_key` in SQL: how two registration numbers are compared.
HORSE_NUMBER_KEY = (
    "regexp_replace(upper(regexp_replace(registration_number, '[^A-Za-z0-9]', '', 'g')), "
    r"'^([A-Z]*)0+', '\1')"
)


class HorseRegistration(Base):
    __tablename__ = "horse_registrations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    registration_number = Column(Text, nullable=False)
    # The horse's registration type with this body -- Solid Paint-Bred,
    # Appendix -- as the body writes it (migration 225). NULL: not stated.
    registration_type = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("horse_id", "association_id", name="uq_horse_registrations_horse_association"),
        # One horse per number, however it is written (migration 244). Text with
        # no number in it, saved before that was refused, is nobody's number.
        Index(
            "uq_horse_registrations_number",
            "association_id",
            text(HORSE_NUMBER_KEY),
            unique=True,
            postgresql_where=text("registration_number ~ '[1-9]'"),
        ),
    )

    horse = relationship("Horse", back_populates="registrations")
    association = relationship("Association")


class HorseDocument(Base):
    __tablename__ = "horse_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    document_type = Column(
        Text,
        CheckConstraint("document_type IN ('COGGINS','VACCINATION','HEALTH_CERTIFICATE','REGISTRATION')"),
        nullable=False,
    )
    original_filename = Column(Text, nullable=False)
    file_data = Column(LargeBinary, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    issue_date = Column(Date, nullable=True)
    expiry_date = Column(Date, nullable=True)
    # Which registry a certificate is from (migration 243). NULL on health
    # paperwork, and on certificates uploaded from the horse's own page.
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    horse = relationship("Horse", back_populates="documents")
    uploaded_by = relationship("User")


class CertificateRead(Base):
    """One breed certificate an exhibitor uploaded while adding a horse, and what
    was read off it (migration 243). `extracted` is the read, `accepted` what the
    horse was saved with. `horse_id` is NULL until Create Horse, which moves the
    pages to the horse's documents -- see `backend/certificate_reads.py`."""
    __tablename__ = "certificate_reads"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, server_default=text("gen_random_uuid()"))
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="SET NULL"), nullable=True)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status = Column(Text, nullable=False)
    extracted = Column(JSONB(none_as_null=True), nullable=True)
    accepted = Column(JSONB(none_as_null=True), nullable=True)
    error_message = Column(Text, nullable=True)
    model = Column(Text, nullable=True)
    input_tokens = Column(Integer, nullable=True)
    output_tokens = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)

    __table_args__ = (Index("ix_certificate_reads_exhibitor_created", "exhibitor_id", "created_at"),)


class CertificateReadFile(Base):
    """A page of an uploaded certificate, until its horse exists (migration 243)."""
    __tablename__ = "certificate_read_files"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, server_default=text("gen_random_uuid()"))
    certificate_read_id = Column(
        UUID(as_uuid=True), ForeignKey("certificate_reads.id", ondelete="CASCADE"), nullable=False
    )
    page_order = Column(Integer, nullable=False, server_default="0", default=0)
    original_filename = Column(Text, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    file_data = Column(LargeBinary, nullable=False)

    __table_args__ = (Index("ix_certificate_read_files_read", "certificate_read_id"),)


class ShowBillImport(Base):
    """One AI read of an uploaded show bill, and the show made from it.

    The model reads the bill, a person reviews what it read, and only their press
    creates anything.
    `extracted` is the read, `accepted` is what the reviewer submitted, and
    `show_id` is what that became -- see `backend/showbill_import.py`.

    **No relationships, deliberately.** `file_data` is a multi-megabyte BYTEA
    and the review screen polls this row every few seconds, so readers select
    the columns they want by name, the same rule `ShowDocument` follows.
    """
    __tablename__ = "show_bill_imports"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    original_filename = Column(Text, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    file_data = Column(LargeBinary, nullable=False)
    # pending -> succeeded / failed / unsupported_media. A pending row the
    # process never finished is reported as failed by the reader once it is
    # older than the read could take; see `showbill_import.effective_status`.
    status = Column(
        Text,
        CheckConstraint("status IN ('pending', 'succeeded', 'failed', 'unsupported_media')"),
        nullable=False,
        server_default="pending",
    )
    error_message = Column(Text, nullable=True)
    extracted = Column(JSONB, nullable=True)
    accepted = Column(JSONB, nullable=True)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="SET NULL"), nullable=True)
    # Migration 253: the company whose show it is, New Show's first question. A
    # read takes minutes and its page is come back to, so the answer is kept.
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="SET NULL"), nullable=True)
    model = Column(Text, nullable=True)
    input_tokens = Column(Integer, nullable=True)
    output_tokens = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    completed_at = Column(TIMESTAMP(timezone=True), nullable=True)
    applied_at = Column(TIMESTAMP(timezone=True), nullable=True)


class ShowBillImportDocument(Base):
    """A supporting document read together with a show bill (migration 201): a
    rules and information sheet, a futurity or stall form. The bill itself
    stays on `ShowBillImport`; these are the extras, in the order chosen.

    No relationships, for the same reason as `ShowBillImport`: `file_data` is
    multi-megabyte, so readers select columns by name.
    """
    __tablename__ = "show_bill_import_documents"
    __table_args__ = (
        Index("uq_show_bill_import_documents_position", "import_id", "position", unique=True),
    )

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    import_id = Column(UUID(as_uuid=True), ForeignKey("show_bill_imports.id", ondelete="CASCADE"), nullable=False)
    position = Column(SmallInteger, nullable=False)
    original_filename = Column(Text, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    file_data = Column(LargeBinary, nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


# `show_bill_checks` (migration 187) is no longer mapped: a show set up from its
# show bill no longer waits on an Accept for each doubt about the read, which is
# written into its office notes instead (`showbill_draft.py`). Migration 189
# copied every unaccepted check into its show's office notes; migration 215
# drops the table.


class ShowCompany(Base):
    """The business that runs shows, and what GaitDesk has switched on for it.

    Migration 142. A paid feature is sold to the club or firm, not to one of its
    staff and not to one show, so it is switched on here and reaches every
    account in `members`. See `backend/show_companies.py`.
    """
    __tablename__ = "show_companies"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(Text, nullable=False)
    # GaitDesk admin only: notes on the company's billing arrangement.
    notes = Column(Text, nullable=True)
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Migration 143: set when the company *is* one independent person, named
    # after them and made with their account. NULL on an organization, and only
    # organizations need a unique name.
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    # Migration 157: how many days before a show's first day exhibitors stop
    # being able to cancel their own registration. 0 is until the show starts.
    # Read through `cancellations.self_cancel_days_before`.
    self_cancel_days_before = Column(Integer, nullable=False, server_default="0")
    # Migration 168: GaitDesk Basic or GaitDesk Pro, each charged per exhibitor
    # registered to a show; since 169 also Free, which sets up no show. What a
    # plan includes and costs is `show_companies.PLANS`; a `features` row is an
    # add-on on top of it. Pro+ is a prepaid year in `subscriptions`, not a
    # value here: this is the plan the company is on when no year covers today.
    plan = Column(Text, nullable=False, server_default="free", default="free")
    # Migration 175: the company is on Pro+ and renews it -- so when a year runs
    # out unpaid it is frozen (`show_companies.pro_plus_lapse`), not moved onto
    # `plan`. Set by starting a year; cleared by picking Basic, Pro or Free.
    renews_pro_plus = Column(Boolean, nullable=False, server_default="false", default=False)
    # Migration 172: the company's own Stripe account (Connect; Accounts v2, set up as v1's Standard), which
    # exhibitors' online payments go to -- never through GaitDesk. Whether it
    # can take a payment yet is Stripe's to say (`account.updated`).
    stripe_account_id = Column(Text, nullable=True)
    stripe_charges_enabled = Column(Boolean, nullable=False, server_default="false", default=False)
    # Migration 222: the company's own on/off switch for that account. Off,
    # exhibitors pay the show office, except at a show that says otherwise
    # (`Show.online_payments`).
    accepts_online_payments = Column(Boolean, nullable=False, server_default="true", default=True)
    # The company's choice: a credit card payer pays the processing fee on top
    # of their balance, or the company absorbs it.
    pass_card_fees = Column(Boolean, nullable=False, server_default="false", default=False)
    # Migration 219: the fee a credit card payer pays when it is passed on, as
    # the company set it -- a percentage of the balance (basis points) plus a
    # dollar amount (cents), added exactly, with no ceiling
    # (`billing.company_card_fee_cents`). Starts at 2.9% + 30c.
    card_fee_percent_bp = Column(Integer, nullable=False, server_default="290", default=290)
    card_fee_fixed_cents = Column(Integer, nullable=False, server_default="30", default=30)
    # Migration 173: a Pro+ year bought by bank transfer, on its way -- so it is
    # not bought twice while it settles.
    pro_plus_payment_intent_id = Column(Text, nullable=True)
    pro_plus_payment_pending_at = Column(TIMESTAMP(timezone=True), nullable=True)
    # Migration 173: the first show end date that must be paid for before the
    # company sets up another show (`gaitdesk_invoices.settle_up_block`).
    settle_shows_from = Column(Date, nullable=False, server_default=text("CURRENT_DATE"), default=date.today)
    # Migration 217: the company's own details, from My Organizations' Details tab.
    # Who to ask for -- the owner, club president or office manager, who need
    # not have an account -- and the office's own phone, email and website.
    contact_name = Column(Text, nullable=True)
    contact_title = Column(Text, nullable=True)
    contact_email = Column(Text, nullable=True)
    contact_phone = Column(Text, nullable=True)
    phone = Column(Text, nullable=True)
    email = Column(Text, nullable=True)
    website = Column(Text, nullable=True)
    mailing_address = Column(Text, nullable=True)
    mailing_city = Column(Text, nullable=True)
    mailing_state = Column(Text, nullable=True)
    mailing_zip = Column(Text, nullable=True)
    # A bill goes to the mailing address unless this is false.
    billing_same_as_mailing = Column(Boolean, nullable=False, server_default="true", default=True)
    billing_name = Column(Text, nullable=True)
    billing_address = Column(Text, nullable=True)
    billing_city = Column(Text, nullable=True)
    billing_state = Column(Text, nullable=True)
    billing_zip = Column(Text, nullable=True)
    # Gets GaitDesk's invoices too, beside the show managers; while it is
    # blank, `contact_email` gets them (`show_companies.billing_address`).
    billing_email = Column(Text, nullable=True)
    details_updated_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("plan IN ('free', 'basic', 'pro')", name="ck_show_companies_plan"),
        CheckConstraint(
            "card_fee_percent_bp >= 0 AND card_fee_fixed_cents >= 0",
            name="ck_show_companies_card_fee",
        ),
        # Migration 172: each organization has its own Stripe account, never
        # one shared with another -- the Connect webhook finds the organization
        # by this id, and an exhibitor's payment goes to it.
        Index(
            "uq_show_companies_stripe_account",
            "stripe_account_id",
            unique=True,
            postgresql_where=text("stripe_account_id IS NOT NULL"),
        ),
    )

    members = relationship("ShowCompanyMember", back_populates="company", cascade="all, delete-orphan")
    features = relationship("ShowCompanyFeature", back_populates="company", cascade="all, delete-orphan")
    join_requests = relationship("ShowCompanyJoinRequest", back_populates="company", cascade="all, delete-orphan")
    upgrade_requests = relationship(
        "ShowCompanyUpgradeRequest", back_populates="company", cascade="all, delete-orphan"
    )
    owner = relationship("User", foreign_keys=[owner_user_id])
    plan_changes = relationship(
        "ShowCompanyPlanChange", back_populates="company", cascade="all, delete-orphan",
        order_by="ShowCompanyPlanChange.changed_at",
    )
    subscriptions = relationship(
        "ShowCompanySubscription", back_populates="company", cascade="all, delete-orphan",
        order_by="ShowCompanySubscription.starts_on",
    )
    crew = relationship("ShowCompanyCrew", back_populates="company", cascade="all, delete-orphan")
    # selectin: every read of the company's plan needs these, on rows other
    # reads share (see "populate_existing" in docs/design/conventions.md).
    grants = relationship(
        "ShowCompanyGrant", back_populates="company", cascade="all, delete-orphan",
        order_by="ShowCompanyGrant.starts_on", lazy="selectin",
    )


class SubscriptionPrice(Base):
    """One of GaitDesk's prices, from a day on (migration 179). A history: the
    price of anything is the latest row on or before its day, so a change never
    rewrites a price already in force. Read through `subscription_prices`."""
    __tablename__ = "subscription_prices"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    key = Column(Text, nullable=False)
    amount_cents = Column(Integer, nullable=False)
    effective_on = Column(Date, nullable=False)
    set_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "key IN ('basic_rate', 'pro_rate', 'pro_plus_annual', 'trainer_monthly', 'trainer_annual')",
            name="ck_subscription_prices_key",
        ),
        CheckConstraint("amount_cents >= 0", name="ck_subscription_prices_amount"),
        Index("ix_subscription_prices_key_effective", "key", "effective_on"),
    )

    set_by = relationship("User", foreign_keys=[set_by_user_id])


class ShowCompanyGrant(Base):
    """A plan given to a company for free (migration 179): a comp, or a trial.
    While one covers a day the company is on its plan, and a show whose first
    day it covers costs nothing per exhibitor. `ends_on` NULL is a comp with no
    end. `show_companies.plan` is untouched: it is what follows the grant.

    Or an **upgrade** (migration 188): Pro's features while the company still
    pays for its own plan -- the show is billed as if it were not there."""
    __tablename__ = "show_company_grants"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    plan = Column(Text, nullable=False)
    kind = Column(Text, nullable=False)
    starts_on = Column(Date, nullable=False)
    ends_on = Column(Date, nullable=True)
    note = Column(Text, nullable=True)
    granted_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    reminder_sent_at = Column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint("plan IN ('basic', 'pro')", name="ck_show_company_grants_plan"),
        CheckConstraint("kind IN ('comp', 'trial', 'upgrade')", name="ck_show_company_grants_kind"),
        CheckConstraint("kind <> 'upgrade' OR plan = 'pro'", name="ck_show_company_grants_upgrade_plan"),
        CheckConstraint("ends_on IS NULL OR ends_on >= starts_on", name="ck_show_company_grants_dates"),
        CheckConstraint("kind <> 'trial' OR ends_on IS NOT NULL", name="ck_show_company_grants_trial_ends"),
        Index("ix_show_company_grants_company", "company_id"),
    )

    company = relationship("ShowCompany", back_populates="grants")
    granted_by = relationship("User", foreign_keys=[granted_by_user_id])


class ShowCompanyPlanChange(Base):
    """Every change of a company's `plan` (migration 169), so a show is priced
    at the plans the company was on across its dates rather than whatever it
    is on the day it is invoiced. See `show_companies.show_billing_plan`."""
    __tablename__ = "show_company_plan_changes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    plan = Column(Text, nullable=False)
    changed_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    changed_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    company = relationship("ShowCompany", back_populates="plan_changes")
    changed_by = relationship("User", foreign_keys=[changed_by_user_id])


class ShowCompanySubscription(Base):
    """A GaitDesk Pro+ year (migration 169): every Pro feature, and no
    per-exhibitor charge for a show that starts within it. In force from
    `starts_on` whether or not it is paid for -- `payment_received_on` is the
    day it was, NULL while it is owed (migration 171); a complimentary year is
    a price of 0. `renewal_reminder_sent_at` marks the one reminder sent a
    month before `ends_on`. `extended_from` is the last day it had before a
    GaitDesk admin extended it (migration 264), NULL if none has."""
    __tablename__ = "show_company_subscriptions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    plan = Column(Text, nullable=False, server_default="pro_plus", default="pro_plus")
    starts_on = Column(Date, nullable=False)
    ends_on = Column(Date, nullable=False)
    extended_from = Column(Date, nullable=True)
    price_cents = Column(Integer, nullable=False)
    payment_method = Column(Text, nullable=True)
    payment_reference = Column(Text, nullable=True)
    payment_received_on = Column(Date, nullable=True)
    recorded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    renewal_reminder_sent_at = Column(TIMESTAMP(timezone=True), nullable=True)
    # Migration 173: a year bought online -- the payment, once per year however
    # often Stripe reports it, and the card fee paid on top of the price.
    stripe_payment_intent_id = Column(Text, nullable=True)
    card_fee_cents = Column(Integer, nullable=False, server_default="0", default=0)

    __table_args__ = (
        CheckConstraint("ends_on >= starts_on", name="ck_show_company_subscriptions_dates"),
        CheckConstraint(
            "extended_from IS NULL OR (extended_from >= starts_on AND ends_on > extended_from)",
            name="ck_show_company_subscriptions_extended",
        ),
        Index(
            "uq_show_company_subscriptions_payment_intent",
            "stripe_payment_intent_id",
            unique=True,
            postgresql_where=text("stripe_payment_intent_id IS NOT NULL"),
        ),
        CheckConstraint("plan IN ('pro_plus')", name="ck_show_company_subscriptions_plan"),
        CheckConstraint("price_cents >= 0", name="ck_show_company_subscriptions_price"),
    )

    company = relationship("ShowCompany", back_populates="subscriptions")
    recorded_by = relationship("User", foreign_keys=[recorded_by_user_id])


class ShowCompanyCrew(Base):
    """A scribe or gate steward on a company's own list (migration 169). The
    list is the company's; each show still assigns who works it."""
    __tablename__ = "show_company_crew"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    added_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("company_id", "user_id", name="uq_show_company_crew"),)

    company = relationship("ShowCompany", back_populates="crew")
    user = relationship("User", foreign_keys=[user_id])


class ShowCompanyVenue(Base):
    """A venue on a company's own list (migration 223), out of the `venues`
    directory every company shares. It says the company uses the venue and
    nothing else: not who may edit it, and no show reads it."""
    __tablename__ = "show_company_venues"

    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), primary_key=True)
    venue_id = Column(UUID(as_uuid=True), ForeignKey("venues.id", ondelete="CASCADE"), primary_key=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (Index("idx_show_company_venues_venue", "venue_id"),)


class ShowCompanyAssociation(Base):
    """A breed association or club whose shows a company puts on (migration
    251), picked on My Organizations. It decides whose lists GaitDesk offers the
    company: read it through `company_associations.py`."""
    __tablename__ = "show_company_associations"

    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), primary_key=True)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), primary_key=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class ShowCompanyPerson(Base):
    """The company's own card on one of its staff or crew (migration 217):
    what the company typed about them, never what they keep on their own
    profile. A company adds somebody by email without asking them, so reading
    their profile through that would give any new company the phone of anybody
    whose email it knew. Keyed on the person, so a card outlives a membership."""
    __tablename__ = "show_company_people"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    phone = Column(Text, nullable=True)
    address = Column(Text, nullable=True)
    city = Column(Text, nullable=True)
    state = Column(Text, nullable=True)
    zip = Column(Text, nullable=True)
    emergency_contact_name = Column(Text, nullable=True)
    emergency_contact_phone = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    updated_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now(), default=func.now())

    __table_args__ = (UniqueConstraint("company_id", "user_id", name="uq_show_company_people"),)


class ShowCompanyShowDefaults(Base):
    """What a new show of the company's starts with (migration 217). Copied
    onto the show when it is created (`company_show_defaults.apply_to_new_show`)
    and never read again: the show's setup changes its own copy, and a change
    here changes no show that exists. No row: the app's own defaults, which
    are these columns' defaults and the same as `shows`'."""
    __tablename__ = "show_company_show_defaults"

    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), primary_key=True)
    back_number_per = Column(Text, nullable=False, server_default="exhibitor", default="exhibitor")
    # NULL: no default, so Step 1 asks, as it always has. An `on_date` answer keeps
    # a number of days before the first day, since the date is one show's.
    self_entry_closes = Column(Text, nullable=True)
    self_entry_days_before = Column(Integer, nullable=True)
    entry_deadline_days_before = Column(Integer, nullable=True)
    requires_coggins = Column(Boolean, nullable=False, server_default="true", default=True)
    requires_health_certificate = Column(Boolean, nullable=False, server_default="false", default=False)
    health_certificate_valid_days = Column(Integer, nullable=False, server_default="30", default=30)
    requires_vaccination = Column(Boolean, nullable=False, server_default="false", default=False)
    vaccination_valid_days = Column(Integer, nullable=False, server_default="365", default=365)
    vaccination_notes = Column(Text, nullable=True)
    requires_physical_document_check = Column(Boolean, nullable=False, server_default="true", default=True)
    requires_membership_card_check = Column(Boolean, nullable=False, server_default="true", default=True)
    requires_horse_age_check = Column(Boolean, nullable=False, server_default="true", default=True)
    requires_registration_papers_check = Column(Boolean, nullable=False, server_default="true", default=True)
    requires_class_eligibility_check = Column(Boolean, nullable=False, server_default="false", default=False)
    shavings_ban_outside = Column(Boolean, nullable=False, server_default="false", default=False)
    stall_per_horse_required = Column(Boolean, nullable=False, server_default="false", default=False)
    stall_inspection_required = Column(Boolean, nullable=False, server_default="false", default=False)
    stall_inspection_fee_cents = Column(Integer, nullable=True)
    stall_groups_enabled = Column(Boolean, nullable=False, server_default="false", default=False)
    public_notes = Column(Text, nullable=True)
    # Show Rules, Judging & Results (migration 225): `shows.places_required` and
    # `shows.ties_must_be_broken` for every new show.
    places_required = Column(SmallInteger, nullable=True)
    ties_must_be_broken = Column(Boolean, nullable=False, server_default="false", default=False)
    updated_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now(), default=func.now())

    __table_args__ = (
        CheckConstraint(
            "back_number_per IN ('exhibitor', 'horse', 'pair')", name="ck_company_defaults_back_number_per"
        ),
        CheckConstraint(
            "places_required IS NULL OR places_required BETWEEN 1 AND 20",
            name="ck_show_company_show_defaults_places_required",
        ),
        CheckConstraint(
            "self_entry_closes IS NULL OR self_entry_closes IN ('class_start', 'office_only', 'on_date')",
            name="ck_company_defaults_self_entry_closes",
        ),
        CheckConstraint(
            "(self_entry_closes = 'on_date' AND self_entry_days_before BETWEEN 0 AND 365) "
            "OR (self_entry_closes IS DISTINCT FROM 'on_date' AND self_entry_days_before IS NULL)",
            name="ck_company_defaults_self_entry_days",
        ),
        CheckConstraint(
            "entry_deadline_days_before IS NULL OR entry_deadline_days_before BETWEEN 0 AND 365",
            name="ck_company_defaults_entry_deadline_days",
        ),
        CheckConstraint(
            "health_certificate_valid_days BETWEEN 1 AND 3650 AND vaccination_valid_days BETWEEN 1 AND 3650",
            name="ck_company_defaults_valid_days",
        ),
        CheckConstraint(
            "stall_inspection_fee_cents IS NULL OR stall_inspection_fee_cents BETWEEN 1 AND 10000000",
            name="ck_company_defaults_inspection_fee",
        ),
    )


class CompanyDivision(Base):
    """One division on an organization's own list (Show Rules, migration 225),
    with its riders' ages and what an entry in it needs. Copied onto each new
    show the organization makes, and matched by name onto a show whose
    divisions came from its bill -- `company_show_rules.py`. Never read live."""

    __tablename__ = "company_divisions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    age_min = Column(SmallInteger, nullable=True)
    age_max = Column(SmallInteger, nullable=True)
    age_as_of = Column(Text, nullable=False, server_default="date", default="date")
    age_date_month = Column(SmallInteger, nullable=False, server_default="1", default=1)
    age_date_day = Column(SmallInteger, nullable=False, server_default="1", default=1)
    age_date_year_before = Column(Boolean, nullable=False, server_default="false", default=False)
    requires_relationship_to_owner = Column(Boolean, nullable=False, server_default="false", default=False)
    attestation_text = Column(Text, nullable=True)
    # Retired for now, as on `Division.required_card`; still copied to a show.
    required_card = Column(Text, nullable=True)
    # Whose list it was added from; NULL for the organization's own, typed or
    # uploaded (migration 250). Each has a name once (`company_list_sources.py`).
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        # A name once for each association, and once as the organization's own (254).
        Index(
            "uq_company_divisions_name",
            "company_id",
            text("COALESCE(association_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("lower(name)"),
            unique=True,
        ),
        CheckConstraint("age_min IS NULL OR age_min BETWEEN 1 AND 120", name="ck_company_divisions_age_min"),
        CheckConstraint("age_max IS NULL OR age_max BETWEEN 1 AND 120", name="ck_company_divisions_age_max"),
        CheckConstraint(
            "age_min IS NULL OR age_max IS NULL OR age_min <= age_max", name="ck_company_divisions_age_order"
        ),
        CheckConstraint(
            "age_as_of IN ('date', 'calendar_year', 'show_day')", name="ck_company_divisions_age_as_of"
        ),
        CheckConstraint(AGE_DATE_CHECK, name="ck_company_divisions_age_date"),
    )


class CompanyDiscipline(Base):
    """One event on an organization's own list (Show Rules, migration 225)."""

    __tablename__ = "company_disciplines"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    default_score_type = Column(Text, nullable=False, server_default="placement", default="placement")
    # Whose list it was added from, as on `CompanyDivision`.
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        Index(
            "uq_company_disciplines_name",
            "company_id",
            text("COALESCE(association_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("lower(name)"),
            unique=True,
        ),
    )


class CompanyClass(Base):
    """One class on an organization's own list (migration 248): what every new
    show of its starts from -- `company_classes.py`. It has no day. Copied onto a
    show, never read live."""

    __tablename__ = "company_classes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    company_division_id = Column(
        UUID(as_uuid=True), ForeignKey("company_divisions.id", ondelete="CASCADE"), nullable=False
    )
    company_discipline_id = Column(
        UUID(as_uuid=True), ForeignKey("company_disciplines.id", ondelete="CASCADE"), nullable=False
    )
    name = Column(Text, nullable=False)
    # Whose list it was added from, and its code there. Kept as text, as
    # `ClassAssociation` keeps a show's: the list's row ids change each year.
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)
    association_class_code = Column(Text, nullable=True)
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        # A name once for each association, and once as the organization's own (255).
        Index(
            "uq_company_classes_name",
            "company_id",
            text("COALESCE(association_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("lower(name)"),
            unique=True,
        ),
        Index(
            "uq_company_classes_code",
            "company_id",
            "association_id",
            "association_class_code",
            unique=True,
            postgresql_where=text("association_class_code IS NOT NULL"),
        ),
    )


class CompanyHorseRiderRules(Base):
    """An organization's default Horses & Riders answers (migration 225): the
    shape of `HorseRiderRules`, keyed on the company, copied onto each new show."""

    __tablename__ = "company_horse_rider_rules"

    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), primary_key=True)
    horses_per_rider = Column(Text, nullable=False, server_default="none")
    riders_per_horse = Column(Text, nullable=False, server_default="none")
    horses_per_rider_each = Column(Boolean, nullable=False, server_default="false")
    horses_per_rider_count = Column(SmallInteger, nullable=True)
    riders_per_horse_each = Column(Boolean, nullable=False, server_default="false")
    riders_per_horse_count = Column(SmallInteger, nullable=True)
    horse_more_than_once = Column(Boolean, nullable=False, server_default="false")
    # The most classes one horse goes in, whoever rides it: on one show day (by
    # each class's date) and over the whole show (migration 228). NULL: no limit.
    classes_per_horse_day = Column(SmallInteger, nullable=True)
    classes_per_horse_show = Column(SmallInteger, nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        CheckConstraint(
            "horses_per_rider IN ('none', 'division', 'discipline', 'division_discipline', 'show')",
            name="ck_company_horse_rider_rules_horses_per_rider",
        ),
        CheckConstraint(
            "riders_per_horse IN ('none', 'division', 'discipline', 'division_discipline', 'show')",
            name="ck_company_horse_rider_rules_riders_per_horse",
        ),
        CheckConstraint(
            "horses_per_rider_count IS NULL OR horses_per_rider_count BETWEEN 1 AND 99",
            name="ck_company_horse_rider_rules_horses_per_rider_count",
        ),
        CheckConstraint(
            "riders_per_horse_count IS NULL OR riders_per_horse_count BETWEEN 1 AND 99",
            name="ck_company_horse_rider_rules_riders_per_horse_count",
        ),
        CheckConstraint(
            "classes_per_horse_day IS NULL OR classes_per_horse_day BETWEEN 1 AND 99",
            name="ck_company_horse_rider_rules_classes_per_horse_day",
        ),
        CheckConstraint(
            "classes_per_horse_show IS NULL OR classes_per_horse_show BETWEEN 1 AND 99",
            name="ck_company_horse_rider_rules_classes_per_horse_show",
        ),
    )


class CompanyHorseRiderLimit(Base):
    """One number in an organization's default Horses & Riders rules, per its own
    division, event, or both (migration 225). The shape of `HorseRiderLimit`."""

    __tablename__ = "company_horse_rider_limits"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    rule = Column(Text, nullable=False)
    company_division_id = Column(
        UUID(as_uuid=True), ForeignKey("company_divisions.id", ondelete="CASCADE"), nullable=True
    )
    company_discipline_id = Column(
        UUID(as_uuid=True), ForeignKey("company_disciplines.id", ondelete="CASCADE"), nullable=True
    )
    max_count = Column(SmallInteger, nullable=False)

    __table_args__ = (
        CheckConstraint(
            "rule IN ('horses_per_rider', 'riders_per_horse')", name="ck_company_horse_rider_limits_rule"
        ),
        CheckConstraint("max_count BETWEEN 1 AND 99", name="ck_company_horse_rider_limits_max_count"),
        CheckConstraint(
            "company_division_id IS NOT NULL OR company_discipline_id IS NOT NULL",
            name="ck_company_horse_rider_limits_scope",
        ),
        Index(
            "uq_company_horse_rider_limits",
            "company_id",
            "rule",
            text("COALESCE(company_division_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("COALESCE(company_discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            unique=True,
        ),
    )


class CompanyClassConflictRule(Base):
    """An organization's default class conflict (migration 228): the shape of
    `ClassConflictRule`, its groups keyed to the organization's own lists, and
    copied onto each new show."""

    __tablename__ = "company_class_conflict_rules"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(
        UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    applies_to = Column(Text, nullable=False, server_default="rider", default="rider")
    b_every_other = Column(Boolean, nullable=False, server_default="false", default=False)
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    members = relationship(
        "CompanyClassConflictMember", cascade="all, delete-orphan", passive_deletes=True, lazy="selectin"
    )

    __table_args__ = (
        CheckConstraint(
            "applies_to IN ('rider', 'horse', 'pair')", name="ck_company_class_conflict_rules_applies_to"
        ),
    )


class CompanyClassConflictMember(Base):
    """One of the organization's divisions or events in a group of a
    `CompanyClassConflictRule`."""

    __tablename__ = "company_class_conflict_members"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    rule_id = Column(
        UUID(as_uuid=True), ForeignKey("company_class_conflict_rules.id", ondelete="CASCADE"), nullable=False
    )
    side = Column(Text, nullable=False)
    company_division_id = Column(
        UUID(as_uuid=True), ForeignKey("company_divisions.id", ondelete="CASCADE"), nullable=True
    )
    company_discipline_id = Column(
        UUID(as_uuid=True), ForeignKey("company_disciplines.id", ondelete="CASCADE"), nullable=True
    )

    __table_args__ = (
        CheckConstraint("side IN ('a', 'b')", name="ck_company_class_conflict_members_side"),
        CheckConstraint(
            "(company_division_id IS NULL) <> (company_discipline_id IS NULL)",
            name="ck_company_class_conflict_members_one",
        ),
        Index(
            "uq_company_class_conflict_members",
            "rule_id",
            "side",
            text("COALESCE(company_division_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            text("COALESCE(company_discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            unique=True,
        ),
    )

class ShowCompanyMember(Base):
    """An account that works for a show company. Many to many -- a freelance
    secretary may work for several clubs, each with its own features."""
    __tablename__ = "show_company_members"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    added_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("company_id", "user_id", name="uq_show_company_members"),)

    company = relationship("ShowCompany", back_populates="members")
    user = relationship("User", foreign_keys=[user_id])


class ShowCompanyFeature(Base):
    """Retired (migration 170): a paid feature switched on for one company, from
    when features were sold one at a time. Every feature is now in GaitDesk Pro
    and Pro+, nothing reads or writes this table, and the migration emptied it.
    Kept mapped only until a later release drops the table."""
    __tablename__ = "show_company_features"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    feature = Column(Text, nullable=False)
    enabled_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    enabled_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("company_id", "feature", name="uq_show_company_features"),)

    company = relationship("ShowCompany", back_populates="features")
    enabled_by = relationship("User", foreign_keys=[enabled_by_user_id])


class ShowCompanyJoinRequest(Base):
    """Somebody waiting to be added to a company (migration 143). Not a
    membership: joining carries the company's paid features, so a GaitDesk
    admin approves it on the company's page.

    Since migration 149 it has two sources. `signup`: the person typed an
    existing organization's name when they signed up. `company`: somebody in
    the company asked for them from My Organizations Staff. `vouched_by` is the
    company member standing behind it -- always, on a `company` row, and on a
    `signup` row once the company approves it on its side."""
    __tablename__ = "show_company_join_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    source = Column(Text, nullable=False, server_default="signup", default="signup")
    vouched_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    vouched_at = Column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("company_id", "user_id", name="uq_show_company_join_requests"),
        CheckConstraint("source IN ('signup', 'company')", name="ck_show_company_join_requests_source"),
    )

    company = relationship("ShowCompany", back_populates="join_requests")
    user = relationship("User", foreign_keys=[user_id])
    vouched_by = relationship("User", foreign_keys=[vouched_by_user_id])


class ShowCompanyUpgradeRequest(Base):
    """A show company asking GaitDesk to switch a paid feature on (migration
    144). One per (company, feature), because the feature is sold to the
    company rather than to whoever pressed the button; switching the feature on
    deletes it. `feature` is a key of `show_companies.FEATURES`."""
    __tablename__ = "show_company_upgrade_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=False)
    feature = Column(Text, nullable=False)
    requested_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("company_id", "feature", name="uq_show_company_upgrade_requests"),)

    company = relationship("ShowCompany", back_populates="upgrade_requests")
    requested_by = relationship("User", foreign_keys=[requested_by_user_id])


class ExhibitorDocument(Base):
    __tablename__ = "exhibitor_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    document_type = Column(
        Text,
        CheckConstraint("document_type IN ('MEMBERSHIP_CARD','AMATEUR_CARD','YOUTH_CARD','MEDICAL','IDENTIFICATION','OTHER')"),
        nullable=False,
    )
    original_filename = Column(Text, nullable=False)
    file_data = Column(LargeBinary, nullable=False)
    mime_type = Column(Text, nullable=False)
    file_size = Column(Integer, nullable=False)
    issue_date = Column(Date, nullable=True)
    expiry_date = Column(Date, nullable=True)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="SET NULL"), nullable=True)
    uploaded_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    exhibitor = relationship("Exhibitor", back_populates="documents")
    association = relationship("Association")
    uploaded_by = relationship("User")


class Entry(Base):
    __tablename__ = "entries"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_id = Column(UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id"), nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="SET NULL"), nullable=True)
    back_number = Column(Integer)
    status = Column(Text, nullable=False, default="ENTERED")
    # An entry's division is its class's (migration 225); the per-entry
    # `apha_division` went with migration 226.
    # Asked for where the class's division requires it (`division_requirements`).
    relationship_to_owner = Column(Text, nullable=True)
    is_disqualified = Column(Boolean, nullable=False, server_default="false")
    gate_order = Column(Integer, nullable=True)
    gate_checked_in = Column(Boolean, nullable=False, server_default="false")
    # The steward called for this rider and they did not come (migration 162).
    # Not a scratch -- the entry stays ENTERED and on the bill -- but the scribe
    # does not list it, and it does not count toward class size. Never true
    # together with `gate_checked_in`; see `backend/gate_rules.py`.
    gate_no_show = Column(Boolean, nullable=False, server_default="false")
    # Entered while its class allowed a horse more than once (migration 213),
    # which keeps it outside `entries_class_horse_uniq`: a unique index cannot
    # read the class, so the entry carries the class's answer. Set by both entry
    # doors from `EntryRules.allows_horse_again`.
    horse_more_than_once = Column(Boolean, nullable=False, server_default="false")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        # Exhibitor-per-class is enforced in application code (entries router
        # + show registration router) because pattern classes allow multiples.
        # A horse once per class, except an entry made where the class allowed
        # it more than once (migration 213)...
        Index(
            "entries_class_horse_uniq",
            "class_id",
            "horse_id",
            unique=True,
            postgresql_where=text("horse_id IS NOT NULL AND NOT horse_more_than_once"),
        ),
        # ...and one rider on one horse once per class, everywhere.
        Index(
            "entries_class_horse_rider_uniq",
            "class_id",
            "horse_id",
            "exhibitor_id",
            unique=True,
            postgresql_where=text("horse_id IS NOT NULL"),
        ),
    )

    class_ = relationship("Class", back_populates="entries")
    exhibitor = relationship("Exhibitor", back_populates="entries")
    horse = relationship("Horse", back_populates="entries")
    # `lazy="selectin"` for the same reason `Class.sanctioning` is: every path
    # that validates an entry reads this, and an unloaded relationship inside an
    # async request is a MissingGreenlet 500 rather than a missing declaration.
    # Assigning the list before flush is what lets the rules engine see an
    # attestation on an entry that has not been written yet.
    attestations = relationship(
        "EntryAttestation",
        back_populates="entry",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    # One row per judge who placed the class (migration 095), so this is a list.
    # It was uselist=False when a class could only hold one card; leaving it
    # scalar would raise as soon as a second judge handed one in.
    results = relationship("Result", back_populates="entry")
    # The rest of a team, in a team class (migration 192); empty on every other
    # entry. `lazy="selectin"` for the reason `attestations` is: `EntryOut`
    # carries the team, and an unloaded collection in an async request is a
    # MissingGreenlet 500 rather than a missing teammate.
    team_members = relationship(
        "EntryTeamMember",
        back_populates="entry",
        cascade="all, delete-orphan",
        order_by="EntryTeamMember.position",
        lazy="selectin",
    )


class EntryTeamMember(Base):
    """One rider on a team entry other than the one who entered it (migration 192).

    The entry's own exhibitor and horse are the team's first rider -- the one who
    entered and pays, whose back number the team wears. These are the others, in
    the order the team is named. `horse_id` NULL means they ride the team's horse,
    which is how Tandem Bareback and Rescue Race are ridden. Every teammate is on
    the show's roster; `backend/teams.py` checks it before a row is written.
    """

    __tablename__ = "entry_team_members"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="CASCADE"), nullable=False)
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False
    )
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="SET NULL"), nullable=True)
    # From 2: the rider who entered is 1.
    position = Column(SmallInteger, nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("entry_team_members_entry_exhibitor_uniq", "entry_id", "exhibitor_id", unique=True),
        Index("entry_team_members_entry_position_uniq", "entry_id", "position", unique=True),
        Index("entry_team_members_exhibitor_idx", "exhibitor_id"),
    )

    entry = relationship("Entry", back_populates="team_members")
    # Joined: a teammate is read for their name, on every screen that names the
    # team, and neither row carries anything heavy.
    exhibitor = relationship("Exhibitor", lazy="joined")
    horse = relationship("Horse", lazy="joined")


class Result(Base):
    __tablename__ = "results"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_id = Column(UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False)
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="CASCADE"), nullable=False)
    # Whose card this placing came off (migration 095). Points at the *assignment*
    # rather than the registry judge: "who placed this class" is a fact about this
    # show. NULL is unattributed — results entered before judges were assigned, and
    # pre-095 rows on a multi-judge show, which the read paths show as one column.
    judge_id = Column(UUID(as_uuid=True), ForeignKey("show_judges.id", ondelete="RESTRICT"), nullable=True)
    # Nullable since migration 121. A disqualified or no-scored entry has no
    # placing, and forcing one on it was the reason those states could not be
    # recorded at all.
    place = Column(Integer, nullable=True)
    raw_score = Column(Numeric(10, 3), nullable=True)
    is_tie = Column(Boolean, default=False)
    # What happened on this judge's card (migration 121). Per judge rather than
    # per entry because a card is what a judge hands in, and `place` — the thing
    # this qualifies — has always lived here. The coarser `Entry.is_disqualified`
    # stays: it takes an entry out of the class before anybody judges it.
    outcome = Column(Text, nullable=False, server_default="placed", default="placed")
    outcome_note = Column(Text, nullable=True)
    # How the judge broke a tie between equal scores, lowest first. Separate from
    # raw_score so recording the decision never edits the number the judge called.
    tiebreak_rank = Column(Integer, nullable=True)
    notes = Column(Text)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Uniqueness is (class, judge, entry) and lives in two partial indexes in
    # migration 095 — NULL judge_id needs its own, since NULLs are distinct in a
    # plain unique index. Not declared here: the old UniqueConstraint on
    # (class_id, place, entry_id) actively rejected two judges giving the same
    # horse the same place, so it must not come back via create_all.
    __table_args__ = (
        CheckConstraint("place > 0"),
        CheckConstraint(
            "outcome IN ('placed','disqualified','eliminated','zero_score','no_score')",
            name="ck_results_outcome",
        ),
        CheckConstraint(
            "outcome <> 'placed' OR place IS NOT NULL",
            name="ck_results_placed_has_place",
        ),
        CheckConstraint(
            "tiebreak_rank IS NULL OR tiebreak_rank > 0",
            name="ck_results_tiebreak_rank",
        ),
    )

    class_ = relationship("Class", back_populates="results")
    entry = relationship("Entry", back_populates="results")
    judge = relationship("ShowJudge", lazy="selectin")
    audits = relationship("ResultAudit", back_populates="result", cascade="all, delete")


class EntryAttestation(Base):
    """What the entrant declared about an entry, and when (migration 118).

    Recorded, never verified: a division whose eligibility rests on facts the
    app does not hold -- points, prize money -- asks for a signed statement
    instead (`divisions.attestation_text`, migration 225), and the record is
    who made it, when, and the exact words.

    `statement` is a stored copy rather than a lookup for the same reason a
    signed waiver keeps its own text: the organizer may reword the division's
    statement, and a pointer would silently restate what somebody agreed to.
    It is written by the backend from the division, never taken from the
    client. `kind` is `division_statement`; rows signed before migration 225
    say `novice_eligibility`.
    """
    __tablename__ = "entry_attestations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="CASCADE"), nullable=False)
    kind = Column(Text, nullable=False)
    statement = Column(Text, nullable=False)
    attested_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Denormalized snapshot, like coggins_override_audit's, so the row stays
    # readable after the user record goes.
    attested_by_name = Column(Text, nullable=True)
    attested_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("kind IN ('novice_eligibility', 'division_statement')", name="ck_entry_attestations_kind"),
        UniqueConstraint("entry_id", "kind", name="uq_entry_attestations_entry_kind"),
    )

    entry = relationship("Entry", back_populates="attestations")


class JudgingSystem(Base):
    """How a judge's card is marked (migration 122).

    There is no single card shape. Equitation on the flat scores maneuvers -3 to
    +3 in half points against fixed 3/5/10 penalty tiers; Equitation Over Fences
    (AM-111.F) scores each fence -1.5 to +1.5 on a 0-100 scale; cow work
    (SC-265.E) uses 1/3/5 penalties with letter codes. So the scale is declared
    here and the sheet is built from whichever applies.

    `breed_association_id` NULL means generic — usable at any show. Set, the
    sheet is offered only at a show run under that breed association (migration
    236, in place of show_type_id).
    """
    __tablename__ = "judging_systems"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=True
    )
    code = Column(Text, nullable=False)
    name = Column(Text, nullable=False)
    # NULL means the total is the sum of the maneuvers alone.
    base_score = Column(Numeric(10, 3), nullable=True)
    maneuver_min = Column(Numeric(10, 3), nullable=False)
    maneuver_max = Column(Numeric(10, 3), nullable=False)
    maneuver_step = Column(Numeric(10, 3), nullable=False)
    unit_label = Column(Text, nullable=False)
    # NULL means the class decides — a trail pattern has as many obstacles as
    # the judge built.
    unit_count = Column(Integer, nullable=True)
    score_max = Column(Numeric(10, 3), nullable=True)
    # Which score-based card type this sheet belongs to (migration 155):
    # 'scored' or 'equitation'. NULL is offered to both.
    card_type = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, server_default="true", default=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    penalties = relationship(
        "JudgingPenalty",
        back_populates="system",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="JudgingPenalty.sort_order",
    )


class JudgingPenalty(Base):
    """One named penalty a system recognises.

    Either a fixed `value`, or a `min_value`/`max_value` range the judge chooses
    within — about a third of AM-111.F's table is the second kind. The catalog
    is a convenience rather than the vocabulary: `CardPenalty.label` is free text
    so a scribe can always record what the judge called.
    """
    __tablename__ = "judging_penalties"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    system_id = Column(
        UUID(as_uuid=True), ForeignKey("judging_systems.id", ondelete="CASCADE"), nullable=False
    )
    code = Column(Text, nullable=True)
    label = Column(Text, nullable=False)
    value = Column(Numeric(10, 3), nullable=True)
    min_value = Column(Numeric(10, 3), nullable=True)
    max_value = Column(Numeric(10, 3), nullable=True)
    applies_to = Column(Text, nullable=False, server_default="run", default="run")
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    __table_args__ = (
        CheckConstraint(
            "(value IS NOT NULL AND min_value IS NULL AND max_value IS NULL)"
            " OR (value IS NULL AND min_value IS NOT NULL AND max_value IS NOT NULL)",
            name="ck_judging_penalties_shape",
        ),
        CheckConstraint(
            "applies_to IN ('run','maneuver')", name="ck_judging_penalties_applies_to"
        ),
    )

    system = relationship("JudgingSystem", back_populates="penalties")


class JudgeCard(Base):
    """One worksheet: this entry, this class, this judge (migration 122).

    **Keyed on (class, entry, judge) rather than on a `results` row.**
    `bulk_save_results` is a delete-all-then-insert-all within one judge's card
    and the scribe screens autosave on a settle, so anything hanging off
    `results.id` by foreign key would be destroyed every time somebody typed.

    The card computes and the result records: `computed_score` comes from
    `backend/judging.py`, `override_score` is a human disagreeing with the
    arithmetic, and the effective figure reaches `results.raw_score` through the
    ordinary save path so `results` keeps exactly one writer.
    """
    __tablename__ = "judge_cards"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_id = Column(UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False)
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="CASCADE"), nullable=False)
    judge_id = Column(
        UUID(as_uuid=True), ForeignKey("show_judges.id", ondelete="CASCADE"), nullable=True
    )
    system_id = Column(
        UUID(as_uuid=True), ForeignKey("judging_systems.id", ondelete="SET NULL"), nullable=True
    )
    computed_score = Column(Numeric(10, 3), nullable=True)
    override_score = Column(Numeric(10, 3), nullable=True)
    override_reason = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Uniqueness is (class, entry, judge) and lives in two partial indexes in
    # migration 122 — NULLs are distinct in a plain unique index, so the
    # unattributed card would accept duplicates. Same shape as migration 095.
    system = relationship("JudgingSystem", lazy="selectin")
    maneuvers = relationship(
        "CardManeuver",
        back_populates="card",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="CardManeuver.sequence",
    )
    penalties = relationship(
        "CardPenalty",
        back_populates="card",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class CardManeuver(Base):
    __tablename__ = "card_maneuvers"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    card_id = Column(UUID(as_uuid=True), ForeignKey("judge_cards.id", ondelete="CASCADE"), nullable=False)
    sequence = Column(Integer, nullable=False)
    # NULL is a maneuver the judge has not marked yet, which is not a zero.
    score = Column(Numeric(10, 3), nullable=True)
    label = Column(Text, nullable=True)

    __table_args__ = (CheckConstraint("sequence > 0", name="ck_card_maneuvers_sequence"),)

    card = relationship("JudgeCard", back_populates="maneuvers")


class CardPenalty(Base):
    __tablename__ = "card_penalties"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    card_id = Column(UUID(as_uuid=True), ForeignKey("judge_cards.id", ondelete="CASCADE"), nullable=False)
    # Optional on purpose — a penalty the judge called that nobody has loaded is
    # still a penalty, and refusing it would send the scribe looking for the
    # nearest wrong answer.
    penalty_id = Column(
        UUID(as_uuid=True), ForeignKey("judging_penalties.id", ondelete="SET NULL"), nullable=True
    )
    label = Column(Text, nullable=False)
    value = Column(Numeric(10, 3), nullable=False)
    # Which maneuver or fence it happened on. NULL means the run as a whole.
    sequence = Column(Integer, nullable=True)

    card = relationship("JudgeCard", back_populates="penalties")


class ResultAudit(Base):
    __tablename__ = "result_audit"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    result_id = Column(UUID(as_uuid=True), ForeignKey("results.id", ondelete="CASCADE"), nullable=True)
    changed_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    old_place = Column(Integer)
    new_place = Column(Integer)
    # Score corrections alongside the placing corrections (migration 122). An
    # override of the card's arithmetic is exactly the kind of editorial
    # decision this table exists for.
    old_score = Column(Numeric(10, 3), nullable=True)
    new_score = Column(Numeric(10, 3), nullable=True)
    changed_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    result = relationship("Result", back_populates="audits")
    changed_by_user = relationship("User", back_populates="audits")


class CogginsOverrideAudit(Base):
    """One row per effective show-staff bypass of the old Coggins entry gate.

    **Historical.** Nothing writes this any more: an override only means
    something while there is a block to override, and health paperwork no longer
    gates entry — a horse with a missing, undated, or lapsed Coggins is entered
    and turns up on the show's health flags instead (`routers/show_office.py`).
    The rows already here describe real bypasses of the rule as it stood, so
    they are kept and stay readable; an audit trail that vanishes when the rule
    changes was never an audit trail.

    Rows were written only when the override actually mattered — passing the
    flag for a horse that already held a valid Coggins recorded nothing.
    `horse_name` and `overridden_by_name` are denormalized snapshots so a row
    stays readable after the horse or the staff account is deleted
    (migration 082).
    """

    __tablename__ = "coggins_override_audit"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="SET NULL"), nullable=True)
    class_id = Column(UUID(as_uuid=True), ForeignKey("classes.id", ondelete="SET NULL"), nullable=True)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="SET NULL"), nullable=True)
    horse_name = Column(Text, nullable=False)
    # The status that was bypassed: 'missing', 'undated', or 'expired'.
    coggins_status = Column(Text, nullable=False)
    overridden_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    overridden_by_name = Column(Text)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


class ShowVerification(Base):
    """One thing a show's office checked at the counter (migrations 090, 098, 252).

    Five kinds, one table, because the actor, the question, and the staleness
    rule are identical for all of them: `horse_age` (foaling date on the
    registration papers), `horse_registration` (one association's registration
    number), `exhibitor_membership` (one association's membership number),
    `horse_health_document` (a Coggins, CVI, or vaccination record seen at the
    counter), `class_eligibility` (an exhibitor and their horse are eligible for
    the classes they entered: `class_eligibility.py`). `kind` fixes which
    subject columns are populated.

    A `trainer_membership` kind existed briefly (migration 098, reversed by
    100). The trainer is not at the counter, has no entry and no back number,
    and their card is the association's business rather than this show's — the
    check was permanently unverified and inflated every outstanding count.

    `horse_health_document` is keyed on `(horse_id, document_type)` rather than
    on a `horse_documents` row, because the paper is often not in the app at
    all — an exhibitor hands over a physical Coggins and there is nothing to
    point at. Requiring an upload would break the sign-off in the exact case it
    exists for. What the derivation makes of the file is a separate question,
    answered by the health flags.

    Scoped to a show on purpose — this is a show attesting that its own office
    saw the paper, not a permanent property of the horse or the person, so a
    single bad sign-off cannot propagate to every future show.

    `verified_value` is the snapshot of what was on file at sign-off, derived
    server-side and never accepted from the client. It is what lets a check go
    stale: edit the number afterwards and the stored value no longer matches.
    """

    __tablename__ = "show_verifications"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    kind = Column(Text, nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=True)
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=True
    )
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=True
    )
    # COGGINS | VACCINATION | HEALTH_CERTIFICATE, for horse_health_document only.
    document_type = Column(Text, nullable=True)
    # The expiry printed on the paper the office was handed (migration 101).
    # Staff-entered, because the app cannot derive a date off a document it has
    # never been shown — and an office blind to paper is an office that keeps
    # chasing paperwork it already has. Optional: an illegible or genuinely
    # lapsed document is still worth recording as inspected, and the horse stays
    # flagged. Never an input to the derived standing, only an overlay on it.
    attested_expiry = Column(Date, nullable=True)
    verified_value = Column(Text, nullable=False)
    note = Column(Text, nullable=True)
    verified_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    verified_by_name = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Declared here as well as in the migration, and named to match it: startup
    # create_all races the migration runner, and a table it creates first makes
    # the migration's CREATE TABLE IF NOT EXISTS a no-op (see migration 089).
    # The unique indexes are partial because the subject columns are nullable per
    # kind and Postgres treats NULLs as distinct — a plain UniqueConstraint would
    # not stop the same horse's age being signed off twice.
    __table_args__ = (
        CheckConstraint(
            "kind IN ('horse_age', 'horse_registration', 'exhibitor_membership',"
            " 'horse_health_document', 'class_eligibility')",
            name="ck_show_verifications_kind",
        ),
        CheckConstraint(
            "(kind = 'horse_age'"
            " AND horse_id IS NOT NULL AND exhibitor_id IS NULL AND association_id IS NULL"
            " AND document_type IS NULL)"
            " OR (kind = 'horse_registration'"
            " AND horse_id IS NOT NULL AND exhibitor_id IS NULL AND association_id IS NOT NULL"
            " AND document_type IS NULL)"
            " OR (kind = 'exhibitor_membership'"
            " AND exhibitor_id IS NOT NULL AND horse_id IS NULL AND association_id IS NOT NULL"
            " AND document_type IS NULL)"
            " OR (kind = 'horse_health_document'"
            " AND horse_id IS NOT NULL AND exhibitor_id IS NULL AND association_id IS NULL"
            " AND document_type IN ('COGGINS', 'VACCINATION', 'HEALTH_CERTIFICATE'))"
            " OR (kind = 'class_eligibility'"
            " AND horse_id IS NOT NULL AND exhibitor_id IS NOT NULL AND association_id IS NULL"
            " AND document_type IS NULL)",
            name="ck_show_verifications_subject",
        ),
        Index(
            "uq_show_verifications_horse_age",
            "show_id", "horse_id",
            unique=True,
            postgresql_where=text("kind = 'horse_age'"),
        ),
        Index(
            "uq_show_verifications_horse_registration",
            "show_id", "horse_id", "association_id",
            unique=True,
            postgresql_where=text("kind = 'horse_registration'"),
        ),
        Index(
            "uq_show_verifications_exhibitor_membership",
            "show_id", "exhibitor_id", "association_id",
            unique=True,
            postgresql_where=text("kind = 'exhibitor_membership'"),
        ),
        Index(
            "uq_show_verifications_class_eligibility",
            "show_id", "exhibitor_id", "horse_id",
            unique=True,
            postgresql_where=text("kind = 'class_eligibility'"),
        ),
        Index("idx_show_verifications_show", "show_id"),
    )

    show = relationship("Show")
    horse = relationship("Horse")
    exhibitor = relationship("Exhibitor")
    association = relationship("Association")
    verified_by_user = relationship("User")


class ShowFee(Base):
    __tablename__ = "show_fees"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    code = Column(Text, nullable=False)
    label = Column(Text, nullable=False)
    amount_cents = Column(Integer, nullable=False, server_default="0")
    unit = Column(Text, nullable=False)
    notes = Column(Text, nullable=True)
    sort_order = Column(Integer, nullable=False, server_default="0")
    # Early-bird rate (migration 092). A pair: both set = the discount is live,
    # either alone is an unfinished edit and is ignored. `amount_cents` remains
    # the standard rate. Read these through billing.fee_rate_cents, never
    # directly — see RESERVABLE_FEE_UNITS for what an early rate can apply to.
    early_amount_cents = Column(Integer, nullable=True)
    early_deadline = Column(Date, nullable=True)
    # The hour on that day (migration 190), printed as typed, local to the
    # venue. Display precision only, like `Futurity.entry_deadline_time`: the
    # rate is still decided by the day.
    early_deadline_time = Column(Time, nullable=True)
    # The floor under a reservable line (migration 128). A show that bans
    # outside shavings is telling exhibitors to buy bedding here, and "buy some"
    # with no number is a stall bedded with two bags at a show that wanted four.
    # 0 -- the default, and every row before this -- means no floor. Only
    # meaningful on a reservable unit, the same rule that governs where an early
    # rate may be set, and enforced in the router for the same reason: the unit
    # families live in billing.py rather than in the schema.
    min_quantity = Column(Integer, nullable=False, server_default="0")
    # What a `per_stall` line sells (migration 194): `horse`, `tack` or
    # `add_on`. NULL is not stated, and is read from the line itself -- never
    # read this column directly, read `stall_kind_effective`
    # (`stabling.stall_kind_of`), or an imported tack stall counts as a horse
    # stall.
    stall_kind = Column(
        Text,
        CheckConstraint(
            "stall_kind IS NULL OR stall_kind IN ('box', 'tie', 'tack', 'add_on')",
            name="ck_show_fees_stall_kind",
        ),
        nullable=True,
    )
    # The stall period this line is sold for (migration 194). NULL is the whole
    # show; a period deleted from under the line makes it one.
    stall_period_id = Column(
        UUID(as_uuid=True),
        ForeignKey(
            "show_stall_periods.id", ondelete="SET NULL", name="fk_show_fees_stall_period"
        ),
        nullable=True,
    )
    # On a tack stall: the fewest horse stalls in the same period for each tack
    # stall booked (migration 194). Flagged, never refused.
    horses_per_tack_stall = Column(
        SmallInteger,
        CheckConstraint(
            "horses_per_tack_stall IS NULL OR horses_per_tack_stall BETWEEN 1 AND 20",
            name="ck_show_fees_horses_per_tack_stall",
        ),
        nullable=True,
    )
    # When holders of a per-stall line may move in (migration 195): the Early
    # Move-In Pass's own day and optional hour, wall-clock at the venue and
    # printed as typed, like `shows.stalls_open_*`. A time needs a day (a CHECK
    # in the migration, and `show_fees._check_move_in`).
    move_in_date = Column(Date, nullable=True)
    move_in_time = Column(Time, nullable=True)
    # When that move-in window closes (migration 203): "from 2 PM to 4 PM".
    # Day and optional hour, venue wall-clock; an end needs a start.
    move_in_end_date = Column(Date, nullable=True)
    move_in_end_time = Column(Time, nullable=True)
    # An add-on booked at most once per exhibitor and priced per exhibitor
    # rather than per stall (migration 196) -- the show's choice for an Early
    # Move-In Pass. Billing is unchanged: the quantity is 0 or 1.
    one_per_exhibitor = Column(Boolean, nullable=False, server_default="false")
    # Whose classes an automatic fee counts (migration 261): an "AQHA fee" at a show for
    # two breeds. NULL is every class of the show. See `billing.fee_counts_class`.
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Eager for the reason `scoped_classes` is, and no query for a fee with none.
    association = relationship("Association", lazy="selectin")
    # Eager, like `Class.sanctioning` and for the identical reason: every path
    # that prices a bill reads it, and an unloaded relationship in an async
    # request is a MissingGreenlet 500 rather than a slow query. One extra
    # SELECT per bill removes the eager-load footgun from every caller.
    scoped_classes = relationship(
        "ShowFeeClass",
        back_populates="show_fee",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    show = relationship("Show", back_populates="fees")

    @property
    def class_ids(self) -> list:
        """The scope as bare ids, which is what the API speaks.

        A property rather than a column so `ShowFeeOut.from_attributes`
        picks it up with no serializer of its own, and so there is one
        answer to "which classes" whether a caller has the ORM row or
        the payload. Empty is the whole schedule -- see `ShowFeeClass`.
        """
        return [row.class_id for row in self.scoped_classes]

    @property
    def association_code(self) -> "str | None":
        return self.association.code if self.association is not None else None

    @property
    def stall_kind_effective(self) -> "str | None":
        """What this line sells, stated or read from the line (migration 194).

        None on anything not priced per stall. `ShowFeeOut.stall_kind` reads
        this rather than the column, so no screen has to repeat the reading."""
        from stabling import stall_kind_of

        return stall_kind_of(self)


class ShowStallPeriod(Base):
    """A window a stall is sold for (migration 194): full show, pleasure days,
    games days.

    Its own move-in and move-out, wall-clock at the venue and printed as typed,
    like `shows.stalls_open_*`. `move_out_note` holds a move-out no clock
    states ("1 hour after your last class"). A show with no periods sells every
    stall for the whole show. Which days a period counts for a horse's classes
    is `stabling.period_days`.
    """
    __tablename__ = "show_stall_periods"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    move_in_date = Column(Date, nullable=False)
    move_in_time = Column(Time, nullable=True)
    move_out_date = Column(Date, nullable=False)
    move_out_time = Column(Time, nullable=True)
    move_out_note = Column(Text, nullable=True)
    # What exhibitors should know about moving in for this period (migration
    # 199, the show's own from 195 before that): unloading, where stall
    # assignments are posted, barn office hours. Printed with the period on
    # Show Details, the show bill and the sign-up form. Line breaks kept; blank
    # is NULL.
    move_in_notes = Column(Text, nullable=True)
    sort_order = Column(Integer, nullable=False, server_default="0")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("move_out_date >= move_in_date", name="ck_show_stall_periods_dates"),
        CheckConstraint(
            "char_length(btrim(name)) BETWEEN 1 AND 60", name="ck_show_stall_periods_name"
        ),
    )


class ShowStallGroup(Base):
    """Exhibitors who stall together (migration 216): a barn, a saddle club,
    friends sharing a tack stall.

    The stall checks count a group as one booking (`stall_groups.py`), so the
    tack stall one member books is met by the horse stalls the others book, and
    a member whose stall the leader pays for is not told they have none. How
    it pays is the leader's choice: `each` member books their own stalls, so
    every bill itemizes its own; or the `leader` books everybody's and members
    are refused booking their own (`stall_groups.leader_pays_refusal`).
    """
    __tablename__ = "show_stall_groups"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    # For the stalling coordinator: barn preference, who goes beside whom.
    notes = Column(Text, nullable=True)
    pays = Column(Text, nullable=False, server_default="each")
    created_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        CheckConstraint("char_length(btrim(name)) BETWEEN 1 AND 80", name="ck_show_stall_groups_name"),
        CheckConstraint("pays IN ('each', 'leader')", name="ck_show_stall_groups_pays"),
        # What the members' composite foreign key points at.
        UniqueConstraint("id", "show_id", name="uq_show_stall_groups_id_show"),
        Index("uq_show_stall_groups_name", "show_id", text("lower(btrim(name))"), unique=True),
    )

    members = relationship(
        "ShowStallGroupMember",
        back_populates="group",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="[ShowStallGroupMember.sort_order, ShowStallGroupMember.joined_at]",
    )
    invites = relationship(
        "ShowStallGroupInvite",
        back_populates="group",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ShowStallGroupInvite.created_at",
    )


class ShowStallGroupMember(Base):
    """Somebody in a stalling group (migration 216): one group per exhibitor
    per show, one leader per group, in the order the group wants its stalls.

    Keyed on the exhibitor and the show rather than the registration, so an
    invite can be accepted before its exhibitor signs up for the show. Only a
    member at the show (`teams.at_show`) counts toward the group's stalls.
    """
    __tablename__ = "show_stall_group_members"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id = Column(UUID(as_uuid=True), nullable=False)
    show_id = Column(UUID(as_uuid=True), nullable=False)
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False
    )
    is_leader = Column(Boolean, nullable=False, server_default="false")
    sort_order = Column(Integer, nullable=False, server_default="0")
    joined_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    added_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["group_id", "show_id"],
            ["show_stall_groups.id", "show_stall_groups.show_id"],
            ondelete="CASCADE",
            name="fk_show_stall_group_members_group",
        ),
        UniqueConstraint("show_id", "exhibitor_id", name="uq_show_stall_group_members_exhibitor"),
        Index(
            "uq_show_stall_group_members_leader",
            "group_id",
            unique=True,
            postgresql_where=text("is_leader"),
        ),
        Index("ix_show_stall_group_members_group", "group_id"),
    )

    group = relationship("ShowStallGroup", back_populates="members")
    exhibitor = relationship("Exhibitor")


class ShowStallGroupInvite(Base):
    """An email invite into a stalling group (migration 216).

    Sent to an address, GaitDesk account or not: the link carries a token, and
    accepting it -- after signing up, for somebody new -- makes the membership.
    Only the token's SHA-256 is kept. One open invite per address per group;
    inviting again resends it. It stops working once accepted, revoked, or the
    group can no longer be changed (`stall_groups.invite_refusal`).
    """
    __tablename__ = "show_stall_group_invites"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    group_id = Column(
        UUID(as_uuid=True), ForeignKey("show_stall_groups.id", ondelete="CASCADE"), nullable=False
    )
    email = Column(Text, nullable=False)
    token_hash = Column(Text, nullable=False)
    invited_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Kept beside the id, as on a payment, so the invite still says who sent it
    # after that account is gone.
    invited_by_name = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    sent_at = Column(TIMESTAMP(timezone=True), nullable=True)
    accepted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    accepted_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    revoked_at = Column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint(
            "email = lower(btrim(email)) AND position('@' in email) > 1",
            name="ck_show_stall_group_invites_email",
        ),
        Index("uq_show_stall_group_invites_token", "token_hash", unique=True),
        Index(
            "uq_show_stall_group_invites_open",
            "group_id",
            "email",
            unique=True,
            postgresql_where=text("accepted_at IS NULL AND revoked_at IS NULL"),
        ),
    )

    group = relationship("ShowStallGroup", back_populates="invites")


class ShowFeeClass(Base):
    """Which classes one automatic charge applies to (migration 137).

    **No rows means the whole schedule.** Almost every fee at almost every show
    applies to every class, so the absence of rows has to be the ordinary case;
    rows *narrow* the charge, and an exhibitor who entered none of them owes
    nothing.

    The same shape as `class_sanctioning`, and for the same reason: a club
    approving a list of classes is not a property of the show, and neither is a
    charge applying to one. Found on a live show bill where a Youth class rate,
    two club rates and both All Day fees billed every exhibitor whatever they
    had entered.

    Narrows only. Migration 131's exclusion of club-sanctioned classes still
    applies on top -- naming a WSCA class here does not make the breed body's
    own assessment reach it.
    """
    __tablename__ = "show_fee_classes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_fee_id = Column(
        UUID(as_uuid=True), ForeignKey("show_fees.id", ondelete="CASCADE"), nullable=False
    )
    class_id = Column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=False
    )
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("show_fee_id", "class_id"),)

    show_fee = relationship("ShowFee", back_populates="scoped_classes")


class Judge(Base):
    """A judge, as a person rather than as a line on one show.

    Show setup picks from this registry and reads the details off it; the
    details are not restated per show. `associations` is what the judge is
    carded with, and points at `Association` (the affiliation registry)."""
    __tablename__ = "judges"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    # The login this judge signs in with, if they have one (migration 135).
    # NULL is the ordinary case -- most of the registry is judges the office
    # typed in off a card. ON DELETE SET NULL, never CASCADE: deleting the
    # account must not take the registry row, which `show_judges` and every
    # placing filed under it still point at.
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    first_name = Column(Text, nullable=False)
    last_name = Column(Text, nullable=False)
    email = Column(Text, nullable=True)
    phone = Column(Text, nullable=True)
    phone2 = Column(Text, nullable=True)
    # Street address, which only a GaitDesk admin is sent (migration 265).
    address = Column(Text, nullable=True)
    postal_code = Column(Text, nullable=True)
    # Where the judge is based (migration 241).
    city = Column(Text, nullable=True)
    state = Column(Text, nullable=True)
    country = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, server_default="true")
    # Who typed this judge in (migration 180). A record only: every show office
    # reads every judge's details (`routers/judges.py`).
    created_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    associations = relationship(
        "Association",
        secondary=judge_associations,
        lazy="selectin",
        order_by="Association.code",
    )
    # The same cards with their details. Read here, and changed on the row itself:
    # which cards there are is `associations` alone.
    cards = relationship("JudgeAssociationCard", lazy="selectin", viewonly=True)
    # What a directory lists them as, and what they are certified in: two lists,
    # neither needing the other (migration 242). Never who they are carded with:
    # that is `associations`, which is what a per-judge fee counts by.
    type_rows = relationship(
        "JudgeType",
        lazy="selectin",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="JudgeType.judge_type",
    )
    certification_rows = relationship(
        "JudgeCertification",
        # A row without one was a type alone, from when the two were pairs
        # (migration 241). `judge_types` holds it now.
        primaryjoin="and_(Judge.id == JudgeCertification.judge_id, JudgeCertification.certification.isnot(None))",
        lazy="selectin",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="JudgeCertification.certification",
    )
    # Eager, like `associations`: the registry list renders the account beside
    # the judge, and an unloaded relationship in an async request is a
    # MissingGreenlet 500 rather than a missing column.
    user = relationship("User", lazy="selectin", foreign_keys=[user_id])

    @property
    def judge_types(self) -> "list[str]":
        return [row.judge_type for row in self.type_rows]

    @property
    def certifications(self) -> "list[str]":
        """Once each: the pairs of migration 241 could repeat one under two types."""
        return list(dict.fromkeys(row.certification for row in self.certification_rows))

    @property
    def user_email(self) -> "str | None":
        """The account's email, which is not `Judge.email`. The registry's own
        email is the contact address the show office holds for this judge; the
        account's is what they sign in with, and they are allowed to differ."""
        return self.user.email if self.user else None


class JudgeAssociationCard(Base):
    """One association card a judge holds, with what that association's own judges
    list says of them (migration 265); a scored card is `JudgeCard`. `judge_number`
    and `status` are free text in its words ("Provisional", "IJC-Europe"); no fee or
    rule reads any of it.
    `shows_judged` is a count as of `listed_on`, the date of the list."""
    __table__ = judge_associations


class JudgeType(Base):
    """One of a judge's types -- "Specialized", "All-around" -- once whatever its
    capitals (migration 242). Free text, as their association words it."""
    __tablename__ = "judge_types"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    judge_id = Column(UUID(as_uuid=True), ForeignKey("judges.id", ondelete="CASCADE"), nullable=False)
    judge_type = Column(Text, nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class JudgeCertification(Base):
    """One of a judge's certifications -- "Reining", "NSBA". Free text, as their
    association words it, and apart from their types (migration 242). The table
    still has the `judge_type` of migration 241's pairs, mapped by nothing and
    waiting for 242's contract to drop it."""
    __tablename__ = "judge_certifications"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    judge_id = Column(UUID(as_uuid=True), ForeignKey("judges.id", ondelete="CASCADE"), nullable=False)
    certification = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class ShowHorseNumber(Base):
    """A horse's back number at one show (migration 161), read only where
    `shows.back_number_per` is `horse`. Keyed on the horse alone: whoever
    shows it wears its number, which is what numbering horses means."""
    __tablename__ = "show_horse_numbers"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    back_number = Column(Integer, nullable=True)
    # What was asked for, as against what the show issued -- the same pair
    # `show_entries` carries (migration 104).
    preferred_back_number = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("show_id", "horse_id", name="uq_show_horse_numbers_horse"),
        UniqueConstraint("show_id", "back_number", name="uq_show_horse_numbers_number"),
    )

    horse = relationship("Horse")


class ShowPairNumber(Base):
    """An exhibitor's back number on one horse at one show (migration 178),
    read only where `shows.back_number_per` is `pair`. Keyed on the two
    together: a horse shown by two exhibitors wears two numbers, and an
    exhibitor with three horses wears three."""
    __tablename__ = "show_pair_numbers"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    back_number = Column(Integer, nullable=True)
    # What was asked for, as against what the show issued (migration 104).
    preferred_back_number = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("show_id", "exhibitor_id", "horse_id", name="uq_show_pair_numbers_pair"),
        UniqueConstraint("show_id", "back_number", name="uq_show_pair_numbers_number"),
    )


class ShowJudge(Base):
    """Assignment of a registry judge to a show. Carries no judge details of
    its own — those live on `Judge`."""
    __tablename__ = "show_judges"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    judge_id = Column(UUID(as_uuid=True), ForeignKey("judges.id", ondelete="RESTRICT"), nullable=False)
    sort_order = Column(Integer, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    show = relationship("Show", back_populates="judges")
    judge = relationship("Judge", lazy="selectin")


class ShowEntry(Base):
    __tablename__ = "show_entries"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id"), nullable=False)
    back_number = Column(Integer, nullable=True)
    # What the exhibitor asked for (migration 104), as against `back_number`,
    # which is what the show issued. Granted into `back_number` at the moment
    # of asking when nothing else at the show holds it; kept afterwards so the
    # desk can see "asked for 42, has 87" once the office renumbers.
    preferred_back_number = Column(Integer, nullable=True)
    # Set when the exhibitor completes show sign-up (migration 088). NULL means
    # this is a shell row a secretary created while adding an entry by hand —
    # the exhibitor has not signed up and cannot self-register for classes.
    registered_at = Column(TIMESTAMP(timezone=True), nullable=True)
    # The registration was called off (migration 126). Marked rather than
    # deleted because this row cascades to `show_payments`, and a cancellation
    # must not be able to erase money that moved. On the roster is
    # `registered_at IS NOT NULL AND cancelled_at IS NULL` -- read it through
    # `is_on_roster()` rather than spelling it out again.
    cancelled_at = Column(TIMESTAMP(timezone=True), nullable=True)
    cancelled_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    cancellation_reason = Column(Text, nullable=True)
    # Checked out at the desk (migration 200): the office looked the stalls
    # over, charged what was still owed and marked them out. A record, never a
    # gate. The name is kept beside the id, as on a payment, so it still reads
    # after the staff account is gone; an undo clears all three.
    checked_out_at = Column(TIMESTAMP(timezone=True), nullable=True)
    checked_out_by = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    checked_out_by_name = Column(Text, nullable=True)
    arrival_date = Column(Date, nullable=True)
    departure_date = Column(Date, nullable=True)
    registration_notes = Column(Text, nullable=True)
    # Stabling requests -- "put me next to the Smith barn" (migration 128).
    # Apart from `registration_notes` because the office reads the two at
    # different moments: every stall request at once, while the chart is being
    # drawn, against "arriving late Friday" at the gate.
    stall_request = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # Migration 174: the exhibitor's online bank payment while it is on its way
    # -- processing, or waiting on its microdeposit -- so the balance is not
    # paid a second time before Stripe settles or fails it.
    online_payment_intent_id = Column(Text, nullable=True)
    online_payment_pending_at = Column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("show_id", "exhibitor_id"),
        UniqueConstraint("show_id", "back_number"),
    )

    show = relationship("Show", back_populates="show_entries")
    exhibitor = relationship("Exhibitor")
    reservations = relationship(
        "ShowEntryReservation", back_populates="show_entry", cascade="all, delete-orphan"
    )
    payments = relationship(
        "ShowPayment", back_populates="show_entry", cascade="all, delete-orphan"
    )
    # The office's changes to what they owe (migration 197), on the bill.
    adjustments = relationship(
        "ShowAccountAdjustment",
        back_populates="show_entry",
        cascade="all, delete-orphan",
        order_by="ShowAccountAdjustment.created_at",
    )
    side_pot_entries = relationship(
        "SidePotEntry", back_populates="show_entry", cascade="all, delete-orphan"
    )
    side_pot_payouts = relationship(
        "SidePotPayout", back_populates="show_entry", cascade="all, delete-orphan"
    )
    futurity_entries = relationship(
        "FuturityEntry", back_populates="show_entry", cascade="all, delete-orphan"
    )


class ShowRegistrationDraft(Base):
    """An exhibitor started registering for a show and never signed up.

    Migration 136. The first *per-show* write in registration is `PUT /signup`
    at step three -- steps one and two write the exhibitor's own profile and
    their horses, neither of which belongs to a particular weekend. So somebody
    who opened a show's registration screen and closed the tab left nothing
    anywhere pointing at that show, and My Shows, which finds a show through a
    `show_entries` row or a class entry, had nothing to list.

    **Not a `show_entries` shell row.** That row means the office is expecting
    somebody -- it is what a secretary creates while adding a late entry by
    hand -- and it is what the desk draws its roster from. Writing one when a
    person merely opens a form would fill the roster with window-shoppers and
    inflate the counts the office works down.

    **No progress column.** How far they got is derived on read from the
    profile checklist and their horse count, the same answers the registration
    screen itself renders; a stored copy would go stale the moment they
    finished their profile from `/profile` instead. What cannot be derived is
    that they were looking at *this show*, and that is the whole row.
    """
    __tablename__ = "show_registration_drafts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False
    )
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False
    )
    started_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    # What My Shows sorts on: the show they were looking at yesterday is the one
    # they meant to come back to.
    last_opened_at = Column(
        TIMESTAMP(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (UniqueConstraint("show_id", "exhibitor_id"),)

    show = relationship("Show")
    exhibitor = relationship("Exhibitor")


class ShowRegistrationProfile(Base):
    """One show's copy of an exhibitor's profile (migration 145).

    The registration wizard used to write the exhibitor's own profile, so taking
    a horse off one show's registration took it off the profile. The profile now
    prepopulates the registration and is never written by it.

    **Each step follows the profile until something in it changes.** A
    `*_saved_at` of NULL means that step reads the profile live; set, the rows
    here are the answer, even when there are none. `registration_profile.py` is
    the one place that reads this, so no caller has to remember the rule.
    """
    __tablename__ = "show_registration_profiles"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False
    )
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False
    )
    details_saved_at = Column(TIMESTAMP(timezone=True), nullable=True)
    date_of_birth = Column(Date, nullable=True)
    phone = Column(Text, nullable=True)
    address = Column(Text, nullable=True)
    city = Column(Text, nullable=True)
    state = Column(Text, nullable=True)
    zip = Column(Text, nullable=True)
    emergency_contact_name = Column(Text, nullable=True)
    emergency_contact_phone = Column(Text, nullable=True)
    parent_guardian_name = Column(Text, nullable=True)
    parent_guardian_phone = Column(Text, nullable=True)
    memberships_saved_at = Column(TIMESTAMP(timezone=True), nullable=True)
    horses_saved_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("show_id", "exhibitor_id"),
    )

    horses = relationship(
        "ShowRegistrationHorse", back_populates="registration", cascade="all, delete-orphan"
    )
    memberships = relationship(
        "ShowRegistrationMembership", back_populates="registration", cascade="all, delete-orphan"
    )


class ShowRegistrationHorse(Base):
    """A horse on one show's registration, once it stopped following the profile.

    Removing this row is what "remove from this show" does. The profile's own
    link (`exhibitor_horses`, `horses.created_by_exhibitor_id`) is untouched.
    """
    __tablename__ = "show_registration_horses"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    registration_id = Column(
        UUID(as_uuid=True),
        ForeignKey("show_registration_profiles.id", ondelete="CASCADE"),
        nullable=False,
    )
    horse_id = Column(
        UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False
    )
    # How the exhibitor is entitled to show this horse at this show (AM-300.E,
    # YP-015). Copied from `exhibitor_horses` when the list was taken; answered
    # here afterwards without touching the profile.
    relationship_to_owner = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (UniqueConstraint("registration_id", "horse_id"),)

    registration = relationship("ShowRegistrationProfile", back_populates="horses")


class ShowRegistrationMembership(Base):
    """A membership on one show's registration, once it stopped following the
    profile. Same shape as `ExhibitorRegistration`, so the desk's membership
    sign-off and the rules engine read either without knowing which it has."""
    __tablename__ = "show_registration_memberships"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    registration_id = Column(
        UUID(as_uuid=True),
        ForeignKey("show_registration_profiles.id", ondelete="CASCADE"),
        nullable=False,
    )
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
    # Each as on the profile's row: a number where the association gives one, the
    # membership's type and date or Life, and the rider card with its own date
    # (migrations 193, 230, 232, 233).
    member_number = Column(Text, nullable=True)
    expires_at = Column(Date, nullable=True)
    membership_type_id = Column(
        UUID(as_uuid=True), ForeignKey("association_cards.id", ondelete="SET NULL"), nullable=True
    )
    card_id = Column(
        UUID(as_uuid=True), ForeignKey("association_cards.id", ondelete="SET NULL"), nullable=True
    )
    card_name = Column(Text, nullable=True)
    card_expires_at = Column(Date, nullable=True)
    is_life = Column(Boolean, nullable=False, server_default="false", default=False)
    is_joint = Column(Boolean, nullable=False, server_default="false", default=False)
    is_joint_primary = Column(Boolean, nullable=False, server_default="false", default=False)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("registration_id", "association_id"),
        CheckConstraint(MEMBERSHIP_CARD_CHECK, name="ck_show_registration_memberships_card"),
        CheckConstraint(MEMBERSHIP_LIFE_CHECK, name="ck_show_registration_memberships_life"),
        CheckConstraint(MEMBERSHIP_JOINT_CHECK, name="ck_show_registration_memberships_joint"),
        CheckConstraint(MEMBERSHIP_PRIMARY_CHECK, name="ck_show_registration_memberships_joint_primary"),
    )

    registration = relationship("ShowRegistrationProfile", back_populates="memberships")
    # Always wanted with the row -- every reader prints the code and decides the
    # expiry rule by the association's type -- and an unloaded relationship in
    # an async request is a MissingGreenlet rather than a slow query.
    association = relationship("Association", lazy="selectin")
    membership_type = relationship("AssociationCard", foreign_keys=[membership_type_id], lazy="selectin")
    card = relationship("AssociationCard", foreign_keys=[card_id], lazy="selectin")


class ExhibitorLevel(Base):
    """One answer on an exhibitor's Levels (migration 240): in this class, for
    this show year, are they eligible for this level?

    Self-reported, never checked: the exhibitor reads it off their
    association's own page (AQHA's Find Your Level) and says Yes or No. Level 3
    is never asked, since anybody may enter it. A Rookie answer has no division
    (SHW252.1 counts every division); a Level 1 or 2 answer has the class's.
    `class_levels.py` reads which classes ask what.
    """
    __tablename__ = "exhibitor_levels"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exhibitor_id = Column(UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    show_year = Column(Integer, nullable=False)
    division = Column(Text, nullable=True)
    class_key = Column(Text, nullable=False)
    class_name = Column(Text, nullable=False)
    level = Column(Text, nullable=False)
    eligible = Column(Boolean, nullable=False)
    reported_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reported_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class HorseLevel(Base):
    """One answer on a horse's Levels (migration 240), reported by its owner
    on the horse's profile, or at registration by the owner entering it.

    No division: a horse's Rookie and Level 1 Horse Non-Pro count every
    division, and its Level 1 and 2 exist only in the Open division.
    """
    __tablename__ = "horse_levels"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    show_year = Column(Integer, nullable=False)
    class_key = Column(Text, nullable=False)
    class_name = Column(Text, nullable=False)
    level = Column(Text, nullable=False)
    eligible = Column(Boolean, nullable=False)
    reported_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reported_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class ShowRegistrationLevel(Base):
    """One show's copy of a Levels answer (migration 240), taken when a leveled
    class is entered: copied from a profile (`source = profile`) or answered
    while entering (`registration`).

    A rider who does not own the horse answers for it here, and the answer
    stays on this copy: only the owner reports on the horse's profile.
    """
    __tablename__ = "show_registration_levels"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    registration_id = Column(
        UUID(as_uuid=True),
        ForeignKey("show_registration_profiles.id", ondelete="CASCADE"),
        nullable=False,
    )
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    show_year = Column(Integer, nullable=False)
    # `exhibitor` or `horse`; a horse's answer names the horse.
    subject = Column(Text, nullable=False)
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="CASCADE"), nullable=True)
    division = Column(Text, nullable=True)
    class_key = Column(Text, nullable=False)
    class_name = Column(Text, nullable=False)
    level = Column(Text, nullable=False)
    eligible = Column(Boolean, nullable=False)
    source = Column(Text, nullable=False)
    reported_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Snapshotted like an attestation's, so the record outlives the account.
    reported_by_name = Column(Text, nullable=True)
    reported_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


# The answer indexes use COALESCE, which a column list cannot say, so they are
# the migration's alone (as the uncoded class index of 239 is).


class ShowSetupSkip(Base):
    """A setup step the show office said does not apply to this show (migration
    154). Counted only while the step is still empty -- that is decided on read.
    See `routers/show_setup.py`."""
    __tablename__ = "show_setup_skips"

    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True
    )
    step = Column(Text, primary_key=True)
    skipped_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    skipped_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


class ShowMarquee(Base):
    """What the marquee along the bottom of the show's live screens carries.

    Migration 139. One row per show, written from the Results Board page and read
    by the board on its ordinary poll; no row means the posted results, which is
    all the marquee ever carried before. See `routers/show_marquee.py`.

    Not columns on `shows`: it changes through the day and nothing in setup asks
    about it, and the show payload is built by hand in `routers/shows.py`, so a
    column there would ride on every show read in the app for one screen.
    """
    __tablename__ = "show_marquees"

    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True
    )
    # results | message | both | high_point (migration 158). Checked by
    # ck_show_marquees_mode in the migrations.
    mode = Column(Text, nullable=False, server_default="results")
    # Kept when the mode goes back to 'results', so an announcement can be put
    # back up without retyping it.
    message = Column(Text, nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    updated_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class ShowBoard(Base):
    """The show office's one setting for its discussion board (migration 183).

    open | signed_in | closed, checked by ck_show_boards_mode in the migration.
    No row is 'open'. See `routers/show_board.py`.
    """
    __tablename__ = "show_boards"

    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True
    )
    mode = Column(Text, nullable=False, server_default="open")
    updated_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    updated_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class ShowBoardPost(Base):
    """A post, or a reply to one, on a show's discussion board (migration 183).

    Who wrote it is read off the session on the server, never the body. On an
    anonymous post `author_user_id` is still kept, for a GaitDesk admin dealing
    with abuse, and nobody else is shown it -- the show office included.
    `author_kind` and `author_name` are snapshots of who the poster was at this
    show when they posted. See `routers/show_board.py`.
    """
    __tablename__ = "show_board_posts"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    # One level only: the router refuses a reply to a reply.
    parent_id = Column(
        UUID(as_uuid=True), ForeignKey("show_board_posts.id", ondelete="CASCADE"), nullable=True
    )
    category = Column(Text, nullable=False, server_default="general")
    body = Column(Text, nullable=False)
    is_anonymous = Column(Boolean, nullable=False, server_default=text("false"))
    author_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    author_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    author_kind = Column(Text, nullable=False)
    author_name = Column(Text, nullable=True)
    pinned_at = Column(TIMESTAMP(timezone=True), nullable=True)
    pinned_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    hidden_at = Column(TIMESTAMP(timezone=True), nullable=True)
    hidden_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    deleted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    # Declared here as well as in the migration: startup create_all may build
    # the table first (migration 089).
    __table_args__ = (
        CheckConstraint(
            "category IN ('general', 'question', 'callout', 'update', 'lost_found')",
            name="ck_show_board_posts_category",
        ),
        CheckConstraint(
            "author_kind IN ('visitor', 'member', 'exhibitor', 'trainer', 'office', 'gaitdesk')",
            name="ck_show_board_posts_author_kind",
        ),
        CheckConstraint(
            "char_length(body) BETWEEN 1 AND 2000",
            name="ck_show_board_posts_body_length",
        ),
        CheckConstraint(
            "author_kind <> 'visitor' OR NOT is_anonymous",
            name="ck_show_board_posts_visitor_not_anonymous",
        ),
    )


class ShowEntryReservation(Base):
    """How many of a given show fee this exhibitor reserved at sign-up.

    Points at `ShowFee` rather than restating stalls/shavings/camping as
    columns: the secretary already configures those with prices and units, and
    what an exhibitor may reserve is derived from the unit (see
    RESERVABLE_FEE_UNITS in `routers/show_registration.py`).
    """
    __tablename__ = "show_entry_reservations"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_entry_id = Column(
        UUID(as_uuid=True), ForeignKey("show_entries.id", ondelete="CASCADE"), nullable=False
    )
    show_fee_id = Column(
        UUID(as_uuid=True), ForeignKey("show_fees.id", ondelete="CASCADE"), nullable=False
    )
    quantity = Column(Integer, nullable=False, server_default="0")
    # When this line was first booked (migration 092). Decides which of the
    # fee's two rates applies, and is deliberately preserved when the exhibitor
    # amends their sign-up — an exhibitor who reserved before the deadline
    # keeps the early rate they were quoted.
    reserved_at = Column(Date, nullable=False, server_default=text("CURRENT_DATE"))
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("show_entry_id", "show_fee_id"),
        # See HorseAccessRequest.__table_args__ for why this is declared here
        # and not only in the migration.
        CheckConstraint("quantity >= 0", name="ck_show_entry_reservations_quantity"),
    )

    show_entry = relationship("ShowEntry", back_populates="reservations")
    show_fee = relationship("ShowFee")


class ShowAccountAdjustment(Base):
    """An office change to what an exhibitor owes at a show (migration 197).

    A signed amount and the reason the bill prints: positive is a charge (the
    $50 cleaning fee for a stall nobody checked out), negative a credit (box
    stalls ran out and they got a cheaper tie stall, a comped stall). On the bill
    through `billing.build_bill` like every other line, so Financials, the desk
    and the exhibitor's own bill read one total.

    Not a payment: money that moved is `ShowPayment`, and a refund is a negative
    payment there. An adjustment changes what is owed, not what was paid.
    """
    __tablename__ = "show_account_adjustments"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_entry_id = Column(
        UUID(as_uuid=True), ForeignKey("show_entries.id", ondelete="CASCADE"), nullable=False
    )
    amount_cents = Column(Integer, nullable=False)
    reason = Column(Text, nullable=False)
    # What made the charge when nobody typed it (migration 209):
    # `stall_inspection` is the checkout box, at most one per exhibitor. NULL is
    # a line the office typed.
    kind = Column(Text, nullable=True)
    recorded_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Kept beside the id for the reason `ShowPayment.recorded_by_name` is: staff
    # accounts do not outlive the show.
    recorded_by_name = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("amount_cents <> 0", name="ck_show_account_adjustments_amount_nonzero"),
        CheckConstraint(
            "char_length(btrim(reason)) BETWEEN 1 AND 200",
            name="ck_show_account_adjustments_reason",
        ),
    )

    show_entry = relationship("ShowEntry", back_populates="adjustments")


class ShowPayment(Base):
    """Money the office recorded collecting on an account (migration 096).

    Recording, not processing: the desk takes a check and writes down that it
    happened -- and since migration 172 an exhibitor's online payment writes
    its own row here (`payment_events.record_show_payment`). That is what lets
    `billed − paid = balance` mean anything. Without this table an outstanding
    balance would read as the full bill for everyone, forever.

    Scoped to the exhibitor's account at one show rather than to an individual
    charge — the office takes one check for the whole bill, and per-line
    allocation would be an accounts-receivable ledger nobody at the desk keeps.

    `amount_cents` is signed. A refund is a negative row rather than an edit to
    the original payment, so the day's takings still reconcile against what
    actually moved.
    """
    __tablename__ = "show_payments"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_entry_id = Column(
        UUID(as_uuid=True), ForeignKey("show_entries.id", ondelete="CASCADE"), nullable=False
    )
    amount_cents = Column(Integer, nullable=False)
    method = Column(Text, nullable=False)
    reference = Column(Text, nullable=True)
    received_on = Column(Date, nullable=False, server_default=text("CURRENT_DATE"))
    note = Column(Text, nullable=True)
    recorded_by = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Denormalized so the row stays readable after a seasonal staff account is
    # removed — the same reason ShowVerification keeps verified_by_name.
    recorded_by_name = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # Migration 172: an online payment. `card_fee_cents` is the processing fee a
    # credit card payer paid on top, when the company passes it on -- never
    # part of `amount_cents`, which is what is credited against the bill.
    card_fee_cents = Column(Integer, nullable=False, server_default="0", default=0)
    stripe_payment_intent_id = Column(Text, nullable=True)

    # Declared here as well as in the migration, and named to match: startup
    # create_all races the migration runner, and constraints that live only in
    # the SQL are lost on databases where the app created the table first
    # (see migration 089).
    __table_args__ = (
        CheckConstraint(
            "method IN ('cash', 'check', 'card', 'transfer', 'other')",
            name="ck_show_payments_method",
        ),
        CheckConstraint("amount_cents <> 0", name="ck_show_payments_amount_nonzero"),
        Index(
            "uq_show_payments_stripe_payment_intent",
            "stripe_payment_intent_id",
            unique=True,
            postgresql_where=text("stripe_payment_intent_id IS NOT NULL"),
        ),
    )

    show_entry = relationship("ShowEntry", back_populates="payments")
    recorded_by_user = relationship("User")


class GaitDeskInvoice(Base):
    """What GaitDesk invoices a show company (migration 172), net 30.

    Issued by a GaitDesk admin from the usage statement: the shows the company
    ran and any unpaid Pro+ year, one line each, priced exactly as the
    statement prices them. Paid online by bank or card (`routers/
    company_billing.py`), or marked paid by an admin for a check or wire.
    `card_fee_cents` is the processing fee a credit card payer paid on top --
    never part of `amount_cents`. Kept, with the company's name, when the
    company is deleted: it is a record of money owed or paid.
    """
    __tablename__ = "gaitdesk_invoices"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), default=uuid.uuid4)
    number = Column(Integer, Identity(always=False), nullable=False)
    company_id = Column(UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="SET NULL"), nullable=True)
    company_name = Column(Text, nullable=False)
    issued_on = Column(Date, nullable=False)
    due_on = Column(Date, nullable=False)
    amount_cents = Column(Integer, nullable=False)
    note = Column(Text, nullable=True)
    issued_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    voided_at = Column(TIMESTAMP(timezone=True), nullable=True)
    paid_on = Column(Date, nullable=True)
    payment_method = Column(Text, nullable=True)
    payment_reference = Column(Text, nullable=True)
    card_fee_cents = Column(Integer, nullable=False, server_default="0", default=0)
    stripe_payment_intent_id = Column(Text, nullable=True)
    # An online payment started and not settled yet -- a bank payment takes days.
    payment_pending_at = Column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("number", name="uq_gaitdesk_invoices_number"),
        CheckConstraint("amount_cents >= 0", name="ck_gaitdesk_invoices_amount"),
        CheckConstraint("due_on >= issued_on", name="ck_gaitdesk_invoices_due"),
        CheckConstraint("card_fee_cents >= 0", name="ck_gaitdesk_invoices_card_fee"),
        CheckConstraint(
            "payment_method IS NULL OR payment_method IN ('card', 'ach', 'check', 'wire', 'other')",
            name="ck_gaitdesk_invoices_method",
        ),
    )

    # Selectin: every read of an invoice shows its lines, and the routes that
    # read one after a write would otherwise lazy-load them (MissingGreenlet).
    lines = relationship(
        "GaitDeskInvoiceLine", back_populates="invoice", cascade="all, delete-orphan",
        order_by="GaitDeskInvoiceLine.description", lazy="selectin",
    )


class GaitDeskInvoiceLine(Base):
    """One show, or one Pro+ year, on a GaitDesk invoice (migration 172)."""
    __tablename__ = "gaitdesk_invoice_lines"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"), default=uuid.uuid4)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("gaitdesk_invoices.id", ondelete="CASCADE"), nullable=False)
    kind = Column(Text, nullable=False)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="SET NULL"), nullable=True)
    subscription_id = Column(
        UUID(as_uuid=True), ForeignKey("show_company_subscriptions.id", ondelete="SET NULL"), nullable=True
    )
    description = Column(Text, nullable=False)
    billing_plan = Column(Text, nullable=True)
    exhibitor_count = Column(Integer, nullable=True)
    rate_cents = Column(Integer, nullable=True)
    amount_cents = Column(Integer, nullable=False)

    __table_args__ = (
        CheckConstraint("kind IN ('show', 'pro_plus')", name="ck_gaitdesk_invoice_lines_kind"),
        CheckConstraint("amount_cents >= 0", name="ck_gaitdesk_invoice_lines_amount"),
    )

    invoice = relationship("GaitDeskInvoice", back_populates="lines")


class StripeEvent(Base):
    """A Stripe webhook event already handled (migration 172), so a retried
    delivery is applied once."""
    __tablename__ = "stripe_events"

    id = Column(Text, primary_key=True)
    type = Column(Text, nullable=False)
    received_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())


class ShowContactMessage(Base):
    """A message sent to a show from its public page (migration 090).

    An inbox, not an email relay: `mailer.py` is best-effort and silently does
    nothing without SMTP, and a contact form that loses messages is worse than
    no contact form. Staff read these on the show's Messages screen.

    Everything about the sender is self-reported and unverified — the feature
    exists for visitors with no account, so none of it is joined to `users`.
    """
    __tablename__ = "show_contact_messages"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    sender_name = Column(Text, nullable=False)
    sender_email = Column(Text, nullable=False)
    sender_phone = Column(Text, nullable=True)
    subject = Column(Text, nullable=True)
    message = Column(Text, nullable=False)
    status = Column(Text, nullable=False, server_default="new")
    # Who sent it, when the app knows (migration 103). NULL is the original
    # case and still the common one — a visitor with no account. Written from
    # the session on the server, never from the request body, so a sender
    # cannot claim to be an entrant they are not.
    sender_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    sender_exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="SET NULL"), nullable=True
    )
    handled_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    handled_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Declared here as well as in the migration, and named to match: startup
    # create_all races the migration runner, and constraints that live only in
    # the SQL are lost on databases where the app created the table first
    # (see migration 089).
    __table_args__ = (
        CheckConstraint(
            "status IN ('new', 'read', 'archived')",
            name="ck_show_contact_messages_status",
        ),
    )

    show = relationship("Show")
    # foreign_keys is required, not decorative: since migration 103 this table
    # has two FKs to `users` — who sent it and who dealt with it — and without
    # it SQLAlchemy raises AmbiguousForeignKeysError at mapper configuration,
    # which takes the whole app down on its first ORM query rather than here.
    handled_by = relationship("User", foreign_keys=[handled_by_user_id])
    sender_user = relationship("User", foreign_keys=[sender_user_id])
    sender_exhibitor = relationship("Exhibitor", foreign_keys=[sender_exhibitor_id])


class GaitDeskContactMessage(Base):
    """A message to GaitDesk itself, from `/contact` (migration 164).

    The show inbox's counterpart one level up: stored first and then emailed to
    GaitDesk's admins best-effort, because `mailer.py` does nothing without
    SMTP. Everything about the sender is self-reported except `sender_user_id`,
    which the backend writes from the session. `topic` is a key of `TOPICS` in
    `routers/gaitdesk_contact.py`.
    """
    __tablename__ = "gaitdesk_contact_messages"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    topic = Column(Text, nullable=False)
    sender_name = Column(Text, nullable=False)
    sender_email = Column(Text, nullable=False)
    sender_phone = Column(Text, nullable=True)
    organization = Column(Text, nullable=True)
    subject = Column(Text, nullable=True)
    message = Column(Text, nullable=False)
    status = Column(Text, nullable=False, server_default="new")
    sender_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    handled_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    handled_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    # Named to match the migration, for the create_all race (migration 089).
    __table_args__ = (
        CheckConstraint(
            "status IN ('new', 'read', 'archived')",
            name="ck_gaitdesk_contact_messages_status",
        ),
    )

    # Two FKs to `users`, so foreign_keys is required (see ShowContactMessage).
    sender_user = relationship("User", foreign_keys=[sender_user_id])
    handled_by = relationship("User", foreign_keys=[handled_by_user_id])


class ShowSecretaryCertification(Base):
    __tablename__ = "show_secretary_certifications"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False)
    secretary_id_number = Column(Text, nullable=True)
    # When they completed this association's course for show staff, where it
    # has one (migration 225; was `users.aqha_management_workshop_completed_at`).
    completed_on = Column(Date, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("user_id", "association_id", name="uq_secretary_certifications_user_association"),
    )

    user = relationship("User", back_populates="secretary_certifications")
    association = relationship("Association")


class CertOrgUser(Base):
    __tablename__ = "cert_org_users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    first_name = Column(Text, nullable=True)
    last_name = Column(Text, nullable=True)
    email = Column(Text, nullable=True)
    state_province = Column(Text, nullable=True)
    country = Column(Text, nullable=True)
    completion_date = Column(Date, nullable=True)
    expiration = Column(Date, nullable=True)
    org = Column('Org', Text, nullable=True)


class ShowManager(Base):
    __tablename__ = "show_managers"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("show_id", "user_id"),)

    show = relationship("Show", back_populates="show_managers")
    user = relationship("User", back_populates="manager_shows")


class AssociationClassImport(Base):
    """One applied class-code upload, so a catalog row can name where it came from."""

    __tablename__ = "association_class_imports"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Migration 236, in place of show_type_id.
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
    filename = Column(Text, nullable=False)
    source_year = Column(Integer, nullable=True)
    uploaded_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    uploaded_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    added_count = Column(Integer, nullable=False, server_default="0")
    changed_count = Column(Integer, nullable=False, server_default="0")
    retired_count = Column(Integer, nullable=False, server_default="0")
    unchanged_count = Column(Integer, nullable=False, server_default="0")
    # What the admin answered about how the PDF is laid out (`Layout`,
    # imports/pdf_layout.py; migration 266). The latest one is what the
    # association's next PDF is read with. NULL: a CSV, or a PDF its own reader read.
    layout = Column(JSONB(none_as_null=True), nullable=True)

    association = relationship("Association", lazy="selectin")


class AssociationStandardClassVersion(Base):
    """Every version of every class code an association has published.

    Type 2: rows are never updated in place and never deleted. A changed name
    closes the open version (`inactive_date`) and opens a new one; a code
    dropped from the new file just closes. A show run under a code the
    association has since retired still renders its own program.

    Write through this model; *read* through AssociationStandardClass, which is
    the view over the open rows.
    """

    __tablename__ = "association_standard_class_versions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Migration 236, in place of show_type_id. The association whose list this
    # is: a breed association, or a club with a list of its own (NRHA,
    # migration 239), despite the column's name.
    breed_association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
    # NULL where the association's list gives the class no code (ApHC, NRHA,
    # FQHR, migration 239); such a row is told apart by division and name.
    code = Column(Text, nullable=True)
    name = Column(Text, nullable=False)
    division = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=False, default=0)
    source_year = Column(Integer, nullable=True)
    notes = Column(Text, nullable=True)
    effective_date = Column(Date, nullable=False, server_default=func.current_date())
    inactive_date = Column(Date, nullable=True)
    import_id = Column(UUID(as_uuid=True), ForeignKey("association_class_imports.id", ondelete="SET NULL"), nullable=True)
    # Migration 249: an admin's correction or addition on Class Codes, and the
    # version it took the place of (none for a class added by hand). What an
    # upload reads to leave the correction standing.
    edited_by_hand = Column(Boolean, nullable=False, default=False, server_default="false")
    removed_by_hand = Column(Boolean, nullable=False, default=False, server_default="false")
    edited_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    replaces_id = Column(
        UUID(as_uuid=True),
        ForeignKey("association_standard_class_versions.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())


class AssociationStandardClass(Base):
    """Read-only mapping over the `association_standard_classes` VIEW.

    The view is `inactive_date IS NULL`. Reading it rather than the versions
    table is what keeps a retired code off the class pickers without every
    caller remembering the filter.
    """

    __tablename__ = "association_standard_classes"

    id = Column(UUID(as_uuid=True), primary_key=True)
    breed_association_id = Column(UUID(as_uuid=True), nullable=False)
    code = Column(Text, nullable=True)  # migration 239
    name = Column(Text, nullable=False)
    division = Column(Text, nullable=False)
    sort_order = Column(Integer, nullable=False)
    source_year = Column(Integer, nullable=True)
    notes = Column(Text, nullable=True)
    effective_date = Column(Date, nullable=False)


# The view is created by migration 114. Startup runs Base.metadata.create_all,
# and on a database where the migration has not run yet that would create a
# *table* under the view's name and then the migration's CREATE VIEW would
# fail. Dropping it from the metadata keeps it out of create_all entirely;
# the mapper holds its own reference to the Table, so queries are unaffected.
Base.metadata.remove(AssociationStandardClass.__table__)


class SidePot(Base):
    __tablename__ = "side_pots"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    entry_fee_cents = Column(Integer, nullable=False, server_default="1000")
    payback_percent = Column(Integer, nullable=False, server_default="100")
    scoring_method = Column(Text, nullable=False, server_default="sum_placings")
    eligibility_rule = Column(Text, nullable=False, server_default="all_classes")
    payout_schedule = Column(JSONB, nullable=False)
    status = Column(Text, nullable=False, server_default="open")
    settled_at = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # Migration 205. Added money goes into the pool on top of the buy-ins'
    # payback, for any pot. The D columns are read only by a `fastest_time`
    # pot: how many Ds, how far apart their lines are behind the fastest time,
    # and each D's share of the pool (fastest D first, summing to 100).
    added_money_cents = Column(Integer, nullable=False, server_default="0", default=0)
    d_count = Column(Integer, nullable=False, server_default="1", default=1)
    d_split_ms = Column(Integer, nullable=False, server_default="500", default=500)
    d_percents = Column(JSONB, nullable=True)

    __table_args__ = (
        CheckConstraint(
            "scoring_method IN ('sum_placings','sum_scores','fastest_time')",
            name="ck_side_pots_scoring_method",
        ),
        CheckConstraint("added_money_cents >= 0", name="ck_side_pots_added_money_nonneg"),
        CheckConstraint("d_count BETWEEN 1 AND 10", name="ck_side_pots_d_count_range"),
        CheckConstraint("d_split_ms > 0", name="ck_side_pots_d_split_positive"),
        CheckConstraint(
            "eligibility_rule IN ('all_classes','any_class')",
            name="ck_side_pots_eligibility_rule",
        ),
        CheckConstraint(
            "status IN ('open','closed','settled')",
            name="ck_side_pots_status",
        ),
        CheckConstraint("entry_fee_cents >= 0", name="ck_side_pots_entry_fee_nonneg"),
        CheckConstraint(
            "payback_percent BETWEEN 0 AND 100",
            name="ck_side_pots_payback_range",
        ),
    )

    show = relationship("Show", back_populates="side_pots")
    pot_classes = relationship(
        "SidePotClass",
        back_populates="side_pot",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    pot_entries = relationship(
        "SidePotEntry",
        back_populates="side_pot",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    payouts = relationship(
        "SidePotPayout",
        back_populates="side_pot",
        cascade="all, delete-orphan",
    )


class SidePotClass(Base):
    __tablename__ = "side_pot_classes"

    side_pot_id = Column(
        UUID(as_uuid=True),
        ForeignKey("side_pots.id", ondelete="CASCADE"),
        primary_key=True,
    )
    class_id = Column(
        UUID(as_uuid=True),
        ForeignKey("classes.id", ondelete="CASCADE"),
        primary_key=True,
    )

    side_pot = relationship("SidePot", back_populates="pot_classes")
    class_ = relationship("Class", back_populates="side_pot_classes")


class SidePotEntry(Base):
    __tablename__ = "side_pot_entries"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    side_pot_id = Column(
        UUID(as_uuid=True),
        ForeignKey("side_pots.id", ondelete="CASCADE"),
        nullable=False,
    )
    show_entry_id = Column(
        UUID(as_uuid=True),
        ForeignKey("show_entries.id", ondelete="CASCADE"),
        nullable=False,
    )
    paid = Column(Boolean, nullable=False, server_default="false")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # The run a `fastest_time` pot's buy-in is for (migration 205); NULL for a
    # per-exhibitor pot. CASCADE: scratching the run takes its buy-in with it.
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="CASCADE"), nullable=True)

    # One buy-in per exhibitor in a per-exhibitor pot, one per run in a time
    # pot -- two partial indexes, since a run-level pot has many rows per
    # exhibitor (migration 205).
    __table_args__ = (
        Index(
            "side_pot_entries_pot_show_entry_uniq",
            "side_pot_id",
            "show_entry_id",
            unique=True,
            postgresql_where=text("entry_id IS NULL"),
        ),
        Index(
            "side_pot_entries_pot_run_uniq",
            "side_pot_id",
            "entry_id",
            unique=True,
            postgresql_where=text("entry_id IS NOT NULL"),
        ),
    )

    side_pot = relationship("SidePot", back_populates="pot_entries")
    show_entry = relationship("ShowEntry", back_populates="side_pot_entries")
    entry = relationship("Entry")


class SidePotPayout(Base):
    __tablename__ = "side_pot_payouts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    side_pot_id = Column(
        UUID(as_uuid=True),
        ForeignKey("side_pots.id", ondelete="CASCADE"),
        nullable=False,
    )
    show_entry_id = Column(
        UUID(as_uuid=True),
        ForeignKey("show_entries.id", ondelete="CASCADE"),
        nullable=False,
    )
    place = Column(Integer, nullable=False)
    payout_cents = Column(Integer, nullable=False, server_default="0")
    aggregate_value = Column(Numeric(12, 3), nullable=False)
    tiebreaker_notes = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
    # A `fastest_time` pot's payout (migration 205): the run it paid, and the D
    # it was won in (1 = fastest); `place` is then the place inside that D.
    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="SET NULL"), nullable=True)
    d_number = Column(Integer, nullable=True)

    # One payout per exhibitor in a per-exhibitor pot, one per run in a time
    # pot, where a rider can win in two Ds on two horses (migration 205).
    __table_args__ = (
        Index(
            "side_pot_payouts_pot_show_entry_uniq",
            "side_pot_id",
            "show_entry_id",
            unique=True,
            postgresql_where=text("d_number IS NULL"),
        ),
        Index(
            "side_pot_payouts_pot_run_uniq",
            "side_pot_id",
            "entry_id",
            unique=True,
            postgresql_where=text("entry_id IS NOT NULL"),
        ),
        CheckConstraint("place > 0", name="ck_side_pot_payouts_place_positive"),
        CheckConstraint(
            "payout_cents >= 0",
            name="ck_side_pot_payouts_payout_nonneg",
        ),
    )

    side_pot = relationship("SidePot", back_populates="payouts")
    show_entry = relationship("ShowEntry", back_populates="side_pot_payouts")


class Futurity(Base):
    """A futurity program within a show (migration 107).

    Shaped after SidePot — a named program spanning several classes that
    exhibitors opt into — but a futurity entry is an *enrollment of a horse*
    rather than a bet on classes already entered. What it costs is derived:
    the tier rate times the horse's entries in `classes`, plus the office fee
    once, plus the late fee per class when the enrollment postdates the
    deadline. See `billing.futurity_lines`.

    Because the tier supplies the per-class price, a futurity class carries
    `entry_fee_cents = 0`. A non-zero fee on one double-charges.
    """
    __tablename__ = "futurities"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    entry_deadline = Column(Date, nullable=True)
    # Display precision on the deadline (migration 109). Lateness is still
    # decided by `entered_at` against `entry_deadline` - a 7:00 PM cutoff is
    # what the entry form prints, not a second clock for the biller to read.
    entry_deadline_time = Column(Time, nullable=True)
    entry_deadline_timezone = Column(Text, nullable=True)
    late_fee_cents = Column(Integer, nullable=False, server_default="0")
    office_fee_member_cents = Column(Integer, nullable=False, server_default="0")
    office_fee_nonmember_cents = Column(Integer, nullable=False, server_default="0")
    # The words on the published entry form (migration 109). Free text, because
    # they come from the club that runs the futurity: what it hands out, the
    # rules its classes run under, how the categories work, and what happens to
    # the money when a horse does not show.
    entry_instructions = Column(Text, nullable=True)
    award_notice = Column(Text, nullable=True)
    rules_notice = Column(Text, nullable=True)
    refund_policy = Column(Text, nullable=True)
    requires_horse_pedigree = Column(Boolean, nullable=False, server_default="true")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (UniqueConstraint("show_id", "name", name="uq_futurities_show_name"),)

    show = relationship("Show", back_populates="futurities")
    fee_tiers = relationship(
        "FuturityFeeTier",
        back_populates="futurity",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="FuturityFeeTier.sort_order",
    )
    membership_options = relationship(
        "FuturityMembershipOption",
        back_populates="futurity",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="FuturityMembershipOption.sort_order",
    )
    waivers = relationship(
        "ShowWaiver",
        back_populates="futurity",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="ShowWaiver.sort_order",
    )
    futurity_classes = relationship(
        "FuturityClass",
        back_populates="futurity",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    divisions = relationship(
        "FuturityDivision",
        back_populates="futurity",
        cascade="all, delete-orphan",
        lazy="selectin",
        order_by="FuturityDivision.sort_order",
    )
    entries = relationship(
        "FuturityEntry",
        back_populates="futurity",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class FuturityFeeTier(Base):
    """What an entrant pays per class, by category (Category #1/#2/#3)."""
    __tablename__ = "futurity_fee_tiers"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    futurity_id = Column(
        UUID(as_uuid=True), ForeignKey("futurities.id", ondelete="CASCADE"), nullable=False
    )
    name = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    amount_cents = Column(Integer, nullable=False, server_default="0")
    sort_order = Column(Integer, nullable=False, server_default="0")

    __table_args__ = (
        UniqueConstraint("futurity_id", "name", name="uq_futurity_fee_tiers_name"),
    )

    futurity = relationship("Futurity", back_populates="fee_tiers")


class FuturityMembershipOption(Base):
    """An optional club membership the futurity sells at entry (migration 109).

    Its own table rather than a `show_fees` row: the membership on a futurity
    entry form is priced by the futurity, bought at the moment of enrollment,
    and billed on the futurity line. A show fee would be reservable by anyone at
    the show and would leave "did this entrant join?" answerable in two places.

    Buying one is not the same fact as `FuturityEntry.is_member`, which decides
    which office fee applies - an entrant may already hold a card.
    """
    __tablename__ = "futurity_membership_options"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    futurity_id = Column(
        UUID(as_uuid=True), ForeignKey("futurities.id", ondelete="CASCADE"), nullable=False
    )
    name = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    amount_cents = Column(Integer, nullable=False, server_default="0")
    sort_order = Column(Integer, nullable=False, server_default="0")

    __table_args__ = (
        UniqueConstraint(
            "futurity_id", "name", name="uq_futurity_membership_options_name"
        ),
        # Declared here as well as in the migration because `create_all` races
        # the migration on a new table and only ever creates whole tables — on a
        # database where the backend restarted first, the migration's
        # `CREATE TABLE IF NOT EXISTS` correctly did nothing and this model is
        # what the table actually looks like. See migration 110.
        CheckConstraint(
            "amount_cents >= 0", name="ck_futurity_membership_options_amount"
        ),
    )

    futurity = relationship("Futurity", back_populates="membership_options")


class FuturityClass(Base):
    __tablename__ = "futurity_classes"

    futurity_id = Column(
        UUID(as_uuid=True), ForeignKey("futurities.id", ondelete="CASCADE"), primary_key=True
    )
    class_id = Column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), primary_key=True
    )

    futurity = relationship("Futurity", back_populates="futurity_classes")
    class_ = relationship("Class", back_populates="futurity_classes")


# Whether a class belongs to a futurity programme, loaded inline with the class
# itself. A futurity supplies its classes' price, so the show's own per-class
# fees leave them out (`billing.charge_lines`) -- and billing reads classes off
# `Entry.class_` in async requests, where the `futurity_classes` relationship
# above would be lazy IO. An EXISTS in the class's own SELECT costs no extra
# round trip and gives every caller the answer without an eager load to
# remember. Assigned here because it needs both mappers defined.
Class.is_futurity_class = column_property(
    exists().where(FuturityClass.class_id == Class.id)
)

# Whose class it is (migrations 256 and 257): the breed association's or the club's
# whose division it is in, or None for an open class. Read with the class for the same
# reason: the bill and the quote both ask whose judges judge it.
Class.division_association_id = column_property(
    select(Division.association_id).where(Division.id == Class.division_id).correlate_except(Division).scalar_subquery()
)


class FuturityDivision(Base):
    """A Hi-Point award bracket within a futurity (Yearling, 2 Year Old).

    `scoring_method` reuses the side pot vocabulary deliberately: the app has
    no points table, so "hi-point" means lowest total placing or highest total
    score. Do not add a third scale without first deciding what a point is.
    """
    __tablename__ = "futurity_divisions"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    futurity_id = Column(
        UUID(as_uuid=True), ForeignKey("futurities.id", ondelete="CASCADE"), nullable=False
    )
    name = Column(Text, nullable=False)
    scoring_method = Column(Text, nullable=False, server_default="sum_placings")
    # What the champion and reserve actually receive (migration 109) - the
    # ranking is the computation, the saddle is the reason anybody entered.
    award_name = Column(Text, nullable=True)
    reserve_award_name = Column(Text, nullable=True)
    sort_order = Column(Integer, nullable=False, server_default="0")

    __table_args__ = (
        UniqueConstraint("futurity_id", "name", name="uq_futurity_divisions_name"),
        CheckConstraint(
            "scoring_method IN ('sum_placings','sum_scores')",
            name="futurity_divisions_scoring_method_check",
        ),
    )

    futurity = relationship("Futurity", back_populates="divisions")
    division_classes = relationship(
        "FuturityDivisionClass",
        back_populates="division",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class FuturityDivisionClass(Base):
    """Which classes count toward a Hi-Point division, and how.

    `counts` contributes the class's result outright. `best_of_group` makes the
    class compete with the others sharing its `group_name` for a single slot —
    the North Star rule that all three pleasure classes may be entered but only
    the best one counts.
    """
    __tablename__ = "futurity_division_classes"

    futurity_division_id = Column(
        UUID(as_uuid=True),
        ForeignKey("futurity_divisions.id", ondelete="CASCADE"),
        primary_key=True,
    )
    class_id = Column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), primary_key=True
    )
    scoring = Column(Text, nullable=False, server_default="counts")
    group_name = Column(Text, nullable=True)

    __table_args__ = (
        CheckConstraint(
            "scoring IN ('counts','best_of_group')",
            name="futurity_division_classes_scoring_check",
        ),
        CheckConstraint(
            "(scoring = 'counts' AND group_name IS NULL)"
            " OR (scoring = 'best_of_group' AND group_name IS NOT NULL)",
            name="ck_futurity_division_classes_group",
        ),
    )

    division = relationship("FuturityDivision", back_populates="division_classes")
    class_ = relationship("Class", back_populates="futurity_division_classes")


class FuturityEntry(Base):
    """One horse enrolled in one futurity, at one fee tier.

    `entered_at` is the day the enrollment was taken and is what decides the
    late fee — never today's date. Same rule as
    `show_entry_reservations.reserved_at`: pricing off "now" would apply a late
    fee retroactively to everyone the moment the deadline passed.
    """
    __tablename__ = "futurity_entries"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    futurity_id = Column(
        UUID(as_uuid=True), ForeignKey("futurities.id", ondelete="CASCADE"), nullable=False
    )
    show_entry_id = Column(
        UUID(as_uuid=True), ForeignKey("show_entries.id", ondelete="CASCADE"), nullable=False
    )
    horse_id = Column(UUID(as_uuid=True), ForeignKey("horses.id", ondelete="SET NULL"), nullable=True)
    fee_tier_id = Column(
        UUID(as_uuid=True),
        ForeignKey("futurity_fee_tiers.id", ondelete="RESTRICT"),
        nullable=True,
    )
    is_member = Column(Boolean, nullable=False, server_default="false")
    # The membership bought with this entry, if any (migration 109). RESTRICT
    # for the same reason as `fee_tier_id`: an option somebody bought is a price
    # they were quoted, and deleting it would silently reprice their bill.
    membership_option_id = Column(
        UUID(as_uuid=True),
        ForeignKey("futurity_membership_options.id", ondelete="RESTRICT"),
        nullable=True,
    )
    # "Exhibitor if different than owner" - free text, because the person
    # showing a two-year-old is often a trainer or a youth with no account here.
    # Not `exhibitor_name`: every payload carrying this also carries the account
    # holder's name off `show_entry`, and one name for two people is how they
    # end up overwriting each other.
    shown_by_name = Column(Text, nullable=True)
    entered_at = Column(Date, nullable=False, server_default=func.current_date())
    notes = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("futurity_id", "horse_id", name="uq_futurity_entries_horse"),
    )

    futurity = relationship("Futurity", back_populates="entries")
    show_entry = relationship("ShowEntry", back_populates="futurity_entries")
    horse = relationship("Horse", lazy="selectin")
    fee_tier = relationship("FuturityFeeTier", lazy="selectin")
    membership_option = relationship("FuturityMembershipOption", lazy="selectin")


class SanctionedAssociationRequest(Base):
    """User-submitted request to add a new sanctioning body; admin reviews."""
    __tablename__ = "sanctioned_association_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    requested_name = Column(Text, nullable=False)
    requested_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="SET NULL"), nullable=True
    )
    status = Column(Text, nullable=False, server_default="pending")
    approved_association_id = Column(
        UUID(as_uuid=True),
        ForeignKey("associations.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at = Column(TIMESTAMP(timezone=True), nullable=True)
    reviewed_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    notes = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    requested_by = relationship("User", foreign_keys=[requested_by_user_id])
    reviewed_by = relationship("User", foreign_keys=[reviewed_by_user_id])
    approved_association = relationship("Association")


class ShowBreedAssociation(Base):
    """A breed association a show runs under (migration 256): as many as its office
    picks on Step 1, and none is an Open show. The number and region are the ones
    this association gave the show. `breed_associations.py` reads and writes them."""
    __tablename__ = "show_breed_associations"

    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True)
    association_id = Column(UUID(as_uuid=True), ForeignKey("associations.id"), primary_key=True)
    # The order they came to the show in.
    sort_order = Column(SmallInteger, nullable=False, server_default="0", default=0)
    show_number = Column(Text, nullable=True)
    region = Column(Text, nullable=True)
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (Index("idx_show_breed_associations_association", "association_id"),)

    association = relationship("Association", lazy="selectin")


class ShowSanctioning(Base):
    """Per-show club sanctioning enrollment + the fee the secretary collects for it.

    Points at the shared `associations` registry (club rows), so "this show is
    NSBA-sanctioned" and "this rider is an NSBA member" reference the same body.

    The fee is an amount and a unit (migration 133), the way a `show_fees` row
    is. It was per class by definition -- the column was called
    `per_class_fee_cents` -- so a club charging an all-day fee per horse, or an
    assessment per judge per horse, had to be typed in as a hand-worked flat
    amount or left off the app. Whichever unit is chosen, the charge counts only
    the classes this club approves (`ClassSanctioning`)."""
    __tablename__ = "show_sanctioning"

    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True
    )
    association_id = Column(
        UUID(as_uuid=True),
        ForeignKey("associations.id", ondelete="CASCADE"),
        primary_key=True,
    )
    fee_amount_cents = Column(Integer, nullable=False, server_default="0")
    # One of `billing.CLUB_SANCTION_UNITS`. `per_entry` is the original
    # behaviour and the default, so every show that predates migration 133
    # bills exactly what it did before.
    fee_unit = Column(Text, nullable=False, server_default="per_entry")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    show = relationship("Show", back_populates="sanctioning")
    association = relationship("Association", lazy="selectin")


class UserInvite(Base):
    """Email-invite tokens. Currently used by the Show Staff page to bring
    Scribes on board without a password set by the manager — the
    invitee sets their own password via the public /invite/{token} page."""
    __tablename__ = "user_invites"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    token = Column(Text, nullable=False, unique=True)
    email = Column(Text, nullable=False)
    first_name = Column(Text, nullable=False)
    last_name = Column(Text, nullable=False)
    role = Column(Text, nullable=False)
    show_id = Column(
        UUID(as_uuid=True), ForeignKey("shows.id", ondelete="SET NULL"), nullable=True
    )
    # Migration 169: an invite from My Organizations, into the company (a manager or
    # secretary) or onto its crew (a scribe or gate steward).
    company_id = Column(
        UUID(as_uuid=True), ForeignKey("show_companies.id", ondelete="CASCADE"), nullable=True
    )
    status = Column(Text, nullable=False, server_default="pending")
    expires_at = Column(TIMESTAMP(timezone=True), nullable=False)
    invited_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    accepted_at = Column(TIMESTAMP(timezone=True), nullable=True)
    accepted_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Migration 258: the account, made already by the show office, that opening this
    # confirms (`account_setup.py`). NULL for one that makes the account.
    confirms_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True, unique=True
    )
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    show = relationship("Show", foreign_keys=[show_id])
    company = relationship("ShowCompany", foreign_keys=[company_id])
    invited_by = relationship("User", foreign_keys=[invited_by_user_id])
    accepted_user = relationship("User", foreign_keys=[accepted_user_id])


class ShowWaiver(Base):
    """A document this show asks exhibitors to sign (migration 099).

    Entry blanks, liability releases, and venue rules are free text because the
    words come from the venue's insurer or the fair board, not from this app.
    `is_required` separates what an exhibitor cannot compete without from what
    the show wants read but does not chase.
    """

    __tablename__ = "show_waivers"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), nullable=False)
    title = Column(Text, nullable=False)
    body = Column(Text, nullable=False)
    is_required = Column(Boolean, nullable=False, server_default="true")
    # Scoped to one futurity, or NULL for show-wide (migration 109). The release
    # on a futurity entry form is asked of futurity entrants and nobody else;
    # asking everybody would leave a permanent outstanding item on the paperwork
    # of people who never entered it.
    futurity_id = Column(
        UUID(as_uuid=True), ForeignKey("futurities.id", ondelete="CASCADE"), nullable=True
    )
    sort_order = Column(Integer, nullable=False, server_default="0")
    created_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())

    show = relationship("Show", back_populates="waivers")
    futurity = relationship("Futurity", back_populates="waivers")
    signatures = relationship(
        "ShowWaiverSignature", back_populates="waiver", cascade="all, delete-orphan"
    )


class ShowWaiverSignature(Base):
    """One exhibitor's signature on one waiver (migration 099).

    Both routes land here: the exhibitor typing their name during show sign-up,
    and staff recording a paper blank at the counter with `on_paper` set. One
    table because the fact recorded is the same either way, and because a show
    that runs entirely on paper still needs its outstanding count to work.

    `signed_name` is the one value here the app does not derive. A signature is
    a claim a person makes, not a fact the database already holds.
    """

    __tablename__ = "show_waiver_signatures"

    id = Column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    waiver_id = Column(
        UUID(as_uuid=True), ForeignKey("show_waivers.id", ondelete="CASCADE"), nullable=False
    )
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), nullable=False
    )
    signed_name = Column(Text, nullable=False)
    # A release signed by a 12-year-old is not a release. Youth classes are a
    # third of a typical schedule, so this is not an edge case.
    signed_by_guardian = Column(Boolean, nullable=False, server_default="false")
    guardian_relationship = Column(Text, nullable=True)
    signed_at = Column(TIMESTAMP(timezone=True), nullable=False, server_default=func.now())
    on_paper = Column(Boolean, nullable=False, server_default="false")
    recorded_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    recorded_by_name = Column(Text, nullable=True)

    __table_args__ = (
        UniqueConstraint("waiver_id", "exhibitor_id", name="uq_show_waiver_signatures"),
    )

    waiver = relationship("ShowWaiver", back_populates="signatures")
    exhibitor = relationship("Exhibitor")


class ShowClubPoints(Base):
    """This show keeps saddle-club high point standings, and how (migration 193).

    No row: it does not. The show office sets it up -- which clubs compete
    (`clubs`), how many clubs one rider may ride for, and how a team class
    credits clubs. See `backend/club_points.py`.
    """

    __tablename__ = "show_club_points"

    show_id = Column(UUID(as_uuid=True), ForeignKey("shows.id", ondelete="CASCADE"), primary_key=True)
    clubs_per_rider = Column(SmallInteger, nullable=False, server_default="1")
    # 'each_rider' (each rider's own club earns a team's placing), 'entrant'
    # (the entering rider's club), or 'none' (team classes count for no club).
    team_rule = Column(Text, nullable=False, server_default="each_rider")
    created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("clubs_per_rider BETWEEN 1 AND 5", name="ck_show_club_points_clubs_per_rider"),
        CheckConstraint(
            "team_rule IN ('each_rider', 'entrant', 'none')", name="ck_show_club_points_team_rule"
        ),
    )

    clubs = relationship(
        "ShowClubPointClub", cascade="all, delete-orphan", lazy="selectin"
    )


class ShowClubPointClub(Base):
    """A saddle club competing for club high point at a show (migration 193)."""

    __tablename__ = "show_club_point_clubs"

    show_id = Column(
        UUID(as_uuid=True), ForeignKey("show_club_points.show_id", ondelete="CASCADE"), primary_key=True
    )
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), primary_key=True
    )


class ShowEntryClub(Base):
    """A club a rider rides for at a show (migration 193). The primary one is
    what an individual placing counts for -- never split, never counted twice."""

    __tablename__ = "show_entry_clubs"

    show_entry_id = Column(
        UUID(as_uuid=True), ForeignKey("show_entries.id", ondelete="CASCADE"), primary_key=True
    )
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), primary_key=True
    )
    is_primary = Column(Boolean, nullable=False, server_default="false")

    __table_args__ = (
        Index(
            "show_entry_clubs_one_primary",
            "show_entry_id",
            unique=True,
            postgresql_where=text("is_primary"),
        ),
    )


class EntryRiderClub(Base):
    """A rider on a team riding for one of their other declared clubs rather
    than their primary (migration 193) -- WSCA lets a rider ride for two clubs
    in team events."""

    __tablename__ = "entry_rider_clubs"

    entry_id = Column(UUID(as_uuid=True), ForeignKey("entries.id", ondelete="CASCADE"), primary_key=True)
    exhibitor_id = Column(
        UUID(as_uuid=True), ForeignKey("exhibitors.id", ondelete="CASCADE"), primary_key=True
    )
    association_id = Column(
        UUID(as_uuid=True), ForeignKey("associations.id", ondelete="CASCADE"), nullable=False
    )
