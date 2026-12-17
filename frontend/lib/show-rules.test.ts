/**
 * Show Rules' lines: what the folded tabs and the setup checklist say.
 */
import { describe, expect, it } from '@jest/globals';
import {
  AGE_BASES,
  AGE_BASIS_LABELS,
  RULE_TABS,
  ageCountedWords,
  ageDateFromValue,
  ageDateValue,
  ageDateWords,
  agesSummary,
  entryRequirementsSummary,
  exampleShowYear,
  hasAges,
  judgingSummary,
  longDate,
  pickTab,
  requirementParts,
  statusesSummary,
  type AgeBasis,
} from './show-rules';

describe('judgingSummary', () => {
  it('says both rules, off or on', () => {
    expect(judgingSummary({ places_required: null, ties_must_be_broken: false })).toBe(
      'No places required; ties may stand.',
    );
    expect(judgingSummary({ places_required: 1, ties_must_be_broken: true })).toBe(
      '1 place required before a class is posted; ties must be broken.',
    );
  });
});

describe('requirementParts', () => {
  it('names what a division asks for, in its own words', () => {
    expect(
      requirementParts({ requires_relationship_to_owner: false, attestation_text: null, required_card: null }),
    ).toEqual([]);
    expect(
      requirementParts({
        requires_relationship_to_owner: true,
        attestation_text: 'I am eligible.',
        required_card: 'Novice Amateur',
      }),
    ).toEqual(['relationship to owner', 'a signed statement', 'a Novice Amateur card']);
  });
});

describe('entryRequirementsSummary', () => {
  const division = (id: string, card: string | null) => ({
    id,
    name: id,
    label: id,
    age_min: null,
    age_max: null,
    age_as_of: 'date' as const,
    age_date_month: 1,
    age_date_day: 1,
    age_date_year_before: false,
    requires_relationship_to_owner: false,
    attestation_text: null,
    required_card: card,
  });

  it('counts the divisions that ask for something, and the desk checks', () => {
    expect(
      entryRequirementsSummary({
        requires_membership_card_check: true,
        requires_registration_papers_check: false,
        divisions: [division('Open', null), division('Amateur', 'Amateur')],
      }),
    ).toBe('1 division asks for something; the desk checks membership cards.');
    expect(
      entryRequirementsSummary({
        requires_membership_card_check: false,
        requires_registration_papers_check: false,
        divisions: [division('Open', null)],
      }),
    ).toBe('No division asks for anything; the desk checks no cards or papers.');
  });
});

describe('statusesSummary', () => {
  it('counts the divisions that let in only some rider statuses', () => {
    expect(statusesSummary([{ rider_statuses: null }, { rider_statuses: ['youth', 'amateur', 'open'] }])).toBe(
      'Every division is open to every rider status',
    );
    expect(statusesSummary([{ rider_statuses: ['amateur'] }])).toBe('The division lets in only some rider statuses');
    expect(statusesSummary([{ rider_statuses: ['amateur'] }, { rider_statuses: null }])).toBe(
      '1 of 2 divisions lets in only some rider statuses',
    );
  });

  it('counts a division that limits rider status as asking for something', () => {
    expect(
      entryRequirementsSummary({
        requires_membership_card_check: false,
        requires_registration_papers_check: false,
        divisions: [
          {
            id: 'am',
            name: 'Amateur',
            label: 'Amateur',
            age_min: null,
            age_max: null,
            age_as_of: 'date',
            age_date_month: 1,
            age_date_day: 1,
            age_date_year_before: false,
            requires_relationship_to_owner: false,
            attestation_text: null,
            required_card: null,
            rider_statuses: ['amateur'],
          },
        ],
      }),
    ).toBe('1 division asks for something; the desk checks no cards or papers.');
  });
});

describe('pickTab', () => {
  it('takes a known tab from the address, else the first', () => {
    expect(pickTab(RULE_TABS, 'judging')).toBe('judging');
    expect(pickTab(RULE_TABS, undefined)).toBe('horses');
    // The lists were a tab until they got a page of their own.
    expect(pickTab(RULE_TABS, 'lists')).toBe('horses');
  });
});

describe('rider ages', () => {
  const aged = (
    age_min: number | null,
    age_max: number | null,
    age_as_of: AgeBasis = 'date',
    [age_date_month, age_date_day, age_date_year_before]: [number, number, boolean] = [1, 1, false],
  ) => ({ age_min, age_max, age_as_of, age_date_month, age_date_day, age_date_year_before });

  it('counts a division as having ages when either side is set', () => {
    expect(hasAges(aged(null, null))).toBe(false);
    expect(hasAges(aged(19, null))).toBe(true);
    expect(hasAges(aged(null, 10))).toBe(true);
  });

  it('says how many divisions have ages and how they are counted', () => {
    expect(agesSummary([])).toBe('No division has rider ages');
    expect(agesSummary([aged(null, null)])).toBe('No division has rider ages');
    expect(agesSummary([aged(14, 18)])).toBe('The division has rider ages, counted on January 1');
    expect(agesSummary([aged(14, 18, 'show_day'), aged(19, null, 'show_day')])).toBe(
      "Every division has rider ages, counted on the show's first day",
    );
    expect(agesSummary([aged(14, 18, 'calendar_year'), aged(null, null)])).toBe(
      '1 of 2 divisions has rider ages, counted by the age turned that year',
    );
    expect(agesSummary([aged(14, 18), aged(19, null, 'date', [12, 1, true]), aged(null, null)])).toBe(
      '2 of 3 divisions have rider ages, counted different ways',
    );
    expect(agesSummary([aged(14, 18, 'date', [12, 1, true])])).toBe(
      'The division has rider ages, counted on December 1 of the year before the show',
    );
  });

  it('offers the three ways in order, named for what they do', () => {
    expect(AGE_BASES.map((b) => AGE_BASIS_LABELS[b])).toEqual([
      'Age on a date you choose',
      "Age they turn during the show's year",
      "Age on the show's first day",
    ]);
  });

  it('says a chosen date in words', () => {
    expect(ageDateWords({ age_date_month: 1, age_date_day: 1, age_date_year_before: false })).toBe('January 1');
    expect(ageDateWords({ age_date_month: 12, age_date_day: 1, age_date_year_before: true })).toBe(
      'December 1 of the year before the show',
    );
    expect(ageCountedWords(aged(1, 2, 'calendar_year'))).toBe('counted by the age turned that year');
    expect(longDate('2026-12-01')).toBe('December 1, 2026');
  });

  it("shows a chosen date on the calendar of the show's year or the year before", () => {
    expect(ageDateValue({ age_date_month: 1, age_date_day: 1, age_date_year_before: false }, 2027)).toBe('2027-01-01');
    // The owner's example: December 1, 2026 sets each rider's age for all of 2027.
    expect(ageDateValue({ age_date_month: 12, age_date_day: 1, age_date_year_before: true }, 2027)).toBe('2026-12-01');
    // February 29 is the 28th in a year without one.
    expect(ageDateValue({ age_date_month: 2, age_date_day: 29, age_date_year_before: false }, 2027)).toBe('2027-02-28');
    expect(ageDateValue({ age_date_month: 2, age_date_day: 29, age_date_year_before: false }, 2028)).toBe('2028-02-29');
  });

  it('reads a picked date back as a month, a day and which year', () => {
    expect(ageDateFromValue('2026-12-01', 2027)).toEqual({
      age_date_month: 12,
      age_date_day: 1,
      age_date_year_before: true,
    });
    expect(ageDateFromValue('2027-06-30', 2027)).toEqual({
      age_date_month: 6,
      age_date_day: 30,
      age_date_year_before: false,
    });
    // Nothing picked, or a year the show's ages are not counted in.
    for (const value of ['', '2025-12-01', '2028-01-01', '0002-12-01', '2027-02-30', 'soon'])
      expect(ageDateFromValue(value, 2027)).toBeNull();
  });

  it("shows an organization's dates for next year's shows from July on", () => {
    expect(exampleShowYear(new Date(2026, 11, 15))).toBe(2027);
    expect(exampleShowYear(new Date(2026, 6, 1))).toBe(2027);
    expect(exampleShowYear(new Date(2026, 5, 30))).toBe(2026);
  });
});
