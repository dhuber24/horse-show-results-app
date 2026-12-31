// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import { byName, pairsOf, sameOwner, toldApartBy, withWhose, type ListRow } from './company-lists';

/** "Amateur APHA" is APHA's Amateur, "Trail NSBA" that club's Trail, and "Open" the
 *  organization's own. */
const row = (id: string): ListRow => {
  const [, name, association_code = null] = /^(.*?)(?: ([A-Z]{4}))?$/.exec(id)!;
  return { id, name, association_code };
};
const rows = (...ids: string[]) => ids.map(row);
const ids = (list: ListRow[]) => list.map((r) => r.id);

describe('whose each record on an organization’s lists is', () => {
  it('stands those of one name together, the organization’s own first', () => {
    const list = rows('Youth APHA', 'Amateur AQHA', 'Open', 'Amateur Masters APHA', 'Amateur', 'Amateur APHA');
    expect(ids(list.sort(byName))).toEqual([
      'Amateur',
      'Amateur APHA',
      'Amateur AQHA',
      'Amateur Masters APHA',
      'Open',
      'Youth APHA',
    ]);
  });

  it('has a name once for each association, and once as the organization’s own', () => {
    expect(sameOwner('APHA', 'APHA')).toBe(true);
    expect(sameOwner(null, undefined)).toBe(true);
    expect(sameOwner('APHA', 'AQHA')).toBe(false);
    expect(sameOwner(null, 'AQHA')).toBe(false);
  });

  it('says whose a row is only where the list has its name more than once', () => {
    const list = rows('Jr. APHA', 'jr AQHA', 'Jr', 'Youth APHA', 'Open');
    const whose = toldApartBy(list);
    // Told apart as the save matches them, so "Jr." is "jr".
    expect(list.map((r) => withWhose(r.name, whose(r)))).toEqual([
      'Jr. (APHA)',
      'jr (AQHA)',
      'Jr (your own)',
      'Youth',
      'Open',
    ]);
  });
});

describe('a division in an event', () => {
  const pairs = (divisions: string[], events: string[]) =>
    pairsOf(rows(...divisions), rows(...events)).map((p) => `${p.division_id} in ${p.discipline_id}`);

  it('is every one of an association’s in every event of its own, event by event', () => {
    expect(pairs(['Open APHA', 'Amateur APHA'], ['Trail APHA', 'Halter APHA'])).toEqual([
      'Open APHA in Trail APHA',
      'Amateur APHA in Trail APHA',
      'Open APHA in Halter APHA',
      'Amateur APHA in Halter APHA',
    ]);
  });

  it('is never one association’s in another’s event, a club’s in a breed’s, or your own in either', () => {
    const divisions = ['Amateur APHA', 'Amateur AQHA', 'Non Pro NRHA', 'Small Fry'];
    expect(pairs(divisions, ['Trail APHA', 'Trail AQHA', 'Reining NRHA', 'Costume'])).toEqual([
      'Amateur APHA in Trail APHA',
      'Amateur AQHA in Trail AQHA',
      'Non Pro NRHA in Reining NRHA',
      'Small Fry in Costume',
    ]);
    expect(pairs(['Walk-Trot APHA'], ['Boxing AQHA'])).toEqual([]);
  });
});
