// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import {
  classIs,
  givenTo,
  marksIn,
  ownerIn,
  printedDivision,
  whoseGroups,
  whoseSummary,
  whoseText,
  type ClassIs,
} from './class-whose';

/** What a list of classes says of whose each is. AQHA's list gives its classes codes, and
 *  NSBA's gives none. */
const CODES = new Set(['AQHA', 'APHA']);
const its = (association_code: string | null, code: string | null = null): ClassIs => ({ association_code, code });

describe('whose a class is', () => {
  it('is read off the schedule', () => {
    expect(classIs({ association_code: 'AQHA', associations: [{ association_class_code: '437000' }] })).toEqual(
      its('AQHA', '437000'),
    );
    expect(classIs({ association_code: 'NSBA', associations: [] })).toEqual(its('NSBA'));
    // A schedule from an API that does not say yet.
    expect(classIs({})).toEqual(its(null));
  });

  it('is said with its code, or that it has none, and only where there is one to have', () => {
    expect([its('AQHA', '437000'), its('AQHA'), its('NSBA'), its(null)].map((c) => whoseText(c, CODES))).toEqual([
      'AQHA 437000',
      'AQHA, no code',
      'NSBA',
      'Open class',
    ]);
  });
});

describe('a printed list of classes', () => {
  const [aqha, nsba] = [{ association_code: 'AQHA' }, { association_code: 'NSBA', sanctioning_codes: ['NSBA'] }];
  const [open, approved] = [{ association_code: null }, { association_code: null, sanctioning_codes: ['WSCA'] }];

  it('marks each with whose it is, and an open one with the clubs that approve it', () => {
    const list = [aqha, nsba, open, approved];
    expect(list.map(ownerIn(list))).toEqual(['AQHA', 'NSBA', null, null]);
    expect(list.map(marksIn(list))).toEqual([['AQHA'], ['NSBA'], [], ['WSCA']]);
  });

  it('marks none where they are all the same one’s', () => {
    expect([aqha, aqha].map(marksIn([aqha, aqha]))).toEqual([[], []]);
    expect([open, approved].map(ownerIn([open, approved]))).toEqual([null, null]);
    // An API that does not say yet.
    expect([{}, {}].map(ownerIn([{}, {}]))).toEqual([null, null]);
  });

  it('prints a division without what tells it apart, and with its ages', () => {
    const division = (division_name: string | null, division_label?: string) =>
      printedDivision({ division_name, division_label, association_code: 'AQHA' });
    expect(division('Amateur (AQHA)', 'Amateur (AQHA) (19 & Over)')).toBe('Amateur (19 & Over)');
    expect(division('Amateur (NSBA)')).toBe('Amateur (NSBA)');
    expect(division(null)).toBeNull();
  });
});

describe('giving classes to an association', () => {
  const said = (code: string | null, ...changed: ClassIs[]) => givenTo(code, changed, CODES);

  it('says whose they are now', () => {
    expect(said('NSBA', its('NSBA'), its('NSBA'))).toEqual({ text: '2 classes are NSBA’s now.', short: false });
    expect(said('AQHA', its('AQHA', '437000')).text).toBe('1 class is AQHA’s now, with a code.');
    expect(said(null, its(null)).text).toBe('1 class is open now, with no association code.');
  });

  it('says why some have no code, and where to give them one', () => {
    expect(said('AQHA', its('AQHA', '437000'), its('AQHA'))).toEqual({
      text: '2 classes are AQHA’s now. AQHA’s list has no one class that says the same as 1 of them, so press No code on a row to give it one.',
      short: true,
    });
    expect(said('AQHA', its('AQHA')).text).toContain('says the same as it, so');
  });
});

describe('a list of classes', () => {
  const CIRCUIT = [its('AQHA', '437000'), its('NSBA'), its('AQHA'), its(null), its('AQHA', '237000'), its('NSBA')];

  it('is narrowed to each association’s, those short of a code, or the open ones', () => {
    const groups = whoseGroups(CIRCUIT, ['AQHA', 'NSBA'], CODES);
    expect(groups.map((g) => [g.label, g.count])).toEqual([
      ['AQHA', 3],
      ['AQHA with no code', 1],
      ['NSBA', 2],
      ['Open classes', 1],
    ]);
    expect(CIRCUIT.filter(groups[1].has)).toEqual([its('AQHA')]);
  });

  it('has the ones left from an association the show dropped after its own', () => {
    const left = [its('APHA', 'OT1'), its('AQHA', '437000')];
    expect(whoseGroups(left, ['AQHA'], CODES).map((g) => g.label)).toEqual(['AQHA', 'APHA']);
  });

  it('is counted in a line', () => {
    expect(whoseSummary(CIRCUIT, ['AQHA', 'NSBA'], CODES)).toBe('AQHA 3 (1 with no code), NSBA 2, open 1');
    expect(whoseSummary([its(null)], [], CODES)).toBe('open 1');
  });
});
