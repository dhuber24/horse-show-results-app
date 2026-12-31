// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import { associationsOn, namedIn, suggestedClassName, plainName, runsUnder, takenToBe } from './whose';

/** Whose each division, event and class on a show is (the owner, 2026-12-30: "no events are
 *  shared, all classes either have the association code or none (for open classes)"). The
 *  names are the ones `backend/tests/test_whose.py` gives. */

const breed = (code: string) => ({
  association_id: `${code}-id`,
  code,
  name: null,
  show_number: null,
  region: null,
});
const club = (code: string) => ({ association_id: `${code}-id`, code });

const CIRCUIT = { breed_associations: [breed('AQHA')], sanctioning: [club('NSBA')] };
const BOTH = { breed_associations: [breed('APHA'), breed('AQHA')], sanctioning: [club('NSBA'), club('MNSPHC')] };
const OPEN_SHOW = { breed_associations: [], sanctioning: [] };

describe('the associations a show runs under', () => {
  it('are its breed associations in their order, then its clubs', () => {
    expect(associationsOn(CIRCUIT)).toEqual([
      { id: 'AQHA-id', code: 'AQHA' },
      { id: 'NSBA-id', code: 'NSBA' },
    ]);
    expect(associationsOn(BOTH).map((a) => a.code)).toEqual(['APHA', 'AQHA', 'MNSPHC', 'NSBA']);
    expect(associationsOn(OPEN_SHOW)).toEqual([]);
  });

  it('are said in words', () => {
    expect([CIRCUIT, BOTH, OPEN_SHOW].map(runsUnder)).toEqual(['AQHA and NSBA', 'APHA, AQHA, MNSPHC and NSBA', 'Open']);
  });

  it('answer whose a name is only at a show under one breed', () => {
    expect([CIRCUIT, BOTH, OPEN_SHOW, { sanctioning: [club('NSBA')] }].map(takenToBe)).toEqual([
      'AQHA',
      null,
      null,
      null,
    ]);
  });
});

describe('names told apart', () => {
  const its = (name: string, association_code: string | null = null) => ({ name, association_code });

  it('are plain without whose they are', () => {
    expect(plainName(its('Trail (AQHA)', 'AQHA'))).toBe('Trail');
    expect(plainName(its('Trail (Open)'))).toBe('Trail');
    expect(plainName(its('Trail', 'AQHA'))).toBe('Trail');
    // Another's code is part of the name.
    expect(plainName(its('Trail (APHA)', 'AQHA'))).toBe('Trail (APHA)');
    expect(plainName(its(' (AQHA)', 'AQHA'))).toBe(' (AQHA)');
  });

  it('say whose a class is once, at the end', () => {
    expect(suggestedClassName(its('Trail', 'AQHA'), its('Amateur', 'AQHA'))).toBe('Trail Amateur');
    expect(suggestedClassName(its('Trail (AQHA)', 'AQHA'), its('Amateur', 'AQHA'))).toBe('Trail Amateur (AQHA)');
    expect(suggestedClassName(its('Trail (AQHA)', 'AQHA'), its('Amateur (AQHA)', 'AQHA'))).toBe('Trail Amateur (AQHA)');
    expect(suggestedClassName(its('Trail (Open)'), its('Costume'))).toBe('Trail Costume (Open)');
  });
});

describe('a name that says whose something is', () => {
  const breeds = [
    { id: 'p', code: 'APHA' },
    { id: 'q', code: 'AQHA' },
  ];

  it('is read by the code in it, as a word', () => {
    expect(namedIn('AQHA fee', breeds)?.id).toBe('q');
    expect(namedIn('Drug fee (apha)', breeds)?.id).toBe('p');
    expect(namedIn('APHA/zone', breeds)?.id).toBe('p');
  });

  it('is nobody’s where it names none of them, or two', () => {
    for (const name of ['', 'Office fee', 'AQHAX fee', 'NSBA fee', 'APHA and AQHA fee']) {
      expect(namedIn(name, breeds)).toBeNull();
    }
  });
});
