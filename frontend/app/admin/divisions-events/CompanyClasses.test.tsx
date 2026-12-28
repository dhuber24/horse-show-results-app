// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StepAutosaveProvider } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import type { ClassItem, CompanyClass, OfferedClass, OwnClass } from '@/lib/company-classes';
import type { CompanyShowRules } from '@/lib/show-rules';
import CompanyListsClient from './CompanyListsClient';

/** The Classes tab (migration 248): an organization's standard classes, which
 *  follow its divisions and events, and they it. */

const division = (id: string, name: string) => ({
  id,
  name,
  label: name,
  age_min: null,
  age_max: null,
  age_as_of: 'date' as const,
  age_date_month: 1,
  age_date_day: 1,
  age_date_year_before: false,
  requires_relationship_to_owner: false,
  attestation_text: null,
});

const own = (id: string, name: string, more: Partial<CompanyClass> = {}): CompanyClass => ({
  id,
  name,
  division_id: 'd-open',
  discipline_id: 'e-trail',
  association_code: null,
  class_code: null,
  code_listed: false,
  ...more,
});

const PAGE = {
  divisions: [division('d-open', 'Open'), division('d-am', 'Amateur')],
  disciplines: [
    { id: 'e-trail', name: 'Trail', default_score_type: 'pattern' },
    { id: 'e-reining', name: 'Reining', default_score_type: 'pattern' },
  ],
  classes: [],
  missing_classes: 0,
  no_class: [],
} as unknown as CompanyShowRules;

/** APHA's list, short: the last two are in a division or an event `PAGE` has not got. */
const APHA = [
  { id: 'k1', code: 'TRL1', name: 'Trail All Ages', division: 'Open', event: 'Trail' },
  { id: 'k2', code: 'AT1', name: 'A Trail All Ages', division: 'Amateur', event: 'Trail' },
  { id: 'k3', code: 'AR1', name: 'A Reining All Ages', division: 'Amateur', event: 'Reining' },
  { id: 'k4', code: 'Y1R', name: 'Y Reining 13 & Under', division: 'Youth 13 & Under', event: 'Reining' },
  { id: 'k5', code: 'WP1', name: 'Western Pleasure All Ages', division: 'Open', event: 'Western Pleasure' },
];

type Save = { url: string; body: { classes: ClassItem[]; create_missing?: boolean } };
type Loose = { id?: string; catalog_id?: string; name?: string } & Partial<OwnClass>;

/**
 * The organization's backend. A read offers APHA's list, each class with the
 * division and event on the lists as they stand; a save is the whole class
 * list, and one in a division or an event the lists have not got adds it.
 * `missing` are the classes *Create missing classes* makes. A division and event
 * APHA has no class for leaves `no_class` once it has one.
 */
function mockBackend(
  start: CompanyShowRules,
  opts: { refuse?: string; offer?: typeof APHA; missing?: CompanyClass[] } = {},
) {
  const saves: Save[] = [];
  const reads: string[] = [];
  let page = start;
  let next = 1;
  const idIn = (list: { id: string; name: string }[], name: string) => list.find((r) => r.name === name)?.id ?? null;
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const url = String(input);
    const sent = (init as { body?: string } | undefined)?.body;
    const answer = (status: number, json: unknown) =>
      ({ ok: status < 400, status, json: async () => json }) as unknown as Response;
    if (!sent) {
      reads.push(url);
      const classes: OfferedClass[] = (opts.offer ?? APHA).map((row) => ({
        ...row,
        notes: null,
        division_id: idIn(page.divisions, row.division),
        discipline_id: idIn(page.disciplines, row.event),
      }));
      return answer(200, { association_code: 'APHA', source_year: 2027, classes });
    }
    const body = JSON.parse(sent) as Save['body'];
    saves.push({ url, body });
    if (opts.refuse) return answer(422, { detail: { code: 'X', message: opts.refuse } });
    const divisions = [...page.divisions];
    const disciplines = [...page.disciplines];
    const put = <T extends { id: string; name: string }>(list: T[], name: string, make: (id: string) => T) => {
      const held = idIn(list, name);
      if (held) return held;
      list.push(make(`new-${next++}`));
      return list[list.length - 1].id;
    };
    const classes = (body.classes as Loose[]).map((item) => {
      const held = page.classes.find((c) => c.id === item.id);
      if (held) return { ...held, name: item.name ?? held.name };
      const row = APHA.find((o) => o.id === item.catalog_id);
      const [d, e] = [row?.division ?? item.division_name, row?.event ?? item.discipline_name];
      return own(`c${next++}`, row?.name ?? item.name!, {
        division_id: item.division_id ?? put(divisions, d!, (id) => division(id, d!)),
        discipline_id:
          item.discipline_id ?? put(disciplines, e!, (id) => ({ id, name: e!, default_score_type: 'placement' })),
        ...(row && { association_code: 'APHA', class_code: row.code, code_listed: true }),
      });
    });
    if (body.create_missing) classes.push(...(opts.missing ?? []));
    page = {
      ...page,
      divisions,
      disciplines,
      classes,
      missing_classes: body.create_missing ? 0 : page.missing_classes,
      no_class: page.no_class.filter(
        (p) => !classes.some((c) => c.division_id === p.division_id && c.discipline_id === p.discipline_id),
      ),
    };
    return answer(200, page);
  }) as unknown as typeof fetch;
  return { saves, reads };
}

const draw = (page: CompanyShowRules) =>
  render(
    <StepAutosaveProvider>
      <CompanyListsClient companyId="co-1" initial={page} initialTab="classes" />
    </StepAutosaveProvider>,
  );

describe('the Classes tab', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/divisions-events');
  });

  it('adds an APHA class with its code on one press, and takes it off APHA’s list', async () => {
    const user = userEvent.setup();
    const { saves, reads } = mockBackend(PAGE);
    draw(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Add A Trail All Ages, AT1' }));
    expect(reads).toEqual(['/api/my-company/co-1/show-rules/association-classes/APHA']);
    expect((await screen.findByRole('status')).textContent).toBe('Added A Trail All Ages to your list.');
    expect(saves).toEqual([
      {
        url: '/api/my-company/co-1/show-rules/classes',
        body: { classes: [{ catalog_id: 'k2' }], create_missing: false },
      },
    ]);
    expect(screen.getByRole('cell', { name: 'APHA AT1' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add A Trail All Ages, AT1' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove A Trail All Ages' }));
    expect(await screen.findByRole('button', { name: 'Add A Trail All Ages, AT1' })).toBeTruthy();
    expect(saves[1].body.classes).toEqual([]);
  });

  it('adds all that the division, event and search leave, in one save', async () => {
    const user = userEvent.setup();
    const { saves } = mockBackend(PAGE);
    draw(PAGE);
    await user.selectOptions(await screen.findByLabelText('Show division'), 'Amateur');
    expect(screen.queryByRole('button', { name: 'Add Trail All Ages, TRL1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '+ Add all 2' }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].body.classes).toEqual([{ catalog_id: 'k2' }, { catalog_id: 'k3' }]);
    expect(await screen.findByText('No class left to add matches.')).toBeTruthy();
  });

  it('builds a class of the organization’s own, named after its event and division until typed over', async () => {
    const user = userEvent.setup();
    const { saves } = mockBackend(PAGE);
    draw(PAGE);
    await user.click(screen.getByRole('button', { name: 'Add your own class' }));
    await user.selectOptions(screen.getByLabelText('Event'), 'Trail');
    await user.selectOptions(screen.getByLabelText('Division'), 'Open');
    expect(screen.queryByLabelText('New event')).toBeNull();
    expect((screen.getByLabelText('Class name') as HTMLInputElement).value).toBe('Trail Open');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].body.classes).toEqual([{ name: 'Trail Open', division_id: 'd-open', discipline_id: 'e-trail' }]);
    await screen.findByRole('button', { name: 'Remove Trail Open' });
    // The same again is refused before it is sent.
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert').textContent).toBe('“Trail Open” is already on your list.');
    expect(saves).toHaveLength(1);
  });

  it('renames a class and keeps its code, saving a rename left open on the way out', async () => {
    const user = userEvent.setup();
    const held = own('c-1', 'A Trail All Ages', { association_code: 'APHA', class_code: 'AT1', code_listed: true });
    const { saves } = mockBackend({ ...PAGE, classes: [held, own('c-2', 'Trail Open')] });
    draw({ ...PAGE, classes: [held, own('c-2', 'Trail Open')] });
    await user.click(screen.getByRole('button', { name: 'Rename A Trail All Ages' }));
    const box = screen.getByLabelText('New name for A Trail All Ages');
    await user.clear(box);
    await user.type(box, 'Amateur Trail');
    await user.click(screen.getByRole('tab', { name: 'Events' }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].body.classes).toEqual([{ id: 'c-1', name: 'Amateur Trail' }, { id: 'c-2' }]);
    await user.click(screen.getByRole('tab', { name: 'Classes' }));
    expect(screen.getByRole('button', { name: 'Remove Amateur Trail' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'APHA AT1' })).toBeTruthy();
  });

  it('removes the ticked classes together', async () => {
    const user = userEvent.setup();
    const page = { ...PAGE, classes: [own('c-1', 'One'), own('c-2', 'Two'), own('c-3', 'Three')] };
    const { saves } = mockBackend(page);
    draw(page);
    await user.click(screen.getByLabelText('Select every class'));
    await user.click(screen.getByLabelText('Select Two'));
    await user.click(screen.getByRole('button', { name: 'Remove 2 classes' }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].body.classes).toEqual([{ id: 'c-2' }]);
  });

  it('asks before a division takes its classes with it', async () => {
    const user = userEvent.setup();
    const page = { ...PAGE, classes: [own('c-1', 'One'), own('c-2', 'Two')] };
    const { saves } = mockBackend(page);
    draw(page);
    await user.click(screen.getByRole('tab', { name: 'Divisions' }));
    await user.click(screen.getByRole('button', { name: 'Remove Open' }));
    expect(screen.getByText('Remove Open and its 2 classes?')).toBeTruthy();
    expect(saves).toHaveLength(0);
  });

  it('opens on the classes in your own divisions and events, and says how many more there are', async () => {
    const user = userEvent.setup();
    const { saves, reads } = mockBackend(PAGE);
    draw(PAGE);
    await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' });
    expect((screen.getByLabelText('Show division') as HTMLSelectElement).selectedOptions[0].text).toBe(
      'Your divisions',
    );
    expect((screen.getByLabelText('Show event') as HTMLSelectElement).selectedOptions[0].text).toBe('Your events');
    expect(screen.queryByRole('button', { name: 'Add Y Reining 13 & Under, Y1R' })).toBeNull();
    expect(screen.getByText(/^2 more classes in divisions or events not on your lists yet\./)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show them' }));
    // Your own divisions first, then the ones a class would bring.
    expect(screen.getAllByRole('listitem').map((li) => li.firstChild?.textContent)).toEqual([
      'Amateur',
      'Open',
      'Youth 13 & Under not on your list yet',
    ]);
    // Nothing narrows the list now, so there is no adding all of APHA's in one press.
    expect(screen.queryByRole('button', { name: /^\+ Add all/ })).toBeNull();

    // A class brings its division and its event with it, and says so.
    await user.click(screen.getByRole('button', { name: 'Add Y Reining 13 & Under, Y1R' }));
    expect((await screen.findByRole('status')).textContent).toBe(
      'Added Y Reining 13 & Under to your list. Also added Youth 13 & Under to your divisions.',
    );
    expect(saves[0].body.classes).toEqual([{ catalog_id: 'k4' }]);
    // Where the rest go depends on the lists, so they are read again.
    await waitFor(() => expect(reads).toHaveLength(2));
    await user.click(screen.getByRole('tab', { name: 'Divisions' }));
    expect(screen.getByRole('button', { name: 'Remove Youth 13 & Under' })).toBeTruthy();
    expect(screen.queryByText(/Also added/)).toBeNull();
  });

  it('offers every division’s classes where none of yours has an APHA name', async () => {
    const user = userEvent.setup();
    const page = { ...PAGE, divisions: [division('d-fry', 'Small Fry')] };
    mockBackend(page);
    draw(page);
    // Trail and Reining are APHA's, so those are the classes it opens on.
    expect(await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' })).toBeTruthy();
    const box = screen.getByLabelText('Show division') as HTMLSelectElement;
    expect([...box.options].map((o) => o.text)).toEqual(['All APHA divisions', 'Amateur', 'Open', 'Youth 13 & Under']);
    expect(box.selectedOptions[0].text).toBe('All APHA divisions');
    expect(screen.queryByRole('button', { name: 'Add Western Pleasure All Ages, WP1' })).toBeNull();
    // One picked by name keeps to it.
    await user.selectOptions(box, 'Amateur');
    expect(screen.queryByRole('button', { name: 'Add Trail All Ages, TRL1' })).toBeNull();
    expect(screen.getByRole('button', { name: '+ Add all 2' })).toBeTruthy();
  });

  it('finds a class outside your divisions and events when it is searched for', async () => {
    const user = userEvent.setup();
    mockBackend(PAGE);
    draw(PAGE);
    await user.type(await screen.findByLabelText('Search'), 'wp1');
    expect(screen.getByText('No class left to add matches.')).toBeTruthy();
    expect(screen.getByText(/^1 more match in divisions or events not on your lists yet\./)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show it' }));
    expect(screen.getByRole('button', { name: 'Add Western Pleasure All Ages, WP1' })).toBeTruthy();
  });

  it('works before there is a division or an event: a class of your own brings both', async () => {
    const user = userEvent.setup();
    const empty = { ...PAGE, divisions: [], disciplines: [] };
    const { saves } = mockBackend(empty);
    draw(empty);
    // All of APHA's are offered, and the first class can be your own.
    expect(await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add your own class' }));
    await user.type(screen.getByLabelText('Event'), 'Keyhole Race');
    await user.type(screen.getByLabelText('Division'), 'Small Fry');
    expect((screen.getByLabelText('Class name') as HTMLInputElement).value).toBe('Keyhole Race Small Fry');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(
      await screen.findByText('Also added Small Fry to your divisions and Keyhole Race to your events.'),
    ).toBeTruthy();
    expect(saves[0].body.classes).toEqual([
      { name: 'Keyhole Race Small Fry', discipline_name: 'Keyhole Race', division_name: 'Small Fry' },
    ]);
    // Both are on the lists now, and stay chosen for the next class.
    expect((screen.getByLabelText('Event') as HTMLSelectElement).selectedOptions[0].text).toBe('Keyhole Race');
    expect((screen.getByLabelText('Division') as HTMLSelectElement).selectedOptions[0].text).toBe('Small Fry');
  });

  it('takes a new event beside the ones on the list', async () => {
    const user = userEvent.setup();
    const { saves } = mockBackend(PAGE);
    draw(PAGE);
    await user.click(screen.getByRole('button', { name: 'Add your own class' }));
    await user.selectOptions(screen.getByLabelText('Event'), 'A new event…');
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText('New event'), 'Keyhole Race');
    await user.selectOptions(screen.getByLabelText('Division'), 'Open');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Also added Keyhole Race to your events.')).toBeTruthy();
    expect(saves[0].body.classes).toEqual([
      { name: 'Keyhole Race Open', discipline_name: 'Keyhole Race', division_id: 'd-open' },
    ]);
  });

  it('creates the classes of divisions and events that have none together', async () => {
    const user = userEvent.setup();
    const held = own('c-1', 'Trail Open');
    const page = { ...PAGE, classes: [held], missing_classes: 3 };
    const made = [
      own('c-2', 'A Trail All Ages', { division_id: 'd-am' }),
      own('c-3', 'Reining All Ages', { discipline_id: 'e-reining' }),
      own('c-4', 'A Reining All Ages', { division_id: 'd-am', discipline_id: 'e-reining' }),
    ];
    const { saves } = mockBackend(page, { missing: made });
    draw(page);
    await user.click(screen.getByRole('button', { name: 'Create 3 missing classes' }));
    expect(
      await screen.findByText('Created 3 classes: A Trail All Ages; Reining All Ages; A Reining All Ages.'),
    ).toBeTruthy();
    expect(saves).toEqual([
      {
        url: '/api/my-company/co-1/show-rules/classes',
        body: { classes: [{ id: 'c-1' }], create_missing: true },
      },
    ]);
    // There is nothing left to create, so nothing offers to.
    expect(screen.queryByRole('button', { name: /^Create .* missing/ })).toBeNull();
  });

  it('lists the divisions and events APHA has no class for, and a + adds one of your own', async () => {
    const user = userEvent.setup();
    const lacks = (division_id: string, discipline_id: string) => ({ division_id, discipline_id, some_zones: false });
    const page = {
      ...PAGE,
      classes: [own('c-1', 'Trail Open')],
      no_class: [lacks('d-am', 'e-reining'), lacks('d-open', 'e-reining')],
    };
    const { saves } = mockBackend(page);
    draw(page);
    expect(screen.getByRole('button', { name: 'Divisions and events APHA has no class for (2)' })).toBeTruthy();
    // Nothing can be created for them, so nothing offers to.
    expect(screen.queryByRole('button', { name: /^Create .* missing/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Add Reining Amateur' }));
    expect(await screen.findByText('Added Reining Amateur to your list.')).toBeTruthy();
    expect(saves[0].body.classes).toEqual([
      { id: 'c-1' },
      { name: 'Reining Amateur', division_id: 'd-am', discipline_id: 'e-reining' },
    ]);
    expect(screen.getByRole('button', { name: 'Remove Reining Amateur' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add Reining Amateur' })).toBeNull();
    // The last one takes the list with it, and still says it was added.
    await user.click(screen.getByRole('button', { name: 'Add Reining Open' }));
    expect(await screen.findByText('Added Reining Open to your list.')).toBeTruthy();
    expect(screen.queryByText(/APHA has no class for/)).toBeNull();
  });

  it('folds a long list of them to its count, and says why one could not be added', async () => {
    const user = userEvent.setup();
    const events = Array.from({ length: 7 }, (_, i) => ({ id: `e-${i}`, name: `Event ${i}` }));
    const page = {
      ...PAGE,
      disciplines: events,
      no_class: events.map((e) => ({ division_id: 'd-am', discipline_id: e.id, some_zones: false })),
    } as unknown as CompanyShowRules;
    mockBackend(page, { refuse: 'Two classes are named Event 3 Amateur.' });
    draw(page);
    expect(screen.queryByRole('button', { name: 'Add Event 3 Amateur' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Divisions and events APHA has no class for (7)' }));
    await user.click(screen.getByRole('button', { name: 'Add Event 3 Amateur' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Two classes are named Event 3 Amateur.');
    expect(screen.getByRole('button', { name: 'Add Event 3 Amateur' })).toBeTruthy();
  });

  it('does not say APHA has no class where it keeps them to some zones', () => {
    const page = { ...PAGE, no_class: [{ division_id: 'd-am', discipline_id: 'e-reining', some_zones: true }] };
    mockBackend(page);
    draw(page);
    expect(screen.queryByText(/has no class for/)).toBeNull();
    expect(screen.getByText(/^APHA allows its Reining classes for Amateur only in some zones/)).toBeTruthy();
  });

  it('narrows a long list, and ticks and removes only what is shown', async () => {
    const user = userEvent.setup();
    const trail = Array.from({ length: 9 }, (_, i) => own(`t-${i}`, `Trail ${i}`));
    const reining = ['One', 'Two', 'Three'].map((n) =>
      own(`r-${n}`, `Reining ${n}`, { discipline_id: 'e-reining', division_id: 'd-am' }),
    );
    const page = { ...PAGE, classes: [...trail, ...reining] };
    const { saves } = mockBackend(page);
    draw(page);
    await user.click(screen.getByLabelText('Select Trail 0'));
    await user.selectOptions(screen.getByLabelText('Filter by event'), 'Reining');
    expect(screen.getByText('3 of 12 classes')).toBeTruthy();
    expect(screen.queryByLabelText('Select Trail 0')).toBeNull();
    await user.type(screen.getByLabelText('Find on your list'), 't');
    await user.click(screen.getByLabelText('Select the 2 shown'));
    await user.click(screen.getByRole('button', { name: 'Remove 2 classes' }));
    await waitFor(() => expect(saves).toHaveLength(1));
    // The class ticked before the list was narrowed stays.
    expect(saves[0].body.classes).toEqual([...trail.map((c) => ({ id: c.id })), { id: 'r-One' }]);
    expect(await screen.findByText('No class on your list matches.')).toBeTruthy();
  });

  it('says when GaitDesk has no APHA list, and why a save was refused', async () => {
    const user = userEvent.setup();
    mockBackend(PAGE, { offer: [] });
    const { unmount } = draw(PAGE);
    expect(await screen.findByText(/no APHA class list yet/)).toBeTruthy();
    unmount();
    mockBackend(PAGE, { refuse: 'Somebody else saved these rules at the same moment. Try again.' });
    draw(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Somebody else saved');
  });

  it('says when APHA has dropped a code', () => {
    const page = { ...PAGE, classes: [own('c-1', 'Old', { association_code: 'APHA', class_code: 'OLD1' })] };
    mockBackend(page);
    draw(page);
    expect(screen.getByText(/no longer has this code/)).toBeTruthy();
  });
});
