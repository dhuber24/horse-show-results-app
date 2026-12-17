"""The show's Horses & Riders rules (migration 210): horses per rider and
riders per horse, each none or a number by division, by event, or by both."""
from dataclasses import replace
from types import SimpleNamespace
from uuid import uuid4

from horse_rider_rules import (
    BY_BOTH,
    BY_DISCIPLINE,
    BY_DIVISION,
    HORSES_PER_RIDER,
    NO_RULES,
    RIDERS_PER_HORSE,
    ClassFacts,
    EntryFacts,
    Rules,
    check_entry,
    picker_limits,
    refusal,
    rides_several_horses,
    rules_summary,
    show_rules,
)

JR, SR = uuid4(), uuid4()
BARRELS, POLES = uuid4(), uuid4()
LABELS = {JR: "Jr. (11-13)", SR: "Sr. (18-34)"}
EVENTS = {BARRELS: "Barrel Racing", POLES: "Pole Bending"}


def a_class(division=JR, discipline=BARRELS, *, team=False, label=None):
    return ClassFacts(
        id=uuid4(),
        label=label or f"Class 1 ({LABELS.get(division, '?')} {EVENTS.get(discipline, '?')})",
        team=team,
        division_id=division,
        division_label=LABELS.get(division),
        discipline_id=discipline,
        discipline_name=EVENTS.get(discipline),
    )


def an_entry(cls, rider=None, horse=None, *, rider_name="Ann", horse_name="Cash"):
    return EntryFacts(
        class_id=cls.id,
        exhibitor_id=rider or uuid4(),
        horse_id=horse or uuid4(),
        division_id=cls.division_id,
        discipline_id=cls.discipline_id,
        team=cls.team,
        rider_name=rider_name,
        horse_name=horse_name,
    )


def rules_of(breaches):
    return [b.rule for b in breaches]


def each_rules(**fields):
    """Rules with a different number for each division or event (migration
    214), which is how most of these tests set their numbers."""
    return Rules(each=frozenset({HORSES_PER_RIDER, RIDERS_PER_HORSE}), **fields)


# ── Which classes take several horses from one rider ─────────────────────────


def make_class(**fields):
    base = dict(id=uuid4(), class_name="Barrels", score_type="time", team_size=None)
    base.update(fields)
    return SimpleNamespace(**base)


def test_several_horses_in_individually_worked_classes_only():
    assert rides_several_horses(make_class(score_type="time"))
    assert rides_several_horses(make_class(score_type="pattern", class_name="Reining"))
    assert not rides_several_horses(make_class(score_type="placement", class_name="Western Pleasure"))
    assert not rides_several_horses(make_class(score_type="time", class_name="Rescue Race", team_size=2))
    # Longe Line keeps the old rule: several horses only when scored as a pattern.
    assert not rides_several_horses(make_class(score_type="time", class_name="Longe Line"))
    assert rides_several_horses(make_class(score_type="pattern", class_name="Longe Line"))


# ── Where a number applies ────────────────────────────────────────────────────


def test_limit_follows_the_answer():
    limits = {
        (HORSES_PER_RIDER, JR, None): 2,
        (HORSES_PER_RIDER, None, BARRELS): 3,
        (HORSES_PER_RIDER, JR, BARRELS): 1,
    }
    assert each_rules(horses_per_rider=BY_DIVISION, limits=limits).limit(HORSES_PER_RIDER, JR, BARRELS) == ((JR, None), 2)
    assert each_rules(horses_per_rider=BY_DISCIPLINE, limits=limits).limit(HORSES_PER_RIDER, JR, BARRELS) == ((None, BARRELS), 3)
    assert each_rules(horses_per_rider=BY_BOTH, limits=limits).limit(HORSES_PER_RIDER, JR, BARRELS) == ((JR, BARRELS), 1)
    # A division or event with no number has no limit; nor does "none".
    assert each_rules(horses_per_rider=BY_DIVISION, limits=limits).limit(HORSES_PER_RIDER, SR, BARRELS) is None
    assert each_rules(limits=limits).limit(HORSES_PER_RIDER, JR, BARRELS) is None
    # A class in no division or event ("Unassigned") is counted by neither.
    assert each_rules(horses_per_rider=BY_DIVISION, limits=limits).limit(HORSES_PER_RIDER, None, BARRELS) is None
    assert each_rules(horses_per_rider=BY_BOTH, limits=limits).limit(HORSES_PER_RIDER, JR, None) is None


def test_one_number_applies_to_every_division_or_event():
    limits = {(HORSES_PER_RIDER, JR, None): 5}
    one = Rules(horses_per_rider=BY_DIVISION, counts={HORSES_PER_RIDER: 2}, limits=limits)
    # The one number, wherever the class runs -- the numbers set one by one
    # are kept but not read.
    assert one.limit(HORSES_PER_RIDER, JR, BARRELS) == ((JR, None), 2)
    assert one.limit(HORSES_PER_RIDER, SR, POLES) == ((SR, None), 2)
    assert Rules(horses_per_rider=BY_DISCIPLINE, counts={HORSES_PER_RIDER: 3}).limit(
        HORSES_PER_RIDER, SR, POLES
    ) == ((None, POLES), 3)
    assert Rules(horses_per_rider=BY_BOTH, counts={HORSES_PER_RIDER: 1}).limit(HORSES_PER_RIDER, JR, POLES) == (
        (JR, POLES),
        1,
    )
    # A blank one number is no limit; and no division is no place to count.
    assert Rules(horses_per_rider=BY_DIVISION).limit(HORSES_PER_RIDER, JR, BARRELS) is None
    assert one.limit(HORSES_PER_RIDER, None, BARRELS) is None
    # Riders per horse keeps its own.
    assert one.limit(RIDERS_PER_HORSE, JR, BARRELS) is None
    # A number for each reads the rows instead.
    each = Rules(horses_per_rider=BY_DIVISION, counts={HORSES_PER_RIDER: 2}, each=frozenset({HORSES_PER_RIDER}), limits=limits)
    assert each.limit(HORSES_PER_RIDER, JR, BARRELS) == ((JR, None), 5)
    assert each.limit(HORSES_PER_RIDER, SR, BARRELS) is None


def test_one_number_refuses_in_every_division():
    rules = Rules(horses_per_rider=BY_DIVISION, counts={HORSES_PER_RIDER: 1})
    rider = uuid4()
    sr = a_class(SR, POLES)
    breaches = check_entry(rules, sr, an_entry(sr, rider), [an_entry(a_class(SR, BARRELS), rider)], you=True)
    assert rules_of(breaches) == [HORSES_PER_RIDER]
    assert "up to 1 horse in the Sr. (18-34) division" in breaches[0].message


# ── A horse once per class, whatever the rules ────────────────────────────────


def test_a_horse_is_shown_once_in_each_class():
    cls = a_class()
    rider, horse = uuid4(), uuid4()
    same = check_entry(NO_RULES, cls, an_entry(cls, rider, horse), [an_entry(cls, rider, horse)], you=True)
    assert rules_of(same) == ["pair_in_class"] and not same[0].overridable
    assert same[0].message == "You already show Cash in Class 1 (Jr. (11-13) Barrel Racing)."
    other = check_entry(NO_RULES, cls, an_entry(cls, horse=horse), [an_entry(cls, horse=horse)], you=False)
    assert rules_of(other) == ["horse_once"] and not other[0].overridable
    assert check_entry(NO_RULES, cls, an_entry(cls), [an_entry(cls) for _ in range(5)], you=True) == []


def test_a_horse_more_than_once_where_the_show_allows_it():
    fun = ClassFacts(id=uuid4(), label="Class 90 (Egg & Spoon)", horse_more_than_once=True)
    plain = ClassFacts(id=uuid4(), label="Class 91 (Walk Trot)")
    allowed = Rules(horse_more_than_once=True)
    horse, ann, bob = uuid4(), uuid4(), uuid4()

    # Another rider on the same horse: allowed only in a ticked class, and
    # only while the show's box is on.
    assert allowed.allows_horse_again(fun) and not allowed.allows_horse_again(plain)
    assert not NO_RULES.allows_horse_again(fun)
    assert check_entry(allowed, fun, an_entry(fun, bob, horse), [an_entry(fun, ann, horse)], you=True) == []
    assert rules_of(check_entry(allowed, plain, an_entry(plain, bob, horse), [an_entry(plain, ann, horse)], you=True)) == [
        "horse_once"
    ]
    assert rules_of(check_entry(NO_RULES, fun, an_entry(fun, bob, horse), [an_entry(fun, ann, horse)], you=True)) == [
        "horse_once"
    ]
    # One rider on one horse is still once in a class, whatever the class.
    same = check_entry(allowed, fun, an_entry(fun, ann, horse), [an_entry(fun, ann, horse)], you=False)
    assert rules_of(same) == ["pair_in_class"] and not same[0].overridable


def test_riders_per_horse_counts_the_riders_sharing_a_horse_in_one_class():
    fun = replace(a_class(JR, BARRELS), horse_more_than_once=True)
    rules = each_rules(
        riders_per_horse=BY_DIVISION,
        horse_more_than_once=True,
        limits={(RIDERS_PER_HORSE, JR, None): 2},
    )
    horse = uuid4()
    two = [an_entry(fun, horse=horse), an_entry(fun, horse=horse)]
    assert rules_of(check_entry(rules, fun, an_entry(fun, horse=horse), two, you=True)) == [RIDERS_PER_HORSE]
    assert check_entry(rules, fun, an_entry(fun, horse=horse), two[:1], you=True) == []


# ── Horses per rider ──────────────────────────────────────────────────────────


def test_horses_per_rider_by_division_counts_every_class_of_it():
    rules = each_rules(horses_per_rider=BY_DIVISION, limits={(HORSES_PER_RIDER, JR, None): 2})
    rider = uuid4()
    barrels, poles = a_class(JR, BARRELS), a_class(JR, POLES)
    a, b = uuid4(), uuid4()
    shown = [an_entry(barrels, rider, a), an_entry(poles, rider, b)]
    breaches = check_entry(rules, barrels, an_entry(barrels, rider), shown, you=True)
    assert rules_of(breaches) == [HORSES_PER_RIDER]
    assert breaches[0].message == (
        "You already show 2 horses in the Jr. (11-13) division. "
        "At this show a rider may show up to 2 horses in the Jr. (11-13) division."
    )
    assert breaches[0].overridable
    # One of the two again is still two horses.
    assert check_entry(rules, poles, an_entry(poles, rider, a), shown, you=True) == []
    # Another division, and other riders' horses, are not counted.
    sr = a_class(SR, BARRELS)
    assert check_entry(rules, sr, an_entry(sr, rider), shown, you=True) == []
    assert check_entry(rules, barrels, an_entry(barrels), shown, you=True) == []


def test_horses_per_rider_by_event_counts_across_divisions():
    rules = each_rules(horses_per_rider=BY_DISCIPLINE, limits={(HORSES_PER_RIDER, None, BARRELS): 1})
    rider = uuid4()
    jr, sr = a_class(JR, BARRELS), a_class(SR, BARRELS)
    shown = [an_entry(jr, rider)]
    breaches = check_entry(rules, sr, an_entry(sr, rider), shown, you=False)
    assert rules_of(breaches) == [HORSES_PER_RIDER]
    assert "Ann already shows 1 horse in Barrel Racing" in breaches[0].message
    # Another event is another count.
    poles = a_class(JR, POLES)
    assert check_entry(rules, poles, an_entry(poles, rider), shown, you=True) == []


def test_horses_per_rider_by_division_and_event():
    rules = each_rules(horses_per_rider=BY_BOTH, limits={(HORSES_PER_RIDER, JR, BARRELS): 2})
    rider = uuid4()
    jr = a_class(JR, BARRELS)
    shown = [an_entry(jr, rider), an_entry(jr, rider)]
    breaches = check_entry(rules, jr, an_entry(jr, rider), shown, you=True)
    assert "in Barrel Racing in the Jr. (11-13) division" in breaches[0].message
    # Jr. poles has no number.
    poles = a_class(JR, POLES)
    assert check_entry(rules, poles, an_entry(poles, rider), shown, you=True) == []


# ── Riders per horse ──────────────────────────────────────────────────────────


def test_riders_per_horse_by_event_counts_across_divisions():
    rules = each_rules(riders_per_horse=BY_DISCIPLINE, limits={(RIDERS_PER_HORSE, None, BARRELS): 1})
    horse = uuid4()
    jr, sr = a_class(JR, BARRELS), a_class(SR, BARRELS)
    mum = an_entry(sr, horse=horse, rider_name="Stacy", horse_name="Dynamite")
    breaches = check_entry(rules, jr, an_entry(jr, horse=horse, horse_name="Dynamite"), [mum], you=True)
    assert rules_of(breaches) == [RIDERS_PER_HORSE]
    assert breaches[0].message == (
        "Dynamite is already shown by 1 rider in Barrel Racing. "
        "At this show a horse may be shown by up to 1 rider in Barrel Racing."
    )
    # The same rider again is still one rider.
    second = a_class(JR, BARRELS)
    assert check_entry(rules, second, an_entry(second, mum.exhibitor_id, horse), [mum], you=True) == []


def test_riders_per_horse_by_division():
    rules = each_rules(riders_per_horse=BY_DIVISION, limits={(RIDERS_PER_HORSE, JR, None): 2})
    horse = uuid4()
    barrels, poles = a_class(JR, BARRELS), a_class(JR, POLES)
    two = [an_entry(barrels, horse=horse), an_entry(poles, horse=horse)]
    third = a_class(JR, BARRELS)
    assert rules_of(check_entry(rules, third, an_entry(third, horse=horse), two, you=True)) == [RIDERS_PER_HORSE]
    sr = a_class(SR, BARRELS)
    assert check_entry(rules, sr, an_entry(sr, horse=horse), two, you=True) == []


def test_both_rules_at_once():
    rules = each_rules(
        horses_per_rider=BY_DIVISION,
        riders_per_horse=BY_DIVISION,
        limits={(HORSES_PER_RIDER, JR, None): 1, (RIDERS_PER_HORSE, JR, None): 1},
    )
    rider, horse = uuid4(), uuid4()
    barrels, poles = a_class(JR, BARRELS), a_class(JR, POLES)
    shown = [an_entry(barrels, rider), an_entry(barrels, horse=horse)]
    assert rules_of(check_entry(rules, poles, an_entry(poles, rider, horse), shown, you=True)) == [
        HORSES_PER_RIDER,
        RIDERS_PER_HORSE,
    ]


def test_team_classes_are_not_counted():
    rules = each_rules(horses_per_rider=BY_DIVISION, limits={(HORSES_PER_RIDER, JR, None): 1})
    rider = uuid4()
    team = a_class(JR, BARRELS, team=True)
    solo = a_class(JR, POLES)
    assert check_entry(rules, solo, an_entry(solo, rider), [an_entry(team, rider)], you=True) == []
    assert check_entry(rules, team, an_entry(team, rider), [an_entry(solo, rider)], you=True) == []


# ── Refusals, pickers, the show ───────────────────────────────────────────────


def test_refusal_overridable_only_at_the_desk_and_only_when_every_part_is():
    cls = a_class()
    rules = each_rules(horses_per_rider=BY_DIVISION, limits={(HORSES_PER_RIDER, JR, None): 1})
    rider = uuid4()
    breaches = check_entry(rules, cls, an_entry(cls, rider), [an_entry(a_class(JR, POLES), rider)], you=False)
    detail = refusal(cls.id, breaches, desk=True).detail
    assert detail["code"] == "HORSE_RIDER_RULE" and detail["overridable"] is True
    assert refusal(cls.id, breaches, desk=False).detail["overridable"] is False
    horse = uuid4()
    once = check_entry(NO_RULES, cls, an_entry(cls, horse=horse), [an_entry(cls, horse=horse)], you=False)
    assert refusal(cls.id, once, desk=True).detail["overridable"] is False


def test_picker_limits():
    rules = each_rules(horses_per_rider=BY_DISCIPLINE, limits={(HORSES_PER_RIDER, None, BARRELS): 3})
    jr, sr = a_class(JR, BARRELS), a_class(SR, BARRELS)
    assert picker_limits(rules, jr)["horse_limit"] == 3
    # Classes counted together share a key.
    assert picker_limits(rules, jr)["horse_scope"] == picker_limits(rules, sr)["horse_scope"]
    assert picker_limits(rules, a_class(JR, POLES)) == {"horse_limit": None, "horse_scope": None}
    assert picker_limits(rules, a_class(JR, BARRELS, team=True))["horse_limit"] is None


def test_show_rules_and_summary():
    row = SimpleNamespace(
        horses_per_rider="division",
        riders_per_horse="discipline",
        horses_per_rider_each=True,
        horses_per_rider_count=None,
        riders_per_horse_each=False,
        riders_per_horse_count=4,
        horse_more_than_once=True,
        classes_per_horse_day=None,
        classes_per_horse_show=6,
    )
    limits = [SimpleNamespace(rule=HORSES_PER_RIDER, division_id=JR, discipline_id=None, max_count=2)]
    show = SimpleNamespace(horse_rider_rules=row, horse_rider_limits=limits)
    assert show_rules(show).limit(HORSES_PER_RIDER, JR, BARRELS) == ((JR, None), 2)
    assert show_rules(show).limit(RIDERS_PER_HORSE, SR, POLES) == ((None, POLES), 4)
    assert show_rules(show).horse_more_than_once is True
    assert rules_summary(show) == {
        "horses_per_rider": "division",
        "riders_per_horse": "discipline",
        "horse_more_than_once": True,
        "classes_per_horse_day": None,
        "classes_per_horse_show": 6,
    }
    assert show_rules(show).classes_per_horse_show == 6
    bare = SimpleNamespace(horse_rider_rules=None, horse_rider_limits=[])
    assert show_rules(bare) == NO_RULES and rules_summary(bare) is None


def test_rules_out_lists_where_a_number_can_go():
    from routers.horse_rider_rules import _rules_out

    unassigned = uuid4()
    divisions = [
        SimpleNamespace(id=JR, name="Jr.", age_min=11, age_max=13),
        SimpleNamespace(id=SR, name="Sr.", age_min=None, age_max=None),
        SimpleNamespace(id=unassigned, name="Unassigned", age_min=None, age_max=None),
    ]
    disciplines = [
        SimpleNamespace(id=BARRELS, name="Barrel Racing"),
        SimpleNamespace(id=POLES, name="Pole Bending"),
    ]

    def cls(division, discipline, team_size=None, *, number="1", again=False, high_point=True):
        return SimpleNamespace(
            id=uuid4(),
            class_number=number,
            class_name="Barrels",
            division_id=division,
            discipline_id=discipline,
            team_size=team_size,
            high_point_eligible=high_point,
            horse_more_than_once=again,
        )

    classes = [
        cls(JR, BARRELS),
        cls(JR, BARRELS),
        cls(SR, BARRELS),
        cls(JR, POLES, team_size=2),  # a team class: not counted
        cls(unassigned, POLES),  # no division to count by
        cls(None, None, number="90", again=True, high_point=False),  # a fun class
    ]
    out = _rules_out(SimpleNamespace(), classes, divisions, disciplines, None, [])
    assert out["answered"] is False
    assert out["horses_per_rider"] == "none" and out["riders_per_horse"] == "none"
    assert out["horse_more_than_once"] is False
    # Every class, for the box that lets a horse into some more than once.
    assert out["classes"][-1] == {
        "id": str(classes[-1].id),
        "label": "Class 90 (Barrels)",
        "high_point_eligible": False,
        "horse_more_than_once": True,
    }
    assert len(out["classes"]) == len(classes)
    assert out["divisions"] == [
        {"id": str(JR), "name": "Jr.", "label": "Jr. (11-13)", "class_count": 2},
        {"id": str(SR), "name": "Sr.", "label": "Sr.", "class_count": 1},
    ]
    assert out["disciplines"] == [
        {"id": str(BARRELS), "name": "Barrel Racing", "class_count": 3},
        {"id": str(POLES), "name": "Pole Bending", "class_count": 1},
    ]
    assert out["pairs"] == [
        {"division_id": str(JR), "discipline_id": str(BARRELS), "class_count": 2},
        {"division_id": str(SR), "discipline_id": str(BARRELS), "class_count": 1},
    ]
    assert out["horses_per_rider_each"] is False and out["horses_per_rider_count"] is None
    row = SimpleNamespace(
        horses_per_rider="division",
        riders_per_horse="discipline",
        horses_per_rider_each=True,
        horses_per_rider_count=None,
        riders_per_horse_each=False,
        riders_per_horse_count=3,
        horse_more_than_once=True,
        classes_per_horse_day=None,
        classes_per_horse_show=None,
    )
    limits = [SimpleNamespace(rule=HORSES_PER_RIDER, division_id=JR, discipline_id=None, max_count=2)]
    answered = _rules_out(SimpleNamespace(), classes, divisions, disciplines, row, limits)
    assert answered["answered"] is True and answered["riders_per_horse"] == "discipline"
    assert answered["horses_per_rider_each"] is True and answered["riders_per_horse_count"] == 3
    assert answered["horse_more_than_once"] is True
    assert answered["limits"] == [
        {"rule": "horses_per_rider", "division_id": str(JR), "discipline_id": None, "max_count": 2}
    ]


def test_a_rule_needs_its_numbers():
    """No limit is answering "none": a rule needs its one number, or a number
    for every division, event or pair a class runs in (2026-12-06)."""
    from routers.horse_rider_rules import HorseRiderRulesIn, _missing_number

    out = {
        "divisions": [{"id": str(JR)}, {"id": str(SR)}],
        "disciplines": [{"id": str(BARRELS)}],
        "pairs": [{"division_id": str(JR), "discipline_id": str(BARRELS)}],
    }

    def body(**kw):
        return HorseRiderRulesIn(**kw)

    def limit(rule, division=None, discipline=None):
        return {"rule": rule, "division_id": division, "discipline_id": discipline, "max_count": 2}

    assert _missing_number(body(), out) is None
    # One number for all: blank is refused, a number is fine.
    assert "all divisions" in _missing_number(body(horses_per_rider="division"), out)
    assert _missing_number(body(horses_per_rider="division", horses_per_rider_count=3), out) is None
    # A number for each: every division needs one.
    one = [limit(HORSES_PER_RIDER, JR)]
    missing = _missing_number(body(horses_per_rider="division", horses_per_rider_each=True, limits=one), out)
    assert missing == "Horses per rider: enter a number for each division, or choose No Rules."
    both = one + [limit(HORSES_PER_RIDER, SR)]
    assert _missing_number(body(horses_per_rider="division", horses_per_rider_each=True, limits=both), out) is None
    # The other rule's numbers do not count, and pairs need a pair's number.
    others = [limit(RIDERS_PER_HORSE, None, BARRELS)]
    assert _missing_number(body(horses_per_rider="discipline", horses_per_rider_each=True, limits=others), out)
    assert _missing_number(body(riders_per_horse="discipline", riders_per_horse_each=True, limits=others), out) is None
    pair = [limit(RIDERS_PER_HORSE, JR, BARRELS)]
    assert _missing_number(body(riders_per_horse="division_discipline", riders_per_horse_each=True, limits=pair), out) is None
    assert _missing_number(body(riders_per_horse="division_discipline", riders_per_horse_each=True, limits=others), out)
