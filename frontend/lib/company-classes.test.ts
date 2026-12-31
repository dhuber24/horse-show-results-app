import { describe, expect, it } from '@jest/globals';

import {
  ALL,
  NOT_ADDED,
  YOURS,
  alsoDone,
  filterClasses,
  stillOffered,
  type CompanyClass,
  type OfferedClass,
} from './company-classes';

type Page = Parameters<typeof alsoDone>[0];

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

/** An organization's lists, whose rows go by their names. */
const page = (divisions: string[], events: string[]): Page => ({
  divisions: divisions.map((name) => ({ id: name, name })) as unknown as Page['divisions'],
  disciplines: events.map((name) => ({ id: name, name, default_score_type: 'placement' })),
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

it('says which division and event a class brought, and counts them past three', () => {
  const before = page(['Open'], ['Trail']);
  expect(alsoDone(before, page(['Open', 'Youth'], ['Trail', 'Reining']))).toBe(
    'Also added Youth to your divisions and Reining to your events.',
  );
  expect(alsoDone(before, page(['Open', 'A', 'B', 'C', 'D'], ['Trail']))).toBe(
    'Also added 4 divisions to your divisions.',
  );
  expect(alsoDone(before, before)).toBeNull();
});

it('says whose a division is when a class brings one the lists had from another association', () => {
  const amateur = (association_code: string) => ({ id: association_code, name: 'Amateur', association_code });
  const lists = (...divisions: object[]) => ({ ...page([], ['Trail']), divisions }) as unknown as Page;
  expect(alsoDone(lists(amateur('APHA')), lists(amateur('APHA'), amateur('AQHA')))).toBe(
    'Also added Amateur (AQHA) to your divisions.',
  );
  const own = { id: 'own', name: 'Amateur', association_code: null };
  expect(alsoDone(lists(amateur('APHA')), lists(amateur('APHA'), own))).toBe(
    'Also added Amateur (your own) to your divisions.',
  );
});

it('narrows to your own divisions and events, the ones not added, or one by name, and searches name and code', () => {
  const rows = [
    offered('TRL1', 'Open', 'Trail'),
    offered('Y1R', 'Youth', 'Reining', [false, true]),
    offered('WP1', 'Open', 'Western Pleasure', [true, false]),
  ];
  const codes = (division: string, event: string, query = '') =>
    filterClasses(rows, { division, event, query }).map((r) => r.code);
  expect(codes(YOURS, YOURS)).toEqual(['TRL1']);
  expect(codes(ALL, YOURS)).toEqual(['TRL1', 'Y1R']);
  expect(codes(NOT_ADDED, ALL)).toEqual(['Y1R']);
  expect(codes(YOURS, NOT_ADDED)).toEqual(['WP1']);
  expect(codes(NOT_ADDED, NOT_ADDED)).toEqual([]);
  expect(codes('Open', ALL)).toEqual(['TRL1', 'WP1']);
  expect(codes(ALL, ALL, 'pleasure open')).toEqual(['WP1']);
  expect(codes(ALL, ALL, 'y1')).toEqual(['Y1R']);
});

it('narrows to one of two divisions of the same name by its id', () => {
  const rows = ['APHA', 'AQHA'].map((whose) => ({ ...offered(whose, 'Amateur', 'Trail'), division_id: `am-${whose}` }));
  expect(filterClasses(rows, { division: 'am-AQHA', event: ALL, query: '' }).map((r) => r.code)).toEqual(['AQHA']);
});

it('takes a class off the association’s list once it is held, by its code or its name', () => {
  const rows = [offered('TRL1', 'Open', 'Trail'), offered('WP1', 'Open', 'Western Pleasure')];
  const code = held('Trail, renamed', { association_code: 'APHA', class_code: 'TRL1' });
  const name = held('open  western pleasure', { association_code: 'APHA' });
  expect(stillOffered(rows, [code, name], 'APHA')).toEqual([]);
  // Another association's of the same code, and one of your own of the same name, are other classes.
  const others = [{ ...code, association_code: 'AQHA' }, held('Open Western Pleasure')];
  expect(stillOffered(rows, others, 'APHA')).toHaveLength(2);
});
