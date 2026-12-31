"""Stub objects for the pure-logic tests.

`billing.py` and the health block in `routers/horse_documents.py` are duck-typed
— they read attributes off whatever they are handed and never touch the ORM or
the database. So the tests build plain namespaces rather than model instances,
which keeps them free of a session, a connection, and the migration state.

Every factory defaults the attributes its subject reads, so a test names only
the ones it is actually about. A test that has to spell out six irrelevant
fields to say one thing about office charges stops being readable.
"""
from __future__ import annotations

from datetime import date
from types import SimpleNamespace
from typing import Optional
from uuid import uuid4


def make_show(**overrides) -> SimpleNamespace:
    """A show, defaulted to the plainest case: no club sanctioning, no office
    charge, Coggins required and nothing else."""
    defaults = dict(
        id=uuid4(),
        # Money
        sanctioning=[],
        # `build_bill` reads the show's own fee catalog and its judge panel off
        # the Show row, the same way it reads `sanctioning`. Defaulted to empty
        # so a test about class fees says nothing about either — and present at
        # all so a test that forgets them fails the way the app does rather
        # than passing on a stub the ORM would never hand over. The office
        # charge is one of these `fees` rows since migration 132.
        fees=[],
        judges=[],
        # Dates
        start_date=date(2026, 6, 1),
        end_date=date(2026, 6, 3),
        # The day entries close (migration 123). None is the ordinary case --
        # most shows have never set one.
        entry_deadline=None,
        # Made at an organization not on Pro (migration 260), so never locked for want of it.
        made_on_pro=False,
        # The association's show number and region (migration 225), and the
        # Judging & Results rules -- all off, as a show that never said.
        show_number=None,
        region=None,
        places_required=None,
        ties_must_be_broken=False,
        # Health paperwork policy (migration 097)
        requires_coggins=True,
        requires_health_certificate=False,
        health_certificate_valid_days=30,
        requires_vaccination=False,
        vaccination_valid_days=365,
        vaccination_notes=None,
        # Whether the originals are produced at the counter (migration 138).
        # True is what every show did before the column existed.
        requires_physical_document_check=True,
        # Which card and papers sign-offs the desk does (migration 160). All
        # three on is what every show did before the columns existed.
        requires_membership_card_check=True,
        requires_horse_age_check=True,
        requires_registration_papers_check=True,
        # And whether it checks class eligibility (migration 252): off, since no
        # show did before the column.
        requires_class_eligibility_check=False,
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_association(code: str, kind: str = "breed", **overrides) -> SimpleNamespace:
    """A row of the association registry: a breed association, or a club."""
    return SimpleNamespace(**{
        "id": uuid4(), "code": code, "name": f"{code} Association", "association_type": kind, "is_active": True,
        **overrides,
    })


def show_under(*associations, clubs=(), **overrides) -> SimpleNamespace:
    """A show under these breed associations, in this order (none is an Open show),
    sanctioned by these clubs: as an ordinary read of its row has it."""
    first = associations[0] if associations else None
    return make_show(**{
        "breed_association": first,
        "breed_association_id": first.id if first else None,
        "breed_associations": [
            SimpleNamespace(association_id=a.id, association=a, sort_order=n, show_number=None, region=None)
            for n, a in enumerate(associations)
        ],
        "sanctioning": [
            SimpleNamespace(association_id=club.id, association=club, fee_amount_cents=0, fee_unit="per_entry")
            for club in clubs
        ],
        **overrides,
    })


def adopt_rules(
    show=None, company_divisions=(), company_disciplines=(), show_divisions=(), show_disciplines=(), **over
) -> list:
    """An organization's rules reaching this show's divisions and events, an Open show
    unless it says: `company_show_rules.apply_company_rules`, with whose each row is
    worked out as `adopt_company_rules` does."""
    from company_list_sources import on_the_show, whose_on_show
    from company_show_rules import apply_company_rules

    show = show or show_under()
    whose = whose_on_show(show, company_divisions, company_disciplines)
    return apply_company_rules(**{
        "show_id": show.id,
        "company_divisions": company_divisions,
        "division_map": on_the_show(show, company_divisions, show_divisions, whose),
        "discipline_map": on_the_show(show, company_disciplines, show_disciplines, whose),
        "company_rules": None,
        "company_limits": [],
        "show_has_rules": False,
        "existing_limits": [],
        "new_division_ids": (),
        "new_discipline_ids": (),
        "rules_too": False,
        **over,
    })


def make_sanctioning(
    code: Optional[str],
    fee_amount_cents: int = 300,
    association_id=None,
    fee_unit: str = "per_entry",
) -> SimpleNamespace:
    """One `show_sanctioning` row. `code=None` builds the row with no
    association attached, which is the shape a half-finished registry edit
    leaves behind.

    `association_id` is what `class_sanctioning` joins on, so a test that wants
    a club to actually charge has to hand the same id to `make_class_sanction`.
    Defaulted to a fresh uuid rather than to the code, so two rows for the same
    club in one test are still distinguishable.

    `fee_unit` defaults to `per_entry` (migration 133) because that is what
    every club charged before the unit existed, and what a test saying nothing
    about units should get."""
    association_id = association_id or uuid4()
    association = None if code is None else SimpleNamespace(id=association_id, code=code, name=code)
    return SimpleNamespace(
        association=association,
        association_id=association_id,
        fee_amount_cents=fee_amount_cents,
        fee_unit=fee_unit,
    )


def make_class_sanction(sanctioning) -> SimpleNamespace:
    """A `class_sanctioning` row pointing at the club `sanctioning` describes.

    Takes the show_sanctioning row rather than a bare id because the two only
    mean anything together — a designation for a club the show does not carry
    is priced at zero, which is a case worth being able to build deliberately.
    """
    return SimpleNamespace(
        association_id=sanctioning.association_id,
        association=sanctioning.association,
    )


def make_fee(**overrides) -> SimpleNamespace:
    """A `show_fees` row. No early rate unless a test asks for one."""
    defaults = dict(
        id=uuid4(),
        code="STALL",
        label="Stall",
        unit="per_stall",
        amount_cents=5000,
        early_amount_cents=None,
        early_deadline=None,
        early_deadline_time=None,
        min_quantity=0,
        # No class scope unless a test asks for one (migration 137).
        # Defaulted to empty rather than omitted so a fee built here
        # behaves like one the ORM loaded -- `scoped_classes` is
        # `lazy="selectin"` and is never absent. Empty means the whole
        # schedule, which is what almost every fee at every show wants.
        scoped_classes=[],
        # Nor one association's classes (migration 261).
        association_id=None,
        association_code=None,
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_judges(count: int) -> list:
    """A judge panel, as `build_bill` sees it: only the size matters.

    These are `show_judges` assignment rows, not registry judges — nothing in
    billing reads a name off them.
    """
    return [SimpleNamespace(id=uuid4()) for _ in range(count)]


def make_show_judge(first="Dale", last="Rogers", codes=("APHA",)) -> SimpleNamespace:
    """One `show_judges` assignment carrying the registry judge behind it.

    Separate from `make_judges` on purpose: billing counts the panel and reads
    nothing off it, while APHA SC-090.B reads the judge's name and what they are
    carded with. A panel built for one is the wrong shape for the other, and a
    single factory serving both would quietly give every billing test a name.
    """
    return SimpleNamespace(
        id=uuid4(),
        judge=SimpleNamespace(
            id=uuid4(),
            first_name=first,
            last_name=last,
            associations=[SimpleNamespace(code=code) for code in codes],
        ),
    )


def make_class(**overrides) -> SimpleNamespace:
    defaults = dict(
        id=uuid4(),
        class_number=1,
        class_name="Western Pleasure",
        class_date=date(2026, 6, 1),
        entry_fee_cents=2500,
        # The classifier-assigned riding style and the bracket, as the ORM hands
        # them over. Both default to None because most tests say nothing about
        # either -- and APHA SC-095.A reads them together, since "Open halter, 2
        # and under" lives half in the class name and half in the bracket.
        discipline=None,
        division=None,
        # No club sanctions this class unless a test says so. Defaulted to empty
        # rather than omitted so a class built here behaves like one the ORM
        # loaded — `sanctioning` is `lazy="selectin"` and is never absent.
        sanctioning=[],
        # Nor is it an association's class, with a code on its list: it is an open one.
        associations=[],
        division_association_id=None,
        # Not free unless a test says so (migration 166), as every class is
        # until the office ticks it.
        is_free=False,
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_horse(name="Dusty", **overrides) -> SimpleNamespace:
    """A horse, as the code under test reads it: a namespace is the whole
    fixture. Defaults describe a horse with nothing unusual about it."""
    defaults = dict(
        id=uuid4(),
        name=name,
        # None is the ordinary case: plenty of horses have no foaling date on file.
        foaling_date=None,
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_exhibitor(name="Pat Rider", **overrides) -> SimpleNamespace:
    """An exhibitor, as the association rules engines see them.

    `date_of_birth` is None by default because most records carry none, and APHA
    YP-075 declines to check an age nobody recorded rather than guessing at one.
    """
    defaults = dict(
        id=uuid4(),
        full_name=name,
        date_of_birth=None,
        registrations=[],
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_entry(cls=..., horse_name="Dusty", horse_id=..., **overrides) -> SimpleNamespace:
    """A class entry.

    `cls` and `horse_id` sentinel-default rather than defaulting to None, so a
    test can pass None explicitly to build the orphaned-class and no-horse
    cases — which are exactly the ones `build_bill` has a branch for.

    `status` defaults to ENTERED because that is what the association rules key
    on: an entry the rules engine considers withdrawn is skipped entirely, and a
    fixture that silently defaulted to withdrawn would make every rule test pass
    for the wrong reason.
    """
    if horse_id is ...:
        horse_id = uuid4()
    if cls is ...:
        cls = make_class()
    exhibitor = overrides.get("exhibitor") or make_exhibitor()
    defaults = dict(
        id=uuid4(),
        class_=cls,
        # Carried alongside `class_` because futurity billing matches entries to
        # a futurity's classes by id without loading the class itself.
        class_id=cls.id if cls is not None else None,
        horse=make_horse(name=horse_name) if horse_name is not None else None,
        horse_id=horse_id,
        # Both doors wire `entry.exhibitor` in memory, so code under test can
        # read it without a lazy load and the fixture has to carry it too. `exhibitor_id` is taken from the object rather than
        # invented, so a test that reads either gets the same person.
        exhibitor=exhibitor,
        exhibitor_id=exhibitor.id,
        back_number=None,
        status="ENTERED",
        relationship_to_owner=None,
        # Declarations made about this entry (migration 118). Empty by default,
        # and present at all so a rule reading it behaves like it does against a
        # real Entry, whose relationship is `lazy="selectin"` and never absent.
        attestations=[],
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_reservation(fee=None, quantity=1, reserved_at=None) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(),
        show_fee=make_fee() if fee is None else fee,
        quantity=quantity,
        reserved_at=reserved_at or date(2026, 4, 1),
    )


def make_payment(amount_cents: int) -> SimpleNamespace:
    """A recorded payment. Negative is a refund — see migration 096."""
    return SimpleNamespace(id=uuid4(), amount_cents=amount_cents)


def make_side_pot(entry_fee_cents=2000, payback_percent=80) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(), entry_fee_cents=entry_fee_cents, payback_percent=payback_percent
    )


def make_payout(payout_cents: int) -> SimpleNamespace:
    return SimpleNamespace(payout_cents=payout_cents)


def make_fee_tier(name="Category #3", amount_cents=15000) -> SimpleNamespace:
    return SimpleNamespace(id=uuid4(), name=name, amount_cents=amount_cents)


def make_membership_option(name="Single Membership", amount_cents=3000) -> SimpleNamespace:
    """A club membership the futurity sells at entry (migration 109)."""
    return SimpleNamespace(id=uuid4(), name=name, amount_cents=amount_cents)


def make_futurity_entry(
    tier=..., horse_id=..., is_member=False, entered_at=None, membership=None, **overrides
) -> SimpleNamespace:
    """One horse enrolled in a futurity.

    `tier` sentinel-defaults so a test can pass None to build the
    no-tier-chosen case, which `futurity_charge_cents` treats as a zero rate.
    `membership` defaults to None — most entrants already hold a card or do not
    want one, and a stub without the attribute at all is the pre-109 shape
    `billing.membership_fee_cents` is deliberately tolerant of.
    """
    if tier is ...:
        tier = make_fee_tier()
    if horse_id is ...:
        horse_id = uuid4()
    defaults = dict(
        id=uuid4(),
        show_entry_id=uuid4(),
        horse_id=horse_id,
        horse=SimpleNamespace(name="Dusty"),
        fee_tier=tier,
        membership_option=membership,
        is_member=is_member,
        entered_at=entered_at or date(2026, 5, 1),
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_futurity(classes=(), entries=(), **overrides) -> SimpleNamespace:
    """A futurity, defaulted to no deadline and no office fee.

    `classes` is a list of class stubs; they are wrapped into the
    `futurity_classes` association shape `billing.futurity_lines` reads.
    """
    defaults = dict(
        id=uuid4(),
        name="North Star Futurity",
        entry_deadline=None,
        late_fee_cents=0,
        office_fee_member_cents=0,
        office_fee_nonmember_cents=0,
        futurity_classes=[SimpleNamespace(class_id=c.id) for c in classes],
        entries=list(entries),
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def make_fee_scope(class_ids) -> list:
    """`show_fee_classes` rows for `make_fee(scoped_classes=...)`.

    Only the `class_id` is ever read — `billing.scoped_class_ids` turns these
    into a set and nothing downstream looks at the row itself.
    """
    return [SimpleNamespace(id=uuid4(), class_id=cid) for cid in class_ids]
