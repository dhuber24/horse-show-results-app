/**
 * A body's class list in the Class Builder (2026-12-23, migration 239).
 *
 * The office picks classes from the list of the breed association the show
 * runs under, or of a club that sanctions it. Pinned here: how the list is
 * searched, which names a day already has, and what the panel tells the office
 * a picked class gets: a code only from the breed association's own list.
 */
import { describe, expect, it } from '@jest/globals';

import {
  catalogDivisions,
  catalogIntro,
  catalogLabel,
  filterCatalog,
  nameKey,
  namesOnDay,
  type ClassCatalog,
  type ClassCatalogRow,
} from './class-catalogs';

function aRow(overrides: Partial<ClassCatalogRow>): ClassCatalogRow {
  return {
    id: overrides.name ?? 'row',
    code: null,
    name: 'Trail',
    division: 'Open',
    sort_order: 1,
    notes: null,
    class_name: overrides.name ?? 'Trail',
    ...overrides,
  };
}

const PTHA: ClassCatalog = {
  association_id: 'a-ptha',
  association_code: 'PtHA',
  association_name: 'Pinto Horse Association of America',
  association_type: 'breed',
  gives_codes: true,
  source_year: 2026,
  classes: [
    aRow({ code: '00100', name: 'OP - Halter Mares, ST Type Horse, Weanling/Yearling', division: 'Open' }),
    aRow({ code: '00198', name: 'AM - Halter Mares, ST Type Horse, Weanling /Yearling', division: 'Amateur' }),
    aRow({ code: '01500', name: 'OP - Western Pleasure, Horse', division: 'Open' }),
  ],
};

const NRHA: ClassCatalog = {
  association_id: 'a-nrha',
  association_code: 'NRHA',
  association_name: 'National Reining Horse Association',
  association_type: 'club',
  gives_codes: false,
  source_year: 2026,
  classes: [
    aRow({ name: 'Non Pro Reining', division: 'Non Pro' }),
    aRow({ name: 'Open Reining', division: 'Open' }),
  ],
};

describe('searching a list', () => {
  it('gives the divisions in the order the list does', () => {
    expect(catalogDivisions(PTHA)).toEqual(['Open', 'Amateur']);
  });

  it('narrows to a division, and finds every word of a search anywhere, code included', () => {
    expect(filterCatalog(PTHA.classes, { division: 'Amateur', query: '' }).map((r) => r.code)).toEqual(['00198']);
    expect(filterCatalog(PTHA.classes, { division: '', query: 'halter op' }).map((r) => r.code)).toEqual(['00100']);
    expect(filterCatalog(PTHA.classes, { division: '', query: '015' }).map((r) => r.code)).toEqual(['01500']);
    expect(filterCatalog(NRHA.classes, { division: '', query: 'reining' })).toHaveLength(2);
  });
});

describe('a day already running a name', () => {
  it('folds case and spacing, as the backend does', () => {
    expect(nameKey('  Open   Reining ')).toBe('open reining');
    const taken = namesOnDay(
      [
        { class_name: 'Open Reining', class_date: '2027-03-06' },
        { class_name: 'Non Pro Reining', class_date: '2027-03-07' },
      ],
      '2027-03-06',
    );
    expect(taken.has(nameKey('OPEN REINING'))).toBe(true);
    expect(taken.has(nameKey('Non Pro Reining'))).toBe(false);
  });
});

describe('what the panel says a pick gets', () => {
  it('a code from the breed association the show runs under', () => {
    expect(catalogIntro(PTHA)).toContain('with its PtHA code');
  });

  it('no code from a sanctioning club', () => {
    expect(catalogIntro(NRHA)).toBe(
      'NRHA sanctions this show. A class picked from its list is created under its division and event, without a code.',
    );
  });

  it('no code from a breed list that is not the show\'s, nor from a list that has none', () => {
    expect(catalogIntro({ ...PTHA, gives_codes: false })).toBe(
      "This show doesn't run under PtHA, so a class picked from its list carries no code.",
    );
    expect(catalogIntro({ ...NRHA, association_code: 'ApHC', association_type: 'breed' })).toContain(
      'gives its classes no codes',
    );
  });

  it('names the list, or every list when there are several', () => {
    expect(catalogLabel([PTHA])).toBe("Add classes from PtHA's class list");
    expect(catalogLabel([PTHA, NRHA])).toBe('Add classes from a class list (PtHA, NRHA)');
  });
});
