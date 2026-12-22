// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AssociationsAdmin, { associationSummary, rowDetail, type AdminAssociation, type ListRow } from './AssociationsAdmin';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const row = (id: string, name: string, over: Partial<ListRow> = {}): ListRow => ({
  id, name, kind: 'card', rider_status: 'amateur', ends: 'december_31', is_active: true, held: 0, ...over,
});

const APHA: AdminAssociation = {
  id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed',
  is_active: true, membership_term: 'from_purchase', issues_member_numbers: true,
  membership_types: [
    row('individual', 'Individual', { kind: 'membership', rider_status: null, ends: null, held: 4 }),
    row('youth', 'Youth', { kind: 'membership', rider_status: null, ends: null }),
  ],
  cards: [
    row('amateur', 'Amateur', { held: 2 }),
    row('novice', 'Novice Amateur', { held: 1 }),
    row('walk-trot', 'Amateur Walk-Trot'),
  ],
};

const sent: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
let answer: AdminAssociation = APHA;
let refuse: unknown = null;

beforeEach(() => {
  sent.length = 0;
  refuse = null;
  answer = APHA;
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method = 'GET', body } = (init ?? {}) as { method?: string; body?: string };
    sent.push({ url: String(url), method, body: body ? JSON.parse(body) : null });
    if (refuse) return { ok: false, json: async () => ({ detail: refuse }) } as Response;
    return { ok: true, json: async () => answer } as Response;
  }) as unknown as typeof fetch;
});

const open = () => {
  render(<AssociationsAdmin type="breed" initial={[APHA]} />);
  fireEvent.click(screen.getByRole('button', { name: /^APHA · American Paint Horse Association/ }));
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const card = (name: string) => screen.getByText(name, { selector: 'span.font-medium' }).closest('li') as HTMLElement;

describe('the lines that say where an association stands', () => {
  it('folds an association to its types, how many cards, and how it runs', () => {
    expect(associationSummary(APHA)).toBe('Individual, Youth · 3 rider cards · Runs from the day bought');
    expect(
      associationSummary({
        ...APHA, membership_types: [], cards: [], membership_term: null, issues_member_numbers: false, is_active: false,
      }),
    ).toBe('No membership types · No rider cards · No member numbers · Not offered');
  });

  it('gives a card its rider status and end, a type nothing, and never who holds a row', () => {
    expect(rowDetail(APHA.cards[0])).toBe('Amateur/Non-Pro · Runs out: December 31 of its year');
    expect(rowDetail(row('x', 'X', { rider_status: null, ends: null }))).toBe('No rider status · Runs out: not said');
    expect(rowDetail(APHA.membership_types[0])).toBe('');
    expect(rowDetail({ ...APHA.membership_types[1], is_active: false })).toBe('not offered');
  });
});

describe('the Breed Associations page', () => {
  it('starts each association folded, and opens it to its types and cards', () => {
    render(<AssociationsAdmin type="breed" initial={[APHA]} />);
    expect(screen.getByText('1 breed association on file')).toBeTruthy();
    expect(screen.getByText('Individual, Youth · 3 rider cards · Runs from the day bought')).toBeTruthy();
    expect(screen.queryByText('Rider cards')).toBeNull();
    press(/^APHA · American Paint Horse Association/);
    expect(screen.getByText('Membership types')).toBeTruthy();
    expect(within(card('Amateur')).getByText('· Amateur/Non-Pro · Runs out: December 31 of its year')).toBeTruthy();
    // A type is its name alone, and no row says how many riders hold it.
    expect(card('Individual').querySelector('span.text-xs')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d riders? holds?|holds? it/);
  });

  it('adds a rider card, December 31 unless it is said otherwise', async () => {
    open();
    press('+ Add a rider card');
    fireEvent.change(screen.getByLabelText('New rider card'), { target: { value: ' Youth Walk-Trot ' } });
    fireEvent.change(screen.getAllByLabelText('Counts as')[0], { target: { value: 'youth' } });
    press('Add rider card');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list', method: 'POST',
      body: { name: 'Youth Walk-Trot', rider_status: 'youth', ends: 'december_31', kind: 'card' },
    });
    await waitFor(() => expect(screen.queryByLabelText('New rider card')).toBeNull());
  });

  it('adds a membership type with no end and no rider status of its own', async () => {
    open();
    press('+ Add a membership type');
    fireEvent.change(screen.getByLabelText('New membership type'), { target: { value: 'Joint' } });
    expect(screen.queryByLabelText('Runs out')).toBeNull();
    expect(screen.queryByLabelText('Counts as')).toBeNull();
    expect(screen.queryByLabelText(/Youth membership/)).toBeNull();
    press('Add membership type');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ name: 'Joint', kind: 'membership' });
  });

  it('asks a membership type its name and nothing else', async () => {
    open();
    press('Change Youth');
    expect(screen.queryByLabelText('Counts as')).toBeNull();
    expect(screen.queryByLabelText(/Youth membership/)).toBeNull();
    fireEvent.change(screen.getByDisplayValue('Youth'), { target: { value: 'Youth ' } });
    press('Save');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: '/api/admin/associations/apha/list/youth', method: 'PATCH', body: { name: 'Youth' } });
  });

  it('changes a card in place and keeps the form open with the reason when it is refused', async () => {
    open();
    refuse = 'APHA already lists Amateur.';
    press('Change Amateur Walk-Trot');
    fireEvent.change(screen.getByDisplayValue('Amateur Walk-Trot'), { target: { value: 'Amateur' } });
    fireEvent.change(screen.getByLabelText('Runs out'), { target: { value: '' } });
    press('Save');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('APHA already lists Amateur.'));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list/walk-trot', method: 'PATCH',
      body: { name: 'Amateur', rider_status: 'amateur', ends: null },
    });
  });

  it('moves a card up among the cards, and the top one cannot climb', async () => {
    open();
    expect((screen.getByRole('button', { name: 'Move Amateur up' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Move Amateur Walk-Trot down' }) as HTMLButtonElement).disabled)
      .toBe(true);
    press('Move Novice Amateur up');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list/novice/move', method: 'POST', body: { direction: 'up' },
    });
  });

  it('removes a card nobody holds once asked', async () => {
    open();
    press('Remove Amateur Walk-Trot');
    expect(screen.getByText('Remove Amateur Walk-Trot? Nobody holds it.')).toBeTruthy();
    press('Yes, remove');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: '/api/admin/associations/apha/list/walk-trot', method: 'DELETE', body: null });
  });

  it('removes a held card only once it is said where its riders go', async () => {
    open();
    press('Remove Amateur');
    expect(screen.getByText(/^Riders hold Amateur\. Move them to another card first/)).toBeTruthy();
    const go = screen.getByRole('button', { name: 'Move them and remove' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    const to = screen.getByLabelText('Move them to') as HTMLSelectElement;
    expect([...to.options].map((o) => o.text)).toEqual(['Choose…', 'Novice Amateur', 'Amateur Walk-Trot', 'No card']);
    fireEvent.change(to, { target: { value: 'novice' } });
    expect(screen.getByText('Their card keeps its date.')).toBeTruthy();
    fireEvent.change(to, { target: { value: 'none' } });
    expect(screen.getByText('Their card and its date come off.')).toBeTruthy();
    press('Move them and remove');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list/amateur?move_to=none', method: 'DELETE', body: null,
    });
  });

  it('moves the riders of a removed type only to another type', () => {
    open();
    press('Remove Individual');
    const to = screen.getByLabelText('Move them to') as HTMLSelectElement;
    expect([...to.options].map((o) => o.text)).toEqual(['Choose…', 'Youth', 'No membership type']);
  });

  it('saves how its memberships run and whether it numbers members', async () => {
    open();
    const save = screen.getByRole('button', { name: 'Save details' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Memberships run'), { target: { value: 'calendar_year' } });
    fireEvent.click(screen.getByLabelText(/Gives its members a number/));
    press('Save details');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha', method: 'PATCH',
      body: {
        name: 'American Paint Horse Association', membership_term: 'calendar_year', issues_member_numbers: false,
      },
    });
  });

  it('puts back the association as saved', async () => {
    answer = { ...APHA, cards: APHA.cards.filter((c) => c.id !== 'walk-trot') };
    open();
    press('Remove Amateur Walk-Trot');
    press('Yes, remove');
    await waitFor(() => expect(screen.queryByText('Amateur Walk-Trot', { selector: 'span.font-medium' })).toBeNull());
    expect(screen.queryByText(/Nobody holds it/)).toBeNull();
  });

  it('adds a club from the Clubs page, as a club', async () => {
    answer = { ...APHA, id: 'nbha', code: 'NBHA', name: 'National Barrel Horse Association', association_type: 'club',
      membership_types: [], cards: [] };
    render(<AssociationsAdmin type="club" initial={[]} />);
    expect(screen.getByText('No clubs on file.')).toBeTruthy();
    press('Add Club');
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'nbha' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'National Barrel Horse Association' } });
    press('Save');
    await waitFor(() => expect(screen.getByText('1 club on file')).toBeTruthy());
    expect(sent[0]).toEqual({
      url: '/api/admin/associations', method: 'POST',
      body: { code: 'nbha', name: 'National Barrel Horse Association', association_type: 'club', is_active: true },
    });
    expect(screen.getByRole('button', { name: /^NBHA · National Barrel Horse Association/ })).toBeTruthy();
  });
});
