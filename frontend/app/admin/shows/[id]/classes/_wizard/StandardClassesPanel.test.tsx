// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import type { Scheduled, StandardClass, StandardClasses } from '@/lib/show-standard-classes';
import StandardClassesPanel from './StandardClassesPanel';

/**
 * The organization's standard classes on the Class Builder. The list has no
 * days: the office gives each class one here, and nothing is put on a day nobody
 * chose. Pinned: which day a press goes to, what leaves the list and what comes
 * back, and when the panel is not drawn at all.
 */

const FRI = '2027-05-07';
const SAT = '2027-05-08';

const row = (name: string, event: string, class_code: string | null = null): StandardClass => ({
  id: `id ${name}`,
  name,
  event,
  division: name.split(' ')[0],
  class_code,
});
const ROWS = [
  row('Amateur Trail', 'Trail', 'ATC'),
  row('Open Trail', 'Trail', 'OTC'),
  row('Open Halter', 'Halter'),
];

type Add = { class_date: string; class_ids: string[] };
let adds: Add[];
/** What the server answers an add with; null creates the classes. */
let refusal: { status: number; detail: string } | null;
/** Holds the next add open until it is called. */
let release: (() => void) | null;

function Builder({ standard, dates, scheduled }: { standard: StandardClasses | null; dates: string[]; scheduled: Scheduled[] }) {
  const [classes, setClasses] = useState(scheduled);
  const server = useState(() => {
    const onFile = [...scheduled];
    global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
      expect(String(url)).toBe('/api/shows/s1/classes/standard');
      const body = JSON.parse((init as { body: string }).body) as Add;
      adds.push(body);
      if (adds.length === 1 && release) await new Promise<void>((done) => (release = done));
      if (refusal) {
        return { ok: false, status: refusal.status, json: async () => ({ detail: refusal?.detail }) } as Response;
      }
      for (const id of body.class_ids) {
        const { name, class_code } = standard!.classes.find((r) => r.id === id)!;
        onFile.push({
          class_name: name,
          class_date: body.class_date,
          associations: class_code ? [{ association_class_code: class_code }] : [],
        });
      }
      return { ok: true, status: 201, json: async () => [] } as unknown as Response;
    }) as unknown as typeof fetch;
    return onFile;
  })[0];
  return (
    <>
      <StandardClassesPanel
        showId="s1"
        dates={dates}
        standard={standard}
        startOpen={scheduled.length === 0 && standard?.classes.length !== 0}
        classes={classes}
        divisionsHref="/admin/shows/s1/setup/divisions-events"
        onAdded={async () => setClasses([...server])}
      />
      <button type="button" onClick={() => setClasses([])}>
        Clear the schedule
      </button>
    </>
  );
}

const open = (
  { classes = ROWS, not_on_show = 0 }: Partial<StandardClasses> = {},
  dates = [FRI, SAT],
  scheduled: Scheduled[] = [],
) => render(<Builder standard={{ classes, not_on_show }} dates={dates} scheduled={scheduled} />);

const panel = () => screen.queryByRole('region', { name: 'Your standard classes' });
const chips = () => screen.queryAllByRole('button', { name: /^Add (?!all)/ }).map((b) => b.getAttribute('aria-label'));
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const pickDay = (iso: string) => userEvent.selectOptions(screen.getByRole('combobox', { name: 'Day' }), iso);

beforeEach(() => {
  adds = [];
  refusal = null;
  release = null;
});

describe('on a show of several days', () => {
  it('puts a class on the day chosen, and takes it off the list', async () => {
    open();
    expect(screen.getByText('3 not on the schedule')).toBeTruthy();
    expect(chips()).toEqual(['Add Amateur Trail, ATC', 'Add Open Trail, OTC', 'Add Open Halter']);

    await pickDay(SAT);
    await press('Add Open Trail, OTC');
    await waitFor(() => expect(chips()).toEqual(['Add Amateur Trail, ATC', 'Add Open Halter']));
    expect(adds).toEqual([{ class_date: SAT, class_ids: ['id Open Trail'] }]);
    expect(screen.getByRole('status').textContent).toBe('Added Open Trail on Sat, May 8.');
    expect(screen.getByText('2 not on the schedule')).toBeTruthy();
  });

  it('adds an event, or everything listed, in one request that names the day', async () => {
    open();
    await press('Add all 2 Trail on Fri, May 7');
    await waitFor(() => expect(chips()).toEqual(['Add Open Halter']));
    expect(adds).toEqual([{ class_date: FRI, class_ids: ['id Amateur Trail', 'id Open Trail'] }]);

    await press('Clear the schedule');
    await press('+ Add all 3 on Fri, May 7');
    await waitFor(() => expect(screen.getByText('all on the schedule')).toBeTruthy());
    expect(adds[1].class_ids).toHaveLength(3);
    expect(screen.getByText('All of them are on the schedule.')).toBeTruthy();
  });

  it('keeps each press on the day it was made on', async () => {
    release = () => undefined;
    open();
    await press('Add Amateur Trail, ATC');
    await pickDay(SAT);
    await press('Add Open Trail, OTC');
    await press('Add Open Halter');
    expect(adds).toHaveLength(1);
    release();
    await waitFor(() => expect(chips()).toEqual([]));
    expect(adds).toEqual([
      { class_date: FRI, class_ids: ['id Amateur Trail'] },
      { class_date: SAT, class_ids: ['id Open Trail', 'id Open Halter'] },
    ]);
  });

  it('lists a class again for another day only when asked', async () => {
    open({}, [FRI, SAT], [{ class_name: 'open halter', class_date: FRI }]);
    // A show with a schedule is here to read it, so the list is folded.
    await press(/^Your standard classes/);
    expect(chips()).toEqual(['Add Amateur Trail, ATC', 'Add Open Trail, OTC']);
    // It runs on Friday, the day chosen: there is nothing to run again.
    const again = () => screen.queryByRole('checkbox', { name: /already on another day/ });
    expect(again()).toBeNull();

    await pickDay(SAT);
    await userEvent.click(again()!);
    expect(chips()).toContain('Add Open Halter, also on Fri, May 7');
    await press('Add Open Halter, also on Fri, May 7');
    await waitFor(() => expect(chips()).toHaveLength(2));
    expect(adds).toEqual([{ class_date: SAT, class_ids: ['id Open Halter'] }]);
  });

  it('says why a class was refused, and keeps it on the list', async () => {
    open();
    refusal = { status: 409, detail: 'Already on the schedule on Friday, May 7: Open Halter.' };
    await press('Add Open Halter');
    expect((await screen.findByRole('alert')).textContent).toBe(refusal.detail);
    expect(chips()).toContain('Add Open Halter');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('on a show of one day', () => {
  const scheduled = ROWS.map((r) => ({ class_name: r.name, class_date: FRI }));

  it('is not drawn while the schedule has every one', () => {
    open({}, [FRI], scheduled);
    expect(panel()).toBeNull();
  });

  it('offers one taken off, with no day to choose', async () => {
    open({}, [FRI], scheduled.slice(1));
    await press(/^Your standard classes/);
    expect(chips()).toEqual(['Add Amateur Trail, ATC']);
    expect(screen.queryByRole('combobox')).toBeNull();
    await press('Add Amateur Trail, ATC');
    expect((await screen.findByRole('status')).textContent).toBe('Added Amateur Trail.');
    expect(adds).toEqual([{ class_date: FRI, class_ids: ['id Amateur Trail'] }]);
  });
});

describe('the list itself', () => {
  it('is not drawn for an organization that has none, and says when it could not be read', () => {
    const { unmount } = open({ classes: [] });
    expect(panel()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
    render(<Builder standard={null} dates={[FRI, SAT]} scheduled={[]} />);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
  });

  const leftOut = () => screen.getByRole('button', { name: 'Divisions & Events' }).closest('p')!.textContent;

  it('counts the ones this show has no division or event for, and says where to add those', () => {
    open({ not_on_show: 2 });
    expect(leftOut()).toBe(
      '2 more are in divisions or events this show doesn’t have. Add those on Divisions & Events, and the classes appear here.',
    );
  });

  it('says so where none of them fits the show, with nothing else to press', async () => {
    open({ classes: [], not_on_show: 1 });
    await press('Your standard classes none in this show’s divisions and events');
    expect(leftOut()).toBe(
      '1 is in a division or event this show doesn’t have. Add that on Divisions & Events, and the class appears here.',
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/on the schedule/)).toBeNull();
  });

  it('folds its events and has boxes to narrow it once it is long', async () => {
    const events = ['Trail', 'Halter', 'Reining'];
    const many = events.flatMap((event) => Array.from({ length: 21 }, (_, i) => row(`${i % 2 ? 'Open' : 'Youth'} ${event} ${i}`, event)));
    open({ classes: many });
    expect(chips()).toEqual([]);
    await press('Halter (21)');
    expect(chips()).toHaveLength(21);

    // Narrowed to one event, there is nothing to fold.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Show event' }), 'Reining');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Show division' }), 'Open');
    expect(chips()).toHaveLength(10);
    await press('+ Add all 10 on Fri, May 7');
    await waitFor(() => expect(screen.getByText('No class left to add matches.')).toBeTruthy());
    expect(adds[0].class_ids).toHaveLength(10);
    expect(within(panel()!).getByRole('status').textContent).toBe('Added 10 classes on Fri, May 7.');
  });
});
