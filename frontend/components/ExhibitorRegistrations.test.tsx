// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExhibitorRegistrations, { type Registration } from './ExhibitorRegistrations';
import { ProfileSubjectProvider } from '@/app/profile/profile-subject';
import type { HeldCard } from '@/lib/membership-cards';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const thisYear = new Date().getFullYear();
const dec31 = (year: number) => `Dec 31, ${year}`;

const YOUTH = { id: 'youth', name: 'Youth', rider_status: 'youth', ends: null };
const ASSOCIATIONS = [
  {
    id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed',
    membership_term: 'from_purchase', eligibility_name: 'Rider Card', class_levels: [],
    membership_types: [{ id: 'individual', name: 'Individual', rider_status: 'open', ends: null }, YOUTH],
    cards: [
      { id: 'amateur', name: 'Amateur', rider_status: 'amateur', ends: 'december_31' },
      { id: 'amateur-wt', name: 'Amateur Walk-Trot', rider_status: 'amateur', ends: 'december_31' },
      { id: 'youth-wt', name: 'Youth Walk-Trot', rider_status: 'youth', ends: 'december_31' },
    ],
  },
  {
    id: 'aqha', code: 'AQHA', name: 'American Quarter Horse Association', association_type: 'breed',
    membership_term: 'from_purchase', eligibility_name: 'Skill Level', class_levels: ['Rookie', 'Level 1', 'Level 2'],
    membership_types: [{ id: 'general', name: 'General', rider_status: 'open', ends: null }, YOUTH],
    cards: [{ id: 'aqha-amateur', name: 'Amateur', rider_status: 'amateur', ends: 'with_dated_membership' }],
  },
  {
    id: 'ptha', code: 'PtHA', name: 'Pinto Horse Association of America', association_type: 'breed',
    membership_types: [], cards: [], membership_term: 'calendar_year',
  },
  {
    id: 'wsca', code: 'WSCA', name: 'Western Saddle Clubs Association', association_type: 'club',
    issues_member_numbers: false,
  },
  // A club whose memberships are all for life (migration 238).
  {
    id: 'lifers', code: 'LIFE', name: 'Life Members Club', association_type: 'club',
    membership_term: 'life', issues_member_numbers: false,
  },
  { id: 'ranch', code: 'SC-RANCH', name: 'Ranch Riders', association_type: 'saddle_club', issues_member_numbers: false },
];

/** The numbers looked up. */
const looked: string[] = [];
const sent: { url: string; method: string; body: Record<string, unknown> }[] = [];
let registry: unknown[] = ASSOCIATIONS;
let answer: (body: Record<string, unknown>) => unknown;
let refuse: unknown = null;
/** What the joint request endpoints answer: the lists, and a number looked up. */
let requests: { sent: unknown[]; received: unknown[] } = { sent: [], received: [] };
let numberState = 'found';

beforeEach(() => {
  sent.length = 0;
  looked.length = 0;
  registry = ASSOCIATIONS;
  refuse = null;
  requests = { sent: [], received: [] };
  numberState = 'found';
  window.history.replaceState(null, '', '/profile?tab=memberships');
  answer = (body) => ({ ...membership(), ...body, rider_card: null });
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    if (String(url) === '/api/associations') {
      return { ok: true, json: async () => registry } as Response;
    }
    const { method = 'GET', body } = init as { method?: string; body: string };
    if (String(url).endsWith('/joint-requests') && method === 'GET') {
      return { ok: true, json: async () => requests } as Response;
    }
    if (String(url).endsWith('/joint-requests/check')) {
      looked.push(JSON.parse(body).member_number);
      return { ok: true, json: async () => ({ state: numberState }) } as Response;
    }
    // A DELETE sends no body.
    const parsed = (body ? JSON.parse(body) : {}) as Record<string, unknown>;
    sent.push({ url: String(url), method, body: parsed });
    if (refuse) return { ok: false, json: async () => ({ detail: refuse }) } as Response;
    return { ok: true, json: async () => answer(parsed) } as Response;
  }) as unknown as typeof fetch;
});

const membership = (over: Partial<Registration> = {}): Registration => ({
  id: 'reg-1',
  association_id: 'apha',
  association_code: 'APHA',
  association_name: 'American Paint Horse Association',
  association_type: 'breed',
  member_number: 'A-1',
  expires_at: `${thisYear + 1}-06-30`,
  is_life: false,
  membership_type_id: null,
  membership_type: null,
  rider_card: null,
  eligibility_name: 'Rider Card',
  ...over,
});

const held = (over: Partial<HeldCard> = {}): HeldCard => ({
  card_id: 'amateur', name: 'Amateur', expires_at: `${thisYear}-12-31`, ends_on: `${thisYear}-12-31`,
  is_life: false, with_membership: false, ...over,
});
/** A membership with WSCA, which has no card list and numbers nobody. */
const wsca = (over: Partial<Registration> = {}): Partial<Registration> => ({
  association_id: 'wsca', association_code: 'WSCA', association_name: 'Western Saddle Clubs Association',
  association_type: 'club', member_number: null, ...over,
});
/** A membership with AQHA, whose classes ask its levels. */
const aqha = (over: Partial<Registration> = {}): Partial<Registration> => ({
  association_id: 'aqha', association_code: 'AQHA', association_name: 'American Quarter Horse Association',
  eligibility_name: 'Skill Level', ...over,
});

const add = async (label: string) => {
  render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
  // The button appears once the association list has loaded, and opens the form.
  await userEvent.click(await screen.findByRole('button', { name: 'Add Membership' }));
  const select = screen.getByRole('combobox', { name: 'Association or club' });
  await userEvent.selectOptions(select, label);
};
const APHA = 'APHA — American Paint Horse Association';
const AQHA = 'AQHA — American Quarter Horse Association';
const PTHA = 'PtHA — Pinto Horse Association of America';
const WSCA = 'WSCA — Western Saddle Clubs Association';
const LIFERS = 'LIFE — Life Members Club';

const card = (called = 'Rider Card') => screen.getByLabelText(`${called} (optional)`) as HTMLSelectElement;
const cardDate = (called = 'Rider Card') => screen.getByLabelText(`${called} expires`) as HTMLSelectElement;
const membershipId = () => screen.getByLabelText(/^Membership ID/) as HTMLInputElement;
const membershipDate = () => screen.getByLabelText(/^Membership expires/) as HTMLInputElement;
const optionsOf = (select: HTMLElement) => within(select).getAllByRole('option').map((o) => o.textContent);
const setDate = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
/** A membership's title, which opens and folds it. */
const title = (code: string) => screen.getByRole('button', { name: new RegExp(`^${code} `) });
/** The line a folded membership reads as. */
const foldedLine = (code: string) => title(code).closest('li')?.querySelector('p')?.textContent;
const saved = async () => {
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0];
};

describe('adding a membership', () => {
  it('opens only from the Add Membership button', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await press(await screen.findByRole('button', { name: 'Add Membership' }).then(() => 'Add Membership'));
    expect(screen.getByText('No memberships on file.')).toBeTruthy();
    // The button gives way to the form, which opens on the association.
    expect(screen.queryByRole('button', { name: 'Add Membership' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Association or club' }));
  });

  it('asks nothing until the association is known, since that decides what to ask', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add Membership' }));
    expect(screen.queryByLabelText(/^Membership ID/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save membership' })).toBeNull();
  });

  it('forgets what was typed when cancelled', async () => {
    await add(APHA);
    await userEvent.type(membershipId(), 'A-1');
    await press('Cancel');
    expect(screen.queryByRole('combobox', { name: 'Association or club' })).toBeNull();
    await press('Add Membership');
    expect((screen.getByRole('combobox', { name: 'Association or club' }) as HTMLSelectElement).value).toBe('');
    expect(screen.queryByLabelText(/^Membership ID/)).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('takes the membership’s own type and date, and a rider card with its own', async () => {
    await add(APHA);
    await userEvent.selectOptions(screen.getByLabelText('Membership type (optional)'), 'Individual');
    await userEvent.type(screen.getByLabelText('Membership ID *'), 'A-1');
    setDate(membershipDate(), `${thisYear + 1}-06-30`);

    // The types are not among the cards.
    expect(within(card()).getAllByRole('group').map((g) => g.getAttribute('label'))).toEqual(['Amateur/Non-Pro', 'Youth']);
    expect(screen.queryByLabelText('Rider Card expires')).toBeNull();
    await userEvent.selectOptions(card(), 'Amateur');
    expect(optionsOf(cardDate())).toEqual(['Not given', dec31(thisYear - 1), dec31(thisYear), dec31(thisYear + 1)]);
    expect(cardDate().value).toBe(`${thisYear}-12-31`);
    expect(screen.queryByText(/ends December 31 of the year it is for/)).toBeNull();

    await press('Save membership');
    expect((await saved()).body).toEqual({
      association_id: 'apha', member_number: 'A-1', membership_type_id: 'individual', is_life: false, is_joint: false, is_joint_primary: false,
      expires_at: `${thisYear + 1}-06-30`,
      rider_card: { card_id: 'amateur', card_name: null, expires_at: `${thisYear}-12-31` },
    });
  });

  it('adds one with no rider card, which many shows never ask for, and folds it', async () => {
    await add(APHA);
    await userEvent.type(screen.getByLabelText('Membership ID *'), 'A-1');
    setDate(membershipDate(), `${thisYear + 1}-06-30`);
    await press('Save membership');
    expect((await saved()).body).toMatchObject({ membership_type_id: null, rider_card: null });
    // The form closes and the new membership sits folded to its line.
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Association or club' })).toBeNull());
    expect(screen.getByText('1 membership on file')).toBeTruthy();
    expect(title('APHA').getAttribute('aria-expanded')).toBe('false');
    expect(foldedLine('APHA')).toBe(`Current — expires Jun 30, ${thisYear + 1}`);
    await userEvent.click(title('APHA'));
    expect(screen.getByText('No Rider Card given')).toBeTruthy();
  });

  it('needs an ID where the association gives one', async () => {
    await add(APHA);
    setDate(membershipDate(), `${thisYear + 1}-06-30`);
    await userEvent.type(membershipId(), '  ');
    await press('Save membership');
    expect(screen.getByText('Enter your APHA membership ID.')).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it('carries nothing over to another association, whose membership is another one', async () => {
    await add(APHA);
    await userEvent.type(membershipId(), 'A-1');
    await userEvent.selectOptions(card(), 'Amateur');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Association or club' }), WSCA);
    expect([membershipId().value, card().value]).toEqual(['', '']);
  });

  it('lets a card go with the membership, or have a date of its own', async () => {
    await add(AQHA);
    await userEvent.type(screen.getByLabelText('Membership ID *'), 'Q-1');
    setDate(membershipDate(), `${thisYear + 1}-06-30`);
    await userEvent.selectOptions(card('Skill Level'), 'Amateur');
    expect(optionsOf(cardDate('Skill Level'))).toEqual([
      `With the membership, Jun 30, ${thisYear + 1}`, 'On its own date…',
    ]);
    await userEvent.selectOptions(cardDate('Skill Level'), 'On its own date…');
    setDate(screen.getByLabelText('The Skill Level’s own date'), `${thisYear + 1}-03-31`);
    // Back to the membership's: no date is sent, so a renewal carries the card.
    await userEvent.selectOptions(cardDate('Skill Level'), `With the membership, Jun 30, ${thisYear + 1}`);
    await press('Save membership');
    expect((await saved()).body.rider_card).toEqual({ card_id: 'aqha-amateur', card_name: null, expires_at: null });
  });

  it('asks a life member for the date of a card that is not sold for life', async () => {
    await add(AQHA);
    await userEvent.type(screen.getByLabelText('Membership ID *'), 'Q-1');
    expect(screen.getByText(/^AQHA memberships run from when you join/)).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Life' }));
    // No date to give, so nothing to say about one.
    expect(membershipDate().disabled).toBe(true);
    expect(screen.queryByText(/^AQHA memberships run from when you join/)).toBeNull();
    await userEvent.selectOptions(card('Skill Level'), 'Amateur');
    expect(cardDate('Skill Level').getAttribute('type')).toBe('date');
    setDate(cardDate('Skill Level'), `${thisYear + 2}-03-31`);
    await press('Save membership');
    expect((await saved()).body).toMatchObject({
      is_life: true, expires_at: null, rider_card: { card_id: 'aqha-amateur', expires_at: `${thisYear + 2}-03-31` },
    });
  });

  // Each association's own name for it (migration 245): AQHA's is Skill Level.
  it('asks AQHA’s by its own name, and says its levels are answered class by class', async () => {
    await add(AQHA);
    expect(optionsOf(card('Skill Level'))).toEqual(['None', 'Amateur']);
    expect(screen.getByText('Rookie, Level 1 and Level 2 are answered class by class, not here.')).toBeTruthy();
    expect(screen.queryByLabelText('Rider Card (optional)')).toBeNull();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Association or club' }), APHA);
    expect(card()).toBeTruthy();
    expect(screen.queryByText(/answered class by class/)).toBeNull();
  });

  it('asks nothing on the membership where the classes ask and nothing is listed', async () => {
    registry = ASSOCIATIONS.map((a) => (a.id === 'aqha' ? { ...a, cards: [] } : a));
    await add(AQHA);
    expect(membershipId()).toBeTruthy();
    expect(screen.queryByLabelText('Skill Level (optional)')).toBeNull();
    await userEvent.type(membershipId(), 'Q-1');
    setDate(membershipDate(), `${thisYear + 1}-06-30`);
    await press('Save membership');
    expect((await saved()).body).toMatchObject({ association_id: 'aqha', rider_card: null });
  });

  it('takes a youth membership for life like any other, checking nothing', async () => {
    // The owner, 2026-12-22: GaitDesk does no validation with the youth type.
    await add(AQHA);
    await userEvent.type(screen.getByLabelText('Membership ID *'), 'Q-1');
    await userEvent.selectOptions(screen.getByLabelText('Membership type (optional)'), 'Youth');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Life' }));
    expect(screen.queryByText(/age out/)).toBeNull();
    await press('Save membership');
    expect((await saved()).body).toMatchObject({ is_life: true, expires_at: null });
  });

  it('starts at December 31 where every membership ends then', async () => {
    await add(PTHA);
    expect(membershipDate().value).toBe(`${thisYear}-12-31`);
    expect(screen.getByText('PtHA memberships end December 31.')).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Association or club' }), APHA);
    expect(membershipDate().value).toBe('');
  });

  it('starts with Life ticked where every membership is for life, and lets it be unticked', async () => {
    await add(LIFERS);
    const life = screen.getByRole('checkbox', { name: 'Life' }) as HTMLInputElement;
    expect(life.checked).toBe(true);
    expect(membershipDate().disabled).toBe(true);
    await userEvent.click(life);
    expect(screen.getByText('LIFE memberships are for life, with no expiry date.')).toBeTruthy();
    await userEvent.click(life);
    await press('Save membership');
    expect((await saved()).body).toMatchObject({ association_id: 'lifers', is_life: true, expires_at: null });
  });

  it('takes a typed card for a body with no list, and says when a date has no card', async () => {
    await add(WSCA);
    expect(screen.queryByLabelText('Membership type (optional)')).toBeNull();
    setDate(cardDate(), `${thisYear + 1}-01-05`);
    await press('Save membership');
    expect(screen.getByText('Say which Rider Card that date is for.')).toBeTruthy();
    expect(sent).toHaveLength(0);
    await userEvent.type(card(), 'Ranch');
    await press('Save membership');
    expect((await saved()).body.rider_card).toEqual({
      card_id: null, card_name: 'Ranch', expires_at: `${thisYear + 1}-01-05`,
    });
  });

  // WSCA lists its riders by name, zip and birth year (migration 233).
  it('leaves the ID to the member where the association gives none', async () => {
    await add(WSCA);
    expect(screen.getByLabelText('Membership ID (optional)')).toBe(membershipId());
    expect(membershipId().disabled).toBe(false);
    answer = () => membership(wsca());
    await press('Save membership');
    expect((await saved()).body).toMatchObject({ association_id: 'wsca', member_number: null, expires_at: null });
    // On file as a member, without a blank where the number would be.
    expect(await screen.findByText('Member')).toBeTruthy();
  });

  it('asks a saddle club for no ID, type, Life or card', async () => {
    await add('Ranch Riders');
    expect(screen.getByLabelText('Membership ID (optional)')).toBeTruthy();
    for (const name of ['Rider Card (optional)', 'Membership type (optional)', 'Life']) {
      expect(screen.queryByLabelText(name)).toBeNull();
    }
    await press('Save membership');
    expect((await saved()).body).toMatchObject({ association_id: 'ranch', member_number: null, rider_card: null });
  });

  it('reads a refusal that is not a sentence as one it can show', async () => {
    await add(WSCA);
    refuse = [{ loc: ['body', 'member_number'], msg: 'too long' }];
    await press('Save membership');
    expect(await screen.findByText('Failed to save the membership.')).toBeTruthy();
  });
});

describe('a membership on file', () => {
  /** On file, its lists loaded with the association registry, and opened. */
  const show = async (over: Partial<Registration> = {}) => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership(over)]} />);
    await screen.findByRole('button', { name: 'Add Membership' });
    await userEvent.click(title(over.association_code ?? 'APHA'));
  };

  it('starts folded to one line, and opens from its title', async () => {
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership({
          membership_type_id: 'individual', membership_type: 'Individual',
          rider_card: held({ ends_on: `${thisYear + 1}-12-31` }),
        })]}
      />,
    );
    await screen.findByRole('button', { name: 'Add Membership' });
    expect(foldedLine('APHA')).toBe(
      `Individual · Current — expires Jun 30, ${thisYear + 1} · Rider Card: Amateur`,
    );
    expect(screen.queryByRole('button', { name: 'Change the APHA membership' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove the APHA membership' })).toBeNull();
    await userEvent.click(title('APHA'));
    expect(title('APHA').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Change the APHA Rider Card' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Attach certificate' })).toBeTruthy();
    // Folding again drops a change left half-made.
    await press('Change the APHA membership');
    await userEvent.clear(membershipId());
    await userEvent.click(title('APHA'));
    await userEvent.click(title('APHA'));
    expect(screen.queryByLabelText(/^Membership ID/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Change the APHA membership' })).toBeTruthy();
  });

  it('says on the folded line when the card needs renewing', async () => {
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership({ rider_card: held({ ends_on: `${thisYear - 1}-12-31` }) }), { ...membership(), ...wsca({ id: 'reg-2' }) }]}
      />,
    );
    await screen.findByRole('button', { name: 'Add Membership' });
    expect(foldedLine('APHA')).toBe(`Current — expires Jun 30, ${thisYear + 1} · Rider Card: Amateur, expired`);
    expect(foldedLine('WSCA')).toBe(`Current — expires Jun 30, ${thisYear + 1}`);
  });

  it('removes a membership from inside it', async () => {
    await show();
    await press('Remove the APHA membership');
    await press('Yes');
    expect((await saved())).toMatchObject({ url: '/api/exhibitors/ex-1/registrations/reg-1', method: 'DELETE' });
    expect(await screen.findByText('No memberships on file.')).toBeTruthy();
  });

  it('offers no button once every association has a membership', async () => {
    const every = ASSOCIATIONS.map((a, i) => membership({
      id: `reg-${i}`, association_id: a.id, association_code: a.code, association_name: a.name,
    }));
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={every} />);
    expect(await screen.findByText('Every association has a membership on file.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add Membership' })).toBeNull();
  });

  it('reads the membership’s date and its card’s apart', async () => {
    await show({
      membership_type_id: 'individual', membership_type: 'Individual', rider_card: held({ ends_on: `${thisYear - 1}-12-31` }),
    });
    expect(screen.getByText('Individual membership').parentElement?.textContent).toBe(
      `Individual membership · Current — expires Jun 30, ${thisYear + 1}`,
    );
    expect(screen.getByText('Rider Card: Amateur').parentElement?.textContent).toBe(
      `Rider Card: Amateur · Expired Dec 31, ${thisYear - 1}`,
    );
  });

  it('reads AQHA’s as a Skill Level, and says where its levels are when none is picked', async () => {
    const { unmount } = render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership(aqha({ rider_card: held({ card_id: 'aqha-amateur', ends_on: `${thisYear + 1}-12-31` }) }))]}
      />,
    );
    await screen.findByRole('button', { name: 'Add Membership' });
    expect(foldedLine('AQHA')).toBe(`Current — expires Jun 30, ${thisYear + 1} · Skill Level: Amateur`);
    await userEvent.click(title('AQHA'));
    expect(screen.getByText('Skill Level: Amateur')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change the AQHA Skill Level' })).toBeTruthy();
    unmount();

    await show(aqha());
    expect(
      screen.getByText('No Skill Level picked here. Rookie, Level 1 and Level 2 are answered class by class.'),
    ).toBeTruthy();
    await press('Add Skill Level to the AQHA membership');
    expect(optionsOf(card('Skill Level'))).toEqual(['None', 'Amateur']);
  });

  it('leaves it off a membership whose association lists nothing, unless one is held', async () => {
    registry = ASSOCIATIONS.map((a) => (a.id === 'aqha' ? { ...a, cards: [] } : a));
    const { unmount } = render(
      <ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership(aqha())]} />,
    );
    await screen.findByRole('button', { name: 'Add Membership' });
    await userEvent.click(title('AQHA'));
    expect(screen.queryByText(/Skill Level/)).toBeNull();
    unmount();

    await show(aqha({ rider_card: held({ card_id: null, name: 'Amateur' }) }));
    expect(screen.getByRole('button', { name: 'Change the AQHA Skill Level' })).toBeTruthy();
  });

  // One card with each association at a time.
  it('offers one card, and puts another in its place', async () => {
    await show({ rider_card: held() });
    expect(screen.queryByRole('button', { name: /^Add Rider Card/ })).toBeNull();
    await press('Change the APHA Rider Card');
    expect(optionsOf(card())).toEqual(['None', 'Amateur', 'Amateur Walk-Trot', 'Youth Walk-Trot']);
    expect([card().value, cardDate().value]).toEqual(['amateur', `${thisYear}-12-31`]);
    await userEvent.selectOptions(card(), 'Amateur Walk-Trot');
    await userEvent.selectOptions(cardDate(), dec31(thisYear + 1));
    answer = () => membership({
      rider_card: held({ card_id: 'amateur-wt', name: 'Amateur Walk-Trot', ends_on: `${thisYear + 1}-12-31` }),
    });
    await press('Save');
    // Only the card: the membership's own date is another matter.
    expect(await saved()).toEqual({
      url: '/api/exhibitors/ex-1/registrations/reg-1', method: 'PATCH',
      body: { rider_card: { card_id: 'amateur-wt', card_name: null, expires_at: `${thisYear + 1}-12-31` } },
    });
    expect((await screen.findByText('Rider Card: Amateur Walk-Trot')).parentElement?.textContent).toBe(
      `Rider Card: Amateur Walk-Trot · Current — expires Dec 31, ${thisYear + 1}`,
    );
    expect(screen.queryByText('Rider Card: Amateur')).toBeNull();
  });

  it('keeps an older year already on the card among the choices', async () => {
    await show({ rider_card: held({ expires_at: `${thisYear - 4}-12-31`, ends_on: `${thisYear - 4}-12-31` }) });
    await press('Change the APHA Rider Card');
    expect(cardDate().value).toBe(`${thisYear - 4}-12-31`);
    expect(optionsOf(cardDate())).toContain(dec31(thisYear - 4));
  });

  it('takes a listed card off with None, and a typed one by clearing its name', async () => {
    const { unmount } = render(
      <ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership({ rider_card: held() })]} />,
    );
    await screen.findByRole('button', { name: 'Add Membership' });
    await userEvent.click(title('APHA'));
    await press('Change the APHA Rider Card');
    await userEvent.selectOptions(card(), 'None');
    await press('Save');
    expect((await saved()).body).toEqual({ rider_card: null });
    expect(await screen.findByText('No Rider Card given')).toBeTruthy();
    unmount();

    sent.length = 0;
    await show(wsca({ rider_card: held({ card_id: null, name: 'Ranch' }) }));
    await press('Change the WSCA Rider Card');
    // The date in its box goes with the card, so nobody has to clear that too.
    await userEvent.clear(card());
    expect(cardDate().value).toBe(`${thisYear}-12-31`);
    await press('Save');
    expect((await saved()).body).toEqual({ rider_card: null });
  });

  it('asks which card a date is for where none is on file', async () => {
    await show(wsca());
    await press('Add Rider Card to the WSCA membership');
    setDate(cardDate(), `${thisYear + 1}-01-05`);
    await press('Save');
    expect(screen.getByText('Say which Rider Card that date is for.')).toBeTruthy();
    expect(sent).toHaveLength(0);
    // Left unsaved, it is forgotten.
    await press('Cancel');
    await press('Add Rider Card to the WSCA membership');
    expect(cardDate().value).toBe('');
    expect(screen.queryByText('Say which Rider Card that date is for.')).toBeNull();
  });

  it('says why a card was refused, beside the card, and keeps what was picked', async () => {
    await show();
    await press('Add Rider Card to the APHA membership');
    await userEvent.selectOptions(card(), 'Amateur');
    refuse = 'That Rider Card is not on APHA’s list.';
    await press('Save');
    expect(await screen.findByText('That Rider Card is not on APHA’s list.')).toBeTruthy();
    expect(card().value).toBe('amateur');
  });

  it('changes the ID, the type and the date together, or to life', async () => {
    await show();
    await press('Change the APHA membership');
    expect(membershipId().value).toBe('A-1');
    await userEvent.clear(membershipId());
    await press('Save');
    expect(screen.getByText('Enter the APHA membership ID.')).toBeTruthy();
    expect(sent).toHaveLength(0);
    await userEvent.type(membershipId(), 'A-2');
    await userEvent.selectOptions(screen.getByLabelText('Membership type (optional)'), 'Individual');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Life' }));
    answer = () => membership({ member_number: 'A-2', is_life: true, expires_at: null, membership_type: 'Individual' });
    await press('Save');
    expect((await saved()).body).toEqual({
      member_number: 'A-2', membership_type_id: 'individual', is_life: true, is_joint: false, is_joint_primary: false, expires_at: null,
    });
    expect((await screen.findByText('Individual membership')).parentElement?.textContent).toBe('Individual membership · For life');
    expect(screen.getByText('A-2')).toBeTruthy();
  });

  it('clears a number typed only because the box once asked for one', async () => {
    await show(wsca({ member_number: 'none' }));
    await press('Change the WSCA membership');
    await userEvent.clear(screen.getByLabelText('Membership ID (optional)'));
    answer = () => membership(wsca());
    await press('Save');
    expect((await saved()).body).toMatchObject({ member_number: null });
    expect(await screen.findByText('Member')).toBeTruthy();
  });

  it('keeps both rows right when one save finishes after another', async () => {
    const answers: ((row: Registration) => void)[] = [];
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership({ rider_card: held() }), { ...membership(), ...wsca({ id: 'reg-2', member_number: 'none' }) }]}
      />,
    );
    await screen.findByRole('button', { name: 'Add Membership' });
    await userEvent.click(title('APHA'));
    await userEvent.click(title('WSCA'));
    global.fetch = jest.fn(
      () => new Promise((done) => answers.push((row) => done({ ok: true, json: async () => row } as Response))),
    ) as unknown as typeof fetch;
    await press('Change the APHA Rider Card');
    await userEvent.selectOptions(card(), 'None');
    await press('Save');
    await press('Change the WSCA membership');
    await userEvent.clear(screen.getByLabelText('Membership ID (optional)'));
    await press('Save');
    expect(answers).toHaveLength(2);
    // The first press answers first; the second was pressed before it did.
    answers[0](membership({ rider_card: null }));
    await waitFor(() => expect(screen.getAllByText('No Rider Card given')).toHaveLength(2));
    answers[1]({ ...membership(), ...wsca({ id: 'reg-2' }) });
    expect(await screen.findByText('Member')).toBeTruthy();
    expect(screen.queryByText('Rider Card: Amateur')).toBeNull();
  });

  it('asks a breed membership with no date for one', async () => {
    await show({ expires_at: null });
    expect(screen.getByText(/Expiry date needed/)).toBeTruthy();
    await press('Add expiry to the APHA membership');
    await press('Save');
    expect(screen.getByText('Give the APHA membership’s expiry date.')).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it('reads a row from a server that sends no card', async () => {
    await show({ rider_card: undefined });
    expect(screen.getByText('No Rider Card given')).toBeTruthy();
  });
});

// Migrations 246, 247: the primary member's own, or on it by asking them.
describe('a joint membership', () => {
  const joint = () => screen.getByRole('switch', { name: 'Joint Membership' });
  const primary = () => screen.getByRole('switch', { name: 'Primary Member' });
  const isOn = (toggle: HTMLElement) => toggle.getAttribute('aria-checked') === 'true';
  const holderId = () => screen.getByLabelText(/^Primary member’s membership ID/) as HTMLInputElement;
  const request = () => screen.getByRole('button', { name: 'Send request' }) as HTMLButtonElement;
  /** Once the number has been looked up, and there is somebody to ask. */
  const readyRequest = async () => {
    await waitFor(() => expect(request().disabled).toBe(false), { timeout: 2000 });
    return request();
  };

  it('shows the Primary Member switch only once Joint Membership is on', async () => {
    await add(APHA);
    expect(isOn(joint())).toBe(false);
    expect(screen.queryByRole('switch', { name: 'Primary Member' })).toBeNull();
    await userEvent.click(joint());
    expect([isOn(joint()), isOn(primary())]).toEqual([true, false]);
    // A joint member gives a number and nothing the primary member should.
    expect(screen.queryByLabelText(/^Membership type/)).toBeNull();
    expect(screen.queryByLabelText(/^Membership expires/)).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Life' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save membership' })).toBeNull();
  });

  it('needs the primary member’s own number and expiration date', async () => {
    await add(APHA);
    await userEvent.type(membershipId(), 'MINE');
    await userEvent.click(joint());
    // Their own number is not left standing as somebody else's, and comes back.
    expect(holderId().value).toBe('');
    await userEvent.click(primary());
    expect(membershipId().value).toBe('MINE');
    await userEvent.clear(membershipId());

    await press('Save membership');
    expect(screen.getByText('Enter your APHA membership ID.')).toBeTruthy();
    await userEvent.type(membershipId(), '123456');
    await press('Save membership');
    expect(screen.getByText(/Give your APHA membership’s expiration date. As the primary member/)).toBeTruthy();
    expect(sent).toHaveLength(0);

    setDate(membershipDate(), `${thisYear + 1}-06-30`);
    await press('Save membership');
    expect((await saved()).body).toMatchObject({
      is_joint: false, is_joint_primary: true, member_number: '123456', expires_at: `${thisYear + 1}-06-30`,
    });
  });

  it('looks the number up, then asks its primary member instead of saving', async () => {
    await add(APHA);
    await userEvent.click(joint());
    await userEvent.type(holderId(), '123456');
    // A card may go on it: it is the rider's own.
    await userEvent.selectOptions(card(), 'amateur');
    const ask = await readyRequest();
    expect(looked).toEqual(['123456']);

    requests.sent = [{
      id: 'r1', association_id: 'apha', association_code: 'APHA', member_number: '123456', state: 'open',
      sent_at: '2026-12-27T00:00:00Z', email_sent: true,
    }];
    await userEvent.click(ask);
    expect(await saved()).toMatchObject({
      url: '/api/exhibitors/ex-1/joint-requests', method: 'POST',
      body: { association_id: 'apha', member_number: '123456', rider_card: { card_id: 'amateur' } },
    });
    expect(await screen.findByText(/^Joint membership request sent/)).toBeTruthy();
    expect(screen.queryByText(/No email went out/)).toBeNull();
    // Nothing is on file until they accept.
    expect(screen.getByText('No memberships on file.')).toBeTruthy();
  });

  it.each([
    ['missing', /^Nobody on GaitDesk has this APHA number as their own/],
    ['own', /^This is the number on your own membership/],
    ['pending', /^You’ve already asked/],
  ])('offers no request for a number that is %s', async (state, says) => {
    numberState = state;
    await add(APHA);
    await userEvent.click(joint());
    await userEvent.type(holderId(), '1');
    expect(await screen.findByText(says, {}, { timeout: 2000 })).toBeTruthy();
    expect(request().disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save membership' })).toBeNull();
  });

  it('is saved, with no second request, once the primary member has accepted', async () => {
    numberState = 'accepted';
    await add(APHA);
    await userEvent.click(joint());
    await userEvent.type(holderId(), '123456');
    await userEvent.click(await screen.findByRole('button', { name: 'Save membership' }, { timeout: 2000 }));
    expect(await saved()).toMatchObject({
      url: '/api/exhibitors/ex-1/registrations', body: { is_joint: true, is_joint_primary: false },
    });
  });

  it('is not offered where the association numbers nobody', async () => {
    await add(WSCA);
    expect(screen.queryByRole('switch', { name: 'Joint Membership' })).toBeNull();
  });

  it('leaves a membership of their own as it is until the request is accepted', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership()]} />);
    await userEvent.click(title('APHA'));
    await press('Change the APHA membership');
    await userEvent.click(joint());
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await userEvent.type(holderId(), '123456');
    await userEvent.click(await readyRequest());
    expect((await saved()).url).toBe('/api/exhibitors/ex-1/joint-requests');
    await waitFor(() => expect(title('APHA').textContent).toContain('A-1'));
  });

  it('always has a button, and says what it waits for, when Primary Member goes off', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership({ is_joint_primary: true })]} />);
    await userEvent.click(title('APHA'));
    await press('Change the APHA membership');
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();

    await userEvent.click(primary());
    expect(request().disabled).toBe(true);
    expect(screen.getByText(/^Enter the primary member’s membership ID to send them a request/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);

    // Not shared any more: theirs again, with their own number back.
    await userEvent.click(joint());
    expect(membershipId().value).toBe('A-1');
    await press('Save');
    expect((await saved()).body).toMatchObject({ is_joint: false, is_joint_primary: false, member_number: 'A-1' });
  });

  describe('with people on it, when it stops being the primary one', () => {
    const shared = () => membership({
      is_joint_primary: true,
      joint_people: [{ name: 'Bo Rider', is_holder: false }, { name: 'Cy Rider', is_holder: false }],
    });
    const change = async (props = {}) => {
      render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[shared()]} {...props} />);
      await userEvent.click(title('APHA'));
      await press('Change the APHA membership');
    };
    const warning = () => screen.queryByText(/^Bo Rider and Cy Rider are on this APHA membership/);
    /** The dialog's, not the form's behind it. */
    const inDialog = () => within(screen.getByText('Remove the joint members?').parentElement as HTMLElement);

    it.each([['Primary Member', primary], ['Joint Membership', joint]])(
      'warns before %s goes off, and Cancel changes nothing', async (_name, toggle) => {
        await change();
        await userEvent.click(toggle());
        expect(warning()).toBeTruthy();
        await userEvent.click(inDialog().getByRole('button', { name: 'Cancel' }));
        expect(warning()).toBeNull();
        expect([isOn(joint()), isOn(primary())]).toEqual([true, true]);
        expect(sent).toHaveLength(0);
      },
    );

    const bosEmail = 'No email went out to Bo Rider. Let them know the APHA membership is off their account.';
    const asked = () => screen.getByText(/^Remove this membership\?/).textContent;

    it('takes them off as soon as OK is pressed', async () => {
      answer = () => ({ ...membership(), not_emailed: [] });
      await change();
      await userEvent.click(primary());
      expect(warning()?.textContent).toContain('and they get an email');
      await press('OK');
      expect(await saved()).toEqual({
        url: '/api/exhibitors/ex-1/registrations/reg-1', method: 'PATCH',
        body: { is_joint: false, is_joint_primary: false, remove_joint_members: true },
      });
      await waitFor(() => expect(warning()).toBeNull());
      expect(isOn(primary())).toBe(false);
      await press('Cancel');
      expect(screen.queryByText(/^Joint members:/)).toBeNull();
      expect(screen.queryByText(/No email went out/)).toBeNull();
    });

    it('says who no email reached, for the primary member to tell', async () => {
      answer = () => ({ ...membership(), not_emailed: ['Bo Rider'] });
      await change();
      await userEvent.click(primary());
      await press('OK');
      expect(await screen.findByText(bosEmail)).toBeTruthy();
    });

    it('names them in the question Remove asks, with no pop-up', async () => {
      answer = () => ({ not_emailed: ['Bo Rider'] });
      await change();
      await press('Remove the APHA membership');
      expect(asked()).toBe(
        'Remove this membership? Bo Rider and Cy Rider are on it, so it comes off their accounts too, and they get an email.',
      );
      expect(warning()).toBeNull();
      await press('Yes');
      expect(await saved()).toMatchObject({ url: '/api/exhibitors/ex-1/registrations/reg-1', method: 'DELETE' });
      expect(await screen.findByText('No memberships on file.')).toBeTruthy();
      expect(screen.getByText(bosEmail)).toBeTruthy();
    });

    it('leaves the switch on, and says why, when that fails', async () => {
      refuse = 'Not today.';
      await change();
      await userEvent.click(primary());
      await press('OK');
      expect(await screen.findByText('Not today.')).toBeTruthy();
      expect(isOn(primary())).toBe(true);
    });

    it('does not ask on a show’s registration, which changes no profile', async () => {
      await change({ registrationsUrl: '/api/shows/s1/registration/memberships' });
      await userEvent.click(primary());
      expect(warning()).toBeNull();
      expect(isOn(primary())).toBe(false);
      await press('Remove the APHA membership');
      expect(asked()).toBe('Remove this membership?');
    });
  });

  it('reads as one on its line, on either side of it', () => {
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[
          membership({ is_joint: true, expires_at: null }),
          membership({ ...aqha(), id: 'reg-2', is_joint_primary: true, expires_at: null }),
        ]}
      />,
    );
    expect(foldedLine('APHA')).toBe('Joint membership · No expiry on file');
    // The primary member's date is the one everybody's goes by.
    expect(foldedLine('AQHA')).toBe('Joint membership, primary member · Expiry date needed');
  });

  it.each([
    ['a joint member who the primary member is', { is_joint: true }, [{ name: 'Ann Rider', is_holder: true }],
      'Primary member: Ann Rider.'],
    ['the primary member who has joined them', { is_joint_primary: true },
      [{ name: 'Bo Rider', is_holder: false }, { name: 'Cy Rider', is_holder: false }],
      'Joint members: Bo Rider and Cy Rider.'],
  ])('tells %s, folded or open', async (_who, side, joint_people, says) => {
    render(
      <ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership({ ...side, joint_people })]} />,
    );
    expect(screen.getByText(says)).toBeTruthy();
    await userEvent.click(title('APHA'));
    expect(screen.getByText(says)).toBeTruthy();
  });
});

describe('a request to join a membership', () => {
  const waiting = {
    id: 'r1', association_id: 'apha', association_code: 'APHA', member_number: 'A-1', requested_by: 'Bo Rider',
    sent_at: '2026-12-27T00:00:00Z',
  };
  const show = (props = {}) =>
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership()]} {...props} />);

  it('says who asked, and accepting makes the membership a joint one', async () => {
    requests.received = [waiting];
    answer = () => ({ state: 'accepted', registration: membership({ is_joint_primary: true }) });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept Bo Rider' }));
    expect(await saved()).toMatchObject({ url: '/api/exhibitors/ex-1/joint-requests/r1/accept', method: 'POST' });
    expect(await screen.findByText('Bo Rider is now a joint member on your APHA membership.')).toBeTruthy();
    expect(foldedLine('APHA')).toContain('Joint membership, primary member');
  });

  it('is denied without changing the membership', async () => {
    requests.received = [waiting];
    answer = () => ({ state: 'declined' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Deny Bo Rider' }));
    expect((await saved()).url).toBe('/api/exhibitors/ex-1/joint-requests/r1/decline');
    await waitFor(() => expect(screen.queryByText('Waiting on you')).toBeNull());
    expect(foldedLine('APHA')).not.toContain('Joint');
  });

  it('is only shown, not answered, to an admin on somebody’s profile', async () => {
    requests.received = [waiting];
    render(
      <ProfileSubjectProvider value={{ kind: 'admin', userId: 'u1', trainerId: null }}>
        <ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership()]} />
      </ProfileSubjectProvider>,
    );
    expect(await screen.findByText('Waiting for them to answer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept Bo Rider' })).toBeNull();
  });

  it('says so when the emailed link’s request is not this account’s', async () => {
    window.history.replaceState(null, '', '/profile?tab=memberships&request=other');
    show();
    expect(await screen.findByText(/^The request in that link isn’t waiting on this account/)).toBeTruthy();
  });

  it('tells the asker it was denied, or that no email went, and clears it', async () => {
    const row = { ...waiting, member_number: '123456', email_sent: null };
    requests.sent = [{ ...row, state: 'open' }, { ...row, id: 'r2', association_code: 'AQHA', state: 'declined' }];
    show();
    expect(await screen.findByText(/No email went out/)).toBeTruthy();
    expect(screen.getByText('Joint membership request denied by the primary member.')).toBeTruthy();
    await press('Clear the AQHA request');
    expect(await saved()).toMatchObject({ url: '/api/exhibitors/ex-1/joint-requests/r2', method: 'DELETE' });
    await waitFor(() => expect(screen.queryByText(/denied by the primary member/)).toBeNull());
  });
});
