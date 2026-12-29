// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactElement } from 'react';

import DivisionsEventsClient, { type DivisionRow, type EventRow } from './DivisionsEventsClient';

const refresh = jest.fn();
const ROUTER = { refresh } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(<AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>);

type Call = { method: string; url: string; body: Record<string, unknown> | null };

/** A backend for one show: the lists it holds, what each call did to them. */
function mockBackend(divisions: DivisionRow[], events: EventRow[]): Call[] {
  const calls: Call[] = [];
  const held = {
    divisions: divisions.map((r) => ({ ...r })),
    disciplines: events.map((r) => ({ ...r })),
  };
  let next = 1;
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const url = String(input);
    const opts = (init ?? {}) as { method?: string; body?: string };
    const method = opts.method ?? 'GET';
    const body = opts.body ? (JSON.parse(opts.body) as Record<string, unknown>) : null;
    calls.push({ method, url, body });
    const list = url.includes('/divisions') ? held.divisions : held.disciplines;
    const id = url.split('?')[0].split('/').pop();
    if (method === 'POST') {
      const made = (body?.names as string[]).map((name) => ({ id: `new-${next++}`, name, class_count: 0 }));
      list.push(...made);
      return { ok: true, status: 201, json: async () => made } as Response;
    }
    if (method === 'DELETE') {
      list.splice(
        list.findIndex((r) => r.id === id),
        1,
      );
      return { ok: true, status: 204, json: async () => null } as Response;
    }
    if (method === 'PATCH') {
      const row = list.find((r) => r.id === id)!;
      if (typeof body?.name === 'string') row.name = body.name;
      return { ok: true, status: 200, json: async () => row } as Response;
    }
    return { ok: true, status: 200, json: async () => [...list] } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

const DIVISIONS: DivisionRow[] = [
  { id: 'd-jr', name: 'Jr.', class_count: 4, age_min: 11, age_max: 13 },
  { id: 'd-open', name: 'Open', class_count: 0, age_min: null, age_max: null },
];
const EVENTS: EventRow[] = [
  { id: 'e-halter', name: 'Halter', class_count: 2 },
  { id: 'e-trail', name: 'Trail', class_count: 0 },
];

type User = ReturnType<typeof userEvent.setup>;

/** Both lists start folded (`FoldingSection`); the tests work in them open. */
async function openBoth(user: User) {
  await user.click(screen.getByRole('button', { name: 'Divisions' }));
  await user.click(screen.getByRole('button', { name: 'Events' }));
}

async function renderStep(user: User) {
  render(
    <DivisionsEventsClient
      showId="s1"
      initialDivisions={DIVISIONS}
      initialEvents={EVENTS}
      offeredDivisions={['Amateur', 'Jr', 'Open', 'Youth']}
      offeredEvents={['Halter', 'Showmanship', 'Trail', 'Western Pleasure']}
    />,
  );
  await openBoth(user);
}

describe('DivisionsEventsClient', () => {
  let calls: Call[];
  beforeEach(() => {
    refresh.mockReset();
    calls = mockBackend(DIVISIONS, EVENTS);
  });

  it('starts the Add panels folded, and opens them on a click', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    const toggle = screen.getByRole('button', { name: /Add divisions/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Add Amateur' })).toBeNull();
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Select from your organization’s divisions')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add Amateur' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Add events/ }));
    expect(screen.getByText('Select from your organization’s events')).toBeTruthy();
    await user.click(toggle);
    expect(screen.queryByRole('button', { name: 'Add Amateur' })).toBeNull();
  });

  it('starts each list folded to its names, and opens it from its title', async () => {
    const user = userEvent.setup();
    render(
      <DivisionsEventsClient
        showId="s1"
        initialDivisions={DIVISIONS}
        initialEvents={EVENTS}
        offeredDivisions={[]}
        offeredEvents={[]}
      />,
    );
    const section = screen.getByRole('button', { name: 'Events' });
    expect(section.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('2 events: Halter, Trail')).toBeTruthy();
    expect(screen.getByText('2 divisions: Jr. (11-13), Open')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add events/ })).toBeNull();

    await user.click(section);
    expect(section.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Trail')).toBeTruthy();
    // The divisions stay folded.
    expect(screen.queryByLabelText('Rider age from, Open')).toBeNull();
  });

  it('keeps the Add panels folded on a list that is still empty, and says to open them', async () => {
    const user = userEvent.setup();
    render(
      <DivisionsEventsClient
        showId="s1"
        initialDivisions={[]}
        initialEvents={[]}
        offeredDivisions={['Amateur']}
        offeredEvents={[]}
      />,
    );
    expect(screen.getByText('No divisions yet')).toBeTruthy();
    await openBoth(user);
    for (const name of ['Add divisions', 'Add events'])
      expect(screen.getByRole('button', { name }).getAttribute('aria-expanded')).toBe('false');
    expect(
      screen.getByText(
        'No divisions yet — open Add divisions above to pick the ones this show runs from your organization’s list, or to type your own.',
      ),
    ).toBeTruthy();
    // An organization with no events of its own has none to pick from.
    expect(screen.getByText('No events yet — open Add events above to type the ones this show runs.')).toBeTruthy();
  });

  it('offers only the organization’s names the show does not have yet', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    await user.click(screen.getByRole('button', { name: /Add divisions/ }));
    await user.click(screen.getByRole('button', { name: /Add events/ }));
    expect(screen.getByRole('button', { name: 'Add Amateur' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add Showmanship' })).toBeTruthy();
    // "Jr" is the show's "Jr." — the division endpoint would skip it as one.
    expect(screen.queryByRole('button', { name: 'Add Jr' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Open' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Halter' })).toBeNull();
  });

  it('adds a division on the click, under every event the show has', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    await user.click(screen.getByRole('button', { name: /Add divisions/ }));
    await user.click(screen.getByRole('button', { name: 'Add Amateur' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add Amateur' })).toBeNull());
    expect(calls[0]).toEqual({
      method: 'POST',
      url: '/api/shows/s1/divisions',
      body: { names: ['Amateur'], discipline_ids: ['e-halter', 'e-trail'] },
    });
    expect(screen.getByLabelText('Rider age from, Amateur')).toBeTruthy();
  });

  it('adds a typed event in the organization’s spelling, and refuses one already there', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    await user.click(screen.getByRole('button', { name: /Add events/ }));
    const box = screen.getByRole('textbox', { name: /Add your own event/ });
    await user.type(box, 'trail{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Trail” is already on this show.');
    expect(calls).toHaveLength(0);

    await user.clear(box);
    await user.type(box, 'western pleasure{Enter}');
    await waitFor(() => expect(screen.getByText('Western Pleasure')).toBeTruthy());
    expect(calls[0]).toEqual({
      method: 'POST',
      url: '/api/shows/s1/disciplines',
      body: { names: ['Western Pleasure'] },
    });
  });

  it('removes a row nothing uses on the click', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    await user.click(screen.getByRole('button', { name: 'Remove Trail' }));
    await waitFor(() => expect(screen.queryByText('Trail')).toBeNull());
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/shows/s1/disciplines/e-trail', body: null }]);
  });

  it('asks before removing a row with classes, and takes the classes with it', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    expect(screen.getByText('In 2 classes')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove Halter' }));
    expect(calls).toHaveLength(0);
    expect(screen.getByText('Remove Halter and its 2 classes?')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Remove Halter and its 2 classes?')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove Halter' }));
    await user.click(screen.getByRole('button', { name: 'Remove it and its 2 classes' }));
    await waitFor(() => expect(screen.queryByText('Halter')).toBeNull());
    expect(calls[0]).toEqual({
      method: 'DELETE',
      url: '/api/shows/s1/disciplines/e-halter?with_classes=true',
      body: null,
    });
    // The classes went too, so the divisions' counts are read again.
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/shows/s1/divisions')).toBe(true);
    expect(refresh).toHaveBeenCalled();
  });

  it('renames a row, and refuses a name another row has', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    await user.click(screen.getByRole('button', { name: 'Rename Jr.' }));
    const box = screen.getByRole('textbox', { name: 'New name for Jr.' });
    await user.clear(box);
    await user.type(box, 'open{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Open” is already on this show.');
    expect(calls).toHaveLength(0);

    await user.clear(box);
    await user.type(box, 'Junior  Youth{Enter}');
    await waitFor(() => expect(screen.getByText('Junior Youth')).toBeTruthy());
    expect(calls[0]).toEqual({
      method: 'PATCH',
      url: '/api/shows/s1/divisions/d-jr',
      body: { name: 'Junior Youth' },
    });
    // The ages typed against it stay with it.
    expect((screen.getByLabelText('Rider age from, Junior Youth') as HTMLInputElement).value).toBe('11');
  });

  it('closes a rename on Escape without saving', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    await user.click(screen.getByRole('button', { name: 'Rename Trail' }));
    await user.type(screen.getByRole('textbox', { name: 'New name for Trail' }), ' Class{Escape}');
    expect(screen.queryByRole('textbox', { name: 'New name for Trail' })).toBeNull();
    expect(screen.getByText('Trail')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('saves the ages typed, and refuses ones that run backwards', async () => {
    const user = userEvent.setup();
    await renderStep(user);
    expect(screen.getByText('Shows as Jr. (11-13)')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Rider Age from:' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Rider Age to:' })).toBeTruthy();
    await user.type(screen.getByLabelText('Rider age from, Open'), '14');
    await user.type(screen.getByLabelText('Rider age to, Open'), '13');
    await user.click(screen.getByRole('button', { name: 'Save ages' }));
    expect(calls).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/youngest age is older than the oldest/);
    expect(screen.getByRole('button', { name: 'Divisions' }).getAttribute('aria-expanded')).toBe('true');

    await user.clear(screen.getByLabelText('Rider age to, Open'));
    await user.type(screen.getByLabelText('Rider age to, Open'), '18');
    await user.click(screen.getByRole('button', { name: 'Save ages' }));
    // Saved, the list folds to its line, which shows the new ages.
    await waitFor(() => expect(screen.getByText('2 divisions: Jr. (11-13), Open (14-18)')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Divisions' }).getAttribute('aria-expanded')).toBe('false');
    expect(calls).toEqual([
      { method: 'PATCH', url: '/api/shows/s1/divisions/d-open', body: { age_min: 14, age_max: 18 } },
    ]);
  });
});
