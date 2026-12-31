// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import OnlinePaymentsCard, { type ShowOnlinePayments } from './OnlinePaymentsCard';

/** Online payments at one show, on Basics & Staff (the owner, 2026-12-30): the
 *  organization's payment settings, or no cards at this show. */

const FOLLOWING: ShowOnlinePayments = {
  choice: 'organization',
  organization_id: 'co-1',
  organization_name: 'Paint Club',
  organization_on: true,
  unavailable_reason: null,
  can_manage: true,
};

const FOLLOW = 'Use Paint Club’s payment settings';
const NO_CARDS = 'No credit cards accepted at this show';
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
const draw = async (over: Partial<ShowOnlinePayments> = {}) => {
  render(<OnlinePaymentsCard showId="s-1" initial={{ ...FOLLOWING, ...over }} />);
  await userEvent.click(screen.getByRole('button', { name: /^Online Payments/ }));
};

describe('online payments at one show', () => {
  it('offers the organization’s settings, with a link to them, or no cards', async () => {
    await draw();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(radio(FOLLOW).checked).toBe(true);
    // Nothing is said under it of what those settings are (the owner, 2026-12-30).
    expect(document.body.textContent).not.toContain('on there now');
    const link = screen.getByRole('link', { name: /payment settings \(opens a new window\)/ });
    expect(link.getAttribute('href')).toBe('/admin/my-company?tab=payments&company=co-1');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('saves on the choice, and says it is not the organization’s setting', async () => {
    const fetchMock = jest.fn(async (_url: unknown, _init?: unknown) => ({
      ok: true,
      json: async () => ({ ...FOLLOWING, choice: 'off' }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    await draw();
    await userEvent.click(radio(NO_CARDS));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/shows/s-1/online-payments');
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ choice: 'off' });
    expect(radio(NO_CARDS).checked).toBe(true);
    expect(screen.getByText('Different from your organization’s default settings: exhibitors can pay online.')).toBeTruthy();
  });

  it('goes back when the save fails', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, json: async () => null })) as unknown as typeof fetch;
    await draw();
    await userEvent.click(radio(NO_CARDS));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(radio(FOLLOW).checked).toBe(true);
  });

  it('still asks where the organization can take nothing online yet', async () => {
    await draw({
      unavailable_reason: 'Paint Club has not finished connecting a Stripe account.',
      can_manage: false,
      choice: 'off',
    });
    expect(radio(NO_CARDS).checked).toBe(true);
    expect(screen.queryByRole('link')).toBeNull();
    // It could take none either way.
    expect(document.body.textContent).not.toContain('Different from');
  });

  it('says so of a show turned on by itself, which is no longer a choice', async () => {
    await draw({ choice: 'on', organization_on: false });
    expect(screen.getAllByRole<HTMLInputElement>('radio').some((r) => r.checked)).toBe(false);
    expect(screen.getByText(/They stay on until you choose/)).toBeTruthy();
  });
});
