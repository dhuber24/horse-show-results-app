/**
 * An association's class list, on the Classes tab of a show's Divisions, Events & Classes
 * step (2026-12-23, migration 239): how a name is matched to one the day has, and what
 * the panel says a class added from the list gets.
 */
import { describe, expect, it } from '@jest/globals';

import { catalogIntro, nameKey, type ClassCatalog } from './class-catalogs';

const PTHA: ClassCatalog = {
  association_id: 'a-ptha',
  association_code: 'PtHA',
  association_name: 'Pinto Horse Association of America',
  association_type: 'breed',
  gives_codes: true,
  source_year: 2026,
  classes: [],
};

describe('a class name', () => {
  it('folds case and spacing, as the backend does', () => {
    expect(nameKey('  Open   Reining ')).toBe('open reining');
    expect(nameKey('OPEN REINING')).toBe(nameKey('Open Reining'));
    expect(nameKey('Open Reining')).not.toBe(nameKey('Non Pro Reining'));
  });
});

describe('what the panel says a class added gets', () => {
  it('its code, from a list that gives them', () => {
    expect(catalogIntro(PTHA)).toBe(
      'From PtHA’s 2026 class list. Press + to put a class on the schedule, with its PtHA code. If this show doesn’t have its division or event yet, that is added too. Remove the class below and it comes back here.',
    );
  });

  it('no code, from one that gives none', () => {
    const said = catalogIntro({ ...PTHA, association_code: 'NRHA', gives_codes: false, source_year: null });
    expect(said).toMatch(/^From NRHA’s class list\. Press \+ to put a class on the schedule\. If/);
    expect(said).not.toContain('code');
  });
});
