// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ComponentProps, ReactElement } from 'react';

import ClassWizardClient, { type ClassItem } from './ClassWizardClient';

/**
 * The Class numbers choice on the Class Builder: system-generated numbers, or
 * numbers the office assigns by hand (`backend/class_numbers.py`).
 *
 * Pinned here: the two choices read as the office worded them; a typed number
 * another class has is refused on that class's row before anything is sent;
 * switching to system-generated numbers asks first, saying how many change;
 * switching to typed numbers changes none, so it does not ask. And the class
 * list around it: its help text above the search, and one Select all box
 * heading the rows' own boxes.
 */

// The grid's scroll box watches its own size; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ROUTER = { refresh: jest.fn(), push: jest.fn() } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(<AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>);

function aClass(id: string, number: string, name: string, date: string, order: number, qualifying = false): ClassItem {
  return {
    id,
    show_id: 's1',
    ring_id: null,
    discipline_id: 'e1',
    division_id: 'd1',
    class_number: number,
    class_name: name,
    class_date: date,
    status: 'SCHEDULED',
    score_type: 'placement',
    entry_fee_cents: 0,
    entered_by_qualification: qualifying,
    sort_order: order,
  };
}

// The bill's numbers: a "5N" beside its class, and a Grand & Reserve class
// the bill printed no number for.
const PRINTED = [
  aClass('c-bareback', '108', 'Bareback 2 & 3 Yr. Old', '2026-12-17', 1),
  aClass('c-snaffle', '39', '2 & 3 Yr. Old Snaffle Bit', '2026-12-18', 2),
  aClass('c-nsba', '5N', 'Western Pleasure NSBA', '2026-12-18', 3),
  aClass('c-grand', '', 'Grand & Reserve Mares', '2026-12-18', 4, true),
];

type Call = { method: string; url: string; body: Record<string, unknown> | null };

function mockBackend(afterSwitch: ClassItem[] = []): Call[] {
  const calls: Call[] = [];
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const url = String(input);
    // The class-list panel asks for the show's lists (`ClassListPicker`, with
    // tests of its own in lib/class-catalogs.test.ts): answered with none, and
    // not counted among the calls this file pins.
    if (url.endsWith('/classes/catalog')) {
      return { ok: true, status: 200, json: async () => [] } as unknown as Response;
    }
    const opts = (init ?? {}) as { method?: string; body?: string };
    const method = opts.method ?? 'GET';
    calls.push({ method, url, body: opts.body ? JSON.parse(opts.body) : null });
    if (method === 'PUT') return { ok: true, status: 204, json: async () => null } as Response;
    if (method === 'PATCH') return { ok: true, status: 200, json: async () => ({}) } as Response;
    return { ok: true, status: 200, json: async () => afterSwitch } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

function renderBuilder(
  classes: ClassItem[],
  numbersAsPrinted: boolean,
  rings: { id: string; name: string; sort_order: number | null }[] = [],
) {
  // No events, divisions or standard library to build from: the grid and its
  // set-up props are not what this file is about, so they are passed as the
  // builder takes them whichever shape that is, through one cast.
  const setUp = {
    initialDisciplines: [],
    initialDivisions: [],
    standardDisciplines: [],
    standardDivisions: [],
    divisionsHref: '/admin/shows/s1/setup/divisions-events',
  } as unknown as Omit<
    ComponentProps<typeof ClassWizardClient>,
    'showId' | 'showStartDate' | 'showEndDate' | 'initialClasses' | 'numbersAsPrinted' | 'rings'
  >;
  return render(
    <ClassWizardClient
      showId="s1"
      showStartDate="2026-12-17"
      showEndDate="2026-12-18"
      {...setUp}
      initialClasses={classes}
      numbersAsPrinted={numbersAsPrinted}
      rings={rings}
    />,
  );
}

const systemChoice = () =>
  screen.getByRole('radio', { name: /System-generated class numbers/ }) as HTMLInputElement;
const manualChoice = () =>
  screen.getByRole('radio', { name: /Assign class numbers manually/ }) as HTMLInputElement;
// Said under the class list only where the numbers are typed.
const DRAG_NOTE = /Dragging a class changes its place in the running order, not its number\./;

const numberBox = (name: string) =>
  screen.getByRole('textbox', { name: `Class number — ${name}` }) as HTMLInputElement;

describe('the Class numbers choice', () => {
  it('offers both ways in the office’s words, with the show’s own one picked', () => {
    mockBackend();
    renderBuilder(PRINTED, true);

    expect(manualChoice().checked).toBe(true);
    expect(systemChoice().checked).toBe(false);
    const group = screen.getByRole('group', { name: 'Class numbers' });
    expect(group.textContent).toContain(
      'GaitDesk will automatically number your classes sequentially as you create them or reorder them. Grand/Reserve classes will never receive a number',
    );
    expect(group.textContent).toContain(
      'You choose class numbers and enter them accordingly, or leave some/all blank',
    );
  });

  it('refuses a number another class has, on the row, without sending it', async () => {
    const calls = mockBackend();
    renderBuilder(PRINTED, true);

    const box = numberBox('Bareback 2 & 3 Yr. Old');
    await userEvent.clear(box);
    await userEvent.type(box, '39{Enter}');

    expect(
      await screen.findByText(
        '#39 is already 2 & 3 Yr. Old Snaffle Bit (Dec 18). Pick another number, or leave it blank.',
      ),
    ).toBeTruthy();
    expect(box.value).toBe('108');
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('counts "5n" as the "5N" another class has', async () => {
    const calls = mockBackend();
    renderBuilder(PRINTED, true);

    const box = numberBox('Bareback 2 & 3 Yr. Old');
    await userEvent.clear(box);
    await userEvent.type(box, '5n{Enter}');

    expect(await screen.findByText(/#5n is already Western Pleasure NSBA/)).toBeTruthy();
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('saves a number nobody has, and lets several classes be blank', async () => {
    const calls = mockBackend();
    renderBuilder(PRINTED, true);

    const box = numberBox('Bareback 2 & 3 Yr. Old');
    await userEvent.clear(box);
    await userEvent.type(box, '38A{Enter}');
    await userEvent.clear(numberBox('2 & 3 Yr. Old Snaffle Bit'));
    await userEvent.tab();

    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    const patches = calls.filter((c) => c.method === 'PATCH');
    expect(patches[0]).toMatchObject({ url: '/api/shows/s1/classes/c-bareback', body: { class_number: '38A' } });
    expect(patches[1]).toMatchObject({ url: '/api/shows/s1/classes/c-snaffle', body: { class_number: '' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('points out a number two classes already share', () => {
    mockBackend();
    renderBuilder([...PRINTED, aClass('c-dup', '39', 'Bareback 2 & 3 Yr. Old (2)', '2026-12-17', 5)], true);

    expect(screen.getByText(/More than one class has #39\./)).toBeTruthy();
    expect(numberBox('2 & 3 Yr. Old Snaffle Bit').getAttribute('aria-invalid')).toBe('true');
    expect(numberBox('Western Pleasure NSBA').getAttribute('aria-invalid')).toBeNull();
  });

  it('asks before switching to system-generated numbers, saying how many change', async () => {
    const renumbered = [
      aClass('c-bareback', '1', 'Bareback 2 & 3 Yr. Old', '2026-12-17', 1),
      aClass('c-snaffle', '2', '2 & 3 Yr. Old Snaffle Bit', '2026-12-18', 2),
      aClass('c-nsba', '3', 'Western Pleasure NSBA', '2026-12-18', 3),
      aClass('c-grand', '', 'Grand & Reserve Mares', '2026-12-18', 4, true),
    ];
    const calls = mockBackend(renumbered);
    renderBuilder(PRINTED, true);
    expect(screen.getByText(DRAG_NOTE)).toBeTruthy();

    await userEvent.click(systemChoice());
    // 108 → 1, 39 → 2, 5N → 3; the Grand & Reserve class keeps having none.
    const confirm = screen.getByRole('group', {
      name: 'Confirm switching to system-generated class numbers',
    });
    expect(confirm.textContent).toContain('3 classes will get a new number');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(manualChoice().checked).toBe(true);

    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);

    await userEvent.click(systemChoice());
    await userEvent.click(screen.getByRole('button', { name: 'Yes, renumber 3' }));

    await waitFor(() => expect(systemChoice().checked).toBe(true));
    expect(screen.queryByText(DRAG_NOTE)).toBeNull();
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({
      url: '/api/shows/s1/classes/numbering',
      body: { class_numbers_as_printed: false },
    });
    // The numbers are labels now, read back from the server.
    expect(screen.queryByRole('textbox', { name: /Class number —/ })).toBeNull();
    expect(await screen.findByText('#1')).toBeTruthy();
  });

  it('switches to typed numbers without asking, keeping every number', async () => {
    const running = [
      aClass('c-one', '1', 'Halter', '2026-12-17', 1),
      aClass('c-two', '2', 'Trail', '2026-12-17', 2),
    ];
    const calls = mockBackend();
    renderBuilder(running, false);

    await userEvent.click(manualChoice());

    await waitFor(() => expect(manualChoice().checked).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({
      body: { class_numbers_as_printed: true },
    });
    expect(numberBox('Halter').value).toBe('1');
    expect(numberBox('Trail').value).toBe('2');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(0);
  });
});

describe('the class list', () => {
  const selectAll = () => screen.getByRole('checkbox', { name: 'Select all' }) as HTMLInputElement;
  const rowBox = (name: string) =>
    screen.getByRole('checkbox', { name: `Select ${name}` }) as HTMLInputElement;

  it('explains its rows above the search bar', () => {
    mockBackend();
    renderBuilder(PRINTED, true);

    const help = screen.getByText(/A class cannot be deleted if there are current entries in it\./);
    const search = screen.getByRole('searchbox', { name: 'Search classes' });
    expect(help.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('selects every class with one Select all box, and clears them with it', async () => {
    mockBackend();
    renderBuilder(PRINTED, true);
    const names = PRINTED.map((c) => c.class_name);

    // Right above the first row's box: nothing selectable comes between them.
    const boxes = screen.getAllByRole('checkbox').filter((b) => /^Select /.test(b.getAttribute('aria-label') ?? b.parentElement?.textContent ?? ''));
    expect(boxes[0]).toBe(selectAll());
    expect(boxes[1]).toBe(rowBox(names[0]));

    await userEvent.click(selectAll());
    expect(names.map((n) => rowBox(n).checked)).toEqual([true, true, true, true]);
    expect(screen.getByText('selected').textContent).toContain('4');
    // Unticking Select all is how a selection is cleared; there is no second way.
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();

    await userEvent.click(selectAll());
    expect(names.map((n) => rowBox(n).checked)).toEqual([false, false, false, false]);
  });

  it('is half ticked while only some classes are, and a press selects the rest', async () => {
    mockBackend();
    renderBuilder(PRINTED, true);

    await userEvent.click(rowBox('Western Pleasure NSBA'));
    expect(selectAll().checked).toBe(false);
    expect(selectAll().indeterminate).toBe(true);

    await userEvent.click(selectAll());
    expect(selectAll().checked).toBe(true);
    expect(selectAll().indeterminate).toBe(false);
    expect(PRINTED.every((c) => rowBox(c.class_name).checked)).toBe(true);
  });

  it('splits each day across the rings as "Ring 1: 2, Ring 2: 1"', () => {
    mockBackend();
    const rings = [
      { id: 'r1', name: 'Ring 1', sort_order: 1 },
      { id: 'r2', name: 'Ring 2', sort_order: 2 },
    ];
    const day = '2026-12-18';
    renderBuilder(
      [
        { ...aClass('a', '1', 'Halter', day, 1), ring_id: 'r1' },
        { ...aClass('b', '2', 'Trail', day, 2), ring_id: 'r2' },
        { ...aClass('c', '3', 'Reining', day, 3), ring_id: 'r1' },
      ],
      false,
      rings,
    );

    expect(screen.getByText('· Ring 1: 2, Ring 2: 1')).toBeTruthy();
  });

  it('asks before moving the selected classes to a ring', async () => {
    const calls = mockBackend();
    const rings = [
      { id: 'r1', name: 'Ring 1', sort_order: 1 },
      { id: 'r2', name: 'Ring 2', sort_order: 2 },
    ];
    const day = '2026-12-18';
    renderBuilder(
      [
        { ...aClass('a', '1', 'Halter', day, 1), ring_id: 'r1' },
        { ...aClass('b', '2', 'Trail', day, 2), ring_id: 'r2' },
        { ...aClass('c', '3', 'Reining', day, 3), ring_id: 'r1' },
      ],
      false,
      rings,
    );
    await userEvent.click(selectAll());

    const picker = screen.getByRole('combobox', { name: 'Move the 3 selected classes to a ring' });
    await userEvent.selectOptions(picker, 'r2');
    expect(
      screen.getByText(/Are you sure you want to move the 3 selected classes to Ring 2\?/),
    ).toBeTruthy();
    expect(calls.filter((c) => c.url.endsWith('/classes/ring'))).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(calls.filter((c) => c.url.endsWith('/classes/ring'))).toHaveLength(0);

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Move the 3 selected classes to a ring' }),
      'r2',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Yes, move 3' }));

    await waitFor(() => expect(screen.getByText('· Ring 2: 3')).toBeTruthy());
    // Done, so nothing is left ticked for the next bulk change.
    expect(['Halter', 'Trail', 'Reining'].map((n) => rowBox(n).checked)).toEqual([false, false, false]);
    expect(selectAll().checked).toBe(false);
    expect(calls.find((c) => c.url.endsWith('/classes/ring'))).toMatchObject({
      method: 'POST',
      body: { class_ids: ['a', 'b', 'c'], ring_id: 'r2' },
    });
  });

  it('asks before moving the selected classes to another of the show’s days', async () => {
    const day = '2026-12-17';
    const before = [aClass('a', '1', 'Halter', day, 1), aClass('b', '2', 'Trail', day, 2)];
    const calls = mockBackend(before.map((c) => ({ ...c, class_date: '2026-12-18' })));
    renderBuilder(before, false);
    await userEvent.click(selectAll());
    const pick = () => screen.getByRole('combobox', { name: 'Move the 2 selected classes to a day' });
    await userEvent.selectOptions(pick(), '2026-12-18');
    expect(screen.getByText(/move the 2 selected classes to Fri, Dec 18\?/)).toBeTruthy();
    const moves = () => calls.filter((c) => c.url.endsWith('/classes/day'));
    expect(moves()).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Yes, move 2' }));
    await waitFor(() => expect(screen.getByText(/2026-12-18 — 2 classes/)).toBeTruthy());
    expect(moves()).toMatchObject([{ method: 'POST', body: { class_ids: ['a', 'b'], class_date: '2026-12-18' } }]);
    expect(selectAll().checked).toBe(false);
  });

  it('asks before changing the riders on the selected classes, one rider included', async () => {
    const calls = mockBackend();
    renderBuilder(PRINTED, true);
    await userEvent.click(selectAll());
    const picker = () =>
      screen.getByRole('combobox', { name: 'Set the riders on the 4 selected classes' });
    const teamSizeCalls = () => calls.filter((c) => c.url.endsWith('/classes/team-size'));
    const rowRiders = (name: string) =>
      (screen.getByRole('combobox', { name: new RegExp(`Riders per entry — .*${name}`) }) as HTMLSelectElement).value;

    await userEvent.selectOptions(picker(), '2');
    expect(
      screen.getByText(/Are you sure you want to set Riders to Team of 2 on the 4 selected classes\?/),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(teamSizeCalls()).toHaveLength(0);

    await userEvent.selectOptions(picker(), '2');
    await userEvent.click(screen.getByRole('button', { name: 'Yes, change 4' }));
    await waitFor(() => expect(rowRiders('Western Pleasure NSBA')).toBe('2'));
    expect(PRINTED.map((c) => rowBox(c.class_name).checked)).toEqual([false, false, false, false]);
    expect(teamSizeCalls()[0]).toMatchObject({
      method: 'POST',
      body: { class_ids: PRINTED.map((c) => c.id), team_size: 2 },
    });

    await userEvent.click(selectAll());
    await userEvent.selectOptions(picker(), '1');
    expect(screen.getByText(/set Riders to 1 on the 4 selected classes\?/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, change 4' }));
    await waitFor(() => expect(teamSizeCalls()).toHaveLength(2));
    expect(teamSizeCalls()[1].body).toMatchObject({ team_size: null });
  });

  it('keeps the classes ticked when a riders change is refused, so pressing again is the retry', async () => {
    global.fetch = jest.fn(async (input: unknown) =>
      String(input).endsWith('/classes/team-size')
        ? ({
            ok: false,
            status: 409,
            json: async () => ({
              detail: {
                code: 'TEAMS_TOO_LARGE',
                message: 'Class 39 (2 & 3 Yr. Old Snaffle Bit) already have teams named with more riders than that.',
              },
            }),
          } as Response)
        : ({ ok: true, status: 200, json: async () => [] } as Response),
    ) as unknown as typeof fetch;
    renderBuilder(PRINTED, true);
    await userEvent.click(selectAll());

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Set the riders on the 4 selected classes' }),
      '1',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Yes, change 4' }));

    expect(await screen.findByText(/already have teams named with more riders/)).toBeTruthy();
    expect(PRINTED.map((c) => rowBox(c.class_name).checked)).toEqual([true, true, true, true]);
  });
});

