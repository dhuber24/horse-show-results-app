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
  // Runs January 1 to December 31 of a year of its own (migration 232).
  { id: 'apha-amateur', name: 'Amateur', rider_status: 'amateur', runs: 'calendar_year' },
  { id: 'apha-amateur-wt', name: 'Amateur Walk-Trot', rider_status: 'amateur' },
  { id: 'apha-youth', name: 'Youth', rider_status: 'youth' },
];
const ASSOCIATIONS = [
  { id: 'apha', code: 'APHA', name: 'American Paint Horse Association', association_type: 'breed', cards: APHA_CARDS },
  { id: 'nsba', code: 'NSBA', name: 'National Snaffle Bit Association', association_type: 'club', cards: [] },
  // Every PtHA membership ends December 31 (migration 232).
  {
    id: 'ptha', code: 'PtHA', name: 'Pinto Horse Association of America', association_type: 'breed',
    cards: [], membership_term: 'calendar_year',
  },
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
  serve((_url, body) => ({
    ...membership(),
    ...body,
    card_name: APHA_CARDS.find((c) => c.id === body.card_id)?.name ?? body.card_name,
  }));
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

// Migration 232: a calendar-year card's year, a life membership, and the date
// a body whose memberships all end December 31 starts at.
describe('when a card or membership runs out', () => {
  const thisYear = new Date().getFullYear();

  it('asks the year of a calendar-year card, starting at this year, and sends it', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('APHA — American Paint Horse Association');
    expect(screen.queryByRole('combobox', { name: 'For the year' })).toBeNull();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Card (optional)' }), 'Amateur');
    const year = screen.getByRole('combobox', { name: 'For the year' }) as HTMLSelectElement;
    expect(year.value).toBe(String(thisYear));
    expect(within(year).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Not given', String(thisYear - 1), String(thisYear), String(thisYear + 1),
    ]);
    await fillApha();
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ card_id: 'apha-amateur', card_year: thisYear });
    expect(await screen.findByText(new RegExp(`${thisYear} card, through Dec 31, ${thisYear}`))).toBeTruthy();
  });

  it('asks no year of a card that runs with the membership', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('APHA — American Paint Horse Association');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Card (optional)' }), 'Individual');
    expect(screen.queryByRole('combobox', { name: 'For the year' })).toBeNull();
    await fillApha();
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ card_id: 'apha-individual', card_year: null });
  });

  it('adds a life membership with no date', async () => {
    serve((_url, body) => ({ ...membership(), ...body }));
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('APHA — American Paint Horse Association');
    await userEvent.type(screen.getByPlaceholderText('Membership ID'), 'A-1');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Life' }));
    expect((screen.getByLabelText(/^Expires/) as HTMLInputElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ is_life: true, expires_at: null });
    expect(await screen.findByText('Life membership')).toBeTruthy();
  });

  it('starts a PtHA membership’s date at December 31', async () => {
    render(<ExhibitorRegistrations exhibitorId="ex-1" initialRegistrations={[]} />);
    await pickAssociation('PtHA — Pinto Horse Association of America');
    expect((screen.getByLabelText(/^Expires/) as HTMLInputElement).value).toBe(`${thisYear}-12-31`);
    await pickAssociation('APHA — American Paint Horse Association');
    expect((screen.getByLabelText(/^Expires/) as HTMLInputElement).value).toBe('');
  });

  it('reads a card’s year as ended once it has, and a year not given', async () => {
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[
          membership({ card_id: 'apha-amateur', card_name: 'Amateur', card_year: thisYear - 1 }),
          membership({
            id: 'reg-2', association_id: 'nsba', association_code: 'NSBA', association_type: 'club',
          }),
        ]}
      />,
    );
    expect(await screen.findByText(new RegExp(`${thisYear - 1} card — ended Dec 31, ${thisYear - 1}`))).toBeTruthy();
  });

  it('changes a dated membership to life, and the year alone with the card', async () => {
    serve((_url, body) => ({ ...membership({ card_id: 'apha-amateur', card_name: 'Amateur' }), ...body }));
    render(
      <ExhibitorRegistrations
        exhibitorId="ex-1"
        initialRegistrations={[membership({ card_id: 'apha-amateur', card_name: 'Amateur', card_year: null })]}
      />,
    );
    expect(await screen.findByText(/year not given/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Change expiry' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Life' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: 'PATCH', body: { is_life: true } });

    await userEvent.click(await screen.findByRole('button', { name: 'Change card' }));
    const year = screen.getByRole('combobox', { name: 'For the year' }) as HTMLSelectElement;
    expect(year.value).toBe(String(thisYear));
    await userEvent.selectOptions(year, String(thisYear + 1));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toEqual({ card_id: 'apha-amateur', card_name: null, card_year: thisYear + 1 });
  });
});
