import { describe, expect, it } from '@jest/globals';
import { byEvent, daysScheduled, filterStandard, type StandardClass } from './show-standard-classes';

const row = (name: string, event: string, division: string, class_code: string | null = null): StandardClass => ({
  id: name,
  name,
  event,
  division,
  class_code,
});
const TRAIL = row('Amateur Trail', 'Trail', 'Amateur', 'ATC');
const HALTER = row('Open Halter', 'Halter', 'Open');
const names = (rows: StandardClass[]) => rows.map((r) => r.name);

describe('daysScheduled', () => {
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

describe('the list', () => {
  const ROWS = [TRAIL, HALTER, row('Open Trail', 'Trail', 'Open', 'OTC'), row('Amateur Halter', 'Halter', 'Amateur')];
  const all = { division: '', event: '', query: '' };

  it('narrows by division, event and any words of the name or code', () => {
    expect(names(filterStandard(ROWS, all))).toEqual(names(ROWS));
    expect(names(filterStandard(ROWS, { ...all, division: 'Open' }))).toEqual(['Open Halter', 'Open Trail']);
    expect(names(filterStandard(ROWS, { ...all, division: 'Open', event: 'Trail' }))).toEqual(['Open Trail']);
    expect(names(filterStandard(ROWS, { ...all, query: ' halt AMA ' }))).toEqual(['Amateur Halter']);
    expect(names(filterStandard(ROWS, { ...all, query: 'otc' }))).toEqual(['Open Trail']);
  });

  it('is grouped by event, in the order the organization lists them', () => {
    expect(byEvent(ROWS).map((g) => [g.event, names(g.classes)])).toEqual([
      ['Trail', ['Amateur Trail', 'Open Trail']],
      ['Halter', ['Open Halter', 'Amateur Halter']],
    ]);
  });
});
