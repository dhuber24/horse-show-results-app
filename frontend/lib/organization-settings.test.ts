// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import type { ClassConflict } from './horse-rider-rules';
import {
  ageDifferences,
  askKey,
  associationsDifference,
  countDifferences,
  differenceLine,
  differencesLine,
  entryDifferences,
  horsesDifferences,
  judgingDifferences,
  listsLine,
  lodgingDifferences,
  paperworkDifferences,
  stepOneDifferences,
  type HorsesRiders,
  type LimitKey,
  type OrganizationSettings,
} from './organization-settings';
import { NO_RULES, SETTINGS, organization } from './organization-settings.sample';

/** What a show has different from its organization's settings (the owner, 2026-12-30:
 *  "highlight each field that was overridden/different from their defaults"). */

describe('what a highlighted field says', () => {
  it('tells the bill’s word from a change made for the show', () => {
    expect(differenceLine({ setting: 'not required', fromBill: true })).toBe(
      'From the show bill. Your organization’s default setting: not required.',
    );
    expect(differenceLine({ setting: 'not required', fromBill: false })).toBe(
      'Different from your organization’s default settings: not required.',
    );
  });

  it('ends once, whatever the notes it quotes end with', () => {
    expect(differenceLine({ setting: '“No dogs.”', fromBill: false })).toMatch(/“No dogs.”$/);
    expect(differenceLine({ setting: '“No dogs”', fromBill: false })).toMatch(/“No dogs”\.$/);
  });

  it('counts a step’s, and says when there is none', () => {
    expect(differencesLine('Alpha Club', 0)).toBe('Everything here is the same as Alpha Club’s settings.');
    expect(differencesLine('Alpha Club', 1)).toMatch(/^1 setting here is different from Alpha Club’s\. It is/);
    expect(differencesLine('Alpha Club', 3)).toMatch(/^3 settings here are different from Alpha Club’s\. Each is/);
  });
});

describe('Lodging & Boarding', () => {
  const now = {
    shavings_ban_outside: false,
    stall_per_horse_required: false,
    stall_inspection_required: false,
    stall_inspection_fee_cents: null,
    stall_groups_enabled: false,
  };

  it('marks nothing that is the same', () => {
    expect(countDifferences(lodgingDifferences(organization(), now))).toBe(0);
  });

  it('marks each that is not, in words', () => {
    const its = organization({
      shavings_ban_outside: true,
      stall_per_horse_required: true,
      stall_groups_enabled: true,
    });
    expect(lodgingDifferences(its, now)).toEqual({
      shavings_ban_outside: { setting: 'outside shavings are banned', fromBill: false },
      stall_per_horse_required: { setting: 'required', fromBill: false },
      stall_inspection_required: undefined,
      stall_groups_enabled: { setting: 'exhibitors can form groups', fromBill: false },
    });
  });

  it('takes the inspection and its fee as one', () => {
    const its = organization({ stall_inspection_required: true, stall_inspection_fee_cents: 5000 });
    const inspected = { ...now, stall_inspection_required: true };
    expect(lodgingDifferences(its, now).stall_inspection_required?.setting).toBe('required, with a $50.00 fee');
    expect(lodgingDifferences(its, { ...inspected, stall_inspection_fee_cents: 5000 }).stall_inspection_required).toBe(
      undefined,
    );
    // Another fee, none, and one half typed.
    for (const fee of [2500, null, undefined])
      expect(
        lodgingDifferences(its, { ...inspected, stall_inspection_fee_cents: fee }).stall_inspection_required,
      ).toBeDefined();
    // A fee kept while no inspection is asked for is nobody's setting.
    const off = organization({ stall_inspection_fee_cents: 5000 });
    expect(lodgingDifferences(off, now).stall_inspection_required).toBeUndefined();
    expect(lodgingDifferences(off, inspected).stall_inspection_required?.setting).toBe('not required');
  });
});

describe('Paperwork Requirements', () => {
  const now = {
    requires_coggins: true,
    requires_health_certificate: false,
    health_certificate_valid_days: 30,
    requires_vaccination: false,
    vaccination_valid_days: 365,
    vaccination_notes: null,
    requires_physical_document_check: true,
    requires_horse_age_check: true,
    requires_class_eligibility_check: false,
  };

  it('says it is the bill’s while the field holds what the bill said', () => {
    const its = organization({}, { bill: { requires_health_certificate: true } });
    const asTheBill = { ...now, requires_health_certificate: true };
    expect(paperworkDifferences(its, asTheBill).requires_health_certificate).toEqual({
      setting: 'not required',
      fromBill: true,
    });
    // Back to the organization's: marked no longer, whatever the bill says.
    expect(countDifferences(paperworkDifferences(its, now))).toBe(0);
  });

  it('is nobody’s but the show’s once it is neither', () => {
    const its = organization(
      { requires_health_certificate: true },
      { bill: { requires_health_certificate: true, health_certificate_valid_days: 14 } },
    );
    const at = (days: number) =>
      paperworkDifferences(its, { ...now, requires_health_certificate: true, health_certificate_valid_days: days })
        .health_certificate_valid_days;
    expect(at(30)).toBeUndefined();
    expect(at(14)).toEqual({ setting: '30 days', fromBill: true });
    expect(at(10)).toEqual({ setting: '30 days', fromBill: false });
  });

  it('compares how long a paper is good for only where both require it', () => {
    const its = organization({ health_certificate_valid_days: 10, vaccination_notes: 'Flu/rhino.' });
    const asked = { ...now, requires_health_certificate: true, requires_vaccination: true };
    expect(paperworkDifferences(its, asked).health_certificate_valid_days).toBeUndefined();
    expect(paperworkDifferences(its, asked).vaccination_notes).toBeUndefined();
    const too = organization({ requires_vaccination: true, vaccination_notes: ' Flu/rhino. ' });
    expect(paperworkDifferences(too, asked).vaccination_notes?.setting).toBe('“Flu/rhino.”');
    expect(paperworkDifferences(too, { ...asked, vaccination_notes: 'Flu/rhino.' }).vaccination_notes).toBeUndefined();
    const silent = organization({ requires_vaccination: true });
    expect(paperworkDifferences(silent, { ...asked, vaccination_notes: 'Rabies.' }).vaccination_notes?.setting).toBe(
      'nothing said',
    );
  });

  it('asks for originals only where the show requires a paper', () => {
    const its = organization({ requires_physical_document_check: false });
    expect(paperworkDifferences(its, now).requires_physical_document_check?.setting).toBe('the upload is enough');
    const none = paperworkDifferences(its, { ...now, requires_coggins: false });
    expect(none.requires_physical_document_check).toBeUndefined();
    expect(none.requires_coggins?.setting).toBe('required');
  });
});

describe('Step 1', () => {
  const options = [
    { id: 'apha', code: 'APHA' },
    { id: 'aqha', code: 'AQHA' },
    { id: 'nsba', code: 'NSBA' },
  ];
  const now = {
    association_ids: ['aqha', 'apha'],
    start_date: '2027-06-11',
    end_date: '2027-06-13',
    entry_deadline: '2027-06-01',
    self_entry_closes: 'class_start' as const,
    self_entry_closes_on: '',
    public_notes: '',
  };

  it('compares the breed associations and clubs in any order', () => {
    const its = { ...SETTINGS, association_ids: ['apha', 'aqha'] };
    expect(stepOneDifferences(its, now, options).association_ids).toBeUndefined();
    expect(stepOneDifferences(its, { ...now, association_ids: ['apha', 'nsba'] }, options).association_ids).toEqual({
      setting: 'APHA and AQHA',
      fromBill: false,
    });
    const bill = { association_ids: ['nsba', 'aqha'] };
    expect(
      stepOneDifferences(its, { ...now, association_ids: ['aqha', 'nsba'] }, options, bill).association_ids,
    ).toEqual({ setting: 'APHA and AQHA', fromBill: true });
    // An Open show, at an organization that puts on APHA's and AQHA's.
    expect(stepOneDifferences(its, { ...now, association_ids: [] }, options).association_ids).toBeDefined();
  });

  it('says on a bill’s own page which its bill named instead', () => {
    const the = (now: string[]) => associationsDifference(['apha', 'aqha'], now, options, ['aqha', 'nsba']);
    expect(the(['nsba', 'aqha'])).toEqual({ setting: 'APHA and AQHA', fromBill: true });
    expect(the(['aqha'])).toEqual({ setting: 'APHA and AQHA', fromBill: false });
    expect(the(['aqha', 'apha'])).toBeUndefined();
    // An organization that has not said what shows it puts on.
    expect(associationsDifference([], ['aqha'], options, ['aqha'])).toBeUndefined();
  });

  it('has nothing to compare where the organization leaves it to each show', () => {
    expect(countDifferences(stepOneDifferences(SETTINGS, { ...now, public_notes: 'No dogs.' }, options))).toBe(0);
  });

  it('counts the organization’s days back from the show’s own first day', () => {
    const its = { ...SETTINGS, entry_deadline_days_before: 14 };
    expect(stepOneDifferences(its, now, options).entry_deadline?.setting).toBe(
      'Fri, May 28, 14 days before the first day',
    );
    expect(stepOneDifferences(its, { ...now, entry_deadline: '2027-05-28' }, options).entry_deadline).toBeUndefined();
    // The show moves a week, and the deadline did not.
    const moved = { ...now, start_date: '2027-06-18', entry_deadline: '2027-05-28' };
    expect(stepOneDifferences(its, moved, options).entry_deadline?.setting).toMatch(/^Fri, Jun 4/);
    expect(stepOneDifferences({ ...its, entry_deadline_days_before: 0 }, now, options).entry_deadline?.setting).toBe(
      'Fri, Jun 11, the first day',
    );
    // No first day yet, on New Show: nothing to count from.
    expect(stepOneDifferences(its, { ...now, start_date: '' }, options).entry_deadline).toBeUndefined();
  });

  it('compares how late classes are entered online, and its day', () => {
    const office = { ...SETTINGS, self_entry_closes: 'office_only' as const };
    expect(stepOneDifferences(office, now, options).self_entry_closes?.setting).toBe('never — the show office does it');
    const dated = { ...SETTINGS, self_entry_closes: 'on_date' as const, self_entry_days_before: 2 };
    const until = (day: string) => ({ ...now, self_entry_closes: 'on_date' as const, self_entry_closes_on: day });
    expect(stepOneDifferences(dated, until('2027-06-09'), options).self_entry_closes).toBeUndefined();
    expect(stepOneDifferences(dated, until('2027-06-10'), options).self_entry_closes?.setting).toBe('until Wed, Jun 9');
  });

  it('quotes the organization’s own notes, cut short', () => {
    const its = { ...SETTINGS, public_notes: 'No dogs.\n\nNo golf carts.' };
    expect(stepOneDifferences(its, now, options).public_notes?.setting).toBe('“No dogs. No golf carts.”');
    expect(stepOneDifferences(its, { ...now, public_notes: its.public_notes }, options).public_notes).toBeUndefined();
    const long = { ...SETTINGS, public_notes: 'a word '.repeat(80) };
    expect(stepOneDifferences(long, now, options).public_notes!.setting.length).toBeLessThanOrEqual(162);
    // New Show does not ask for them.
    expect(stepOneDifferences(its, { ...now, public_notes: undefined }, options).public_notes).toBeUndefined();
  });
});

describe('Show Rules', () => {
  it('compares places and ties', () => {
    const its = organization({ places_required: 5 });
    expect(judgingDifferences(its, { places_required: 5, ties_must_be_broken: false })).toEqual({});
    expect(judgingDifferences(its, { places_required: null, ties_must_be_broken: true })).toEqual({
      places_required: { setting: 'each judge places at least 5', fromBill: false },
      ties_must_be_broken: { setting: 'a tie may stand', fromBill: false },
    });
    // Nothing typed yet.
    expect(judgingDifferences(organization(), { places_required: undefined, ties_must_be_broken: false })).toEqual({
      places_required: { setting: 'no places are required', fromBill: false },
    });
  });

  const YOUTH = {
    age_min: null,
    age_max: 18,
    age_as_of: 'date' as const,
    age_date_month: 1,
    age_date_day: 1,
    age_date_year_before: false,
    requires_relationship_to_owner: false,
    attestation_text: null,
  };

  it('compares what each division on the organization’s list asks for', () => {
    const its = organization(
      {},
      { divisions: { youth: { ...YOUTH, attestation_text: 'I am a youth.' }, amateur: { ...YOUTH, age_max: null } } },
    );
    const now = {
      requires_membership_card_check: false,
      requires_registration_papers_check: true,
      divisions: [
        { ...YOUTH, id: 'youth', age_as_of: 'show_day' as const, requires_relationship_to_owner: true },
        // No ages on the list, so no way of counting them to differ from.
        { ...YOUTH, id: 'amateur', age_as_of: 'show_day' as const },
        // The show's own.
        { ...YOUTH, id: 'jackpot', requires_relationship_to_owner: true },
      ],
    };
    const different = entryDifferences(its, now);
    expect(countDifferences(different)).toBe(4);
    expect(different.requires_membership_card_check?.setting).toBe('checked at the desk');
    expect(different[askKey('youth', 'counted')]?.setting).toBe('counted on January 1');
    expect(different[askKey('youth', 'relationship')]?.setting).toBe('not asked for');
    expect(different[askKey('youth', 'statement')]?.setting).toBe('“I am a youth.”');
  });

  const conflict = (a: string[], b: string[]): ClassConflict => ({
    applies_to: 'rider',
    a_division_ids: a,
    a_discipline_ids: [],
    b_every_other: false,
    b_division_ids: b,
    b_discipline_ids: [],
  });
  const compared = (its: OrganizationSettings, now: Partial<HorsesRiders>, boxes: LimitKey[] = []) =>
    horsesDifferences(
      its,
      { ...NO_RULES, back_number_per: 'exhibitor', ...now },
      (c) => `not both ${c.a_division_ids} and ${c.b_division_ids}`,
      () => boxes,
    );

  it('compares the Horses & Riders answers', () => {
    const its = organization(
      { back_number_per: 'horse' },
      {
        horses_riders: {
          ...NO_RULES,
          horses_per_rider: 'division',
          horses_per_rider_count: 3,
          classes_per_horse_day: 4,
          conflicts: [conflict(['wt', 'lead'], ['wp'])],
        },
      },
    );
    const same = {
      horses_per_rider: 'division' as const,
      horses_per_rider_count: 3,
      classes_per_horse_day: 4,
      // Its groups picked in another order.
      conflicts: [conflict(['lead', 'wt'], ['wp'])],
    };
    expect(countDifferences(compared(its, { ...same }))).toBe(1);
    expect(compared(its, same).back_number_per?.setting).toBe('one per horse');

    const none = compared(its, {});
    expect(none.horses_per_rider?.setting).toBe('3 per division');
    expect(none.riders_per_horse).toBeUndefined();
    expect(none.classes_per_horse_day?.setting).toBe('4');
    expect(none.conflicts?.setting).toBe('not both wt,lead and wp');
    // A number kept under an answer that is not chosen is not one of the show's.
    expect(compared(organization(), { horses_per_rider_count: 9 })).toEqual({
      back_number_per: undefined,
      horse_more_than_once: undefined,
      classes_per_horse_day: undefined,
      classes_per_horse_show: undefined,
      conflicts: undefined,
      horses_per_rider: undefined,
      riders_per_horse: undefined,
    });
    expect(compared(its, { ...same, horses_per_rider: 'show' }).horses_per_rider?.setting).toBe('3 per division');
  });

  it('compares each number where both have one for each division', () => {
    const number = (division_id: string, max_count: number) => ({
      rule: 'horses_per_rider' as const,
      division_id,
      discipline_id: null,
      max_count,
    });
    const its = organization(
      {},
      {
        horses_riders: {
          ...NO_RULES,
          horses_per_rider: 'division',
          horses_per_rider_each: true,
          limits: [number('youth', 2), number('amateur', 3), number('senior', 1)],
        },
        not_listed: { divisions: ['jackpot'], disciplines: null },
      },
    );
    const boxes: LimitKey[] = [
      'horses_per_rider|youth|',
      'horses_per_rider|amateur|',
      'horses_per_rider|jackpot|',
      'horses_per_rider|open|',
    ];
    const each = {
      horses_per_rider: 'division' as const,
      horses_per_rider_each: true,
      limits: [number('youth', 2), number('amateur', 4), number('jackpot', 9), number('open', 5)],
    };
    const different = compared(its, each, boxes);
    expect(different['horses_per_rider|youth|']).toBeUndefined();
    expect(different['horses_per_rider|amateur|']?.setting).toBe('3');
    // The show's own division, which the organization could have no number for, and one it left blank.
    expect(different['horses_per_rider|jackpot|']).toBeUndefined();
    expect(different['horses_per_rider|open|']?.setting).toBe('no number');
    expect(countDifferences(different)).toBe(2);
    // One number for them all instead: the rule is marked, and no box of it.
    const one = compared(its, { horses_per_rider: 'division', horses_per_rider_count: 2 }, boxes);
    expect(one.horses_per_rider?.setting).toBe('a different number for each division');
    expect(countDifferences(one)).toBe(1);
  });
});

describe('Divisions & Events', () => {
  it('says over a list how many on it are not on the organization’s', () => {
    const line = (axis: 'division' | 'event', off: number, ages = 0) => listsLine('Alpha Club', axis, { off, ages });
    expect(line('division', 0)).toBe('The Divisions below are defaults you set in this Organization’s settings.');
    expect(line('event', 0)).toBe('The Events below are defaults you set in this Organization’s settings.');
    expect(line('division', 1)).toBe('1 division here is not on Alpha Club’s list. Each says so.');
    expect(line('event', 2)).toBe('2 events here are not on Alpha Club’s list. Each says so.');
    expect(line('division', 2, 1)).toBe(
      '2 divisions here are not on Alpha Club’s list, and the rider ages of 1 division are different from its. ' +
        'Each says so.',
    );
    expect(line('division', 0, 3)).toBe('The rider ages of 3 divisions are different from Alpha Club’s. Each says so.');
  });

  it('marks the ages that are not the organization’s', () => {
    const ages = (age_min: number | null, age_max: number | null) => ({
      age_min,
      age_max,
      age_as_of: 'date' as const,
      age_date_month: 1,
      age_date_day: 1,
      age_date_year_before: false,
      requires_relationship_to_owner: false,
      attestation_text: null,
    });
    const its = organization(
      {},
      {
        divisions: { youth: ages(null, 18), novice: ages(null, null), small: ages(null, 9) },
        bill: { division_ages: { youth: { age_min: 14, age_max: 18 } } },
      },
    );
    expect(
      ageDifferences(its, [
        { id: 'youth', age_min: 14, age_max: 18 },
        { id: 'novice', age_min: 19, age_max: null },
        { id: 'small', age_min: null, age_max: 9 },
        { id: 'jackpot', age_min: 5, age_max: 6 },
      ]),
    ).toEqual({
      youth: { setting: '18 & Under', fromBill: true },
      novice: { setting: 'no rider ages', fromBill: false },
    });
  });
});
