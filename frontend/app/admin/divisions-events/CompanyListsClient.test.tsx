// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { CompanyAssociation } from '@/lib/company-associations';
import { csvTemplate } from '@/lib/list-csv';
import type { CompanyShowRules } from '@/lib/show-rules';
import { StepAutosaveProvider } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import type { ListTab } from '@/lib/show-rules';
import CompanyListsClient, { companySaver } from './CompanyListsClient';

const puts = (code: string, more: Partial<CompanyAssociation> = {}): CompanyAssociation => ({
  code,
  name: code,
  association_type: 'breed',
  offered: true,
  gives_codes: true,
  ...more,
});

/** An organization that puts on APHA shows, with nothing on its lists. */
const EMPTY: CompanyShowRules = {
  associations: [puts('APHA')],
  divisions: [],
  disciplines: [],
  classes: [],
  horses_riders: {
    answered: false,
    back_number_per: 'exhibitor',
    horses_per_rider: 'none',
    riders_per_horse: 'none',
    horses_per_rider_each: false,
    horses_per_rider_count: null,
    riders_per_horse_each: false,
    riders_per_horse_count: null,
    horse_more_than_once: false,
    classes_per_horse_day: null,
    classes_per_horse_show: null,
    conflicts: [],
    limits: [],
  },
  entry_requirements: {
    requires_membership_card_check: true,
    requires_registration_papers_check: true,
  },
  judging: { places_required: null, ties_must_be_broken: false },
  updated_at: null,
  updated_by_name: null,
};

const division = (id: string, name: string, age_min: number | null = null, age_max: number | null = null) => ({
  id,
  name,
  label: name,
  age_min,
  age_max,
  age_as_of: 'date' as const,
  age_date_month: 1,
  age_date_day: 1,
  age_date_year_before: false,
  requires_relationship_to_owner: false,
  attestation_text: null,
});

const WITH_LISTS: CompanyShowRules = {
  ...EMPTY,
  divisions: [division('d-am', 'Amateur'), division('d-youth', 'Youth')],
  disciplines: [
    { id: 'e-wp', name: 'Western Pleasure', default_score_type: 'placement' },
    { id: 'e-trail', name: 'Trail', default_score_type: 'pattern' },
  ],
};

/** The row as added from an association's list. */
const from = <T extends object>(association_code: string, row: T) => ({ ...row, association_code });

/** The same lists, added from APHA's. */
const FROM_APHA: CompanyShowRules = {
  ...WITH_LISTS,
  divisions: WITH_LISTS.divisions.map((d) => from('APHA', d)),
  disciplines: WITH_LISTS.disciplines.map((e) => from('APHA', e)),
};

type Lists = {
  divisions: {
    id?: string;
    name: string;
    age_min: number | null;
    age_max: number | null;
    age_as_of?: string | null;
    association?: string;
  }[];
  disciplines: { id?: string; name: string; default_score_type?: string; association?: string }[];
};
type Call = { url: string; method: string; body: Lists };

/** jsdom has no `structuredClone`; the page is plain JSON. */
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type Opts = { gate?: Promise<void>; refuse?: string };

/** The organization's backend: both lists as last saved, and each save of
 *  them. A `gate` holds the first save until the test lets it go; `refuse`
 *  turns every save away with that reason. */
function mockBackend(start: CompanyShowRules, opts: Opts = {}): Call[] {
  const calls: Call[] = [];
  let page = copy(start);
  let next = 1;
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const { method, body } = init as { method: string; body: string };
    const sent = JSON.parse(body) as Lists;
    calls.push({ url: String(input), method, body: sent });
    if (opts.gate && calls.length === 1) await opts.gate;
    if (opts.refuse) {
      const detail = opts.refuse;
      return {
        ok: false,
        status: 400,
        json: async () => ({ detail }),
      } as Response;
    }
    page = {
      ...page,
      divisions: sent.divisions.map((d) => ({
        ...(page.divisions.find((x) => x.id === d.id) ?? {
          ...division(`div-${next++}`, d.name),
          association_code: d.association ?? null,
        }),
        name: d.name,
        label: d.name,
        age_min: d.age_min,
        age_max: d.age_max,
      })),
      disciplines: sent.disciplines.map((d) => ({
        ...(page.disciplines.find((x) => x.id === d.id) ?? {
          id: `ev-${next++}`,
          association_code: d.association ?? null,
        }),
        name: d.name,
        default_score_type: d.default_score_type ?? 'placement',
      })),
    };
    const answer = copy(page);
    return { ok: true, status: 200, json: async () => answer } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

const draw = (initial: CompanyShowRules, tab?: ListTab) =>
  render(<CompanyListsClient companyId="co-1" companyName="River City" initial={initial} initialTab={tab} />);

type User = ReturnType<typeof userEvent.setup>;
const showTab = (user: User, name: 'Divisions' | 'Events') => user.click(screen.getByRole('tab', { name }));
/** The *Add your own* panel starts closed, on an empty list too (the owner, 2026-12-28). */
const openAdd = (user: User, plural: 'divisions' | 'events') =>
  user.click(screen.getByRole('button', { name: `Add your own ${plural}` }));

const csv = (text: string, name: string) => new File([text], name, { type: 'text/csv' });

describe('CompanyListsClient', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  it('shows one list at a time, on its own tab, and remembers the tab in the address', async () => {
    const user = userEvent.setup();
    mockBackend(WITH_LISTS);
    draw(WITH_LISTS);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Divisions', 'Events', 'Classes']);
    expect(screen.getByRole('tab', { name: 'Divisions' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'Remove Amateur' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Trail' })).toBeNull();

    await showTab(user, 'Events');
    expect(screen.getByRole('button', { name: 'Remove Trail' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Amateur' })).toBeNull();
    expect(window.location.search).toBe('?tab=events');
  });

  it('opens on the tab the address names', () => {
    mockBackend(WITH_LISTS);
    draw(WITH_LISTS, 'events');
    expect(screen.getByRole('tab', { name: 'Events' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'Remove Western Pleasure' })).toBeTruthy();
  });

  it('saves the ages left typed when the Divisions tab is left', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(WITH_LISTS);
    render(
      <StepAutosaveProvider>
        <CompanyListsClient companyId="co-1" companyName="River City" initial={WITH_LISTS} />
      </StepAutosaveProvider>,
    );
    await user.type(screen.getByLabelText('Rider age from, Amateur'), '19');
    expect(calls).toHaveLength(0);
    await showTab(user, 'Events');
    expect(calls).toHaveLength(1);
    expect(calls[0].body.divisions[0]).toEqual({ id: 'd-am', name: 'Amateur', age_min: 19, age_max: null });
    expect(screen.getByRole('tab', { name: 'Events' }).getAttribute('aria-selected')).toBe('true');
    // Back on Divisions, the list is as saved, not as first drawn.
    await showTab(user, 'Divisions');
    expect((screen.getByLabelText('Rider age from, Amateur') as HTMLInputElement).value).toBe('19');
  });

  it('starts an empty organization with nothing on its lists and both Add panels closed', async () => {
    const user = userEvent.setup();
    mockBackend(EMPTY);
    draw(EMPTY);
    for (const [tab, plural, box] of [
      ['Divisions', 'divisions', 'Add a division'],
      ['Events', 'events', 'Add an event'],
    ] as const) {
      await showTab(user, tab);
      const add = screen.getByRole('button', { name: `Add your own ${plural}` });
      expect(add.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByLabelText(box)).toBeNull();
      expect(
        screen.getByText(
          `No ${plural} yet — pick the ones your shows run from APHA’s list above, or open Add your own ${plural} to type them or upload a CSV file.`,
        ),
      ).toBeTruthy();

      await openAdd(user, plural);
      expect(screen.getByLabelText(box)).toBeTruthy();
      expect(screen.getByText(`Or bulk upload a CSV file of ${plural}`)).toBeTruthy();
      expect(screen.queryByText(/Select from/)).toBeNull();
      expect(screen.queryAllByRole('button', { name: /^Add (?!your own|APHA)/ })).toEqual([]);
    }
  });

  it('saves both lists whole, one change at a time, so a division and an event added together both stay', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = mockBackend(EMPTY, { gate });
    draw(EMPTY);
    await openAdd(user, 'divisions');
    await user.type(screen.getByLabelText('Add a division'), 'Amateur{Enter}');
    await waitFor(() => expect(calls).toHaveLength(1));
    await showTab(user, 'Events');
    await openAdd(user, 'events');
    await user.type(screen.getByLabelText('Add an event'), 'Trail{Enter}');
    // The event waits for the division's save: two saves of both lists at
    // once would each drop what the other added.
    expect(calls).toHaveLength(1);
    release();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toEqual({
      url: '/api/my-company/co-1/show-rules/lists',
      method: 'PUT',
      body: {
        divisions: [{ name: 'Amateur', age_min: null, age_max: null }],
        disciplines: [],
      },
    });
    expect(calls[1].body).toEqual({
      divisions: [{ id: 'div-1', name: 'Amateur', age_min: null, age_max: null }],
      disciplines: [{ name: 'Trail' }],
    });
    expect(await screen.findByRole('button', { name: 'Remove Trail' })).toBeTruthy();
    await showTab(user, 'Divisions');
    expect(screen.getByRole('button', { name: 'Remove Amateur' })).toBeTruthy();
  });

  it('removes a division, and renames an event under the same id', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(WITH_LISTS);
    draw(WITH_LISTS);
    await user.click(screen.getByRole('button', { name: 'Remove Youth' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Youth' })).toBeNull());
    expect(calls[0].body.divisions).toEqual([{ id: 'd-am', name: 'Amateur', age_min: null, age_max: null }]);

    await showTab(user, 'Events');
    await user.click(screen.getByRole('button', { name: 'Rename Trail' }));
    const box = screen.getByRole('textbox', { name: 'New name for Trail' });
    await user.clear(box);
    await user.type(box, 'Trail Class{Enter}');
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.disciplines).toEqual([
      { id: 'e-wp', name: 'Western Pleasure', default_score_type: 'placement' },
      { id: 'e-trail', name: 'Trail Class', default_score_type: 'pattern' },
    ]);
    expect(await screen.findByRole('button', { name: 'Remove Trail Class' })).toBeTruthy();
  });

  it('shows what a CSV file holds, and adds its divisions, ages and all, only on Add', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(WITH_LISTS);
    draw(WITH_LISTS);
    await openAdd(user, 'divisions');
    const file = csv(
      'Division,Rider Age From,Rider Age To\r\n# Ours\r\nAMATEUR,,\r\nJr.,11,13\r\nWalk-Trot,,10\r\nTeen,18,13\r\n',
      'divisions.csv',
    );
    await user.upload(screen.getByLabelText('Choose a CSV file of divisions'), file);
    const preview = await screen.findByRole('group', {
      name: 'What divisions.csv holds',
    });
    expect(preview.textContent).toContain('divisions.csv: 2 divisions to add — Jr. (11-13), Walk-Trot (10 & Under)');
    expect(within(preview).getByText('Already on your list, left as it is: AMATEUR')).toBeTruthy();
    expect(within(preview).getByText('Line 6: Teen — the youngest age is older than the oldest.')).toBeTruthy();
    expect(calls).toHaveLength(0);

    await user.click(within(preview).getByRole('button', { name: 'Add 2 divisions' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.divisions).toEqual([
      { id: 'd-am', name: 'Amateur', age_min: null, age_max: null },
      { id: 'd-youth', name: 'Youth', age_min: null, age_max: null },
      { name: 'Jr.', age_min: 11, age_max: 13 },
      { name: 'Walk-Trot', age_min: null, age_max: 10 },
    ]);
    // The events are sent back as they were.
    expect(calls[0].body.disciplines.map((d) => d.id)).toEqual(['e-wp', 'e-trail']);
    expect(await screen.findByText('Added 2 divisions from divisions.csv.')).toBeTruthy();
    // An upload is one more way to add names, and creates no class either.
    expect(screen.queryByText(/^Created/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'What divisions.csv holds' })).toBeNull();
    expect((screen.getByLabelText('Rider age from, Jr.') as HTMLInputElement).value).toBe('11');
    expect((screen.getByLabelText('Rider age to, Walk-Trot') as HTMLInputElement).value).toBe('10');
  });

  it('refuses the events file under Divisions, and takes it under Events', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(EMPTY);
    draw(EMPTY);
    const events = () => csv(csvTemplate('event'), 'events-template.csv');
    await openAdd(user, 'divisions');
    await user.upload(screen.getByLabelText('Choose a CSV file of divisions'), events());
    const wrong = await screen.findByRole('group', {
      name: 'What events-template.csv holds',
    });
    expect(within(wrong).getByRole('alert').textContent).toBe(
      'events-template.csv: This file is headed “Event” — upload it under Events.',
    );
    expect(within(wrong).queryByRole('button', { name: /^Add/ })).toBeNull();
    await user.click(within(wrong).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('group', { name: 'What events-template.csv holds' })).toBeNull();

    await showTab(user, 'Events');
    await openAdd(user, 'events');
    await user.upload(screen.getByLabelText('Choose a CSV file of events'), events());
    const right = await screen.findByRole('group', {
      name: 'What events-template.csv holds',
    });
    await user.click(within(right).getByRole('button', { name: 'Add 3 events' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({
      divisions: [],
      disciplines: [{ name: 'Halter' }, { name: 'Showmanship' }, { name: 'Western Pleasure' }],
    });
  });

  it('says why a file was not added, and keeps it to try again', async () => {
    const user = userEvent.setup();
    mockBackend(EMPTY, { refuse: 'Your lists could not be saved just now.' });
    draw(EMPTY);
    await openAdd(user, 'divisions');
    await user.upload(
      screen.getByLabelText('Choose a CSV file of divisions'),
      csv(csvTemplate('division'), 'divisions-template.csv'),
    );
    const preview = await screen.findByRole('group', {
      name: 'What divisions-template.csv holds',
    });
    await user.click(within(preview).getByRole('button', { name: 'Add 3 divisions' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Your lists could not be saved just now.');
    expect(within(preview).getByRole('button', { name: 'Add 3 divisions' })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('offers a template to download for each list', async () => {
    const user = userEvent.setup();
    mockBackend(EMPTY);
    draw(EMPTY);
    for (const [axis, plural, tab] of [
      ['division', 'divisions', 'Divisions'],
      ['event', 'events', 'Events'],
    ] as const) {
      await showTab(user, tab);
      await openAdd(user, plural);
      const link = screen.getByRole('link', {
        name: `Download the ${plural} template`,
      });
      expect(link.getAttribute('download')).toBe(`${plural}-template.csv`);
      const href = link.getAttribute('href')!;
      expect(href.startsWith('data:text/csv;charset=utf-8,')).toBe(true);
      expect(decodeURIComponent(href.slice(href.indexOf(',') + 1))).toBe(`\uFEFF${csvTemplate(axis)}`);
    }
  });
});

// ── APHA's own divisions and events (2026-12-27) ─────────────────────────────

const none = { age_min: null, age_max: null };
const APHA = {
  association_code: 'APHA',
  source_year: 2027,
  divisions: [
    {
      name: 'Amateur',
      ...none,
      splits: [
        { name: 'Amateur', ...none },
        { name: 'Amateur Masters', age_min: 50, age_max: null },
      ],
    },
    { name: 'Open', ...none, splits: [] },
    {
      name: 'Youth',
      age_min: null,
      age_max: 18,
      splits: [
        { name: 'Youth 13 & Under', age_min: null, age_max: 13 },
        { name: 'Youth 18 & Under', age_min: null, age_max: 18 },
      ],
    },
  ],
  events: [
    { name: 'Reining', default_score_type: 'pattern', note: null },
    { name: 'Trail', default_score_type: 'pattern', note: null },
    { name: 'Working Cow Horse', default_score_type: 'pattern', note: 'includes Boxing' },
  ],
};

/** The organization's backend (`mockBackend`), with an association's list beside
 *  it, APHA's unless given. `answers` are the list's, one per read; the last one
 *  repeats. */
function mockWithApha(
  start: CompanyShowRules,
  answers: { ok: boolean; body: unknown }[] = [{ ok: true, body: APHA }],
  opts: Opts = {},
) {
  const calls = mockBackend(start, opts);
  const lists = global.fetch;
  const reads: string[] = [];
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    if (!String(input).startsWith('/api/class-catalogs/')) return lists(input as string, init as RequestInit);
    reads.push(String(input));
    const answer = answers[Math.min(reads.length, answers.length) - 1];
    return { ok: answer.ok, status: answer.ok ? 200 : 500, json: async () => answer.body } as Response;
  }) as unknown as typeof fetch;
  return { calls, reads };
}

/** What a folding panel holds, open, by the button over it. */
const panelOf = (button: string) =>
  document.getElementById(screen.getByRole('button', { name: button }).getAttribute('aria-controls')!)!;

/** The + that adds a name, or null when it is not on offer. */
const plus = (name: string) => screen.queryByRole('button', { name: `Add ${name}` }) as HTMLButtonElement | null;
const namesIn = (call: Call) => call.body.divisions.map((d) => d.name);

/** Youth's three: whole, and each age split. */
const YOUTH = ['Youth, 18 & Under, no age split', 'Youth 13 & Under', 'Youth 18 & Under'];
const youthOnOffer = () => YOUTH.filter((name) => plus(name) !== null);

describe('Add APHA divisions and events', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  /** Opens APHA's list, and waits for it. */
  async function openApha(user: User, plural: 'divisions' | 'events') {
    await user.click(screen.getByRole('button', { name: `Add APHA ${plural}` }));
    await screen.findByText(/Press \+ to add/);
  }

  it('adds a division with one press of its +, and takes it off APHA’s list until it is removed', async () => {
    const user = userEvent.setup();
    const { calls, reads } = mockWithApha(EMPTY);
    draw(EMPTY);
    // Read when it is first opened, not before.
    expect(reads).toEqual([]);
    await openApha(user, 'divisions');
    expect(reads).toEqual(['/api/class-catalogs/by-code/APHA/names']);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(plus('Open')!.textContent).toBe('+ Open');

    await user.click(plus('Open')!);
    await waitFor(() => expect(plus('Open')).toBeNull());
    expect(calls).toHaveLength(1);
    // Whose name it is goes with it.
    expect(calls[0].body.divisions).toEqual([{ name: 'Open', age_min: null, age_max: null, association: 'APHA' }]);
    expect(screen.getByRole('status').textContent).toBe('Added Open to your list.');

    await user.click(screen.getByRole('button', { name: 'Remove Open' }));
    await waitFor(() => expect(plus('Open')).toBeTruthy());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('adds a division whole or as its age splits, whichever the organizer presses', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(EMPTY);
    draw(EMPTY);
    await openApha(user, 'divisions');
    expect(youthOnOffer()).toEqual(YOUTH);

    // Whole: Youth is done with, splits and all.
    await user.click(plus(YOUTH[0])!);
    await waitFor(() => expect(youthOnOffer()).toEqual([]));
    expect(calls[0].body.divisions).toEqual([{ name: 'Youth', age_min: null, age_max: 18, association: 'APHA' }]);

    // Split: the other split stays until it is added too, and no plain Youth
    // is offered beside them.
    await user.click(screen.getByRole('button', { name: 'Remove Youth' }));
    await waitFor(() => expect(youthOnOffer()).toEqual(YOUTH));
    await user.click(plus('Youth 13 & Under')!);
    await waitFor(() => expect(youthOnOffer()).toEqual(['Youth 18 & Under']));
    // The ages land in the list's own boxes, to change like any other's.
    expect((screen.getByLabelText('Rider age to, Youth 13 & Under') as HTMLInputElement).value).toBe('13');
    await user.click(plus('Youth 18 & Under')!);
    await waitFor(() => expect(youthOnOffer()).toEqual([]));
    expect(calls[calls.length - 1].body.divisions).toEqual([
      { id: expect.any(String), name: 'Youth 13 & Under', age_min: null, age_max: 13 },
      { name: 'Youth 18 & Under', age_min: null, age_max: 18, association: 'APHA' },
    ]);
  });

  it('offers only the ones of its own the list does not have, and Masters beside Amateur', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(FROM_APHA);
    draw(FROM_APHA);
    await openApha(user, 'divisions');
    expect(plus('Amateur')).toBeNull();
    expect(youthOnOffer()).toEqual([]);
    await user.click(plus('Amateur Masters, 50 & Over')!);
    await waitFor(() => expect(plus('Amateur Masters, 50 & Over')).toBeNull());
    expect(calls[0].body.divisions[2]).toEqual({
      name: 'Amateur Masters',
      age_min: 50,
      age_max: null,
      association: 'APHA',
    });
    await user.click(plus('Open')!);
    expect(await screen.findByText('Every APHA division is on your list.')).toBeTruthy();
  });

  it('adds an event with how it is scored, and the organizer’s own beside it', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(FROM_APHA);
    draw(FROM_APHA, 'events');
    await openApha(user, 'events');
    expect(plus('Trail')).toBeNull();
    expect(plus('Reining')).toBeTruthy();
    const cowHorse = plus('Working Cow Horse, includes Boxing')!;
    expect(cowHorse.textContent).toBe('+ Working Cow Horse (includes Boxing)');
    await user.click(cowHorse);
    await waitFor(() => expect(plus('Working Cow Horse, includes Boxing')).toBeNull());
    expect(calls[0].body.disciplines).toEqual([
      ...WITH_LISTS.disciplines,
      { name: 'Working Cow Horse', default_score_type: 'pattern', association: 'APHA' },
    ]);
    expect(calls[0].body.divisions.map((d) => d.id)).toEqual(['d-am', 'd-youth']);

    await openAdd(user, 'events');
    await user.type(screen.getByLabelText('Add an event'), 'Keyhole Race{Enter}');
    expect(await screen.findByRole('button', { name: 'Remove Keyhole Race' })).toBeTruthy();
    // One typed by hand is your own, so APHA's is still there to add.
    await user.type(screen.getByLabelText('Add an event'), 'Reining{Enter}');
    expect(await screen.findByRole('button', { name: 'Remove Reining' })).toBeTruthy();
    await user.click(plus('Reining')!);
    expect(await screen.findByText('Every APHA event is on your list.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Reining (your own)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Reining (APHA)' })).toBeTruthy();
  });

  it('saves quick presses in turn, and leaves the tab only once they are saved', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { calls } = mockWithApha(EMPTY, undefined, { gate });
    render(
      <StepAutosaveProvider>
        <CompanyListsClient companyId="co-1" companyName="River City" initial={EMPTY} />
      </StepAutosaveProvider>,
    );
    await openApha(user, 'divisions');
    await user.click(plus('Open')!);
    expect([plus('Open')!.disabled, plus('Open')!.textContent]).toEqual([true, 'Adding Open…']);
    // Pressing one split settles that Youth is split, before it is even saved.
    await user.click(plus('Youth 13 & Under')!);
    expect(youthOnOffer()).toEqual(['Youth 13 & Under', 'Youth 18 & Under']);
    await user.click(plus('Youth 18 & Under')!);
    expect(calls).toHaveLength(1);

    await showTab(user, 'Events');
    expect(screen.getByRole('tab', { name: 'Divisions' }).getAttribute('aria-selected')).toBe('true');
    release();
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Events' }).getAttribute('aria-selected')).toBe('true'));
    expect(calls.map(namesIn)).toEqual([['Open'], ['Open', 'Youth 13 & Under', 'Youth 18 & Under']]);
  });

  it('says beside APHA’s list why a name was not added, and offers it again', async () => {
    const user = userEvent.setup();
    mockWithApha(EMPTY, undefined, { refuse: 'Your lists could not be saved just now.' });
    draw(EMPTY);
    await openApha(user, 'divisions');
    await user.click(plus(YOUTH[0])!);
    expect((await screen.findByRole('alert')).textContent).toBe('Your lists could not be saved just now.');
    await waitFor(() => expect(youthOnOffer()).toEqual(YOUTH));
    expect(plus(YOUTH[0])!.disabled).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says when APHA’s list could not be loaded, and tries again', async () => {
    const user = userEvent.setup();
    mockWithApha(EMPTY, [
      { ok: false, body: null },
      { ok: true, body: APHA },
    ]);
    draw(EMPTY);
    await user.click(screen.getByRole('button', { name: 'Add APHA divisions' }));
    expect((await screen.findByRole('alert')).textContent).toContain('APHA’s divisions could not be loaded.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Add Open' })).toBeTruthy();
  });

  it('says when GaitDesk has no list to offer from', async () => {
    const user = userEvent.setup();
    mockWithApha(EMPTY, [{ ok: true, body: { ...APHA, source_year: null, divisions: [], events: [] } }]);
    draw(EMPTY);
    await user.click(screen.getByRole('button', { name: 'Add APHA divisions' }));
    expect(await screen.findByText(/no APHA class list yet/)).toBeTruthy();
  });
});

// ── AQHA's, every split of which stands beside its division (2026-12-29) ────

const YOUNG = (name: string, age_min: number | null, age_max: number) => ({ name, age_min, age_max, age_as_of: null });
const AQHA = {
  association_code: 'AQHA',
  source_year: 2027,
  divisions: [
    {
      name: 'Amateur',
      ...none,
      splits: [
        { name: 'Amateur', ...none, age_as_of: null },
        { name: 'Select Amateur', age_min: 50, age_max: null, age_as_of: 'show_day' },
      ],
      ways: [],
    },
    {
      ...YOUNG('Youth', null, 18),
      splits: [
        YOUNG('Youth', null, 18),
        YOUNG('Youth 13 & Under', null, 13),
        YOUNG('Youth 14-18', 14, 18),
        YOUNG('Youth 11 & Under', null, 11),
        YOUNG('Youth 12-14', 12, 14),
        YOUNG('Youth 15-18', 15, 18),
      ],
      ways: [
        ['Youth 13 & Under', 'Youth 14-18'],
        ['Youth 11 & Under', 'Youth 12-14', 'Youth 15-18'],
      ],
    },
  ],
  events: [],
};

describe('Add AQHA divisions', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  const start = { ...EMPTY, associations: [puts('AQHA')] };
  /** The rows of AQHA's list, each as it reads. */
  const words = (parts: HTMLCollection) => [...parts].map((part) => part.textContent).join(' ');
  const offered = () =>
    [...panelOf('Add AQHA divisions').querySelectorAll('li')].map((row) =>
      [...row.children].map((c) => (c.tagName === 'BUTTON' ? c.textContent : words(c.children))).join(' '),
    );
  async function openAqha(user: User) {
    await user.click(screen.getByRole('button', { name: 'Add AQHA divisions' }));
    await screen.findByText(/Press \+ to add/);
  }

  it('offers Youth whole, split in two or split in three, and any of them beside another', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(start, [{ ok: true, body: AQHA }]);
    draw(start);
    await openAqha(user);
    expect(screen.getByText(/add it whole, add its splits, or add both\./)).toBeTruthy();
    expect(offered()[1]).toBe(
      '+ Youth (18 & Under) age split: + Youth 13 & Under + Youth 14-18 or: + Youth 11 & Under + Youth 12-14 + Youth 15-18',
    );

    // Halter is never split by age, so one that splits Youth may want it whole too.
    await user.click(plus('Youth 13 & Under')!);
    await waitFor(() => expect(plus('Youth 13 & Under')).toBeNull());
    expect(offered()[1]).toBe(
      '+ Youth (18 & Under) age split: + Youth 14-18 or: + Youth 11 & Under + Youth 12-14 + Youth 15-18',
    );
    await user.click(plus('Youth, 18 & Under')!);
    await waitFor(() => expect(plus('Youth, 18 & Under')).toBeNull());
    expect(offered()[1]).toBe('+ Youth 14-18 or: + Youth 11 & Under + Youth 12-14 + Youth 15-18');
    await user.click(plus('Youth 14-18')!);
    await waitFor(() => expect(offered()[1]).toBe('+ Youth 11 & Under + Youth 12-14 + Youth 15-18'));
    expect(namesIn(calls[2])).toEqual(['Youth 13 & Under', 'Youth', 'Youth 14-18']);
  });

  it('adds Select Amateur with its age, counted as AQHA counts it', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(start, [{ ok: true, body: AQHA }]);
    draw(start);
    await openAqha(user);
    expect(offered()[0]).toBe('+ Amateur age split: + Select Amateur (50 & Over)');
    await user.click(plus('Select Amateur, 50 & Over')!);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.divisions).toEqual([
      { name: 'Select Amateur', age_min: 50, age_max: null, age_as_of: 'show_day', association: 'AQHA' },
    ]);
    // The next save leaves how it counts to the row, which Entry Requirements changes.
    await user.click(plus('Amateur')!);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.divisions[0]).toEqual({
      id: 'div-1',
      name: 'Select Amateur',
      age_min: 50,
      age_max: null,
    });
  });
});

// ── A name more than one of them has (the owner, 2026-12-29) ─────────────────

describe('an Amateur of APHA’s, one of AQHA’s and one of your own', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  const trail = (id: string) => ({ id, name: 'Trail', default_score_type: 'pattern' });
  const APHAS: CompanyShowRules = {
    ...EMPTY,
    associations: [puts('APHA'), puts('AQHA')],
    divisions: [from('APHA', division('d-apha', 'Amateur'))],
    disciplines: [from('APHA', trail('e-apha'))],
  };
  const BOTH: CompanyShowRules = {
    ...APHAS,
    divisions: [from('AQHA', division('d-aqha', 'Amateur')), division('d-fry', 'Small Fry'), ...APHAS.divisions],
    disciplines: [from('AQHA', trail('e-aqha')), ...APHAS.disciplines],
  };
  /** The list on screen, row by row: the association, then the name. */
  const listed = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => {
        const [, association, name] = within(row).getAllByRole('cell');
        return `${association.textContent} ${name.textContent}`;
      });

  it('are three rows, each with its association in a column beside it, and so with events', async () => {
    const user = userEvent.setup();
    draw({
      ...BOTH,
      divisions: [...BOTH.divisions, division('d-own', 'Amateur')],
      disciplines: [...BOTH.disciplines, trail('e-own')],
    });
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      '',
      'Association',
      'Division',
      'Rider Age from:',
      'Rider Age to:',
      'Rename or remove',
    ]);
    // The organization's own has none.
    expect(listed()).toEqual(['— Amateur', 'APHA Amateur', 'AQHA Amateur', '— Small Fry']);

    await showTab(user, 'Events');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      '',
      'Association',
      'Event',
      'Rename or remove',
    ]);
    expect(listed()).toEqual(['— Trail', 'APHA Trail', 'AQHA Trail']);
  });

  it('are added each from its own association’s list, and removed the same way', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(APHAS, [
      { ok: true, body: APHA },
      { ok: true, body: AQHA },
    ]);
    draw(APHAS);
    const amateurOn = (code: string) =>
      within(panelOf(`Add ${code} divisions`)).queryByRole('button', { name: 'Add Amateur' });
    for (const code of ['APHA', 'AQHA']) {
      await user.click(screen.getByRole('button', { name: `Add ${code} divisions` }));
      await within(panelOf(`Add ${code} divisions`)).findByText(/Press \+ to add/);
    }
    // APHA's is on the list, which leaves AQHA's still to add.
    expect(amateurOn('APHA')).toBeNull();
    await user.click(amateurOn('AQHA')!);
    await waitFor(() => expect(listed()).toEqual(['APHA Amateur', 'AQHA Amateur']));
    expect(calls[0].body.divisions).toEqual([
      { id: 'd-apha', name: 'Amateur', ...none },
      { name: 'Amateur', ...none, association: 'AQHA' },
    ]);
    expect(amateurOn('AQHA')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove Amateur (APHA)' }));
    await waitFor(() => expect(listed()).toEqual(['AQHA Amateur']));
    expect(amateurOn('APHA')).toBeTruthy();
    expect(amateurOn('AQHA')).toBeNull();
    // Alone, it needs no telling apart.
    expect(screen.getByRole('button', { name: 'Remove Amateur' })).toBeTruthy();
  });

  it('have ages and classes of their own', async () => {
    const user = userEvent.setup();
    const amateurTrail = { id: 'c-1', name: 'A Trail', division_id: 'd-apha', discipline_id: 'e-apha' };
    const page = { ...BOTH, classes: [amateurTrail] } as unknown as CompanyShowRules;
    const calls = mockBackend(page);
    draw(page);
    await user.type(screen.getByLabelText('Rider age from, Amateur (AQHA)'), '19');
    await user.click(screen.getByRole('button', { name: 'Save ages' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.divisions.map((d) => [d.id, d.age_min])).toEqual([
      ['d-aqha', 19],
      ['d-fry', null],
      ['d-apha', null],
    ]);
    await user.click(screen.getByRole('button', { name: 'Remove Amateur (APHA)' }));
    expect(screen.getByText('Remove Amateur (APHA) and its 1 class?')).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it('may each have the name, once', async () => {
    const user = userEvent.setup();
    const page = { ...APHAS, divisions: [...APHAS.divisions, from('AQHA', division('d-one', 'Level 1 Amateur'))] };
    const calls = mockBackend(page);
    draw(page);
    // One typed is your own, for your Open shows, whatever APHA has.
    await openAdd(user, 'divisions');
    await user.type(screen.getByLabelText('Add a division'), 'Amateur{Enter}');
    await waitFor(() => expect(listed()).toEqual(['— Amateur', 'APHA Amateur', 'AQHA Level 1 Amateur']));
    expect(calls[0].body.divisions[2]).toEqual({ name: 'Amateur', ...none });
    await user.type(screen.getByLabelText('Add a division'), 'amateur{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Amateur” is already on your list.');

    // AQHA has no Amateur here, so its Level 1 Amateur may take the name.
    await user.click(screen.getByRole('button', { name: 'Rename Level 1 Amateur' }));
    const box = screen.getByRole('textbox', { name: 'New name for Level 1 Amateur' });
    await user.clear(box);
    await user.type(box, 'Amateur{Enter}');
    await waitFor(() => expect(listed()).toEqual(['— Amateur', 'APHA Amateur', 'AQHA Amateur']));
    expect(calls).toHaveLength(2);
  });

  it('are typed for whichever the box beside the name says', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(APHAS);
    draw(APHAS);
    await openAdd(user, 'divisions');
    const whose = screen.getByLabelText('Association') as HTMLSelectElement;
    expect([...whose.options].map((o) => o.text)).toEqual(['APHA', 'AQHA', 'None, your own']);
    expect(whose.selectedOptions[0].text).toBe('None, your own');
    await user.selectOptions(whose, 'AQHA');
    await user.type(screen.getByLabelText('Add a division'), 'Amateur{Enter}');
    await waitFor(() => expect(listed()).toEqual(['APHA Amateur', 'AQHA Amateur']));
    expect(calls[0].body.divisions[1]).toEqual({ name: 'Amateur', ...none, association: 'AQHA' });
    await user.selectOptions(whose, 'APHA');
    await user.type(screen.getByLabelText('Add a division'), 'amateur{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Amateur” is already on your list.');
  });

  it('go back under their associations when an exported list is uploaded', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(APHAS);
    draw(APHAS);
    await openAdd(user, 'divisions');
    const file = csv(
      'Association,Division,Rider Age From,Rider Age To\r\n,Amateur,,\r\nAPHA,Amateur,,\r\nAQHA,Amateur,19,\r\n',
      'river-city-divisions.csv',
    );
    await user.upload(screen.getByLabelText('Choose a CSV file of divisions'), file);
    const preview = await screen.findByRole('group', { name: 'What river-city-divisions.csv holds' });
    expect(preview.textContent).toContain('2 divisions to add — Amateur, Amateur (AQHA, 19 & Over)');
    expect(within(preview).getByText('Already on your list, left as it is: Amateur (APHA)')).toBeTruthy();
    await user.click(within(preview).getByRole('button', { name: 'Add 2 divisions' }));
    for (const whose of ['your own', 'APHA', 'AQHA'])
      expect(await screen.findByRole('button', { name: `Remove Amateur (${whose})` })).toBeTruthy();
    expect(calls[0].body.divisions.slice(1)).toEqual([
      { name: 'Amateur', ...none },
      { name: 'Amateur', age_min: 19, age_max: null, association: 'AQHA' },
    ]);
  });

  it('refuses an association’s second of a name when one is renamed to it', async () => {
    const user = userEvent.setup();
    const page = { ...BOTH, divisions: [...BOTH.divisions, from('APHA', division('d-m', 'Amateur Masters'))] };
    const calls = mockBackend(page);
    draw(page);
    await user.click(screen.getByRole('button', { name: 'Rename Amateur Masters' }));
    const box = screen.getByRole('textbox', { name: 'New name for Amateur Masters' });
    await user.clear(box);
    await user.type(box, 'Amateur{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('“Amateur” is already on your list.');
    expect(calls).toHaveLength(0);
  });
});

// ── Whose names are offered (migration 251) ──────────────────────────────────

/** The organization says on My Organizations which shows it puts on. */
describe('the associations whose divisions and events are offered', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  const pickers = () => screen.queryAllByRole('button', { name: /^Add [A-Z]+ (divisions|events)$/ });

  it('offers a list for each, and says what adding from one did in that one', async () => {
    const user = userEvent.setup();
    const both = {
      ...WITH_LISTS,
      associations: [puts('APHA'), puts('NSBA', { association_type: 'club', gives_codes: false })],
    };
    const { calls, reads } = mockWithApha(both);
    draw(both);
    expect(pickers().map((b) => b.textContent)).toEqual(['▸Add APHA divisions', '▸Add NSBA divisions']);
    await user.click(screen.getByRole('button', { name: 'Add NSBA divisions' }));
    await user.click(await screen.findByRole('button', { name: 'Add Open' }));
    const said = await screen.findByText(/^Added Open to your list\./);
    expect(panelOf('Add NSBA divisions').contains(said)).toBe(true);
    expect(reads).toEqual(['/api/class-catalogs/by-code/NSBA/names']);
    expect(calls[0].body.divisions[2]).toEqual({ name: 'Open', ...none, association: 'NSBA' });

    await showTab(user, 'Events');
    expect(pickers().map((b) => b.textContent)).toEqual(['▸Add APHA events', '▸Add NSBA events']);
  });

  it('speaks of the lists together on an empty list', () => {
    draw({ ...EMPTY, associations: [puts('APHA'), puts('NSBA')] });
    expect(screen.getByText(/pick the ones your shows run from your associations’ lists above/)).toBeTruthy();
  });

  it('offers none where the organization has picked none, or none GaitDesk has names for', async () => {
    const user = userEvent.setup();
    for (const associations of [[], [puts('WSCA', { association_type: 'club', offered: false })]]) {
      const { unmount } = draw({ ...EMPTY, associations });
      expect(pickers()).toEqual([]);
      expect(
        screen.getByText(
          'No divisions yet — open Add your own divisions above to type the ones your shows run, or to upload them from a CSV file.',
        ),
      ).toBeTruthy();
      await openAdd(user, 'divisions');
      expect(screen.getByLabelText('Add a division')).toBeTruthy();
      await showTab(user, 'Events');
      expect(pickers()).toEqual([]);
      unmount();
    }
  });
});

// ── Nothing but a class brings anything with it (the owner, 2026-12-28) ─────

describe('A division or an event added creates no class', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  it('adds it alone, off APHA’s list or typed, and leaves the Classes tab as it was', async () => {
    const user = userEvent.setup();
    const { calls } = mockWithApha(WITH_LISTS);
    draw(WITH_LISTS);
    await user.click(screen.getByRole('button', { name: 'Add APHA divisions' }));
    await user.click(await screen.findByRole('button', { name: 'Add Open' }));
    // It says what it did, and there is no word of classes.
    expect((await screen.findByRole('status')).textContent).toBe('Added Open to your list.');

    await showTab(user, 'Events');
    await openAdd(user, 'events');
    await user.type(screen.getByLabelText('Add an event'), 'Reining{Enter}');
    expect(await screen.findByRole('button', { name: 'Remove Reining' })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Classes' }));
    expect(screen.getByText(/^No classes yet\./)).toBeTruthy();
    expect(calls.map((c) => c.url)).toEqual([
      '/api/my-company/co-1/show-rules/lists',
      '/api/my-company/co-1/show-rules/lists',
    ]);
  });

  it('keeps the division a class brought when a save of the lists follows close behind', async () => {
    const brought: CompanyShowRules = {
      ...WITH_LISTS,
      divisions: [...WITH_LISTS.divisions, division('d-new', 'Open')],
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: { url: string; body: Lists }[] = [];
    global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
      sent.push({ url: String(input), body: JSON.parse((init as { body: string }).body) as Lists });
      if (sent.length === 1) await gate;
      return { ok: true, status: 200, json: async () => brought } as Response;
    }) as unknown as typeof fetch;

    const notes: (string | null)[] = [];
    const save = companySaver('co-1', { current: WITH_LISTS }, (note) => notes.push(note));
    const first = save('classes', () => ({ classes: [{ catalog_id: 'k-1' }] }), 'Could not save.');
    const second = save(
      'lists',
      ({ divisions, disciplines }) => ({ divisions, disciplines: [...disciplines, { name: 'Reining' }] }),
      'Could not save.',
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    release();
    await Promise.all([first, second]);
    expect(sent.map((s) => s.url)).toEqual([
      '/api/my-company/co-1/show-rules/classes',
      '/api/my-company/co-1/show-rules/lists',
    ]);
    expect(sent[1].body.divisions.map((d) => d.name)).toEqual(['Amateur', 'Youth', 'Open']);
    // What the last save said goes as the next one starts.
    expect(notes).toEqual([null, 'Also added Open to your divisions.', null]);
  });
});
