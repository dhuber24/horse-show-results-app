"""What a show's setup steps compare its fields with (`routers/organization_settings.py`;
the owner, 2026-12-30: "highlight each field that was overridden/different from their
defaults"). The comparing is the page's (`frontend/lib/organization-settings.test.ts`)."""
from types import SimpleNamespace
from uuid import uuid4

from company_show_defaults import SETTINGS, settings_of
from models import (
    CompanyClassConflictMember,
    CompanyClassConflictRule,
    CompanyDiscipline,
    CompanyDivision,
    CompanyHorseRiderLimit,
    CompanyHorseRiderRules,
    ShowCompanyShowDefaults,
)
from routers.my_company import SHOW_DEFAULT_FIELDS, ShowDefaultsOut
from routers.organization_settings import not_listed, rules_for, said_on_bill
from tests.test_showbill_draft import build, payload
from tests.test_showbill_import import raw_read


# ── Its settings ─────────────────────────────────────────────────────────────


def test_every_setting_of_the_organizations_is_compared():
    """One added to its Show Settings or Show Rules has to be marked too."""
    assert set(SETTINGS) == set(SHOW_DEFAULT_FIELDS)


def test_an_organization_that_never_saved_any_has_the_apps_own():
    """They are what its Show Settings tab shows, and what its shows were given."""
    shown = ShowDefaultsOut()
    assert settings_of(None) == {name: getattr(shown, name) for name in SETTINGS}
    saved = ShowCompanyShowDefaults(**{**settings_of(None), "requires_coggins": False, "public_notes": "No dogs."})
    assert settings_of(saved) == {**settings_of(None), "requires_coggins": False, "public_notes": "No dogs."}


# ── Its rules, in the show's own divisions and events ────────────────────────


def division(name, **values):
    # As a row the database has read: what was never said is its columns' own.
    return CompanyDivision(**{
        "id": uuid4(), "name": name, "age_as_of": "date", "age_date_month": 1, "age_date_day": 1,
        "age_date_year_before": False, "requires_relationship_to_owner": False, **values,
    })


def answers(**values):
    return CompanyHorseRiderRules(**{
        "horses_per_rider": "none", "riders_per_horse": "none", "horses_per_rider_each": False,
        "riders_per_horse_each": False, "horse_more_than_once": False, **values,
    })


def its(**values):
    return SimpleNamespace(id=uuid4(), association_id=None, **values)


NOTHING = {"company_rules": None, "company_limits": [], "company_conflicts": []}


def test_the_rules_are_what_a_show_made_now_would_start_with():
    youth, amateur, other = division("Youth", age_max=18), division("Amateur", attestation_text="I am one."), division("Senior")
    trail = CompanyDiscipline(id=uuid4(), name="Trail")
    show_youth, show_amateur, show_trail = its(name="Youth", age_min=9, age_max=13), its(name="Amateur"), its(name="Trail")
    company = {
        "company_rules": answers(horses_per_rider="division", horses_per_rider_each=True, classes_per_horse_day=4),
        "company_limits": [
            CompanyHorseRiderLimit(rule="horses_per_rider", company_division_id=youth.id, max_count=2),
            CompanyHorseRiderLimit(rule="horses_per_rider", company_division_id=other.id, max_count=9),
        ],
        "company_conflicts": [CompanyClassConflictRule(applies_to="rider", b_every_other=False, members=[
            CompanyClassConflictMember(side="a", company_division_id=amateur.id),
            CompanyClassConflictMember(side="b", company_discipline_id=trail.id),
        ])],
    }
    out = rules_for(
        uuid4(), [youth, amateur, other], {youth.id: show_youth, amateur.id: show_amateur}, {trail.id: show_trail}, **company
    )
    # The show has not got the Senior division, nor its number.
    assert out["divisions"].keys() == {str(show_youth.id), str(show_amateur.id)}
    assert (out["divisions"][str(show_youth.id)]["age_min"], out["divisions"][str(show_youth.id)]["age_max"]) == (None, 18)
    assert out["divisions"][str(show_amateur.id)]["attestation_text"] == "I am one."
    horses = out["horses_riders"]
    assert (horses["horses_per_rider"], horses["horses_per_rider_each"], horses["classes_per_horse_day"]) == ("division", True, 4)
    assert horses["limits"] == [
        {"rule": "horses_per_rider", "division_id": str(show_youth.id), "discipline_id": None, "max_count": 2},
    ]
    assert (horses["conflicts"][0]["a_division_ids"], horses["conflicts"][0]["b_discipline_ids"]) == (
        [str(show_amateur.id)], [str(show_trail.id)],
    )
    # Reading them changes nothing on the show.
    assert (show_youth.age_min, show_youth.age_max) == (9, 13)


def test_an_organization_that_answered_none_of_them_has_no_rules():
    out = rules_for(uuid4(), [], {}, {}, **NOTHING)
    assert out["divisions"] == {}
    assert (out["horses_riders"]["horses_per_rider"], out["horses_riders"]["limits"]) == ("none", [])


def test_what_is_on_the_show_and_not_on_the_list():
    """Added on the show, or off its bill."""
    amateur, jackpot, waiting = its(name="Amateur"), its(name="Jackpot"), its(name="Unassigned (AQHA)")
    assert not_listed([amateur, jackpot, waiting], [amateur]) == [str(jackpot.id)]


# ── What the bill said over them ─────────────────────────────────────────────


def bill_said(read, accepted):
    return said_on_bill(read["show"], accepted["show"], accepted["clubs"])


def test_what_the_bill_said_is_told_from_what_it_left_to_the_organization():
    read = raw_read()
    read["show"].update(requires_coggins=None, requires_vaccination=False, entry_deadline="2027-08-01")
    accepted = payload(build(read)[0], public="No dogs.").model_dump(mode="json")
    said = bill_said(read, accepted)
    assert {name: value for name, value in said.items() if name != "association_ids"} == {
        "shavings_ban_outside": True, "requires_vaccination": False, "entry_deadline": "2027-08-01", "public_notes": "No dogs.",
    }
    assert said["association_ids"] == [row["association_id"] for row in accepted["show"]["breed_associations"]]


def test_a_show_from_an_older_bill_says_what_its_read_did():
    """It was made with an answer to everything, whether or not the bill had one."""
    read = raw_read()
    older = {"show": {"requires_coggins": True, "requires_health_certificate": False, "breed_association_id": "x"}, "clubs": []}
    assert bill_said(read, older) == {"requires_coggins": True}
    assert said_on_bill(None, None, None) == {}
