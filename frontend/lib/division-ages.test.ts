/**
 * The desk's half of a division's rider ages: why a rider is outside a class's
 * ages, worked out from the date of birth the desk holds. The rule itself is
 * `backend/division_ages.py`'s, and the press is refused there either way.
 */
import { describe, expect, it } from '@jest/globals';
import { ageMismatch, type DeskAgeRule } from './division-ages';

const YOUTH: DeskAgeRule = {
  age_min: 14,
  age_max: 18,
  counted_on: '2027-01-01',
  age_as_of: 'date',
  words: 'for riders aged 14 to 18 on January 1, 2027',
};

describe('ageMismatch', () => {
  it('says nothing of a class whose division has no ages', () => {
    expect(ageMismatch(null, null, 'Sam Reed', 'Open')).toBeNull();
    expect(ageMismatch(undefined, '2000-01-01', 'Sam Reed', 'Open')).toBeNull();
  });

  it('leaves a rider within the ages alone, birthday on the day and all', () => {
    expect(ageMismatch(YOUTH, '2010-06-01', 'Sam Reed', 'Youth')).toBeNull();
    expect(ageMismatch(YOUTH, '2013-01-01', 'Sam Reed', 'Youth')).toBeNull(); // 14 that day
    expect(ageMismatch(YOUTH, '2008-01-01', 'Sam Reed', 'Youth')).not.toBeNull(); // 19 that day
  });

  it('says why a rider is outside them, counted on the day the division names', () => {
    expect(ageMismatch(YOUTH, '2013-06-01', 'Sam Reed', 'Youth')).toBe(
      'The Youth division is for riders aged 14 to 18 on January 1, 2027. Sam Reed is 13 then.',
    );
    // December 1 of the year before: 17 then, though 18 by January.
    const before = { ...YOUTH, age_max: 17, counted_on: '2026-12-01' };
    expect(ageMismatch(before, '2008-12-20', 'Sam Reed', 'Youth')).toBeNull();
    expect(ageMismatch({ ...before, counted_on: '2027-01-01' }, '2008-12-20', 'Sam Reed', 'Youth')).not.toBeNull();
  });

  it('says the age turned for a division counting that way', () => {
    const turned = { ...YOUTH, counted_on: '2027-12-31', age_as_of: 'calendar_year' as const };
    expect(ageMismatch(turned, '2008-12-31', 'Sam Reed', 'Youth')).toBe(
      'The Youth division is for riders aged 14 to 18 on January 1, 2027. Sam Reed turns 19 in 2027.',
    );
  });

  it('says a date of birth is missing, which the press is refused for too', () => {
    expect(ageMismatch(YOUTH, null, 'Sam Reed', 'Youth')).toBe(
      'The Youth division is for riders aged 14 to 18 on January 1, 2027. Sam Reed has no date of birth on file.',
    );
    expect(ageMismatch(YOUTH, '', 'Sam Reed', null)).toMatch(/^This division is for riders/);
  });
});
