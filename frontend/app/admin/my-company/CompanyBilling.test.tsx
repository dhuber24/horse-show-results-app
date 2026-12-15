// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { OnlinePaymentsPanel, type OnlinePayments } from './CompanyBilling';

// A company whose Stripe account takes payments, absorbing the fee, with the
// rate every company starts at (migration 219).
const READY: OnlinePayments = {
  configured: true,
  plan_allows: true,
  connected: true,
  charges_enabled: true,
  accepts_online_payments: true,
  stripe_account_id: 'acct_1',
  details_submitted: true,
  pass_card_fees: false,
  card_fee_percent_bp: 290,
  card_fee_fixed_cents: 30,
  card_percent_bp: 290,
  card_fixed_cents: 30,
};

type Put = { url: string; body: Record<string, unknown> };

function mockFetch(): Put[] {
  const puts: Put[] = [];
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const body = JSON.parse(String((init as { body?: string } | undefined)?.body ?? '{}'));
    puts.push({ url: String(url), body });
    const saved: OnlinePayments = {
      ...READY,
      accepts_online_payments: body.accepts_online_payments ?? READY.accepts_online_payments,
      pass_card_fees: body.pass_card_fees ?? READY.pass_card_fees,
      card_fee_percent_bp: body.card_fee_percent_bp ?? READY.card_fee_percent_bp,
      card_fee_fixed_cents: body.card_fee_fixed_cents ?? READY.card_fee_fixed_cents,
    };
    return { ok: true, json: async () => saved } as Response;
  }) as unknown as typeof fetch;
  return puts;
}

const drawPanel = (initial: OnlinePayments) =>
  render(<OnlinePaymentsPanel companyId="co-1" initial={initial} stripeReturn={null} />);

const PASS_ON = { name: /fee you set/i };
const PERCENT = { name: /fee percentage/i };
const DOLLARS = { name: /fee dollar amount/i };
const SAVE = { name: /^save$/i };

describe('setting up Stripe', () => {
  it('offers to set up an account until there is one', () => {
    drawPanel({ ...READY, connected: false, charges_enabled: false, details_submitted: false });
    expect(screen.getByRole('button', { name: 'Set up Stripe payments' })).toBeTruthy();
  });

  it('says a new account is made, not an existing one connected', () => {
    drawPanel({ ...READY, connected: false, charges_enabled: false, details_submitted: false });
    expect(screen.getByText(/doesn.t connect one you already have/)).toBeTruthy();
  });

  it('stops explaining that once the account exists', () => {
    drawPanel({ ...READY, charges_enabled: false, details_submitted: false });
    expect(screen.getByRole('button', { name: 'Continue setting up Stripe' })).toBeTruthy();
    expect(screen.queryByText(/doesn.t connect one you already have/)).toBeNull();
  });

  it('says the account is connected once it is, with nothing left to press', () => {
    drawPanel(READY);
    expect(screen.getByText(/Your Stripe account is connected\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /stripe/i })).toBeNull();
  });
});

describe('turning online payments on and off', () => {
  const SWITCH = { name: 'Accept online payments' };

  it('saves the switch alone, and says payments are off', async () => {
    const puts = mockFetch();
    const user = userEvent.setup();
    drawPanel(READY);
    expect(screen.getByRole('switch', SWITCH).getAttribute('aria-checked')).toBe('true');

    // A fee half changed below it is neither saved with the switch nor lost.
    await user.click(screen.getByRole('radio', PASS_ON));
    await user.click(screen.getByRole('switch', SWITCH));

    expect(puts).toEqual([
      { url: '/api/my-company/co-1/online-payments/settings', body: { accepts_online_payments: false } },
    ]);
    expect(await screen.findByText(/online payments are off\. Your shows take no credit card/)).toBeTruthy();
    expect(screen.getByRole('switch', SWITCH).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('radio', PASS_ON)).toHaveProperty('checked', true);
  });

  it('stays as it was when the save fails', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({ detail: 'No.' }) })) as unknown as typeof fetch;
    const user = userEvent.setup();
    drawPanel(READY);
    await user.click(screen.getByRole('switch', SWITCH));
    expect(await screen.findByText('No.')).toBeTruthy();
    expect(screen.getByRole('switch', SWITCH).getAttribute('aria-checked')).toBe('true');
  });

  it('links to Stripe to manage the connection, once there is one', () => {
    const { unmount } = drawPanel(READY);
    expect(screen.getByRole('link', { name: /manage your stripe connection/i }).getAttribute('href')).toBe(
      'https://dashboard.stripe.com/',
    );
    unmount();
    drawPanel({ ...READY, connected: false, charges_enabled: false, details_submitted: false });
    expect(screen.queryByRole('link', { name: /manage your stripe/i })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });
});

describe('the card fee a show company sets', () => {
  it('shows the fee on file and what it adds to a balance', () => {
    drawPanel({ ...READY, pass_card_fees: true });
    expect(screen.getByRole('textbox', PERCENT)).toHaveProperty('value', '2.9');
    expect(screen.getByRole('textbox', DOLLARS)).toHaveProperty('value', '0.30');
    expect(screen.getByText(/\$100\.00 balance paid by credit card comes to \$103\.20/)).toBeTruthy();
    expect(screen.getByText(/\$500\.00 balance paid by credit card comes to \$514\.80/)).toBeTruthy();
  });

  it('passes a fee on at the rate the company typed, with nothing to acknowledge', async () => {
    const puts = mockFetch();
    const user = userEvent.setup();
    drawPanel(READY);

    await user.click(screen.getByRole('radio', PASS_ON));
    await user.clear(screen.getByRole('textbox', PERCENT));
    await user.type(screen.getByRole('textbox', PERCENT), '3');
    await user.clear(screen.getByRole('textbox', DOLLARS));
    await user.type(screen.getByRole('textbox', DOLLARS), '1.00');
    // No ceiling: $1.00 on a $100 balance is 4% in all.
    expect(screen.getByText(/\$100\.00 balance paid by credit card comes to \$104\.00/)).toBeTruthy();

    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/responsible for the fee it charges/)).toBeTruthy();
    await user.click(screen.getByRole('button', SAVE));

    expect(puts).toEqual([
      {
        url: '/api/my-company/co-1/online-payments/settings',
        body: { pass_card_fees: true, card_fee_percent_bp: 300, card_fee_fixed_cents: 100 },
      },
    ]);
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('offers Save only once the rate changes', async () => {
    const user = userEvent.setup();
    drawPanel({ ...READY, pass_card_fees: true });
    expect(screen.queryByRole('button', SAVE)).toBeNull();

    await user.clear(screen.getByRole('textbox', PERCENT));
    await user.type(screen.getByRole('textbox', PERCENT), '3.5');
    expect(screen.getByRole('button', SAVE)).toHaveProperty('disabled', false);
  });

  it('will not save a fee that is not a number', async () => {
    const user = userEvent.setup();
    drawPanel({ ...READY, pass_card_fees: true });

    await user.clear(screen.getByRole('textbox', PERCENT));
    await user.type(screen.getByRole('textbox', PERCENT), 'three');
    expect(screen.getByText(/as numbers, such as 2\.9 and 0\.30/)).toBeTruthy();
    expect(screen.getByRole('button', SAVE)).toHaveProperty('disabled', true);
  });

  it('absorbing the fee keeps the rate on file', async () => {
    const puts = mockFetch();
    const user = userEvent.setup();
    drawPanel({ ...READY, pass_card_fees: true, card_fee_percent_bp: 350 });

    await user.click(screen.getByRole('radio', { name: /absorbs it/i }));
    await user.click(screen.getByRole('button', SAVE));

    expect(puts.map((p) => p.body)).toEqual([{ pass_card_fees: false }]);
  });
});
