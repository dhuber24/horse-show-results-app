// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MyCompanyTabs from './MyCompanyTabs';
import type { PlanInfo } from '../../../lib/show-companies';
import type { MyCompany } from './types';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`. `lib/backend-fetch` pulls in NextAuth, which
// Jest cannot load, and nothing here uses it.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: (url: string) => mockPush(url), refresh: () => mockRefresh() }),
}));

const club = (id: string, name: string): MyCompany => ({
  id,
  name,
  personal: false,
  members: [
    { user_id: 'me', full_name: 'Jo Lane', email: 'jo@example.com', role: 'SHOW_MANAGER', added_at: null, is_me: true, is_owner: false },
    { user_id: 'u2', full_name: 'Sam Reed', email: 'sam@example.com', role: 'SHOW_SECRETARY', added_at: null, is_me: false, is_owner: false },
  ],
  join_requests: [],
  features: [],
  self_cancel_days_before: 0,
});
const VALLEY = club('co-1', 'Valley Saddle Club');
const RIDGE = club('co-2', 'Ridge Riders');

type Answer = { ok: boolean; body: unknown };
const calls: { url: string; method?: string; body?: string }[] = [];
function answer({ ok, body }: Answer) {
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, body: sent } = (init ?? {}) as { method?: string; body?: string };
    calls.push({ url: String(url), method, body: sent });
    return { ok, json: async () => body } as Response;
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  calls.length = 0;
  mockPush.mockReset();
  mockRefresh.mockReset();
});

const draw = (
  companies: MyCompany[],
  initialTab: 'details' | 'payments' | 'subscription' = 'details',
  plans: PlanInfo[] = [],
) =>
  render(
    <MyCompanyTabs
      initialCompanies={companies}
      extras={{}}
      plans={plans}
      canBuyOnline={false}
      initialTab={initialTab}
      initialCompanyId={companies[0]?.id ?? null}
      stripeReturn={null}
      stripeCompanyId={null}
      openInvoiceId={null}
    />,
  );

describe('the tabs', () => {
  it('puts the Stripe account on a Payment Settings tab of its own', () => {
    draw([VALLEY], 'payments');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Valley Saddle Club Details',
      'Valley Saddle Club Staff',
      'Show Settings',
      'Payment Settings',
      'Subscription',
    ]);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Payment Settings');
  });
});

describe('changing the plan', () => {
  const plan = (key: 'basic' | 'pro', label: string) => ({
    plan: key, plan_label: label, effective_plan: key, effective_plan_label: label, rate_cents: key === 'pro' ? 400 : 200,
    sets_up_shows: true, pro_plus: null, pro_plus_requested_at: null,
  });
  const offer = (key: 'basic' | 'pro', label: string): PlanInfo => ({
    key, label, rate_cents: key === 'pro' ? 400 : 200, features: [], includes: [], sets_up_shows: true, self_serve: true,
  });

  it('reads the page again, so Payment Settings knows the new plan', async () => {
    answer({ ok: true, body: { ...VALLEY, plan: plan('pro', 'GaitDesk Pro') } });
    draw([{ ...VALLEY, plan: plan('basic', 'GaitDesk Basic') }], 'subscription', [
      offer('basic', 'GaitDesk Basic'),
      offer('pro', 'GaitDesk Pro'),
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    await userEvent.click(screen.getByRole('button', { name: 'Choose Pro' }));
    await userEvent.click(await screen.findByRole('button', { name: /I accept/ }));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(calls.map((c) => c.url)).toEqual(['/api/my-company/co-1/plan']);
  });
});

describe('creating an organization', () => {
  it('sends its name and goes to it', async () => {
    answer({ ok: true, body: RIDGE });
    draw([VALLEY]);
    await userEvent.click(screen.getByRole('button', { name: /new organization/i }));
    await userEvent.type(screen.getByLabelText(/new organization’s name|new organization's name/i), '  Ridge Riders ');
    await userEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/admin/my-company?tab=details&company=co-2'));
    expect(calls).toEqual([{ url: '/api/my-company', method: 'POST', body: JSON.stringify({ name: 'Ridge Riders' }) }]);
  });

  it('says why a name was refused, and keeps it to be changed', async () => {
    answer({ ok: false, body: { detail: 'There is already a show management organization called Ridge Riders.' } });
    draw([VALLEY]);
    await userEvent.click(screen.getByRole('button', { name: /new organization/i }));
    await userEvent.type(screen.getByRole('textbox', { name: /new organization/i }), 'Ridge Riders');
    await userEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/already a show management organization/);
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Ridge Riders')).toBeTruthy();
  });

  it('is offered to somebody in none', () => {
    draw([]);
    expect(screen.getByRole('button', { name: /new organization/i })).toBeTruthy();
  });
});

describe('deleting an organization', () => {
  it('is confirmed in place, says who it affects, and goes to one that is left', async () => {
    answer({ ok: true, body: [RIDGE] });
    draw([VALLEY, RIDGE]);
    await userEvent.click(screen.getByRole('button', { name: 'Delete organization' }));
    expect(calls).toEqual([]);
    expect(screen.getByText(/One other person comes off its staff/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete Valley Saddle Club' }));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(window.location.search).toBe('?tab=details');
    expect(calls).toEqual([{ url: '/api/my-company/co-1', method: 'DELETE', body: undefined }]);
    expect(screen.getByRole('tab', { name: 'Ridge Riders Details' })).toBeTruthy();
  });

  it('says what is in the way when it is refused', async () => {
    answer({ ok: false, body: { detail: 'Valley Saddle Club has a show: Spring Fling.' } });
    draw([VALLEY, RIDGE]);
    await userEvent.click(screen.getByRole('button', { name: 'Delete organization' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete Valley Saddle Club' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Spring Fling/);
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Valley Saddle Club Details' })).toBeTruthy();
  });
});
