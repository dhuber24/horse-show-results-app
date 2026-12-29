// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StepAutosaveProvider } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import type { CompanyAssociation } from '@/lib/company-associations';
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

/** The shows the organization puts on: APHA's, whose classes have codes, and
 *  NSBA's, whose do not. */
const puts = (code: string, more: Partial<CompanyAssociation> = {}): CompanyAssociation => ({
  code,
  name: code,
  association_type: 'breed',
  offered: true,
  gives_codes: true,
  ...more,
});
const NSBA_SHOWS = puts('NSBA', { association_type: 'club', gives_codes: false });

const PAGE = {
  associations: [puts('APHA')],
  divisions: [division('d-open', 'Open'), division('d-am', 'Amateur')],
  disciplines: [
    { id: 'e-trail', name: 'Trail', default_score_type: 'pattern' },
    { id: 'e-reining', name: 'Reining', default_score_type: 'pattern' },
  ],
  classes: [],
} as unknown as CompanyShowRules;

type Listed = { id: string; code: string | null; name: string; division: string; event: string };
/** APHA's list, short: the last two are in a division or an event `PAGE` has not got. */
const APHA: Listed[] = [
  { id: 'k1', code: 'TRL1', name: 'Trail All Ages', division: 'Open', event: 'Trail' },
  { id: 'k2', code: 'AT1', name: 'A Trail All Ages', division: 'Amateur', event: 'Trail' },
  { id: 'k3', code: 'AR1', name: 'A Reining All Ages', division: 'Amateur', event: 'Reining' },
  { id: 'k4', code: 'Y1R', name: 'Y Reining 13 & Under', division: 'Youth 13 & Under', event: 'Reining' },
  { id: 'k5', code: 'WP1', name: 'Western Pleasure All Ages', division: 'Open', event: 'Western Pleasure' },
];
const NSBA: Listed[] = [
  { id: 'n1', code: null, name: 'NSBA Amateur Trail', division: 'Amateur', event: 'Trail' },
  { id: 'n2', code: null, name: 'NSBA Novice Trail', division: 'Novice Amateur', event: 'Trail' },
];
const LISTS: Record<string, Listed[]> = { APHA, NSBA };

type Save = { url: string; body: { classes: ClassItem[] } };
type Loose = { id?: string; catalog_id?: string; name?: string } & Partial<OwnClass>;

/**
 * The organization's backend. A read offers an association's list, each class
 * with the division and event on the lists as they stand, unless it is turned
 * away as `unlisted`; a save is the whole class list, and one in a division or an
 * event the lists have not got adds it.
 */
function mockBackend(start: CompanyShowRules, opts: { refuse?: string; unlisted?: string } = {}) {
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
      if (opts.unlisted) return answer(404, { detail: opts.unlisted });
      const code = url.slice(url.lastIndexOf('/') + 1);
      const classes: OfferedClass[] = LISTS[code].map((row) => ({
        ...row,
        notes: null,
        division_id: idIn(page.divisions, row.division),
        discipline_id: idIn(page.disciplines, row.event),
      }));
      return answer(200, { association_code: code, source_year: 2027, classes });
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
      const row = [...APHA, ...NSBA].find((o) => o.id === item.catalog_id);
      const [d, e] = [row?.division ?? item.division_name, row?.event ?? item.discipline_name];
      return own(`c${next++}`, row?.name ?? item.name!, {
        division_id: item.division_id ?? put(divisions, d!, (id) => division(id, d!)),
        discipline_id:
          item.discipline_id ?? put(disciplines, e!, (id) => ({ id, name: e!, default_score_type: 'placement' })),
        ...(row?.code && { association_code: 'APHA', class_code: row.code, code_listed: true }),
      });
    });
    page = { ...page, divisions, disciplines, classes };
    return answer(200, page);
  }) as unknown as typeof fetch;
  return { saves, reads };
}

const draw = (page: CompanyShowRules) =>
  render(
    <StepAutosaveProvider>
      <CompanyListsClient companyId="co-1" companyName="River City" initial={page} initialTab="classes" />
    </StepAutosaveProvider>,
  );

const box = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const chosen = (label: string) => box(label).selectedOptions[0].text;
/** What a box offers, as it lists it: a name is set in under the choice it is part of. */
const choices = (label: string) => [...box(label).options].map((o) => o.text);
/** The classes on APHA's list below the boxes, by code. */
const offered = () =>
  screen
    .queryAllByRole('button', { name: /^Add .+, [A-Z0-9]+$/ })
    .map((b) => b.getAttribute('aria-label')!.split(', ')[1]);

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
      { url: '/api/my-company/co-1/show-rules/classes', body: { classes: [{ catalog_id: 'k2' }] } },
    ]);
    expect(screen.getByRole('cell', { name: 'APHA' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'AT1' })).toBeTruthy();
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
    expect(await screen.findByText('No class left to add matches these filters.')).toBeTruthy();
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
    expect(screen.getByRole('cell', { name: 'APHA' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'AT1' })).toBeTruthy();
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

  it('opens on the classes in your own divisions and events, and the drop-downs reach the rest', async () => {
    const user = userEvent.setup();
    const { saves, reads } = mockBackend(PAGE);
    draw(PAGE);
    await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' });
    expect(chosen('Show division')).toBe('Your APHA Divisions');
    expect(chosen('Show event')).toBe('Your APHA Events');
    expect(offered()).toEqual(['AT1', 'AR1', 'TRL1']);
    // The owner had the line saying how many more there are taken off, 2026-12-28.
    expect(screen.queryByText(/not on your lists yet\. *Show/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Show / })).toBeNull();

    await user.selectOptions(box('Show division'), 'All APHA Divisions');
    await user.selectOptions(box('Show event'), 'All APHA Events');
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

  it('shows all of APHA’s, your own, or the ones not added, each with its names under it', async () => {
    const user = userEvent.setup();
    mockBackend(PAGE);
    draw(PAGE);
    await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' });
    // The owner's words and order, 2026-12-28.
    expect(choices('Show division')).toEqual([
      'All APHA Divisions',
      'Your APHA Divisions',
      '\u2003Amateur',
      '\u2003Open',
      'APHA Divisions Not Added',
      '\u2003Youth 13 & Under',
    ]);
    expect(choices('Show event')).toEqual([
      'All APHA Events',
      'Your APHA Events',
      '\u2003Reining',
      '\u2003Trail',
      'APHA Events Not Added',
      '\u2003Western Pleasure',
    ]);

    await user.selectOptions(box('Show event'), 'All APHA Events');
    expect(offered()).toEqual(['AT1', 'AR1', 'TRL1', 'WP1']);
    await user.selectOptions(box('Show event'), 'APHA Events Not Added');
    expect(offered()).toEqual(['WP1']);
    await user.selectOptions(box('Show division'), 'APHA Divisions Not Added');
    expect(offered()).toEqual([]);
    await user.selectOptions(box('Show event'), 'Your APHA Events');
    expect(offered()).toEqual(['Y1R']);

    // Its division comes with it, and was the last: there are none not added now.
    await user.click(screen.getByRole('button', { name: 'Add Y Reining 13 & Under, Y1R' }));
    await waitFor(() => expect(chosen('Show division')).toBe('All APHA Divisions'));
    expect(choices('Show division')).toEqual([
      'All APHA Divisions',
      'Your APHA Divisions',
      '\u2003Amateur',
      '\u2003Open',
      '\u2003Youth 13 & Under',
    ]);
  });

  it('does not offer all of APHA’s in one press as the ones not added', async () => {
    const user = userEvent.setup();
    const empty = { ...PAGE, divisions: [], disciplines: [] };
    mockBackend(empty);
    draw(empty);
    await user.selectOptions(await screen.findByLabelText('Show division'), 'APHA Divisions Not Added');
    expect(chosen('Show division')).toBe('APHA Divisions Not Added');
    expect(offered()).toHaveLength(APHA.length);
    expect(screen.queryByRole('button', { name: /^\+ Add all/ })).toBeNull();
    await user.selectOptions(box('Show event'), 'Trail');
    expect(screen.getByRole('button', { name: '+ Add all 2' })).toBeTruthy();
  });

  it('offers every division’s classes where none of yours has an APHA name', async () => {
    const user = userEvent.setup();
    const page = { ...PAGE, divisions: [division('d-fry', 'Small Fry')] };
    mockBackend(page);
    draw(page);
    // Trail and Reining are APHA's, so those are the classes it opens on.
    expect(await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' })).toBeTruthy();
    expect(choices('Show division')).toEqual([
      'All APHA Divisions',
      'APHA Divisions Not Added',
      '\u2003Amateur',
      '\u2003Open',
      '\u2003Youth 13 & Under',
    ]);
    expect(chosen('Show division')).toBe('All APHA Divisions');
    expect(screen.queryByRole('button', { name: 'Add Western Pleasure All Ages, WP1' })).toBeNull();
    // One picked by name keeps to it.
    await user.selectOptions(box('Show division'), 'Amateur');
    expect(screen.queryByRole('button', { name: 'Add Trail All Ages, TRL1' })).toBeNull();
    expect(screen.getByRole('button', { name: '+ Add all 2' })).toBeTruthy();
  });

  it('searches the classes the drop-downs are set to', async () => {
    const user = userEvent.setup();
    mockBackend(PAGE);
    draw(PAGE);
    await user.type(await screen.findByLabelText('Search'), 'wp1');
    // APHA has it, so the page does not say that no class matches at all.
    expect(screen.getByText('No class left to add matches these filters.')).toBeTruthy();
    await user.selectOptions(box('Show event'), 'All APHA Events');
    expect(offered()).toEqual(['WP1']);
  });

  it('adds the division and event of a class off APHA’s list to their tabs', async () => {
    const user = userEvent.setup();
    const empty = { ...PAGE, divisions: [], disciplines: [] };
    mockBackend(empty);
    draw(empty);
    await user.click(await screen.findByRole('button', { name: 'Add Trail All Ages, TRL1' }));
    expect((await screen.findByRole('status')).textContent).toBe(
      'Added Trail All Ages to your list. Also added Open to your divisions and Trail to your events.',
    );
    await user.click(screen.getByRole('tab', { name: 'Divisions' }));
    expect(screen.getByRole('button', { name: 'Remove Open' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Events' }));
    expect(screen.getByRole('button', { name: 'Remove Trail' })).toBeTruthy();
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

  it('adds from APHA’s list or by hand, and has nothing to say of classes not picked', () => {
    // No class here is in Amateur or Reining, which are both on the lists.
    const page = { ...PAGE, classes: [own('c-1', 'Trail Open')] };
    mockBackend(page);
    draw(page);
    // The first folds the list itself.
    const [, ...buttons] = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['▸Add APHA classes', '▸Add your own class', 'Rename', 'Remove']);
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

  it('says why a list was not offered, and why a save was refused', async () => {
    const user = userEvent.setup();
    // The organization has said since that it puts on no APHA shows.
    const unlisted = 'GaitDesk has no APHA classes to offer this organization.';
    mockBackend(PAGE, { unlisted });
    const { unmount } = draw(PAGE);
    expect((await screen.findByRole('alert')).textContent).toBe(`${unlisted} Try again`);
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

/** Whose classes are offered follows the shows the organization puts on, which it
 *  says on My Organizations (migration 251). */
describe('the associations whose classes are offered', () => {
  const pickers = () => screen.queryAllByRole('button', { name: /^Add [A-Z]+ classes$/ });
  /** What an association's panel says and holds, open. */
  const panelOf = (code: string) =>
    document.getElementById(
      screen.getByRole('button', { name: `Add ${code} classes` }).getAttribute('aria-controls')!,
    )!;

  it('offers a list for each, and says what adding from one did in that one', async () => {
    const user = userEvent.setup();
    const both = { ...PAGE, associations: [puts('APHA'), NSBA_SHOWS] };
    const { saves, reads } = mockBackend(both);
    draw(both);
    expect(pickers().map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual([
      ['▾Add APHA classes', 'true'],
      ['▸Add NSBA classes', 'false'],
    ]);
    expect(await screen.findByText(/with its APHA code/)).toBeTruthy();
    expect(reads).toEqual(['/api/my-company/co-1/show-rules/association-classes/APHA']);

    // NSBA's classes have no codes, so none is spoken of.
    await user.click(screen.getByRole('button', { name: 'Add NSBA classes' }));
    await user.selectOptions(await within(panelOf('NSBA')).findByLabelText('Show division'), 'All NSBA Divisions');
    expect(panelOf('NSBA').textContent).not.toMatch(/code/);
    await user.click(screen.getByRole('button', { name: 'Add NSBA Novice Trail' }));
    const said = await screen.findByRole('status');
    expect(said.textContent).toBe('Added NSBA Novice Trail to your list. Also added Novice Amateur to your divisions.');
    expect(panelOf('NSBA').contains(said)).toBe(true);
    expect(saves[0].body.classes).toEqual([{ catalog_id: 'n2' }]);
  });

  it('offers none where the organization has picked none, or none GaitDesk has classes for', async () => {
    const user = userEvent.setup();
    for (const associations of [[], [puts('WSCA', { association_type: 'club', offered: false, gives_codes: false })]]) {
      const page = { ...PAGE, associations };
      const { reads } = mockBackend(page);
      const { unmount } = draw(page);
      expect(pickers()).toEqual([]);
      expect(reads).toEqual([]);
      // Its own are to be made all the same, with no word of codes it cannot get.
      await user.click(screen.getByRole('button', { name: 'Add your own class' }));
      expect(screen.getByLabelText('Class name')).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/association code/);
      unmount();
    }
  });
});
