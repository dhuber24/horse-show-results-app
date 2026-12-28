// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactElement } from 'react';

import type { StandardClasses } from '@/lib/show-standard-classes';
import ClassWizardClient, { type DisciplineItem, type DivisionItem } from './ClassWizardClient';

// The grid's scroll box watches its own size; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ROUTER = { refresh: jest.fn(), push: jest.fn() } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(<AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>);

type Call = { method: string; url: string; body: Record<string, unknown> | null };

/** The bulk create endpoints: each POST makes every name it is sent. */
function mockBackend(): Call[] {
  const calls: Call[] = [];
  let next = 1;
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
    const body = opts.body ? (JSON.parse(opts.body) as Record<string, unknown>) : null;
    calls.push({ method, url, body });
    if (method === 'POST') {
      const made = (body?.names as string[]).map((name) => ({
        id: `new-${next++}`,
        name,
        sort_order: 100,
        default_score_type: 'placement',
        class_count: 0,
        discipline_ids: (body?.discipline_ids as string[] | undefined) ?? [],
      }));
      return { ok: true, status: 201, json: async () => made } as Response;
    }
    return { ok: true, status: 200, json: async () => [] } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

const EVENTS: DisciplineItem[] = [
  { id: 'e-halter', name: 'Halter', sort_order: 10, default_score_type: 'placement' },
  { id: 'e-reining', name: 'Reining', sort_order: 20, default_score_type: 'scored' },
];
const DIVISIONS: DivisionItem[] = [
  { id: 'd-open', name: 'Open', sort_order: 10, discipline_ids: [] },
  { id: 'd-jr', name: 'Jr.', sort_order: 20, discipline_ids: [] },
];

function renderWizard(standardClasses?: StandardClasses) {
  return render(
    <ClassWizardClient
      showId="s1"
      showStartDate="2027-05-01"
      showEndDate="2027-05-02"
      initialDisciplines={EVENTS}
      initialDivisions={DIVISIONS}
      initialClasses={[]}
      divisionsHref="/admin/shows/s1/setup/divisions-events"
      standardClasses={standardClasses}
    />,
  );
}

const eventSelect = () => screen.getByRole('combobox', { name: 'Event' }) as HTMLSelectElement;
const divisionSelect = () => screen.getByRole('combobox', { name: 'Division' }) as HTMLSelectElement;
const addClassButton = () => screen.getByRole('button', { name: 'Add class' }) as HTMLButtonElement;

describe('the Add Class form names a new event or division', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('offers "+ New event…" and "+ New division…" as the last option of each dropdown', async () => {
    mockBackend();
    renderWizard();
    await userEvent.click(screen.getByRole('button', { name: '+ Add Class' }));

    const events = Array.from(eventSelect().options).map((o) => o.text);
    const divisions = Array.from(divisionSelect().options).map((o) => o.text);
    expect(events).toEqual(['Halter', 'Reining', '+ New event…']);
    expect(divisions).toEqual(['Jr.', 'Open', '+ New division…']);
  });

  it('adds a new event to the show, picks it, and puts it in the grid', async () => {
    const calls = mockBackend();
    renderWizard();
    await userEvent.click(screen.getByRole('button', { name: '+ Add Class' }));

    await userEvent.selectOptions(eventSelect(), '+ New event…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New event name' }), 'Keyhole  Race ');
    await userEvent.click(screen.getByRole('button', { name: 'Add event' }));

    await waitFor(() => expect(eventSelect().value).toBe('keyhole race'));
    expect(calls).toEqual([
      { method: 'POST', url: '/api/shows/s1/disciplines', body: { names: ['Keyhole Race'] } },
    ]);
    expect(screen.queryByRole('textbox', { name: 'New event name' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Added “Keyhole Race” to this show’s events.');
    // The class name follows the pickers, and the grid gains a column.
    expect((screen.getByRole('textbox', { name: 'Class name' }) as HTMLInputElement).value).toBe('Keyhole Race Jr.');
    expect(screen.queryByRole('columnheader', { name: 'Keyhole Race' })).not.toBeNull();
  });

  it('offers a new division under every event the show has', async () => {
    const calls = mockBackend();
    renderWizard();
    await userEvent.click(screen.getByRole('button', { name: '+ Add Class' }));

    await userEvent.selectOptions(divisionSelect(), '+ New division…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New division name' }), 'Lead Line{Enter}');

    await waitFor(() => expect(divisionSelect().value).toBe('lead line'));
    expect(calls).toEqual([
      {
        method: 'POST',
        url: '/api/shows/s1/divisions',
        body: { names: ['Lead Line'], discipline_ids: ['e-halter', 'e-reining'] },
      },
    ]);
  });

  it('picks a name the show already has instead of sending it — "Jr" is "Jr."', async () => {
    const calls = mockBackend();
    renderWizard();
    await userEvent.click(screen.getByRole('button', { name: '+ Add Class' }));

    await userEvent.selectOptions(divisionSelect(), '+ New division…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New division name' }), 'jr{Enter}');

    expect(calls).toEqual([]);
    expect(divisionSelect().value).toBe('jr.');
    expect(screen.getByRole('status').textContent).toContain('“Jr.” is already on this show, so it is picked.');
  });

  it('holds Add class back while a new name is being typed, and Cancel puts the pick back', async () => {
    mockBackend();
    renderWizard();
    await userEvent.click(screen.getByRole('button', { name: '+ Add Class' }));
    await userEvent.selectOptions(eventSelect(), 'Reining');

    await userEvent.selectOptions(eventSelect(), '+ New event…');
    expect(addClassButton().disabled).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(eventSelect().value).toBe('reining');
    expect(addClassButton().disabled).toBe(false);
  });

  it('refuses the "Unassigned" placeholder by name', async () => {
    const calls = mockBackend();
    renderWizard();
    await userEvent.click(screen.getByRole('button', { name: '+ Add Class' }));

    await userEvent.selectOptions(eventSelect(), '+ New event…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New event name' }), 'Unassigned{Enter}');

    expect(calls).toEqual([]);
    expect(screen.getByRole('alert').textContent).toContain('is kept for classes a show bill gave no event');
  });
});

describe('a show with no classes yet', () => {
  const grid = () => screen.getByRole('button', { name: /Quick Class Picker/ }).getAttribute('aria-expanded');

  it('opens on the organization’s standard classes, with the grid folded', () => {
    mockBackend();
    renderWizard({
      classes: [{ id: 'c1', name: 'Open Halter', division: 'Open', event: 'Halter', class_code: null }],
      not_on_show: 0,
    });
    expect(screen.queryByRole('button', { name: 'Add Open Halter' })).not.toBeNull();
    expect(grid()).toBe('false');
  });

  it('opens on the grid where the organization has none', () => {
    mockBackend();
    renderWizard({ classes: [], not_on_show: 0 });
    expect(screen.queryByRole('region', { name: 'Your standard classes' })).toBeNull();
    expect(grid()).toBe('true');
  });
});
