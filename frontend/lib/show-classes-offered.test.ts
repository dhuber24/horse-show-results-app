import { describe, expect, it } from '@jest/globals';
import type { ClassCatalog, ClassCatalogRow } from './class-catalogs';
import { catalogOffered, daysScheduled, standardOffered } from './show-classes-offered';

const TRAIL = { name: 'Amateur Trail', code: 'ATC' };
const HALTER = { name: 'Open Halter', code: null };

describe('the days a class runs on already', () => {
  const on = (class_date: string, class_name: string, ...codes: (string | null)[]) => ({
    class_date,
    class_name,
    associations: codes.map((association_class_code) => ({ association_class_code })),
  });

  it('finds a class by its name, however it is spaced or cased, on each day it runs', () => {
    const daysOf = daysScheduled([on('2027-05-08', 'AMATEUR  trail '), on('2027-05-07', 'Amateur Trail')]);
    expect(daysOf(TRAIL)).toEqual(['2027-05-07', '2027-05-08']);
    expect(daysOf(HALTER)).toEqual([]);
  });

  it('finds one the show has renamed by its code', () => {
    const daysOf = daysScheduled([on('2027-05-07', 'Amateur Trail, Smith Memorial', 'ATC')]);
    expect(daysOf(TRAIL)).toEqual(['2027-05-07']);
  });

  it('does not match a class without a code to others without one', () => {
    expect(daysScheduled([on('2027-05-07', 'Reining', null)])(HALTER)).toEqual([]);
    // Nor a list read from a payload that carries no associations.
    expect(daysScheduled([{ class_name: 'Reining', class_date: '2027-05-07' }])(TRAIL)).toEqual([]);
  });
});

describe('a class to add', () => {
  const row = {
    id: 'c-1',
    division: 'Amateur',
    division_id: 'd-am',
    discipline_id: null,
  };
  const offered = {
    id: 'c-1',
    code: 'ATC',
    name: 'Amateur Trail',
    division: 'Amateur',
    event: 'Trail',
    division_id: 'd-am',
    discipline_id: null,
  };

  it('is the organization’s, with its code', () => {
    const its = { ...row, name: 'Amateur Trail', event: 'Trail', class_code: 'ATC', association_code: 'APHA' };
    expect(standardOffered({ classes: [its], left_out: [] })).toEqual([{ ...offered, association_code: 'APHA' }]);
  });

  it('is on an association’s list, under what it is called and goes in on this show', () => {
    const its: ClassCatalogRow = {
      ...row,
      code: 'ATC',
      name: 'Trail',
      division: 'Amateur All Ages',
      class_name: 'Amateur Trail',
      goes_in: 'Amateur',
      event: 'Trail',
      sort_order: 1,
      notes: null,
    };
    const list = (...classes: ClassCatalogRow[]) => ({ classes }) as ClassCatalog;
    expect(catalogOffered(list(its))).toEqual([offered]);
    // A few of PtHA's have names that read as no event.
    expect(catalogOffered(list({ ...its, event: null }))[0].event).toBe('No event named');
  });
});
