// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AssociationOption } from '../../../components/AssociationSelect';
import { StepAutosaveProvider } from '../shows/[id]/setup/_lib/StepAutosave';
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
  associations: AssociationOption[] | null = null,
) =>
  render(
    <StepAutosaveProvider>
      <MyCompanyTabs
        initialCompanies={companies}
        extras={{}}
        associations={associations}
        plans={plans}
        canBuyOnline={false}
        initialTab={initialTab}
        initialCompanyId={companies[0]?.id ?? null}
        stripeReturn={null}
        stripeCompanyId={null}
        openInvoiceId={null}
      />
    </StepAutosaveProvider>,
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

/** What type of Breed/Club shows it puts on (migration 251), which decides whose
 *  divisions, events and classes its Divisions & Events page offers. */
describe('the shows an organization puts on', () => {
  const option = (code: string, association_type: 'breed' | 'club' = 'breed'): AssociationOption => ({
    id: `a-${code}`,
    code,
    name: `The ${code}`,
    association_type,
  });
  const OPTIONS = [option('APHA'), option('AQHA'), option('NSBA', 'club')];
  const answered = (...associations: AssociationOption[]): MyCompany => ({ ...VALLEY, associations });
  const question = () =>
    within(screen.getByRole('group', { name: 'What type of Breed/Club shows does your organization put on?' }));
  const checked = () =>
    question()
      .getAllByRole('checkbox', { checked: true })
      .map((box) => box.closest('label')!.textContent);
  const save = () => screen.getByRole('button', { name: 'Save details' }) as HTMLButtonElement;
  const sent = (call = calls[0]) => JSON.parse(call.body!) as { association_ids?: string[]; name: string };

  it('lists the breed associations and the clubs, and saves as many as are checked', async () => {
    const user = userEvent.setup();
    answer({ ok: true, body: answered(OPTIONS[0], OPTIONS[2]) });
    draw([answered(OPTIONS[1])], 'details', [], OPTIONS);
    const under = (heading: string) =>
      within(question().getByRole('group', { name: heading }))
        .getAllByRole('checkbox')
        .map((box) => box.closest('label')!.textContent);
    expect(under('Breed Associations')).toEqual(['APHA — The APHA', 'AQHA — The AQHA']);
    expect(under('Clubs')).toEqual(['NSBA — The NSBA']);
    expect(checked()).toEqual(['AQHA — The AQHA']);
    expect(save().disabled).toBe(true);

    await user.click(screen.getByLabelText('NSBA — The NSBA'));
    await user.click(screen.getByLabelText('AQHA — The AQHA'));
    await user.click(screen.getByLabelText('APHA — The APHA'));
    await user.click(save());
    expect((await screen.findByRole('status')).textContent).toBe('Saved.');
    expect(calls.map((c) => [c.method, c.url])).toEqual([['PUT', '/api/my-company/co-1/details']]);
    // Every answer, in the question's order, with the rest of the form.
    expect(sent()).toMatchObject({ name: 'Valley Saddle Club', association_ids: ['a-APHA', 'a-NSBA'] });
    expect(checked()).toEqual(['APHA — The APHA', 'NSBA — The NSBA']);
    expect(save().disabled).toBe(true);
  });

  it('can be answered with none', async () => {
    const user = userEvent.setup();
    answer({ ok: true, body: answered() });
    draw([answered(OPTIONS[0])], 'details', [], OPTIONS);
    await user.click(screen.getByLabelText('APHA — The APHA'));
    await user.click(save());
    await screen.findByRole('status');
    expect(sent().association_ids).toEqual([]);
  });

  it('keeps one GaitDesk has retired until it is unchecked', async () => {
    const user = userEvent.setup();
    const gone = option('GONE', 'club');
    answer({ ok: true, body: answered(OPTIONS[0], gone) });
    draw([answered(gone)], 'details', [], OPTIONS);
    expect(checked()).toEqual(['GONE — The GONE']);
    await user.click(screen.getByLabelText('APHA — The APHA'));
    await user.click(save());
    await screen.findByRole('status');
    expect(sent().association_ids).toEqual(['a-APHA', 'a-GONE']);
  });

  it('is left out where the associations could not be read, and a save keeps the answers', async () => {
    const user = userEvent.setup();
    answer({ ok: true, body: answered(OPTIONS[0]) });
    draw([answered(OPTIONS[0])], 'details', [], null);
    expect(screen.queryByRole('checkbox', { name: /APHA/ })).toBeNull();
    await user.type(screen.getByLabelText('Office phone'), '555-0100');
    await user.click(save());
    await screen.findByRole('status');
    expect(sent()).not.toHaveProperty('association_ids');
  });

  it('asks before an answer not saved is lost to another tab', async () => {
    const user = userEvent.setup();
    draw([answered()], 'details', [], OPTIONS);
    await user.click(screen.getByLabelText('APHA — The APHA'));
    // The tab it is on loses nothing.
    await user.click(screen.getByRole('tab', { name: 'Valley Saddle Club Details' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Show Settings' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /stay/i }));
    expect(checked()).toEqual(['APHA — The APHA']);

    await user.click(screen.getByRole('tab', { name: 'Show Settings' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /leave/i }));
    await waitFor(() => expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Show Settings'));
  });
});
