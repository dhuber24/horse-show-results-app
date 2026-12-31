/**
 * A show's classes in days and in running order, with their numbers, as its Divisions,
 * Events & Classes step works on them. What the server enforces is in
 * `backend/class_numbers.py`; this is the same rules said before anything is sent.
 */
import { describe, expect, it } from '@jest/globals';
import {
  byDay,
  daysRunning,
  goesWith,
  inRunningOrder,
  lostWith,
  moved,
  numberProblem,
  renumbered,
  repeatedInWords,
  ringSplit,
  runningNumbers,
  sharedNumbers,
  showDays,
  type ShowClass,
} from './show-schedule';

const [THU, FRI] = ['2027-05-06', '2027-05-07'];

const aClass = (class_number: string, class_name: string, more: Partial<ShowClass> = {}): ShowClass => ({
  id: class_name,
  ring_id: null,
  discipline_id: 'e-1',
  division_id: 'd-1',
  class_number,
  class_name,
  class_date: THU,
  sort_order: 1,
  entered_by_qualification: false,
  ...more,
});
const ids = (classes: ShowClass[]) => classes.map((c) => c.id);

// The bill's own numbers: a "5N" beside its class, and a Grand & Reserve it printed none for.
const SNAFFLE = aClass('39', 'Snaffle Bit', { class_date: FRI, sort_order: 1 });
const NSBA = aClass('5N', 'Pleasure NSBA', { class_date: FRI, sort_order: 2 });
const GRAND = aClass('', 'Grand & Reserve', { class_date: FRI, sort_order: 3, entered_by_qualification: true });
const BAREBACK = aClass('108', 'Bareback');
const SHOW = [GRAND, NSBA, SNAFFLE, BAREBACK];

describe('days and the order in them', () => {
  it('are every day from the first to the last, over the end of a month', () => {
    expect(showDays('2027-02-27', '2027-03-01')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01']);
    expect(showDays(THU, THU)).toEqual([THU]);
  });

  it('put the classes by day, then by place', () => {
    expect(ids(inRunningOrder(SHOW))).toEqual(['Bareback', 'Snaffle Bit', 'Pleasure NSBA', 'Grand & Reserve']);
    expect(byDay(SHOW).map(([day, its]) => [day, its.length])).toEqual([
      [THU, 1],
      [FRI, 3],
    ]);
  });

  it('move a class within its own day, and leave the others’', () => {
    expect(ids(moved(SHOW, FRI, 2, 0))).toEqual(['Bareback', 'Grand & Reserve', 'Snaffle Bit', 'Pleasure NSBA']);
    expect(ids(moved(SHOW, FRI, 0, 1))).toEqual(['Bareback', 'Pleasure NSBA', 'Snaffle Bit', 'Grand & Reserve']);
  });
});

describe('numbers', () => {
  it('run 1 to N over the show, and skip a class entered by qualifying', () => {
    expect(runningNumbers(inRunningOrder([...SHOW, aClass('9', 'Last', { class_date: FRI, sort_order: 4 })]))).toEqual([
      '1',
      '2',
      '3',
      '',
      '4',
    ]);
    // The Grand & Reserve has none now, and would have none.
    expect(renumbered(SHOW)).toBe(3);
    expect(renumbered([aClass('1', 'One'), aClass('2', 'Two', { sort_order: 2 })])).toBe(0);
  });

  it('that two classes have are named once, as first spelled', () => {
    const { spelled, has } = sharedNumbers([
      ...SHOW,
      aClass(' 5n', 'Another', { class_date: FRI, sort_order: 5 }),
      aClass('', 'Second with none', { class_date: FRI, sort_order: 6 }),
    ]);
    expect(spelled).toEqual(['5N']);
    expect(has('5n ')).toBe(true);
    expect(has('39')).toBe(false);
    expect(has('')).toBe(false);
  });

  it('cannot be typed twice, and the class with it is named with its day', () => {
    expect(numberProblem(SHOW, BAREBACK, ' 5n ')).toBe(
      '#5n is already Pleasure NSBA (May 7). Pick another number, or leave it blank.',
    );
    expect(numberProblem(SHOW, BAREBACK, '108')).toBeNull();
    expect(numberProblem(SHOW, BAREBACK, '  ')).toBeNull();
  });
});

describe('one class of a name a day', () => {
  it('finds the days that have it, however it is spaced or cased', () => {
    expect(daysRunning(SHOW, ' snaffle  BIT', [THU, FRI])).toEqual([FRI]);
    expect(daysRunning(SHOW, 'Trail', [THU, FRI])).toEqual([]);
  });
});

describe('what is said', () => {
  it('of a day’s rings, those with a class in it', () => {
    const rings = [
      { id: 'r1', name: 'Main Arena' },
      { id: 'r2', name: 'Covered Arena' },
      { id: 'r3', name: 'Round Pen' },
    ];
    const inRing = (ring_id: string, name: string) => aClass('', name, { ring_id });
    expect(ringSplit([inRing('r2', 'a'), inRing('r1', 'b'), inRing('r1', 'c')], rings)).toBe(
      'Main Arena: 2, Covered Arena: 1',
    );
  });

  it('of what goes with a class removed', () => {
    const lost = (more: Partial<ShowClass>) => lostWith(aClass('1', 'Trail', more));
    expect(goesWith(BAREBACK)).toEqual([]);
    expect(lost({})).toBeNull();
    expect(lost({ entry_count: 1 })).toBe('Its 1 entry goes with it.');
    expect(lost({ entry_count: 3 })).toBe('Its 3 entries go with it.');
    expect(lost({ entry_fee_cents: 2000 })).toBe('Its fee goes with it.');
    // Free is an answer somebody gave too.
    expect(lost({ is_free: true })).toBe('Its fee goes with it.');
    expect(lost({ entry_count: 2, placed_count: 2, judging_system_id: 'j', pattern_id: 'p' })).toBe(
      'Its 2 entries, placings, judging card and pattern go with it.',
    );
  });

  it('of classes run again, with any the day had', () => {
    const said = (class_ids: string[], already: string[]) => repeatedInWords({ class_date: FRI, class_ids, already });
    expect(said(['a'], [])).toEqual({ text: 'Added 1 class on Fri, May 7, at the end of the day.', short: false });
    expect(said(['a', 'b'], ['Trail'])).toEqual({
      text: 'Added 2 classes on Fri, May 7, at the end of the day. Trail runs that day already.',
      short: true,
    });
    expect(said([], ['Trail', 'Halter'])).toEqual({
      text: 'Nothing was added on Fri, May 7. Trail, Halter run that day already.',
      short: true,
    });
    expect(said([], ['a', 'b', 'c', 'd']).text).toContain('4 classes of the same names run that day already.');
  });
});
