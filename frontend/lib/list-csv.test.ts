// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';

import { csvRecords, csvTemplate, MAX_LIST_ROWS, parseListCsv, templateFileName, templateHref } from './list-csv';

const row = (name: string, age_min: number | null = null, age_max: number | null = null) => ({
  name,
  age_min,
  age_max,
});

describe('csvRecords', () => {
  it('keeps commas, doubled quotes and line breaks inside a quoted cell, and counts lines past them', () => {
    const text = '"Youth 14-18, Novice",14,18\n"The ""Big"" One"\n"Walk\nTrot",,\nLast';
    expect(csvRecords(text)).toEqual([
      { line: 1, cells: ['Youth 14-18, Novice', '14', '18'] },
      { line: 2, cells: ['The "Big" One'] },
      { line: 3, cells: ['Walk\nTrot', '', ''] },
      { line: 5, cells: ['Last'] },
    ]);
  });

  it('drops a byte-order mark and reads Windows and old Mac line endings', () => {
    expect(csvRecords('\uFEFFOpen\r\nAmateur\rYouth\r\n')).toEqual([
      { line: 1, cells: ['Open'] },
      { line: 2, cells: ['Amateur'] },
      { line: 3, cells: ['Youth'] },
    ]);
  });
});

describe('parseListCsv', () => {
  it('reads each template back to its example rows', () => {
    expect(parseListCsv('division', csvTemplate('division'), [])).toEqual({
      rows: [row('Open'), row('Amateur', 19), row('Jr.', 11, 13)],
      existing: [],
      problems: [],
      refused: null,
    });
    expect(parseListCsv('event', csvTemplate('event'), [])).toEqual({
      rows: [row('Halter'), row('Showmanship'), row('Western Pleasure')],
      existing: [],
      problems: [],
      refused: null,
    });
  });

  it('reads a file with no heading as names, then the ages', () => {
    const result = parseListCsv('division', 'Open\nAmateur,19\n  Jr.   11 & Under ,,11\n', []);
    expect(result.rows).toEqual([row('Open'), row('Amateur', 19), row('Jr. 11 & Under', null, 11)]);
    expect(result.problems).toEqual([]);
  });

  it('finds the columns by their headings, in any order, and ignores the rest', () => {
    const text = 'Notes,Youngest,Division Name,Oldest\nfor kids,11,Jr.,13\n,,Open,\n';
    expect(parseListCsv('division', text, []).rows).toEqual([row('Jr.', 11, 13), row('Open')]);
    // A column headed as something else is not an age.
    expect(parseListCsv('division', 'Division,Fee\nAmateur,25\n', []).rows).toEqual([row('Amateur')]);
    // Headed over the names alone, the ages are where the template has them.
    expect(parseListCsv('division', 'Division\nJr.,11,13\nOpen\n', []).rows).toEqual([row('Jr.', 11, 13), row('Open')]);
  });

  it('takes no ages for an event', () => {
    expect(parseListCsv('event', 'Halter,5,10\n', []).rows).toEqual([row('Halter')]);
  });

  it('skips blank rows and lines starting with #, and still counts them', () => {
    const result = parseListCsv('event', '# Our events\n\nHalter\n , \n  # not this one\nTrail\n,5\n', []);
    expect(result.rows).toEqual([row('Halter'), row('Trail')]);
    expect(result.problems).toEqual(['Line 7: no event name.']);
  });

  it('leaves alone a name of your own already on the list, however it is spelled', () => {
    const held = [{ name: 'Jr.' }, { name: 'Open' }, { name: 'Amateur', association_code: 'APHA' }];
    const result = parseListCsv('division', 'Division\nJR\nopen\nAmateur\n', held, ['APHA']);
    // APHA's Amateur is not yours, so yours goes beside it.
    expect(result.rows).toEqual([row('Amateur')]);
    expect(result.existing).toEqual(['JR', 'open']);
  });

  it('uses the first of a name the file has twice', () => {
    const result = parseListCsv('division', 'Division\nJr.,11,13\nJR,12,14\n', []);
    expect(result.rows).toEqual([row('Jr.', 11, 13)]);
    expect(result.problems).toEqual(['Line 3: “JR” is in the file twice — the first is used.']);
  });

  it('names each line it cannot use, with why', () => {
    const long = 'x'.repeat(101);
    const text = [
      'Division,Rider Age From,Rider Age To',
      'Unassigned',
      'Jr.,eleven,13',
      'Sr.,0,',
      'Youth,12.5,',
      'Teen,18,13',
      long,
      'Amateur,19,',
    ].join('\n');
    const result = parseListCsv('division', text, []);
    expect(result.rows).toEqual([row('Amateur', 19)]);
    expect(result.problems).toEqual([
      'Line 2: “Unassigned” is kept for classes a show bill gave no division — pick another name.',
      'Line 3: Jr. — a rider age is a whole number from 1 to 120, or blank.',
      'Line 4: Sr. — a rider age is a whole number from 1 to 120, or blank.',
      'Line 5: Youth — a rider age is a whole number from 1 to 120, or blank.',
      'Line 6: Teen — the youngest age is older than the oldest.',
      `Line 7: “${'x'.repeat(40)}…” is longer than 100 characters.`,
    ]);
    expect(result.refused).toBeNull();
  });

  it('refuses the other list’s file by its heading', () => {
    expect(parseListCsv('division', 'Event\nHalter\n', [])).toEqual({
      rows: [],
      existing: [],
      problems: [],
      refused: 'This file is headed “Event” — upload it under Events.',
    });
    expect(parseListCsv('event', csvTemplate('division'), []).refused).toBe(
      'This file is headed “Division” — upload it under Divisions.',
    );
  });

  // What `ExportButton` saves for each list, with whose each name is first.
  const divisions = 'Association,Division,Rider Age From,Rider Age To\nAPHA,Youth,,18\nAQHA,Youth,,18\n,Small Fry,,9\n';
  const events = 'Association,Event\nAPHA,Trail\n';

  it('gives each row of an exported list back to its association', () => {
    const [paint, quarter, own] = [
      { ...row('Youth', null, 18), association: 'APHA' },
      { ...row('Youth', null, 18), association: 'AQHA' },
      row('Small Fry', null, 9),
    ];
    expect(parseListCsv('division', divisions, [], ['APHA', 'AQHA']).rows).toEqual([paint, quarter, own]);
    // What the list still has is left alone, one of an association's no longer on offer too.
    const held = [{ name: 'Youth', association_code: 'AQHA' }, { name: 'Small Fry' }];
    const again = parseListCsv('division', divisions, held, ['APHA']);
    expect(again.rows).toEqual([paint]);
    expect(again.existing).toEqual(['Youth (AQHA)', 'Small Fry']);
    expect(again.problems).toEqual([]);
  });

  it('takes a row marked with anybody else’s as your own', () => {
    const result = parseListCsv('division', divisions, [], ['aqha']);
    expect(result.rows).toEqual([
      row('Youth', null, 18),
      { ...row('Youth', null, 18), association: 'aqha' },
      row('Small Fry', null, 9),
    ]);
    expect(parseListCsv('event', 'Association,Event\nWSCA,Trail\n,trail\n', []).problems).toEqual([
      'Line 3: “trail” is in the file twice — the first is used.',
    ]);
  });

  it('finds an exported list’s columns by their headings, and refuses the other list’s', () => {
    expect(parseListCsv('event', events, []).rows).toEqual([row('Trail')]);
    expect(parseListCsv('event', divisions, []).refused).toBe(
      'This file is headed “Division” — upload it under Divisions.',
    );
    expect(parseListCsv('division', events, []).refused).toBe('This file is headed “Event” — upload it under Events.');
    // One with a column of each, as the exported classes have, is read for its own.
    expect(parseListCsv('event', 'Class,Division,Event\nTrail Open,Open,Trail\n', []).rows).toEqual([row('Trail')]);
  });

  it('refuses a file with nothing in it', () => {
    expect(parseListCsv('division', '', []).refused).toBe('This file has no divisions in it.');
    expect(parseListCsv('event', 'Event\r\n# One event per row.\r\n\r\n', []).refused).toBe(
      'This file has no events in it.',
    );
  });

  it('refuses a file that would take the list past its limit', () => {
    const existing = Array.from({ length: MAX_LIST_ROWS - 1 }, (_, i) => ({ name: `Event ${i + 1}` }));
    expect(parseListCsv('event', 'Halter\n', existing).rows).toEqual([row('Halter')]);
    const result = parseListCsv('event', 'Halter\nTrail\n', existing);
    expect(result.rows).toEqual([]);
    expect(result.refused).toBe('A list holds at most 500 events; this file would make yours 501.');
  });
});

describe('the templates', () => {
  it('download as a CSV file Excel reads as UTF-8', () => {
    expect(templateFileName('division')).toBe('divisions-template.csv');
    expect(templateFileName('event')).toBe('events-template.csv');
    const href = templateHref('division');
    expect(href.startsWith('data:text/csv;charset=utf-8,')).toBe(true);
    const body = decodeURIComponent(href.slice('data:text/csv;charset=utf-8,'.length));
    expect(body).toBe(`\uFEFF${csvTemplate('division')}`);
    expect(body.split('\r\n')[0]).toBe('\uFEFFDivision,Rider Age From,Rider Age To');
    // The line saying how to fill it in asks to be deleted, and is skipped if it is not.
    expect(body.split('\r\n')[1]).toBe(
      '# One division per row. Replace these examples with your own; rider ages may be left blank. Delete this row as well before uploading.',
    );
    expect(csvTemplate('event').split('\r\n')[1]).toBe(
      '# One event per row. Replace these examples with your own. Delete this row as well before uploading.',
    );
  });
});
