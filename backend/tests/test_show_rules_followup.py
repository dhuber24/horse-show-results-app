"""The Show Rules follow-up (migration 228): a horses-and-riders limit for the
whole show, the most classes one horse goes in, and classes that conflict --
checked at both entry doors, set per show and per organization, and copied from
the organization onto its new shows."""
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError

from horse_rider_rules import (
    BY_SHOW,
    CLASS_CONFLICT,
    CLASSES_PER_HORSE_DAY,
    CLASSES_PER_HORSE_SHOW,
    HORSES_PER_RIDER,
    RIDERS_PER_HORSE,
    ClassFacts,
    Conflict,
    EntryFacts,
    Rules,
    check_entry,
    conflict_breaches,
    conflicts_from_rows,
    group_words,
    picker_limits,
)
from models import ClassConflictRule
from routers.company_show_rules import HorsesRidersIn
from routers.company_show_rules import _missing_number as company_missing_number
from routers.horse_rider_rules import (
    ConflictIn,
    HorseRiderRulesIn,
    _missing_number,
    conflict_members,
    conflict_out,
    conflict_problem,
)
from tests.factories import adopt_rules, make_association, show_under

WALK_TROT, YOUTH, AMATEUR = uuid4(), uuid4(), uuid4()
PLEASURE, RANCH, TRAIL = uuid4(), uuid4(), uuid4()
FRI, SAT = date(2027, 6, 4), date(2027, 6, 5)
ANN, BEN = uuid4(), uuid4()
CASH, DOC = uuid4(), uuid4()


def a_class(division=YOUTH, discipline=PLEASURE, *, team=False, day=FRI, label="Class 1"):
    return ClassFacts(
        id=uuid4(),
        label=label,
        team=team,
        division_id=division,
        division_label="Youth",
        discipline_id=discipline,
        discipline_name="Western Pleasure",
        class_date=day,
    )


def an_entry(cls, rider=ANN, horse=CASH, *, rider_name="Ann", horse_name="Cash"):
    return EntryFacts(
        class_id=cls.id,
        exhibitor_id=rider,
        horse_id=horse,
        division_id=cls.division_id,
        discipline_id=cls.discipline_id,
        team=cls.team,
        rider_name=rider_name,
        horse_name=horse_name,
        class_date=cls.class_date,
    )


def rules_of(breaches):
    return [b.rule for b in breaches]


# ── 1. A limit for the whole show ─────────────────────────────────────────────


def test_horses_per_rider_for_the_whole_show_counts_every_class():
    rules = Rules(horses_per_rider=BY_SHOW, counts={HORSES_PER_RIDER: 2})
    first, second, third = a_class(YOUTH, PLEASURE), a_class(AMATEUR, TRAIL), a_class(WALK_TROT, RANCH)
    entries = [an_entry(first, horse=CASH), an_entry(second, horse=DOC)]
    breaches = check_entry(rules, third, an_entry(third, horse=uuid4()), entries, you=True)
    assert rules_of(breaches) == [HORSES_PER_RIDER]
    assert breaches[0].message == "You already show 2 horses at this show. A rider may show up to 2 horses at this show."
    assert breaches[0].overridable
    # A horse already counted is no new horse.
    assert check_entry(rules, third, an_entry(third, horse=CASH), entries, you=True) == []


def test_riders_per_horse_for_the_whole_show():
    rules = Rules(riders_per_horse=BY_SHOW, counts={RIDERS_PER_HORSE: 1})
    first, second = a_class(YOUTH, PLEASURE), a_class(AMATEUR, TRAIL)
    breaches = check_entry(rules, second, an_entry(second, rider=BEN), [an_entry(first, rider=ANN)], you=False)
    assert breaches[0].message == (
        "Cash is already shown by 1 rider at this show. A horse may be shown by up to 1 rider at this show."
    )


def test_the_whole_show_has_one_number_whatever_each_says():
    rules = Rules(
        horses_per_rider=BY_SHOW,
        counts={HORSES_PER_RIDER: 3},
        each=frozenset({HORSES_PER_RIDER}),
    )
    assert rules.limit(HORSES_PER_RIDER, YOUTH, PLEASURE) == ((None, None), 3)
    assert picker_limits(rules, a_class()) == {"horse_limit": 3, "horse_scope": "-:-"}


def test_the_whole_show_needs_its_number():
    out = {"divisions": [], "disciplines": [], "pairs": []}
    body = HorseRiderRulesIn(horses_per_rider="show")
    assert _missing_number(body, out) == "Horses per rider: enter a number for the whole show, or choose No Rules."
    assert _missing_number(HorseRiderRulesIn(horses_per_rider="show", horses_per_rider_count=3), out) is None
    # A number for each is no answer for the whole show.
    assert _missing_number(HorseRiderRulesIn(horses_per_rider="show", horses_per_rider_each=True), out)
    org = HorsesRidersIn(riders_per_horse="show", riders_per_horse_each=True)
    assert company_missing_number(org, [], []) == "Riders per horse: enter a number, or choose No Rules."


# ── 3. Classes per horse ──────────────────────────────────────────────────────


def test_classes_per_horse_a_day():
    rules = Rules(classes_per_horse_day=2)
    fri1, fri2, fri3, sat = a_class(day=FRI), a_class(day=FRI), a_class(day=FRI), a_class(day=SAT)
    entries = [an_entry(fri1), an_entry(fri2, rider=BEN)]  # whoever rides it
    breaches = check_entry(rules, fri3, an_entry(fri3, rider=uuid4()), entries, you=True)
    assert rules_of(breaches) == [CLASSES_PER_HORSE_DAY]
    assert breaches[0].message == (
        "Cash is already entered in 2 classes on Friday, June 4. At this show a horse may go in up to 2 classes a day."
    )
    assert check_entry(rules, sat, an_entry(sat), entries, you=True) == []


def test_classes_per_horse_for_the_show_counts_every_go():
    rules = Rules(classes_per_horse_show=2, horse_more_than_once=True)
    shared, other = a_class(), a_class(day=SAT)
    # Two riders share the horse in one class: it goes twice.
    entries = [an_entry(shared, rider=ANN), an_entry(shared, rider=BEN)]
    breaches = check_entry(rules, other, an_entry(other, rider=ANN), entries, you=True)
    assert rules_of(breaches) == [CLASSES_PER_HORSE_SHOW]
    assert breaches[0].message == (
        "Cash is already entered in 2 classes at this show. A horse may go in up to 2 classes at this show."
    )


def test_one_class_reads_singular_and_team_classes_are_not_counted():
    rules = Rules(classes_per_horse_show=1)
    team, solo, next_one = a_class(team=True), a_class(), a_class()
    entries = [an_entry(team), an_entry(solo)]
    breaches = check_entry(rules, next_one, an_entry(next_one), entries, you=True)
    assert "already entered in 1 class at this show" in breaches[0].message
    assert "up to 1 class at this show" in breaches[0].message
    # The team entry did not count: one solo entry is the one class.
    assert check_entry(rules, next_one, an_entry(next_one), [an_entry(team)], you=True) == []


def test_no_horse_no_workload():
    rules = Rules(classes_per_horse_show=1)
    cls, other = a_class(), a_class()
    new = EntryFacts(class_id=cls.id, exhibitor_id=ANN, horse_id=None, class_date=FRI)
    assert check_entry(rules, cls, new, [an_entry(other)], you=True) == []


# ── 2. Classes that conflict ──────────────────────────────────────────────────


def walk_trot_rule(applies_to="rider", **over):
    values = dict(
        applies_to=applies_to,
        a_divisions=frozenset({WALK_TROT}),
        b_divisions=frozenset({YOUTH, AMATEUR}),
        a_words="a Walk-Trot class",
        b_words="an Amateur or Youth class",
    )
    values.update(over)
    return Conflict(**values)


def test_a_rider_conflict_works_both_ways():
    rules = Rules(conflicts=(walk_trot_rule(),))
    walk, youth = a_class(WALK_TROT), a_class(YOUTH)
    breaches = check_entry(rules, youth, an_entry(youth), [an_entry(walk)], you=True)
    assert rules_of(breaches) == [CLASS_CONFLICT]
    assert breaches[0].message == (
        "You are already entered in a Walk-Trot class. At this show the same rider cannot enter both a "
        "Walk-Trot class and an Amateur or Youth class."
    )
    assert breaches[0].overridable
    back = check_entry(rules, walk, an_entry(walk), [an_entry(youth)], you=False)
    assert back[0].message.startswith("Ann is already entered in an Amateur or Youth class.")
    # Another rider is no conflict.
    assert check_entry(rules, youth, an_entry(youth, rider=BEN), [an_entry(walk)], you=True) == []
    # A class in neither group is none of its business.
    other = a_class(division=uuid4(), discipline=uuid4())
    assert check_entry(rules, other, an_entry(other), [an_entry(walk)], you=True) == []


def test_a_horse_conflict_follows_the_horse_whoever_rides():
    rules = Rules(
        conflicts=(
            Conflict(
                applies_to="horse",
                a_disciplines=frozenset({RANCH}),
                b_disciplines=frozenset({PLEASURE}),
                a_words="a Ranch Riding class",
                b_words="a Western Pleasure class",
            ),
        )
    )
    ranch, pleasure = a_class(discipline=RANCH), a_class(discipline=PLEASURE)
    breaches = check_entry(rules, pleasure, an_entry(pleasure, rider=BEN), [an_entry(ranch, rider=ANN)], you=True)
    assert breaches[0].message == (
        "Cash is already entered in a Ranch Riding class. At this show the same horse cannot be shown in both "
        "a Ranch Riding class and a Western Pleasure class, whoever rides it."
    )
    assert check_entry(rules, pleasure, an_entry(pleasure, horse=DOC), [an_entry(ranch)], you=True) == []


def test_a_pair_conflict_needs_the_same_rider_on_the_same_horse():
    rules = Rules(conflicts=(walk_trot_rule("pair"),))
    walk, youth = a_class(WALK_TROT), a_class(YOUTH)
    entries = [an_entry(walk)]
    breaches = check_entry(rules, youth, an_entry(youth), entries, you=True)
    assert breaches[0].message == (
        "You already show Cash in a Walk-Trot class. At this show the same rider cannot show the same horse in "
        "both a Walk-Trot class and an Amateur or Youth class."
    )
    assert check_entry(rules, youth, an_entry(youth, horse=DOC), entries, you=True) == []
    assert check_entry(rules, youth, an_entry(youth, rider=BEN), entries, you=True) == []


def test_every_other_class():
    rules = Rules(conflicts=(walk_trot_rule(b_divisions=frozenset(), b_every_other=True, b_words=""),))
    walk, trail = a_class(WALK_TROT), a_class(AMATEUR, TRAIL)
    breaches = check_entry(rules, trail, an_entry(trail), [an_entry(walk)], you=True)
    assert breaches[0].message == (
        "You are already entered in a Walk-Trot class. At this show the same rider cannot enter both a "
        "Walk-Trot class and any other class."
    )
    back = check_entry(rules, walk, an_entry(walk), [an_entry(trail)], you=True)
    assert back[0].message.startswith("You are already entered in a class other than a Walk-Trot class.")
    # Two walk-trot classes are no conflict.
    walk2 = a_class(WALK_TROT, RANCH)
    assert check_entry(rules, walk2, an_entry(walk2), [an_entry(walk)], you=True) == []


def test_a_class_in_the_same_class_team_classes_and_empty_groups_do_not_conflict():
    rules = Rules(conflicts=(walk_trot_rule(),))
    walk, youth_team = a_class(WALK_TROT), a_class(YOUTH, team=True)
    assert check_entry(rules, youth_team, an_entry(youth_team), [an_entry(walk)], you=True) == []
    team_walk = a_class(WALK_TROT, team=True)
    youth = a_class(YOUTH)
    assert check_entry(rules, youth, an_entry(youth), [an_entry(team_walk)], you=True) == []
    emptied = Rules(conflicts=(walk_trot_rule(b_divisions=frozenset()),))
    assert check_entry(emptied, youth, an_entry(youth), [an_entry(walk)], you=True) == []


def test_without_a_horse_only_the_riders_conflicts_are_read():
    """What the online class list greys out before a horse is picked."""
    rules = Rules(conflicts=(walk_trot_rule("horse"), walk_trot_rule("rider")))
    walk, youth = a_class(WALK_TROT), a_class(YOUTH)
    new = EntryFacts(class_id=youth.id, exhibitor_id=ANN, horse_id=None)
    breaches = conflict_breaches(rules, youth, new, [an_entry(walk)], you=True)
    assert len(breaches) == 1 and breaches[0].message.startswith("You are already entered")


def test_group_words():
    assert group_words(["W/T"], []) == "a W/T class"
    assert group_words(["Youth", "Amateur", "Open"], []) == "a Youth, Amateur or Open class"
    assert group_words([], ["Trail"]) == "a Trail class"
    assert group_words(["Green"], ["Trail", "Ranch Riding"]) == "a Green, Trail or Ranch Riding class"
    assert group_words([], []) == ""
    # "an" by the first sound, as near as the letters tell.
    assert group_words(["Amateur"], []) == "an Amateur class"
    assert group_words([], ["English Pleasure"]) == "an English Pleasure class"
    assert group_words([], ["Utility Driving"]) == "a Utility Driving class"
    assert group_words(["18 & Over"], []) == "an 18 & Over class"
    assert group_words(["13 & Under"], []) == "a 13 & Under class"
    assert group_words(["8 & Under"], []) == "an 8 & Under class"


def test_conflicts_from_rows():
    row = SimpleNamespace(
        applies_to="horse",
        b_every_other=False,
        sort_order=0,
        members=[
            SimpleNamespace(side="a", division_id=WALK_TROT, discipline_id=None),
            SimpleNamespace(side="b", division_id=None, discipline_id=PLEASURE),
            SimpleNamespace(side="b", division_id=YOUTH, discipline_id=None),
        ],
    )
    [conflict] = conflicts_from_rows([row], {WALK_TROT: "Walk-Trot", YOUTH: "Youth"}, {PLEASURE: "Western Pleasure"})
    assert conflict.applies_to == "horse"
    assert conflict.a_divisions == {WALK_TROT}
    assert conflict.b_divisions == {YOUTH} and conflict.b_disciplines == {PLEASURE}
    assert conflict.a_words == "a Walk-Trot class"
    assert conflict.b_words == "a Youth or Western Pleasure class"
    assert conflict.in_b(None, PLEASURE) and not conflict.in_b(WALK_TROT, None)


# ── Saving conflicts ──────────────────────────────────────────────────────────


def test_conflict_problems():
    known_divisions, known_events = {WALK_TROT, YOUTH}, {PLEASURE}
    ok = ConflictIn(a_division_ids=[WALK_TROT], b_division_ids=[YOUTH])
    assert conflict_problem([ok], known_divisions, known_events, "this show") is None
    every = ConflictIn(a_division_ids=[WALK_TROT], b_every_other=True, b_division_ids=[WALK_TROT])
    assert conflict_problem([every], known_divisions, known_events, "this show") is None
    code, message = conflict_problem([ok, ConflictIn(b_division_ids=[YOUTH])], known_divisions, known_events, "x")
    assert code == "CONFLICT_GROUP_EMPTY" and message.startswith("Classes that conflict, rule 2:")
    assert conflict_problem([ConflictIn(a_division_ids=[WALK_TROT])], known_divisions, known_events, "x")[0] == (
        "CONFLICT_GROUP_EMPTY"
    )
    both = ConflictIn(a_division_ids=[WALK_TROT], b_division_ids=[WALK_TROT])
    assert conflict_problem([both], known_divisions, known_events, "x")[0] == "CONFLICT_GROUP_OVERLAP"
    stranger = ConflictIn(a_division_ids=[WALK_TROT], b_discipline_ids=[uuid4()])
    assert conflict_problem([stranger], known_divisions, known_events, "this show") == (
        "UNKNOWN_SCOPE",
        "One of those divisions or events is not on this show.",
    )
    with pytest.raises(ValidationError):
        ConflictIn(applies_to="trainer")


def test_conflict_members_and_out():
    c = ConflictIn(
        applies_to="pair",
        a_division_ids=[WALK_TROT, WALK_TROT],
        a_discipline_ids=[TRAIL],
        b_every_other=True,
        b_division_ids=[YOUTH],  # ignored: every other class
    )
    assert conflict_members(c) == [("a", WALK_TROT, None), ("a", None, TRAIL)]
    row = SimpleNamespace(
        applies_to="pair",
        b_every_other=True,
        members=[SimpleNamespace(side=s, division_id=d, discipline_id=e) for s, d, e in conflict_members(c)],
    )
    assert conflict_out(row) == {
        "applies_to": "pair",
        "a_division_ids": [str(WALK_TROT)],
        "a_discipline_ids": [str(TRAIL)],
        "b_every_other": True,
        "b_division_ids": [],
        "b_discipline_ids": [],
    }


def test_the_workload_numbers_are_bounded():
    with pytest.raises(ValidationError):
        HorseRiderRulesIn(classes_per_horse_day=0)
    with pytest.raises(ValidationError):
        HorsesRidersIn(classes_per_horse_show=100)


# ── Copied from the organization ──────────────────────────────────────────────


def named(name, association=None):
    return SimpleNamespace(id=uuid4(), name=name, association_id=association.id if association else None)


def org_conflict(members, *, every_other=False, applies_to="rider"):
    return SimpleNamespace(
        applies_to=applies_to,
        b_every_other=every_other,
        members=[
            SimpleNamespace(side=side, company_division_id=division, company_discipline_id=discipline)
            for side, division, discipline in members
        ],
    )


def copy(show=None, **over):
    return [row for row in adopt_rules(show, **{"rules_too": True, **over}) if isinstance(row, ClassConflictRule)]


def test_conflicts_are_copied_through_the_names():
    org_walk, org_youth, org_open = named("Walk-Trot"), named("Youth"), named("Open")
    org_ranch = named("Ranch Riding")
    walk, youth = named("walk-trot"), named("Youth")
    ranch = named("Ranch Riding")
    rule = org_conflict([
        ("a", org_walk.id, None),
        ("b", org_youth.id, None),
        ("b", org_open.id, None),  # this show has no Open: dropped
        ("b", None, org_ranch.id),
    ])
    [made] = copy(
        company_divisions=[org_walk, org_youth, org_open],
        company_disciplines=[org_ranch],
        company_conflicts=[rule],
        show_divisions=[walk, youth],
        show_disciplines=[ranch],
    )
    assert made.applies_to == "rider" and made.b_every_other is False
    assert {(m.side, m.division_id, m.discipline_id) for m in made.members} == {
        ("a", walk.id, None),
        ("b", youth.id, None),
        ("b", None, ranch.id),
    }


def test_a_conflict_left_with_an_empty_group_is_not_copied():
    org_walk, org_youth = named("Walk-Trot"), named("Youth")
    rule = org_conflict([("a", org_walk.id, None), ("b", org_youth.id, None)])
    assert copy(
        company_divisions=[org_walk, org_youth],
        company_conflicts=[rule],
        show_divisions=[named("Walk-Trot")],
    ) == []
    every_other = org_conflict([("a", org_walk.id, None)], every_other=True)
    [made] = copy(
        company_divisions=[org_walk],
        company_conflicts=[every_other],
        show_divisions=[named("Walk-Trot")],
    )
    assert made.b_every_other is True and [m.side for m in made.members] == ["a"]


def test_a_conflict_names_the_divisions_of_the_associations_the_show_runs_under():
    """APHA's Amateur and AQHA's are two divisions, and an AQHA show has AQHA's."""
    apha, aqha = make_association("APHA"), make_association("AQHA")
    walk, paint, quarter = named("Walk-Trot"), named("Amateur", apha), named("Amateur", aqha)
    for_both = org_conflict([("a", walk.id, None), ("b", paint.id, None), ("b", quarter.id, None)])
    for_apha = org_conflict([("a", walk.id, None), ("b", paint.id, None)])
    walk_trot, amateur = named("Walk-Trot"), named("Amateur", aqha)
    [made] = copy(
        show_under(aqha),
        company_divisions=[walk, paint, quarter],
        company_conflicts=[for_both, for_apha],
        show_divisions=[walk_trot, amateur],
    )
    assert [(m.side, m.division_id) for m in made.members] == [("a", walk_trot.id), ("b", amateur.id)]


def test_conflicts_are_copied_only_onto_a_show_with_no_rules_of_its_own():
    org_walk, org_youth = named("Walk-Trot"), named("Youth")
    rule = org_conflict([("a", org_walk.id, None), ("b", org_youth.id, None)])
    kwargs = dict(
        company_divisions=[org_walk, org_youth],
        company_conflicts=[rule],
        show_divisions=[named("Walk-Trot"), named("Youth")],
    )
    assert len(copy(**kwargs)) == 1
    assert copy(show_has_rules=True, **kwargs) == []
    assert copy(rules_too=False, **kwargs) == []
