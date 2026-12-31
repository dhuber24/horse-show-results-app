import { describe, expect, it } from '@jest/globals';
import { ageText, divisionLabel } from './division-label';

describe('ageText', () => {
  it('prints ages the way a show bill does', () => {
    expect(ageText(null, null)).toBeNull();
    expect(ageText(null, 10)).toBe('10 & Under');
    expect(ageText(50, null)).toBe('50 & Over');
    expect(ageText(11, 13)).toBe('11-13');
    expect(ageText(14, 14)).toBe('14');
  });
});

describe('divisionLabel', () => {
  it('puts the ages beside a short name', () => {
    expect(divisionLabel('Jr.', 11, 13)).toBe('Jr. (11-13)');
    expect(divisionLabel('PW', null, 10)).toBe('PW (10 & Under)');
    expect(divisionLabel('Open', null, null)).toBe('Open');
  });

  it('does not repeat ages the name already says', () => {
    expect(divisionLabel('Jr. 17 & Under', null, 17)).toBe('Jr. 17 & Under');
    expect(divisionLabel('Youth Walk-Trot 11-18', 11, 18)).toBe('Youth Walk-Trot 11-18');
    expect(divisionLabel('2 Yr Old', 8, 12)).toBe('2 Yr Old (8-12)');
  });

  it('says whose it is before its ages', () => {
    expect(divisionLabel('Youth', null, 18, 'APHA')).toBe('Youth (APHA, 18 & Under)');
    expect(divisionLabel('Amateur', null, null, 'AQHA')).toBe('Amateur (AQHA)');
    expect(divisionLabel('Youth 13 & Under', null, 13, 'AQHA')).toBe('Youth 13 & Under (AQHA)');
  });
});
