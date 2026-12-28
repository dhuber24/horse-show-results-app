import { describe, expect, it } from '@jest/globals';

import {
  ALL,
  YOURS,
  alsoDone,
  filterClasses,
  stillOffered,
  type CompanyClass,
  type OfferedClass,
} from './company-classes';

type Page = Parameters<typeof alsoDone>[1];

const held = (name: string, more: Partial<CompanyClass> = {}): CompanyClass => ({
  id: name,
  name,
  division_id: 'Open',
  discipline_id: 'Trail',
  association_code: null,
  class_code: null,
  code_listed: false,
  ...more,
});

type More = { classes?: CompanyClass[]; lacks?: [string, string][]; zones?: [string, string][]; full?: boolean };

/** A page whose rows go by their names. APHA has no class for the pairs of
 *  division and event in `lacks`, and only some zones' for those in `zones`. */
const page = (
  divisions: string[],
  events: string[],
  { classes = [], lacks = [], zones = [], full }: More = {},
): Page => ({
  divisions: divisions.map((name) => ({ id: name, name })) as unknown as Page['divisions'],
  disciplines: events.map((name) => ({ id: name, name, default_score_type: 'placement' })),
  classes,
  no_class: [lacks, zones].flatMap((pairs, i) =>
    pairs.map(([division_id, discipline_id]) => ({ division_id, discipline_id, some_zones: i === 1 })),
  ),
  no_room_for_classes: full,
});

const offered = (code: string, division: string, event: string, yours: boolean[] = [true, true]): OfferedClass => ({
  id: code,
  code,
  name: `${division} ${event}`,
  notes: null,
  division,
  event,
  division_id: yours[0] ? division : null,
  discipline_id: yours[1] ? event : null,
});

describe('alsoDone', () => {
  const before = page(['Open'], ['Trail']);
  const lists = (from: Page, to: Page) => alsoDone('lists', from, to, 'APHA');

  it('names the classes a division or an event created, and counts them past three', () => {
    const names = ['Open Reining', 'A Reining', 'Y Reining', 'NA Reining'].map((n) => held(n));
    const did = (n: number) => lists(before, page(['Open'], ['Trail', 'Reining'], { classes: names.slice(0, n) }));
    expect(did(1)).toEqual({ did: 'Created 1 class on your Classes tab: Open Reining.', none: null });
    expect(did(3)?.did).toBe('Created 3 classes on your Classes tab: Open Reining; A Reining; Y Reining.');
    expect(did(4)?.did).toBe('Created 4 classes on your Classes tab.');
  });

  it('says which event APHA has no class in, for the division added', () => {
    // The owner's own try, 2026-12-27: Western Riding was there already.
    const classes = [held('A Western Riding All Ages', { division_id: 'Amateur', discipline_id: 'Western Riding' })];
    const had = page(['Amateur'], ['Western Riding'], { classes });
    const lacks: [string, string][] = [['Amateur Walk-Trot', 'Western Riding']];
    expect(lists(had, page(['Amateur', 'Amateur Walk-Trot'], ['Western Riding'], { classes, lacks }))).toEqual({
      did: null,
      none: 'APHA has no Western Riding class for Amateur Walk-Trot, so none was created. You can still add one on the Classes tab.',
    });
  });

  it('says it beside the classes that were created', () => {
    const created = held('Showmanship', { division_id: 'Amateur Walk-Trot', discipline_id: 'Showmanship' });
    const events = ['Showmanship', 'Reining', 'Cutting', 'Western Riding', 'Jumping'];
    const none = (n: number) =>
      lists(
        page([], events),
        page(['Amateur Walk-Trot'], events, {
          classes: [created],
          lacks: events.slice(1, n + 1).map((e) => ['Amateur Walk-Trot', e]),
        }),
      )?.none;
    expect(none(1)).toBe('APHA has no Reining class for Amateur Walk-Trot.');
    expect(none(3)).toBe('APHA has no Reining, Cutting or Western Riding class for Amateur Walk-Trot.');
    expect(none(4)).toBe('APHA has no class for Amateur Walk-Trot in 4 of your events.');
  });

  it('goes by the divisions for an event, and counts the two together for several of each', () => {
    const divisions = ['Open', 'A', 'B', 'C', 'D'];
    const none = (events: string[], among: string[]) =>
      lists(
        page(divisions, []),
        page(divisions, events, { lacks: events.flatMap((e) => among.map((d): [string, string] => [d, e])) }),
      )?.none;
    const end = ', so none was created. You can still add one on the Classes tab.';
    expect(none(['Showmanship'], ['Open', 'A'])).toBe(`APHA has no Showmanship class for Open or A${end}`);
    expect(none(['Showmanship'], ['A', 'B', 'C', 'D'])).toBe(
      `APHA has no Showmanship class for 4 of your divisions${end}`,
    );
    expect(none(['Showmanship', 'Cutting'], ['Open', 'A'])).toBe(
      `APHA has no class for 4 combinations of division and event${end}`,
    );
  });

  it('never says APHA has none where it keeps its classes to some zones', () => {
    const zones: [string, string][] = [
      ['Youth', 'In-Hand Trail'],
      ['Youth', 'Longe Line'],
    ];
    const said = 'only in some zones, so those were not created.';
    expect(lists(page(['Youth'], []), page(['Youth'], ['In-Hand Trail'], { zones: zones.slice(0, 1) }))).toEqual({
      did: null,
      none: `APHA allows its In-Hand Trail classes for Youth ${said} You can still add one on the Classes tab.`,
    });
    const both = page(['Youth', 'Open'], ['In-Hand Trail', 'Longe Line'], { zones, lacks: [['Open', 'Longe Line']] });
    expect(lists(page([], ['In-Hand Trail', 'Longe Line']), both)?.none).toBe(
      `APHA has no Longe Line class for Open, so none was created. APHA allows its In-Hand Trail and Longe Line classes for Youth ${said} You can still add one on the Classes tab.`,
    );
  });

  it('says nothing of the ones that had no class before, nor while the other list is empty', () => {
    const lacks: [string, string][] = [['Open', 'Showmanship']];
    const had = page(['Open'], ['Showmanship'], { lacks });
    const trail = held('Open Trail');
    expect(lists(had, page(['Open'], ['Showmanship', 'Trail'], { lacks, classes: [trail] }))?.none).toBeNull();
    expect(lists(page([], []), page(['Open'], []))).toBeNull();
    // Neither created nor lacking: the list has a class of that name already.
    expect(lists(before, page(['Open'], ['Trail', 'Reining']))?.none).toBe(
      'No classes were created: your list has them already.',
    );
  });

  it('says nothing of a rename, new ages or a removal', () => {
    const one = { classes: [held('One')] };
    expect(lists(before, before)).toBeNull();
    expect(lists(page(['Open', 'Youth'], ['Trail'], one), before)).toBeNull();
    expect(alsoDone('classes', before, page(['Open'], ['Trail'], one), 'APHA')).toBeNull();
  });

  it('says what a class brought with it', () => {
    const brought = (from: Page, to: Page) => alsoDone('classes', from, to, 'APHA');
    expect(brought(before, page(['Open', 'Youth'], ['Trail', 'Reining']))).toEqual({
      did: 'Also added Youth to your divisions and Reining to your events.',
      none: null,
    });
    expect(brought(page([], ['Trail']), page(['A', 'B', 'C', 'D'], ['Trail']))?.did).toBe(
      'Also added 4 divisions to your divisions.',
    );
  });

  it('says when the list is too full for them', () => {
    expect(lists(before, page(['Open'], ['Trail', 'Reining'], { full: true }))).toEqual({
      did: null,
      none: 'No classes were created, because your list would pass the 1,000 it can hold. Add the ones you want on the Classes tab.',
    });
  });
});

it('narrows to your own divisions and events, or to one by name, and searches name and code', () => {
  const rows = [
    offered('TRL1', 'Open', 'Trail'),
    offered('Y1R', 'Youth', 'Reining', [false, true]),
    offered('WP1', 'Open', 'Western Pleasure', [true, false]),
  ];
  const codes = (division: string, event: string, query = '') =>
    filterClasses(rows, { division, event, query }).map((r) => r.code);
  expect(codes(YOURS, YOURS)).toEqual(['TRL1']);
  expect(codes(ALL, YOURS)).toEqual(['TRL1', 'Y1R']);
  expect(codes('Open', ALL)).toEqual(['TRL1', 'WP1']);
  expect(codes(ALL, ALL, 'pleasure open')).toEqual(['WP1']);
  expect(codes(ALL, ALL, 'y1')).toEqual(['Y1R']);
});

it('takes a class off the association’s list once its code or its name is held', () => {
  const rows = [offered('TRL1', 'Open', 'Trail'), offered('WP1', 'Open', 'Western Pleasure')];
  const code = held('Trail, renamed', { association_code: 'APHA', class_code: 'TRL1' });
  expect(stillOffered(rows, [code, held('open  western pleasure')], 'APHA')).toEqual([]);
  // Another association's code of the same letters is another class.
  expect(stillOffered(rows, [{ ...code, association_code: 'AQHA' }], 'APHA')).toHaveLength(2);
});
