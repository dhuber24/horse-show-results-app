// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ComponentProps, ReactElement } from 'react';

import type { DivisionRow, EventRow, NewName } from '@/components/show-rules/ListsEditor';
import type { OrganizationSettings } from '@/lib/organization-settings';
import type { ShowClass } from '@/lib/show-schedule';
import ShowListsClient, { type OrganizationLists } from './ShowListsClient';

/**
 * The Divisions and Events tabs of a show's Divisions, Events & Classes step, and the
 * going between the three. What the Classes tab does is in `ShowClassesEditor.test.tsx`.
 */

const refresh = jest.fn();
const ROUTER = { refresh } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(<AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>);

type Call = { method: string; url: string; body: Record<string, unknown> | null };

const [APHA, AQHA, NSBA] = ['APHA', 'AQHA', 'NSBA'].map((code) => ({ id: `a-${code}`, code }));

/** What `GET /class-catalogs/by-code/APHA/names` answers, cut short. */
const APHAS_OWN = {
  divisions: [
    { name: 'Open', age_min: null, age_max: null, age_as_of: null, splits: [] },
    { name: 'Amateur Select', age_min: 50, age_max: null, age_as_of: 'calendar_year', splits: [] },
  ],
  events: [
    { name: 'Trail', default_score_type: 'pattern' },
    { name: 'Ranch Riding', default_score_type: 'pattern' },
  ],
};

/** A backend for one show: the lists it holds, what each call did to them. `classes` is
 *  null where they cannot be read. */
function mockBackend(
  divisions: DivisionRow[],
  events: EventRow[],
  settings: OrganizationSettings | null = null,
  classes: ShowClass[] | null = [],
): Call[] {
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
    if (url.endsWith('/organization-settings'))
      return { ok: true, status: 200, json: async () => settings } as Response;
    if (url.startsWith('/api/class-catalogs/by-code/'))
      return { ok: true, status: 200, json: async () => APHAS_OWN } as Response;
    if (url.endsWith('/classes'))
      return { ok: classes !== null, status: classes ? 200 : 500, json: async () => classes } as Response;
    if (url.endsWith('/classes/standard'))
      return { ok: true, status: 200, json: async () => ({ classes: [], left_out: [] }) } as Response;
    if (url.endsWith('/classes/catalog')) return { ok: true, status: 200, json: async () => [] } as Response;
    const list = url.includes('/divisions') ? held.divisions : held.disciplines;
    const id = url.split('?')[0].split('/').pop();
    if (method === 'POST') {
      const association_code = [APHA, AQHA, NSBA].find((a) => a.id === body?.association_id)?.code ?? null;
      const picked = (body?.rows as { name: string }[] | undefined)?.map((row) => row.name);
      const made = (picked ?? (body?.names as string[])).map((name) => ({
        id: `new-${next++}`,
        name,
        association_code,
        class_count: 0,
      }));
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
  { id: 'd-jr', name: 'Jr.', association_code: 'APHA', class_count: 4, age_min: 11, age_max: 13 },
  { id: 'd-open', name: 'Open', association_code: 'APHA', class_count: 0, age_min: null, age_max: null },
];
const EVENTS: EventRow[] = [
  { id: 'e-halter', name: 'Halter', association_code: 'APHA', class_count: 2 },
  { id: 'e-trail', name: 'Trail', association_code: 'APHA', class_count: 0 },
];

/** Names on the organization's lists, one association's or nobody's. */
const of = (association_code: string | null, ...names: string[]): NewName[] =>
  names.map((name) => ({ name, association_code }));

type User = ReturnType<typeof userEvent.setup>;
type Step = ComponentProps<typeof ShowListsClient>;

/** What a test says of a show: the rest is a Paint show's. */
type Said = {
  tab?: Step['initialTab'];
  runsUnder?: string;
  associations?: (typeof APHA)[];
  takenToBe?: string | null;
  divisions?: DivisionRow[];
  events?: EventRow[];
  offered?: Partial<OrganizationLists>;
  organization?: OrganizationSettings | null;
};

const OFFERED: OrganizationLists = {
  divisions: of('APHA', 'Amateur', 'Jr', 'Open', 'Youth'),
  disciplines: of('APHA', 'Halter', 'Showmanship', 'Trail', 'Western Pleasure'),
  left_out: { divisions: [], disciplines: [] },
};

const renderStep = ({
  tab = 'divisions',
  runsUnder = 'APHA',
  associations = [APHA],
  takenToBe = 'APHA',
  divisions = DIVISIONS,
  events = EVENTS,
  offered = {},
  organization = null,
}: Said = {}) =>
  render(
    <ShowListsClient
      show={{
        id: 's1',
        name: 'Spring Show',
        start_date: '2027-05-07',
        end_date: '2027-05-08',
        associations,
        runsUnder,
        rings: [],
      }}
      takenToBe={takenToBe}
      initial={{ divisions, events, classes: [] }}
      initialTab={tab}
      offered={{ ...OFFERED, ...offered }}
      initialOrganization={organization}
      initialManualNumbers={false}
    />,
  );

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (user: User, name: string | RegExp) => user.click(button(name));
const goTo = (user: User, name: RegExp) => user.click(screen.getByRole('tab', { name }));

describe('a list on its own tab', () => {
  let calls: Call[];
  beforeEach(() => {
    refresh.mockReset();
    calls = mockBackend(DIVISIONS, EVENTS);
  });

  it('is open on what the show has, under the ways to add to it, folded', async () => {
    const user = userEvent.setup();
    renderStep();
    expect(button('Divisions').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Rider age from, Open')).toBeTruthy();
    // The other two lists are on tabs of their own.
    expect(screen.queryByText('Halter')).toBeNull();

    const toggle = button('Add your organization’s divisions');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(button('Add your own divisions').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Add Amateur' })).toBeNull();
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(button('Add Amateur')).toBeTruthy();
    await user.click(toggle);
    expect(screen.queryByRole('button', { name: 'Add Amateur' })).toBeNull();
  });

  it('folds to its names', async () => {
    const user = userEvent.setup();
    renderStep();
    await press(user, 'Divisions');
    expect(screen.getByText('2 divisions: Jr. (11-13), Open')).toBeTruthy();
    expect(screen.queryByLabelText('Rider age from, Open')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add your own divisions' })).toBeNull();
  });

  it('says how to start one that is empty', async () => {
    const user = userEvent.setup();
    calls = mockBackend([], []);
    renderStep({ divisions: [], events: [], offered: { divisions: of('APHA', 'Amateur'), disciplines: [] } });
    expect(
      screen.getByText(
        'No divisions yet — pick the ones this show runs from your organization’s divisions above, or open Add your own divisions to type them or upload a CSV file.',
      ),
    ).toBeTruthy();
    // An organization with no events of its own has none to pick from.
    await goTo(user, /^Events/);
    expect(screen.queryByRole('button', { name: 'Add your organization’s events' })).toBeNull();
    expect(
      screen.getByText(
        'No events yet — open Add your own events above to type the ones this show runs, or to upload them from a CSV file.',
      ),
    ).toBeTruthy();
  });

  it('says why an Open show has none, where its organization’s lists have only other associations’', async () => {
    const user = userEvent.setup();
    calls = mockBackend([], []);
    renderStep({
      runsUnder: 'Open',
      associations: [],
      takenToBe: null,
      divisions: [],
      events: [],
      offered: {
        divisions: [],
        disciplines: of(null, 'Trail'),
        left_out: { divisions: ['APHA', 'AQHA'], disciplines: ['APHA'] },
      },
    });
    const why =
      'No divisions yet. This is an Open show, and your organization’s list has only APHA’s and AQHA’s divisions.';
    expect(screen.getByText(why)).toBeTruthy();
    expect(
      screen.getByText(
        'Open Add your own divisions above to type the ones this show runs, or to upload them from a CSV file. To have every new Open show start with some, add your own on your organization’s Divisions & Events page.',
      ),
    ).toBeTruthy();
    // Folded too.
    await press(user, 'Divisions');
    expect(screen.getByText(why)).toBeTruthy();
    await press(user, 'Divisions');

    // Every name here is an open one, so there is nobody's to choose or to say.
    await press(user, 'Add your own divisions');
    expect(screen.queryByLabelText('Association')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Add a division' }), 'Costume{Enter}');
    expect(await screen.findByRole('button', { name: 'Remove Costume' })).toBeTruthy();
    expect(calls[0].body).toEqual({ names: ['Costume'], association_id: null, discipline_ids: [] });
    expect(screen.queryByRole('columnheader', { name: 'Association' })).toBeNull();
    expect(screen.queryByText(/This is an Open show/)).toBeNull();

    // It has an event of its own to pick, so that list only says to.
    await goTo(user, /^Events/);
    expect(screen.getByText(/^No events yet — pick the ones this show runs/)).toBeTruthy();
  });

  it('says the same of a show under an association the lists have nothing from', async () => {
    const user = userEvent.setup();
    renderStep({
      tab: 'events',
      events: [],
      offered: { divisions: [], disciplines: [], left_out: { divisions: ['AQHA'], disciplines: ['AQHA'] } },
    });
    expect(
      screen.getByText(
        'No events yet. This show runs under APHA, and your organization’s list has only AQHA’s events.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/To have every new APHA show start with some, add them on your/)).toBeTruthy();
    // A list with rows on it needs no reason.
    await goTo(user, /^Divisions/);
    expect(screen.queryByText(/only AQHA’s divisions/)).toBeNull();
  });

  it('offers only the organization’s names the show does not have yet', async () => {
    const user = userEvent.setup();
    renderStep();
    await press(user, 'Add your organization’s divisions');
    expect(button('Add Amateur')).toBeTruthy();
    // "Jr" is the show's "Jr." — the division endpoint would skip it as one.
    expect(screen.queryByRole('button', { name: 'Add Jr' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Open' })).toBeNull();
    await goTo(user, /^Events/);
    await press(user, 'Add your organization’s events');
    expect(button('Add Showmanship')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add Halter' })).toBeNull();
  });

  it('adds a division on the click, under every event the show has', async () => {
    const user = userEvent.setup();
    renderStep();
    await press(user, 'Add your organization’s divisions');
    await press(user, 'Add Amateur');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add Amateur' })).toBeNull());
    expect(calls[0]).toEqual({
      method: 'POST',
      url: '/api/shows/s1/divisions',
      body: { names: ['Amateur'], association_id: 'a-APHA', discipline_ids: ['e-halter', 'e-trail'] },
    });
    expect(screen.getByLabelText('Rider age from, Amateur')).toBeTruthy();
  });

  it('adds a typed event in the organization’s spelling, and refuses one already there', async () => {
    const user = userEvent.setup();
    renderStep({ tab: 'events' });
    await press(user, 'Add your own events');
    const box = screen.getByRole('textbox', { name: 'Add an event' });
    await user.type(box, 'trail{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Trail” is already on this show.');
    expect(calls).toHaveLength(0);

    await user.clear(box);
    await user.type(box, 'western pleasure{Enter}');
    await waitFor(() => expect(screen.getByText('Western Pleasure')).toBeTruthy());
    expect(calls[0]).toEqual({
      method: 'POST',
      url: '/api/shows/s1/disciplines',
      body: { names: ['Western Pleasure'], association_id: 'a-APHA' },
    });
  });

  it('removes a row nothing uses on the click', async () => {
    const user = userEvent.setup();
    renderStep({ tab: 'events' });
    await user.click(screen.getByRole('button', { name: 'Remove Trail' }));
    await waitFor(() => expect(screen.queryByText('Trail')).toBeNull());
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/shows/s1/disciplines/e-trail', body: null }]);
  });

  it('asks before removing a row with classes, and takes the classes with it', async () => {
    const user = userEvent.setup();
    renderStep({ tab: 'events' });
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
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/shows/s1/divisions')).toBe(true);
  });

  it('renames a row, and refuses a name another row has', async () => {
    const user = userEvent.setup();
    renderStep();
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
    renderStep({ tab: 'events' });
    await user.click(screen.getByRole('button', { name: 'Rename Trail' }));
    await user.type(screen.getByRole('textbox', { name: 'New name for Trail' }), ' Class{Escape}');
    expect(screen.queryByRole('textbox', { name: 'New name for Trail' })).toBeNull();
    expect(screen.getByText('Trail')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('saves the ages typed, and refuses ones that run backwards', async () => {
    const user = userEvent.setup();
    renderStep();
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
    // Saved, the list stays open: folded, its tab would look empty.
    expect(await screen.findByText('Saved the ages for 1 division.')).toBeTruthy();
    expect(screen.getByText('Shows as Open (14-18)')).toBeTruthy();
    expect(button('Divisions').getAttribute('aria-expanded')).toBe('true');
    expect(calls).toEqual([
      { method: 'PATCH', url: '/api/shows/s1/divisions/d-open', body: { age_min: 14, age_max: 18 } },
    ]);
  });
});

/** The owner, 2026-12-30: "I also want the user to be able to select more Divisions and/or
 *  Events of the associations in scope for that show". */
describe('picking off an association’s own list', () => {
  it('adds one the organization does not have, with its ages', async () => {
    const calls = mockBackend(DIVISIONS, EVENTS);
    const user = userEvent.setup();
    renderStep({ offered: { divisions: [], disciplines: [], picked_from: ['APHA'] } });
    await press(user, 'Add APHA divisions');
    // The show has Open already, so only the other is offered.
    expect(screen.queryByRole('button', { name: 'Add Open' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: /^Add Amateur Select/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: '/api/shows/s1/divisions',
      body: {
        rows: [{ name: 'Amateur Select', age_min: 50, age_max: null, age_as_of: 'calendar_year' }],
        association_id: APHA.id,
        discipline_ids: ['e-halter', 'e-trail'],
      },
    });
    await goTo(user, /^Events/);
    await press(user, 'Add APHA events');
    await user.click(await screen.findByRole('button', { name: /^Add Ranch Riding/ }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'POST')[1]).toMatchObject({
      body: { rows: [{ name: 'Ranch Riding', default_score_type: 'pattern' }], association_id: APHA.id },
    });
  });

  it('is offered by nobody at an Open show', () => {
    renderStep({ runsUnder: 'Open', associations: [], takenToBe: null, offered: { picked_from: [] } });
    expect(screen.queryByRole('button', { name: /Add APHA/ })).toBeNull();
  });
});

/** Nothing is shared between them (the owner, 2026-12-30: "no events are shared"). */
describe('at a show under AQHA and NSBA', () => {
  const TRAILS: EventRow[] = [
    { id: 'e-aqha', name: 'Trail (AQHA)', association_code: 'AQHA', class_count: 1 },
    { id: 'e-nsba', name: 'Trail (NSBA)', association_code: 'NSBA', class_count: 0 },
    { id: 'e-open', name: 'Trail', association_code: null, class_count: 0 },
  ];
  const CIRCUIT: Said = {
    runsUnder: 'AQHA and NSBA',
    associations: [AQHA, NSBA],
    takenToBe: 'AQHA',
    divisions: [{ id: 'd-am', name: 'Amateur', association_code: 'AQHA', class_count: 0 }],
    events: TRAILS,
    offered: {
      divisions: [...of('AQHA', 'Amateur', 'Youth'), ...of('NSBA', 'Amateur'), ...of(null, 'Small Fry')],
      disciplines: [...of('AQHA', 'Halter', 'Trail'), ...of('NSBA', 'Trail')],
    },
  };
  const draw = (more: Said = {}) => {
    const calls = mockBackend(CIRCUIT.divisions!, TRAILS);
    renderStep({ ...CIRCUIT, ...more });
    return calls;
  };
  const rowsWith = (name: string) =>
    screen
      .getAllByRole('row')
      .map((row) =>
        within(row)
          .queryAllByRole('cell')
          // After its tick box.
          .slice(1, 3)
          .map((cell) => cell.firstChild!.textContent),
      )
      .filter((cells) => cells[1]?.startsWith(name));

  it('says whose each is, and that an open one is', async () => {
    const user = userEvent.setup();
    draw({ tab: 'events' });
    expect(rowsWith('Trail')).toEqual([
      ['Open', 'Trail'],
      ['AQHA', 'Trail (AQHA)'],
      ['NSBA', 'Trail (NSBA)'],
    ]);
    expect(screen.queryByText('Not on this show now')).toBeNull();
    await goTo(user, /^Divisions/);
    expect(rowsWith('Amateur')).toEqual([['AQHA', 'Amateur']]);
  });

  it('marks a row left from one unchecked on Step 1 since', () => {
    draw({ tab: 'events', runsUnder: 'AQHA', associations: [AQHA] });
    expect(screen.getAllByText('Not on this show now').map((mark) => mark.closest('td')!.textContent)).toEqual([
      'NSBANot on this show now',
    ]);
  });

  it('offers each one’s names apart, and adds one as that one’s, under its own events', async () => {
    const user = userEvent.setup();
    const calls = draw({ tab: 'events' });
    await press(user, 'Add your organization’s events');
    const offered = (whose: string) =>
      within(screen.getByRole('group', { name: whose }))
        .getAllByRole('button')
        .map((b) => b.textContent);
    // It has both Trails, by the names that tell them apart.
    expect(offered('AQHA events')).toEqual(['+ Halter']);
    expect(screen.queryByRole('group', { name: 'NSBA events' })).toBeNull();
    // It has AQHA's Amateur, and NSBA's is another.
    await goTo(user, /^Divisions/);
    await press(user, 'Add your organization’s divisions');
    expect(offered('AQHA divisions')).toEqual(['+ Youth']);
    expect(offered('NSBA divisions')).toEqual(['+ Amateur']);
    expect(offered('Open divisions')).toEqual(['+ Small Fry']);

    await user.click(screen.getByRole('button', { name: 'Add Amateur' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'NSBA divisions' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Add Small Fry' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Open divisions' })).toBeNull());
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { names: ['Amateur'], association_id: 'a-NSBA', discipline_ids: ['e-nsba'] },
      { names: ['Small Fry'], association_id: null, discipline_ids: ['e-open'] },
    ]);
  });

  it('asks whose a name typed is, and takes one that only another has', async () => {
    const user = userEvent.setup();
    const calls = draw();
    await press(user, 'Add your own divisions');
    const whose = screen.getByLabelText('Association') as HTMLSelectElement;
    expect([...whose.options].map((o) => o.text)).toEqual(['AQHA', 'NSBA', 'Open (no association)']);
    // The breed association's until somebody says.
    expect(whose.value).toBe('AQHA');
    const box = screen.getByRole('textbox', { name: 'Add a division' });
    await user.type(box, 'amateur{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Amateur” is already on this show.');
    await user.selectOptions(whose, 'Open (no association)');
    await user.type(box, '{Enter}');
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      names: ['amateur'],
      association_id: null,
      discipline_ids: ['e-open'],
    });
    // It stays on the one chosen, for the next.
    expect(whose.value).toBe('');
  });

  it('knows its Trail by its name without whose it is', async () => {
    const user = userEvent.setup();
    const calls = draw({ tab: 'events' });
    await press(user, 'Add your own events');
    await user.type(screen.getByRole('textbox', { name: 'Add an event' }), 'trail{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Trail (AQHA)” is already on this show.');

    await user.click(screen.getByRole('button', { name: 'Rename Trail (NSBA)' }));
    const box = screen.getByRole('textbox', { name: 'New name for Trail (NSBA)' });
    await user.clear(box);
    await user.type(box, 'Halter{Enter}');
    await waitFor(() => expect(rowsWith('Halter')).toEqual([['NSBA', 'Halter']]));
    expect(calls.find((c) => c.method === 'PATCH')).toEqual({
      method: 'PATCH',
      url: '/api/shows/s1/disciplines/e-nsba',
      body: { name: 'Halter' },
    });
  });
});

/** The owner, 2026-12-30: "highlight each field that was overridden/different from their
 *  defaults". */
describe('what is different from the organization’s lists', () => {
  const its = (more: Partial<OrganizationSettings>) =>
    ({
      organization: 'River City',
      divisions: { 'd-jr': { age_min: 11, age_max: 13 }, 'd-open': { age_min: null, age_max: null } },
      not_listed: { divisions: [], disciplines: [] },
      bill: null,
      ...more,
    }) as unknown as OrganizationSettings;

  const row = (name: string) => button(`Rename ${name}`).closest('tr')!;
  const tab = (name: RegExp) => screen.getByRole('tab', { name }).textContent;

  it('is said over each list, beside each tab and on each row', async () => {
    const user = userEvent.setup();
    mockBackend(DIVISIONS, EVENTS);
    renderStep({
      organization: its({
        divisions: { 'd-jr': { age_min: 10, age_max: 13 } },
        not_listed: { divisions: ['d-open'], disciplines: ['e-trail'] },
        bill: { division_ages: { 'd-jr': { age_min: 11, age_max: 13 } } },
      } as unknown as Partial<OrganizationSettings>),
    });
    expect(screen.getByRole('status').textContent).toBe(
      '1 division here is not on River City’s list, and the rider ages of 1 division are different from its. Each says so.',
    );
    expect(tab(/^Divisions/)).toBe('Divisions 2 different');
    expect(tab(/^Events/)).toBe('Events 1 different');
    expect(tab(/^Classes/)).toBe('Classes');
    expect(row('Jr.').textContent).toContain('From the show bill. Your organization’s default setting: 10-13.');
    expect(row('Open').textContent).toContain('Not on the organization’s list');

    // Compared as they are typed: set to the organization's, they are not different.
    await user.clear(screen.getByLabelText('Rider age from, Jr.'));
    await user.type(screen.getByLabelText('Rider age from, Jr.'), '10');
    expect(row('Jr.').textContent).not.toContain('default setting');
    expect(screen.getByRole('status').textContent).toBe('1 division here is not on River City’s list. Each says so.');

    await goTo(user, /^Events/);
    expect(screen.getByRole('status').textContent).toBe('1 event here is not on River City’s list. Each says so.');
    expect(row('Trail').textContent).toContain('Not on the organization’s list');
    expect(row('Halter').textContent).not.toContain('organization');
  });

  it('is nothing where all of them are on its lists', () => {
    mockBackend(DIVISIONS, EVENTS);
    renderStep({ organization: its({}) });
    expect(screen.getByRole('status').textContent).toBe(
      'The Divisions below are defaults you set in this Organization’s settings.',
    );
    expect(screen.queryByText(/different/)).toBeNull();
  });

  it('is worked out again once a name is added', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(DIVISIONS, EVENTS, its({ not_listed: { divisions: ['new-1'], disciplines: [] } }));
    renderStep({ organization: its({}) });
    await press(user, 'Add your own divisions');
    await user.type(screen.getByRole('textbox', { name: 'Add a division' }), 'Jackpot{Enter}');
    expect(await screen.findByText('Not on the organization’s list')).toBeTruthy();
    expect(calls.map((c) => c.url)).toContain('/api/shows/s1/organization-settings');
    expect(screen.getByRole('status').textContent).toBe('1 division here is not on River City’s list. Each says so.');
    await waitFor(() => expect(tab(/^Divisions/)).toBe('Divisions 1 different'));
  });
});

/** The owner, 2026-12-30: "combine that step with classes". */
describe('between the tabs', () => {
  it('keeps what a tab saved, and puts the tab in the address', async () => {
    const user = userEvent.setup();
    mockBackend(DIVISIONS, EVENTS);
    renderStep();
    await press(user, 'Remove Open');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Open' })).toBeNull());
    await goTo(user, /^Events/);
    expect(button('Remove Trail')).toBeTruthy();
    expect(window.location.search).toBe('?tab=events');
    await goTo(user, /^Divisions/);
    expect(button('Remove Jr.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Open' })).toBeNull();
  });

  it('opens Classes on the three read again', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(DIVISIONS, EVENTS);
    renderStep();
    await goTo(user, /^Classes/);
    expect(await screen.findByRole('button', { name: 'Add your own class' })).toBeTruthy();
    expect(calls.slice(0, 3).map((c) => c.url)).toEqual([
      '/api/shows/s1/divisions',
      '/api/shows/s1/disciplines',
      '/api/shows/s1/classes',
    ]);
  });

  it('stays where it is when the classes cannot be read, and says so', async () => {
    const user = userEvent.setup();
    mockBackend(DIVISIONS, EVENTS, null, null);
    renderStep();
    await goTo(user, /^Classes/);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The show’s classes could not be loaded. Check your connection and try again.',
    );
    expect(screen.getByRole('tab', { name: /^Divisions/ }).getAttribute('aria-selected')).toBe('true');
    expect(button('Remove Jr.')).toBeTruthy();
    // The next tab opened is not under that.
    await goTo(user, /^Events/);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
