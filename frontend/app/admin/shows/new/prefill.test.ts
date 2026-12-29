import { describe, expect, it } from '@jest/globals';
import { prefillRegistration } from './Step1Client';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`. `lib/backend-fetch` pulls in NextAuth, which
// Jest cannot load, and nothing here uses it.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));

/** Step 1's sign-up questions, prefilled from the organization's Show Settings
 *  (migration 217) wherever the office has not answered for itself. */

const blank = {
  start_date: '2027-06-11',
  end_date: '2027-06-13',
  entry_deadline: '',
  self_entry_closes: '' as const,
  self_entry_closes_on: '',
};
const untouched = { entry_deadline: false, self_entry: false };

describe('prefillRegistration', () => {
  it('counts the sign-up deadline back from the first day', () => {
    const form = prefillRegistration(
      blank,
      { entry_deadline_days_before: 14, self_entry_closes: null, self_entry_days_before: null },
      untouched,
    );
    expect(form.entry_deadline).toBe('2027-05-28');
    expect(form.self_entry_closes).toBe('');
  });

  it('crosses a month and a year boundary without a time zone moving it', () => {
    const form = prefillRegistration(
      { ...blank, start_date: '2027-01-02', end_date: '2027-01-03' },
      { entry_deadline_days_before: 3, self_entry_closes: null, self_entry_days_before: null },
      untouched,
    );
    expect(form.entry_deadline).toBe('2026-12-30');
  });

  it('sets a dated class-change window, never past the last day', () => {
    const settings = {
      entry_deadline_days_before: null,
      self_entry_closes: 'on_date' as const,
      self_entry_days_before: 2,
    };
    expect(prefillRegistration(blank, settings, untouched)).toMatchObject({
      self_entry_closes: 'on_date',
      self_entry_closes_on: '2027-06-09',
    });
    const sameDay = prefillRegistration(blank, { ...settings, self_entry_days_before: 0 }, untouched);
    expect(sameDay.self_entry_closes_on).toBe('2027-06-11');
  });

  it('waits for the first day before counting back', () => {
    const form = prefillRegistration(
      { ...blank, start_date: '', end_date: '' },
      { entry_deadline_days_before: 14, self_entry_closes: 'office_only', self_entry_days_before: null },
      untouched,
    );
    expect(form.entry_deadline).toBe('');
    expect(form.self_entry_closes).toBe('office_only');
  });

  it('leaves alone whatever the office answered itself', () => {
    const answered = { ...blank, entry_deadline: '2027-06-01', self_entry_closes: 'class_start' as const };
    const form = prefillRegistration(
      answered,
      { entry_deadline_days_before: 14, self_entry_closes: 'office_only', self_entry_days_before: null },
      { entry_deadline: true, self_entry: true },
    );
    expect(form).toEqual(answered);
  });

  it('does nothing for an organization with no settings', () => {
    expect(prefillRegistration(blank, undefined, untouched)).toEqual(blank);
  });

  it("puts another organization's answers in place of the last one's", () => {
    const first = prefillRegistration(
      blank,
      { entry_deadline_days_before: 14, self_entry_closes: 'on_date', self_entry_days_before: 2 },
      untouched,
    );
    expect(first).toMatchObject({ entry_deadline: '2027-05-28', self_entry_closes_on: '2027-06-09' });

    // One that answers only the first question: the other is asked again.
    const only = { entry_deadline_days_before: 7, self_entry_closes: null, self_entry_days_before: null };
    expect(prefillRegistration(first, only, untouched)).toEqual({ ...blank, entry_deadline: '2027-06-04' });
    // One with no settings at all.
    expect(prefillRegistration(first, undefined, untouched)).toEqual(blank);
  });
});
