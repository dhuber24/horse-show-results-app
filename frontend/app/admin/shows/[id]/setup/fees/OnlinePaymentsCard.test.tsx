// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import OnlinePaymentsCard, { type ShowOnlinePayments } from './OnlinePaymentsCard';

const FOLLOWING: ShowOnlinePayments = {
  choice: 'organization',
  organization_id: 'co-1',
  organization_name: 'Paint Club',
  organization_on: false,
  unavailable_reason: null,
  can_manage: true,
};

const draw = (over: Partial<ShowOnlinePayments> = {}) =>
  render(<OnlinePaymentsCard showId="s-1" initial={{ ...FOLLOWING, ...over }} />);

describe('online payments at one show', () => {
  it('says what following the organization comes to, and saves an answer of its own', async () => {
    const fetchMock = jest.fn(async (_url: unknown, _init?: unknown) => ({
      ok: true,
      json: async () => ({ ...FOLLOWING, choice: 'on' }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    draw();
    expect(screen.getByRole('radio', { name: 'Same as Paint Club (off now)' })).toHaveProperty('checked', true);

    await userEvent.setup().click(screen.getByRole('radio', { name: 'On for this show' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/shows/s-1/online-payments');
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ choice: 'on' });
    expect(screen.getByRole('radio', { name: 'On for this show' })).toHaveProperty('checked', true);
  });

  it('goes back when the save fails', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, json: async () => null })) as unknown as typeof fetch;
    draw();
    await userEvent.setup().click(screen.getByRole('radio', { name: /^Off for this show/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /^Same as Paint Club/ })).toHaveProperty('checked', true);
  });

  it('says what is in the way instead of asking', () => {
    draw({ unavailable_reason: 'Paint Club has not finished connecting a Stripe account.', can_manage: false });
    expect(screen.getByText(/has not finished connecting/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
