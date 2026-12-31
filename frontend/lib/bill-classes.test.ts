// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import { chosenFor, isOf, linesNow, withAssociation, type BillLine } from './bill-classes';

/** The classes a bill prints at an AQHA show that NSBA sanctions: AQHA's Amateur Trail,
 *  NSBA's beside it, and an all breed one. */
const AQHA = { id: 'a-aqha', code: 'AQHA' };
const NSBA = { id: 'a-nsba', code: 'NSBA' };
const APHA = { id: 'a-apha', code: 'APHA' };
const its = (association_id: string | null, code: string | null = null) => ({ association_id, code });
const BILL: BillLine[] = [
  { classes: [its('a-aqha', '437000')], why: 'On AQHA’s list' },
  { classes: [its('a-nsba')], why: 'Marked NSBA on the bill' },
  { classes: [its(null)], why: 'All breed on the bill' },
];

describe('whose each class on a bill is', () => {
  it('is what the office says, and what the bill says otherwise', () => {
    const now = linesNow(BILL, { 2: [its('a-aqha')] }, [AQHA, NSBA]);
    expect(now.map((line) => [isOf(line.classes[0], [AQHA, NSBA]), line.why])).toEqual([
      [{ association_code: 'AQHA', code: '437000' }, 'On AQHA’s list'],
      [{ association_code: 'NSBA', code: null }, 'Marked NSBA on the bill'],
      [{ association_code: 'AQHA', code: null }, 'Chosen on this page'],
    ]);
  });

  it('goes back to the bill’s word where the office’s was for one unchecked since', () => {
    const chosen = { 0: [its('a-nsba')], 2: [its('a-aqha')], 1: [its(null)] };
    expect(linesNow(BILL, chosen, [AQHA]).map((line) => line.why)).toEqual([
      'On AQHA’s list',
      'Chosen on this page',
      'Chosen on this page',
    ]);
    expect(chosenFor(chosen, [AQHA])).toEqual({ 1: [its(null)], 2: [its('a-aqha')] });
  });
});

describe('giving a class to an association', () => {
  const both = [APHA, AQHA];

  it('makes one for each checked, in the show’s order, with its own code', () => {
    const aqhas = withAssociation([its(null)], AQHA, true, both, '437000');
    expect(aqhas).toEqual([its('a-aqha', '437000')]);
    expect(withAssociation(aqhas, APHA, true, both, 'AT1')).toEqual([its('a-apha', 'AT1'), its('a-aqha', '437000')]);
  });

  it('leaves an open class with none checked', () => {
    expect(withAssociation([its('a-aqha', '437000')], AQHA, false, both, null)).toEqual([its(null)]);
  });
});
