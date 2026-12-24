// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { LayoutModeProvider } from '@/components/LayoutMode';
import AssociationsAdmin, {
  associationSummary,
  eligibilitySummary,
  rowDetail,
  type AdminAssociation,
  type ListRow,
} from './AssociationsAdmin';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

// The drag library needs a page laid out to drag in, and jsdom lays nothing
// out. This stand-in draws each row with the props the library gives it (a
// handle only where a drag may start) and keeps each list's drop, so a test
// drops a row by calling it.
type Drop = (result: { source: { index: number }; destination: { index: number } | null }) => Promise<void>;
const mockDrops = new Map<string, Drop>();
jest.mock('@hello-pangea/dnd', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const OnDrop = React.createContext<Drop | null>(null);
  type Kids = { children: (...args: unknown[]) => ReactNode };
  return {
    DragDropContext: ({ onDragEnd, children }: { onDragEnd: Drop; children: ReactNode }) =>
      React.createElement(OnDrop.Provider, { value: onDragEnd }, children),
    Droppable: ({ droppableId, children }: Kids & { droppableId: string }) => {
      mockDrops.set(droppableId, React.useContext(OnDrop)!);
      return children({ innerRef: () => {}, droppableProps: {}, placeholder: null }, {});
    },
    Draggable: ({ draggableId, isDragDisabled, children }: Kids & { draggableId: string; isDragDisabled?: boolean }) =>
      children(
        {
          innerRef: () => {},
          draggableProps: { 'data-row': draggableId },
          dragHandleProps: isDragDisabled ? null : { 'data-handle': draggableId, tabIndex: 0 },
        },
        { isDragging: false },
      ),
  };
});

const row = (id: string, name: string, over: Partial<ListRow> = {}): ListRow => ({
  id, name, kind: 'card', rider_status: 'amateur', ends: 'december_31', is_active: true, held: 0, ...over,
});

const APHA: AdminAssociation = {
  id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed',
  is_active: true, membership_term: 'from_purchase', issues_member_numbers: true,
  eligibility_name: 'Rider Card', class_levels: [],
  reads_certificates: false, has_certificate_reader: true,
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

/** AQHA's levels come from its class codes, beside what a rider picks on the
 *  membership. */
const AQHA: AdminAssociation = {
  ...APHA, id: 'aqha', code: 'AQHA', name: 'American Quarter Horse Association',
  eligibility_name: 'Skill Level', class_levels: ['Rookie', 'Level 1', 'Level 2'],
  cards: [row('aqha-amateur', 'Amateur', { ends: 'with_dated_membership' })],
};

const sent: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
let answer: AdminAssociation = APHA;
let refuse: unknown = null;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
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

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** The page on one of its tabs, with its one association unfolded there. */
const open = (tab: 'memberships' | 'eligibility', association = APHA) => {
  render(<AssociationsAdmin type="breed" initial={[association]} initialTab={tab} />);
  press(new RegExp(`^${association.code} · `));
};
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const nameBox = (code: string) => screen.getByLabelText(`What ${code} calls it`) as HTMLInputElement;
/** Goes to the other tab, as a person would: the bar waits a moment first. */
const goTo = async (label: string) => {
  fireEvent.click(screen.getByRole('tab', { name: label }));
  await waitFor(() => expect(screen.getByRole('tab', { name: label }).getAttribute('aria-selected')).toBe('true'));
};
/** The open rows in the order shown, and the ones a drag may start from. */
const order = () => Array.from(document.querySelectorAll('li[data-row]'), (li) => li.getAttribute('data-row'));
const handles = () => Array.from(document.querySelectorAll('[data-handle]'), (li) => li.getAttribute('data-handle'));
/** Drops a card from one place to another, as the library would on release. */
const dropCard = (from: number, to: number | null) =>
  mockDrops.get('apha:card')!({ source: { index: from }, destination: to === null ? null : { index: to } });
const card = (name: string) => screen.getByText(name, { selector: 'span.font-medium' }).closest('li') as HTMLElement;

describe('the lines that say where an association stands', () => {
  it('folds an association to its types and how it runs, on Memberships', () => {
    expect(associationSummary(APHA)).toBe('Individual, Youth · Runs from the day bought');
    expect(
      associationSummary({
        ...APHA, membership_types: [], membership_term: null, issues_member_numbers: false, is_active: false,
      }),
    ).toBe('No membership types · No member numbers · Not offered');
    expect(associationSummary({ ...APHA, membership_term: 'life' })).toBe('Individual, Youth · Life memberships');
  });

  it('folds it to its own name and what a rider picks, on Exhibitor Eligibility', () => {
    expect(eligibilitySummary(APHA)).toBe('Rider Card · Amateur, Novice Amateur, Amateur Walk-Trot');
    expect(eligibilitySummary(AQHA)).toBe(
      'Skill Level · Rookie, Level 1, Level 2, class by class · Amateur, on the membership',
    );
    expect(eligibilitySummary({ ...AQHA, cards: [] })).toBe('Skill Level · Rookie, Level 1, Level 2, class by class');
    expect(eligibilitySummary({ ...APHA, eligibility_name: null, cards: [], is_active: false })).toBe(
      'No name yet · None listed · Not offered',
    );
  });

  it('gives a card its category and end, a type nothing, and never who holds a row', () => {
    expect(rowDetail(APHA.cards[0])).toBe('Amateur/Non-Pro · Runs out: December 31 of its year');
    expect(rowDetail(row('x', 'X', { rider_status: null, ends: null }))).toBe('No category · Runs out: not said');
    expect(rowDetail(APHA.membership_types[0])).toBe('');
    expect(rowDetail({ ...APHA.membership_types[1], is_active: false })).toBe('not offered');
  });
});

describe('the Breed Associations page', () => {
  it('switches the reading of certificates on with the rest of the details', async () => {
    open('memberships');
    const box = screen.getByRole('checkbox', { name: /Read certificates with AI/ }) as HTMLInputElement;
    expect([box.checked, box.disabled]).toEqual([false, false]);
    fireEvent.click(box);
    answer = { ...APHA, reads_certificates: true };
    press('Save details');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      url: '/api/admin/associations/apha', method: 'PATCH', body: { reads_certificates: true },
    });
    expect(associationSummary(answer)).toContain('Reads certificates');
  });

  it('greys the switch out, and says why, where no reader is built', () => {
    render(<AssociationsAdmin type="breed" initial={[{ ...APHA, has_certificate_reader: false }]} />);
    press(/^APHA · American Paint Horse Association/);
    expect((screen.getByRole('checkbox', { name: /Read certificates with AI/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/No reader for APHA certificates yet/)).toBeTruthy();
  });

  it('asks a club nothing about certificates', () => {
    render(<AssociationsAdmin type="club" initial={[{ ...APHA, association_type: 'club' }]} />);
    press(/^APHA · American Paint Horse Association/);
    expect(screen.queryByRole('checkbox', { name: /Read certificates/ })).toBeNull();
  });

  it('opens on Memberships, each association folded, and opens one to its types alone', () => {
    render(<AssociationsAdmin type="breed" initial={[APHA]} />);
    expect(screen.getByRole('tab', { name: 'Memberships' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('1 breed association on file')).toBeTruthy();
    expect(screen.getByText('Individual, Youth · Runs from the day bought')).toBeTruthy();
    expect(screen.queryByText('Membership types')).toBeNull();
    press(/^APHA · American Paint Horse Association/);
    expect(screen.getByText('Membership types')).toBeTruthy();
    expect(screen.queryByText('Picked on the membership')).toBeNull();
    expect(order()).toEqual(['individual', 'youth']);
    // A type is its name alone, and no row says how many riders hold it.
    expect(card('Individual').querySelector('span.text-xs')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d riders? holds?|holds? it/);
  });

  it('opens on Exhibitor Eligibility from the address, one association to its name and its cards', () => {
    open('eligibility');
    expect(screen.getByRole('tab', { name: 'Exhibitor Eligibility' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Add Breed Association' })).toBeNull();
    expect(nameBox('APHA').value).toBe('Rider Card');
    expect(screen.getByText(/^A rider picks their Rider Card on their APHA membership, one at a time\./)).toBeTruthy();
    expect(order()).toEqual(['amateur', 'novice', 'walk-trot']);
    expect(within(card('Amateur')).getByText('· Amateur/Non-Pro · Runs out: December 31 of its year')).toBeTruthy();
    // Levels answered class by class are AQHA's alone.
    expect(screen.queryByText('Answered class by class')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d riders? holds?|holds? it/);
  });

  it('goes from tab to tab, keeps what is half typed, and puts the tab in the address', async () => {
    open('memberships');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'American Paint Horse' } });
    await goTo('Exhibitor Eligibility');
    expect(window.location.search).toBe('?tab=eligibility');
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    press(/^APHA · /);
    fireEvent.change(nameBox('APHA'), { target: { value: 'Card' } });
    await goTo('Memberships');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('American Paint Horse');
    expect(button('Save details').disabled).toBe(false);
    await goTo('Exhibitor Eligibility');
    expect(nameBox('APHA').value).toBe('Card');
    expect(sent).toEqual([]);
  });

  it('saves the association’s own name, and uses it from then on', async () => {
    open('eligibility', { ...APHA, eligibility_name: null });
    // Nobody has named it: the box is empty, and everything reads Rider Card.
    expect(nameBox('APHA').value).toBe('');
    expect(nameBox('APHA').placeholder).toBe('Rider Card');
    expect(screen.getByText('Left blank, it reads Rider Card.')).toBeTruthy();
    expect(button('+ Add Rider Card')).toBeTruthy();
    expect(button('Save name').disabled).toBe(true);

    answer = { ...APHA, eligibility_name: 'Division Card' };
    fireEvent.change(nameBox('APHA'), { target: { value: '  Division   Card ' } });
    press('Save name');
    await waitFor(() => expect(button('+ Add Division Card')).toBeTruthy());
    expect(sent).toEqual([
      { url: '/api/admin/associations/apha', method: 'PATCH', body: { eligibility_name: 'Division Card' } },
    ]);
    expect(button('Change Amateur Division Card')).toBeTruthy();
    expect(button('Save name').disabled).toBe(true);
  });

  it('takes the name off when the box is cleared', async () => {
    open('eligibility');
    expect(button('Save name').disabled).toBe(true);
    answer = { ...APHA, eligibility_name: null };
    fireEvent.change(nameBox('APHA'), { target: { value: '   ' } });
    press('Save name');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ eligibility_name: null });
    await waitFor(() => expect(button('Save name').disabled).toBe(true));
    expect(button('+ Add Rider Card')).toBeTruthy();
  });

  it('keeps the name typed, with the reason, when it is refused', async () => {
    open('eligibility');
    refuse = 'The name can be at most 40 characters.';
    fireEvent.change(nameBox('APHA'), { target: { value: 'Card' } });
    press('Save name');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(refuse));
    expect(nameBox('APHA').value).toBe('Card');
    expect(button('+ Add Rider Card')).toBeTruthy();
  });

  it('shows AQHA’s levels without letting them be changed, beside what a rider picks', () => {
    open('eligibility', AQHA);
    expect(nameBox('AQHA').value).toBe('Skill Level');
    expect(screen.getByText('Answered class by class')).toBeTruthy();
    expect(screen.getByText('Rookie, Level 1 and Level 2')).toBeTruthy();
    expect(screen.getByText(/They change with a GaitDesk update, not here\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Level 1/ })).toBeNull();
    expect(order()).toEqual(['aqha-amateur']);
    expect(button('Change Amateur Skill Level')).toBeTruthy();
    expect(button('+ Add Skill Level')).toBeTruthy();
  });

  it('says what an empty list means: typed by the rider, or not asked where the classes ask', () => {
    render(
      <AssociationsAdmin type="breed" initialTab="eligibility"
        initial={[{ ...APHA, cards: [] }, { ...AQHA, cards: [] }]} />,
    );
    press(/^APHA · /);
    press(/^AQHA · /);
    expect(screen.getByText('None listed, so riders type theirs.')).toBeTruthy();
    expect(screen.getByText('None listed, so the membership does not ask.')).toBeTruthy();
    expect(screen.queryByText(/^A rider picks/)).toBeNull();
  });

  it('adds a card, December 31 unless it is said otherwise', async () => {
    open('eligibility');
    press('+ Add Rider Card');
    fireEvent.change(screen.getByLabelText('New Rider Card'), { target: { value: ' Youth Walk-Trot ' } });
    expect(screen.queryByLabelText('Counts as')).toBeNull();
    const category = screen.getAllByLabelText('Category')[0] as HTMLSelectElement;
    expect(Array.from(category.options, (o) => o.text)).toEqual(['Open', 'Amateur/Non-Pro', 'Youth', 'None']);
    fireEvent.change(screen.getAllByLabelText('Category')[0], { target: { value: 'youth' } });
    press('Add Rider Card');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list', method: 'POST',
      body: { name: 'Youth Walk-Trot', rider_status: 'youth', ends: 'december_31', kind: 'card' },
    });
    await waitFor(() => expect(screen.queryByLabelText('New Rider Card')).toBeNull());
  });

  it('adds a membership type with no end and no rider status of its own', async () => {
    open('memberships');
    press('+ Add a membership type');
    fireEvent.change(screen.getByLabelText('New membership type'), { target: { value: 'Joint' } });
    expect(screen.queryByLabelText('Runs out')).toBeNull();
    expect(screen.queryByLabelText('Category')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Youth membership/ })).toBeNull();
    press('Add membership type');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ name: 'Joint', kind: 'membership' });
  });

  it('asks a membership type its name and nothing else', async () => {
    open('memberships');
    press('Change Youth membership type');
    expect(screen.queryByLabelText('Category')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Youth membership/ })).toBeNull();
    fireEvent.change(screen.getByDisplayValue('Youth'), { target: { value: 'Youth ' } });
    press('Save');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: '/api/admin/associations/apha/list/youth', method: 'PATCH', body: { name: 'Youth' } });
  });

  it('tells a membership type and a card of the same name apart, each on its own tab', async () => {
    const shared = { ...APHA, membership_types: [...APHA.membership_types, row('amateur-type', 'Amateur', {
      kind: 'membership', rider_status: null, ends: null,
    })] };
    open('memberships', shared);
    expect(screen.queryByRole('button', { name: 'Remove Amateur Rider Card' })).toBeNull();
    press('Change Amateur membership type');
    expect(screen.queryByLabelText('Category')).toBeNull();
    fireEvent.change(screen.getByDisplayValue('Amateur'), { target: { value: 'Amateur ' } });
    press('Save');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].url).toBe('/api/admin/associations/apha/list/amateur-type');
    await goTo('Exhibitor Eligibility');
    press(/^APHA · /);
    expect(button('Remove Amateur Rider Card')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Amateur membership type' })).toBeNull();
  });

  it('changes a card in place and keeps the form open with the reason when it is refused', async () => {
    open('eligibility');
    refuse = "Amateur is already on APHA's Rider Card list.";
    press('Change Amateur Walk-Trot Rider Card');
    fireEvent.change(screen.getByDisplayValue('Amateur Walk-Trot'), { target: { value: 'Amateur' } });
    fireEvent.change(screen.getByLabelText('Runs out'), { target: { value: '' } });
    press('Save');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(refuse));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list/walk-trot', method: 'PATCH',
      body: { name: 'Amateur', rider_status: 'amateur', ends: null },
    });
  });

  it('drags a card to a new place and saves the cards in their new order', async () => {
    open('eligibility');
    expect(screen.queryByRole('button', { name: /^Move / })).toBeNull();
    answer = { ...APHA, cards: [APHA.cards[2], APHA.cards[0], APHA.cards[1]] };
    act(() => void dropCard(2, 0));
    // Shown in its new place at once, while it saves.
    expect(order()).toEqual(['walk-trot', 'amateur', 'novice']);
    expect(screen.getByText(/saving…/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/saving…/)).toBeNull());
    expect(sent).toEqual([{
      url: '/api/admin/associations/apha/list/order', method: 'PUT',
      body: { kind: 'card', row_ids: ['walk-trot', 'amateur', 'novice'] },
    }]);
    expect(order()).toEqual(['walk-trot', 'amateur', 'novice']);
  });

  it('drags a membership type among the types only', async () => {
    open('memberships');
    answer = { ...APHA, membership_types: [APHA.membership_types[1], APHA.membership_types[0]] };
    await act(() => mockDrops.get('apha:membership')!({ source: { index: 1 }, destination: { index: 0 } }));
    expect(sent[0].body).toEqual({ kind: 'membership', row_ids: ['youth', 'individual'] });
    expect(order()).toEqual(['youth', 'individual']);
  });

  it('puts the saved order back, with the reason, when a drop is refused', async () => {
    open('eligibility');
    refuse = 'This list has changed since the page was opened. Reload it and drag again.';
    await act(() => dropCard(0, 2));
    expect(screen.getByRole('alert').textContent).toBe(refuse);
    expect(order()).toEqual(['amateur', 'novice', 'walk-trot']);
  });

  it('saves nothing for a row dropped back on its place or off the list', async () => {
    open('eligibility');
    await act(() => dropCard(1, 1));
    await act(() => dropCard(1, null));
    expect(sent).toEqual([]);
  });

  it('drags from the whole row, but not one open for a change or a removal', () => {
    open('eligibility');
    expect(handles()).toEqual(['amateur', 'novice', 'walk-trot']);
    expect(card('Amateur').getAttribute('title')).toBe('Tap and hold, then drag to change the order');
    press('Change Amateur Rider Card');
    expect(handles()).toEqual(['novice', 'walk-trot']);
    press('Remove Novice Amateur Rider Card');
    expect(handles()).toEqual(['amateur', 'walk-trot']);
  });

  it('says how to drag as the layout does: a finger holds first, a mouse drags at once', () => {
    const tip = /Tap and hold a row, then drag it to change the order\./;
    open('eligibility');
    expect(screen.getAllByText(tip)).toHaveLength(1);
    document.body.innerHTML = '';
    render(
      <LayoutModeProvider layout="desktop">
        <AssociationsAdmin type="breed" initial={[APHA]} initialTab="eligibility" />
      </LayoutModeProvider>,
    );
    press(/^APHA · American Paint Horse Association/);
    expect(screen.getAllByText(/Click and drag a row to change the order\./)).toHaveLength(1);
    expect(screen.queryByText(tip)).toBeNull();
    expect(card('Amateur').getAttribute('title')).toBe('Click and drag to change the order');
  });

  it('offers no drag on a list of one', async () => {
    open('memberships', { ...APHA, membership_types: [APHA.membership_types[0]] });
    expect(handles()).toEqual([]);
    expect(card('Individual').textContent).not.toContain('⠿');
    expect(screen.queryByText(/Tap and hold a row/)).toBeNull();
    await goTo('Exhibitor Eligibility');
    press(/^APHA · /);
    expect(handles()).toEqual(['amateur', 'novice', 'walk-trot']);
    expect(card('Amateur').textContent).toContain('⠿');
    expect(screen.getAllByText(/Tap and hold a row/)).toHaveLength(1);
  });

  it('removes a card nobody holds once asked', async () => {
    open('eligibility');
    press('Remove Amateur Walk-Trot Rider Card');
    expect(screen.getByText('Remove Amateur Walk-Trot? Nobody holds it.')).toBeTruthy();
    press('Yes, remove');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ url: '/api/admin/associations/apha/list/walk-trot', method: 'DELETE', body: null });
  });

  it('removes a held card only once it is said where its riders go', async () => {
    open('eligibility');
    press('Remove Amateur Rider Card');
    expect(screen.getByText(/^Riders hold Amateur\. Move them to another Rider Card first/)).toBeTruthy();
    const go = screen.getByRole('button', { name: 'Move them and remove' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    const to = screen.getByLabelText('Move them to') as HTMLSelectElement;
    expect([...to.options].map((o) => o.text)).toEqual([
      'Choose…', 'Novice Amateur', 'Amateur Walk-Trot', 'No Rider Card',
    ]);
    fireEvent.change(to, { target: { value: 'novice' } });
    expect(screen.getByText('Their Rider Card keeps its date.')).toBeTruthy();
    fireEvent.change(to, { target: { value: 'none' } });
    expect(screen.getByText('Their Rider Card and its date come off.')).toBeTruthy();
    press('Move them and remove');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha/list/amateur?move_to=none', method: 'DELETE', body: null,
    });
  });

  it('moves the riders of a removed type only to another type', () => {
    open('memberships');
    press('Remove Individual membership type');
    const to = screen.getByLabelText('Move them to') as HTMLSelectElement;
    expect([...to.options].map((o) => o.text)).toEqual(['Choose…', 'Youth', 'No membership type']);
  });

  it('saves how its memberships run and whether it numbers members', async () => {
    open('memberships');
    const save = screen.getByRole('button', { name: 'Save details' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Memberships run'), { target: { value: 'calendar_year' } });
    fireEvent.click(screen.getByLabelText(/Provides exhibitors with a membership number/));
    press('Save details');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      url: '/api/admin/associations/apha', method: 'PATCH',
      body: {
        name: 'American Paint Horse Association', membership_term: 'calendar_year', issues_member_numbers: false,
      },
    });
  });

  it('offers memberships for life, which have no expiry date', async () => {
    open('memberships');
    const runs = screen.getByLabelText('Memberships run') as HTMLSelectElement;
    expect(Array.from(runs.options, (o) => o.text)).toEqual([
      'From the day each is bought', 'The calendar year, to December 31', 'For life, with no expiry date', 'Not said',
    ]);
    fireEvent.change(runs, { target: { value: 'life' } });
    press('Save details');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({
      name: 'American Paint Horse Association', membership_term: 'life', issues_member_numbers: true,
    });
  });

  it('puts back the association as saved', async () => {
    answer = { ...APHA, cards: APHA.cards.filter((c) => c.id !== 'walk-trot') };
    open('eligibility');
    press('Remove Amateur Walk-Trot Rider Card');
    press('Yes, remove');
    await waitFor(() => expect(screen.queryByText('Amateur Walk-Trot', { selector: 'span.font-medium' })).toBeNull());
    expect(screen.queryByText(/Nobody holds it/)).toBeNull();
  });

  it('adds a club from the Clubs page, as a club', async () => {
    answer = { ...APHA, id: 'nbha', code: 'NBHA', name: 'National Barrel Horse Association', association_type: 'club',
      eligibility_name: null, membership_types: [], cards: [] };
    render(<AssociationsAdmin type="club" initial={[]} />);
    // Said on both tabs.
    expect(screen.getAllByText('No clubs on file.')).toHaveLength(2);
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
    // And on Exhibitor Eligibility too, waiting for its name.
    await goTo('Exhibitor Eligibility');
    expect(screen.queryByText('No clubs on file.')).toBeNull();
    expect(screen.getByRole('button', { name: /^NBHA · / })).toBeTruthy();
    expect(screen.getByText('No name yet · None listed')).toBeTruthy();
  });
});
