// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExhibitorRegistrations, { type Registration } from './ExhibitorRegistrations';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;

const APHA_CARDS = [
  { id: 'apha-individual', name: 'Individual', rider_status: 'open' },
  { id: 'apha-amateur', name: 'Amateur', rider_status: 'amateur' },
  { id: 'apha-amateur-wt', name: 'Amateur Walk-Trot', rider_status: 'amateur' },
  { id: 'apha-youth', name: 'Youth', rider_status: 'youth' },
];
const ASSOCIATIONS = [
  { id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed', cards: APHA_CARDS },
  { id: 'nsba', code: 'NSBA', name: 'National Snaffle Bit Association', association_type: 'club', cards: [] },
];

const sent: { url: string; method: string; body: unknown }[] = [];

function serve(answer: (url: string, body: Record<string, unknown>) => unknown) {
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const method = (init as { method?: string } | undefined)?.method ?? 'GET';
    if (String(url) === '/api/associations') {
      return { ok: true, json: async () => ASSOCIATIONS } as Response;
    }
    const body = JSON.parse(String((init as { body: string }).body)) as Record<string, unknown>;
    sent.push({ url: String(url), method, body });
    return { ok: true, json: async () => answer(String(url), body) } as Response;
  }) as unknown as typeof fetch;
}

const membership = (over: Partial<Registration> = {}): Registration => ({
  id: 'reg-1',
  association_id: 'apha',
  association_code: 'APHA',
  association_name: 'American Paint Horse Association',
  association_type: 'breed',
  member_number: 'A-1',
  expires_at: '2027-12-31',
  card_id: null,
  card_name: null,
  ...over,
});

beforeEach(() => {
  sent.length = 0;
  serve((_url, body) => ({ ...membership(), ...body, card_name: body.card_id === 'apha-amateur-wt' ? 'Amateur Walk-Trot' : body.card_name }));
});

const pickAssociation = async (label: string) => {
  // The form appears once the association list has loaded.
  const select = await screen.findByRole('combobox', { name: 'Association or club' });
  await waitFor(() => expect(within(select).getByRole('option', { name: label })).toBeTruthy());
  await userEvent.selectOptions(select, label);
};

const fillApha = async () => {
  await userEvent.type(screen.getByPlaceholderText('Membership ID'), 'A-1');
  const expiry = document.querySelector('input[type="date"]') as HTMLInputElement;
  await userEvent.type(expiry, '2027-12-31');
};

describe('adding a membership', () => {
  it('offers the card, grouped by rider status, and adds an APHA membership without one', async () => {
    // Optional: plenty of shows ask for no card -- an open show, grade horses.
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('APHA — American Paint Horse Association');

    const cards = screen.getByRole('combobox', { name: 'Card (optional)' });
    const groups = within(cards).getAllByRole('group').map((g) => g.getAttribute('label'));
    expect(groups).toEqual(['Open', 'Amateur/Non-Pro', 'Youth']);

    await fillApha();
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ association_id: 'apha', card_id: null, card_name: null });
    expect(await screen.findByText('No card given')).toBeTruthy();
  });

  it('adds the card picked from the list', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('APHA — American Paint Horse Association');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Card (optional)' }), 'Amateur Walk-Trot');
    await fillApha();
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ association_id: 'apha', card_id: 'apha-amateur-wt', card_name: null });
    expect(await screen.findByText('Amateur Walk-Trot')).toBeTruthy();
  });

  it('takes a typed card, optional, for a body with no list', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('NSBA — National Snaffle Bit Association');

    expect(screen.queryByRole('combobox', { name: 'Card (optional)' })).toBeNull();
    await userEvent.type(screen.getByRole('textbox', { name: 'Card (optional)' }), 'Non Pro');
    await userEvent.type(screen.getByPlaceholderText('Membership ID'), 'N-7');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ association_id: 'nsba', card_id: null, card_name: 'Non Pro' });
  });
});

describe('a membership on file', () => {
  it('says which card it carries', async () => {
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership({ card_id: 'apha-amateur-wt', card_name: 'Amateur Walk-Trot' })]}
      />,
    );
    expect(screen.getByText('Amateur Walk-Trot')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change card' })).toBeTruthy();
  });

  it('says plainly when it carries no card, and saves one added later', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[membership()]} />);
    // An ordinary answer, not a gap to chase: no prompt to give one.
    expect(await screen.findByText('No card given')).toBeTruthy();
    expect(screen.queryByText(/Which card\?/)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Add card' }));
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'APHA card' }), 'Amateur Walk-Trot');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      url: '/api/exhibitors/ex-1/registrations/reg-1',
      method: 'PATCH',
      body: { card_id: 'apha-amateur-wt', card_name: null },
    });
    expect(await screen.findByText('Amateur Walk-Trot')).toBeTruthy();
  });

  it('lets a card be taken off again', async () => {
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership({ card_id: 'apha-amateur-wt', card_name: 'Amateur Walk-Trot' })]}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Change card' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'APHA card' }), 'No card');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: 'PATCH', body: { card_id: null, card_name: null } });
    expect(await screen.findByText('No card given')).toBeTruthy();
  });
});
