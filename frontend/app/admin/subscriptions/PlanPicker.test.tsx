// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlanMove } from '@/lib/plan-move';
import type { ShowCompany } from '@/lib/show-companies';
import PlanPicker from './PlanPicker';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));

/** GaitDesk moving an organization between plans from its row: at once, unless that takes
 *  shows made on Pro down to Basic (the owner, 2026-12-30). */

const COMPANY = {
  id: 'co-1',
  name: 'Valley Saddle Club',
  plan: 'pro',
  effective_plan: 'pro',
  renews_pro_plus: false,
  grants: [],
  subscriptions: [],
} as unknown as ShowCompany;
const DRAFT = { id: 's1', name: 'Spring Show', start_date: '2027-05-07', end_date: '2027-05-08', exhibitors: 0 };

const calls: { url: string; body: unknown }[] = [];
const onChange = jest.fn();
const onError = jest.fn();

function draw(move: PlanMove, company = COMPANY) {
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const body = (init as { body?: string } | undefined)?.body;
    calls.push({ url: String(url), body: body ? JSON.parse(body) : null });
    return { ok: true, json: async () => (body ? { ...company, plan: JSON.parse(body).plan } : move) } as Response;
  }) as unknown as typeof fetch;
  render(<PlanPicker company={company} onChange={onChange} onError={onError} onProPlus={jest.fn()} />);
}
const press = (name: string) => userEvent.click(screen.getByRole('radio', { name }));

beforeEach(() => {
  calls.length = 0;
  onChange.mockReset();
  onError.mockReset();
});

describe('moving an organization to another plan', () => {
  it('is done on the press where no show is in the way', async () => {
    draw({ held_by: [], deletes: [] });
    await press('Basic');
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(calls.map((c) => c.url)).toEqual([
      '/api/show-companies/co-1/plan-move?plan=basic',
      '/api/show-companies/co-1',
    ]);
    expect(calls[1].body).toEqual({ plan: 'basic' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before one that deletes shows', async () => {
    draw({ held_by: [], deletes: [DRAFT] });
    await press('Basic');
    expect(await screen.findByRole('dialog', { name: 'Move Valley Saddle Club to GaitDesk Basic?' })).toBeTruthy();
    expect(calls).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    await press('Basic');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete 1 show and move to GaitDesk Basic' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(calls.at(-1)!.body).toEqual({ plan: 'basic', delete_shows: ['s1'] });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what one has to wait for', async () => {
    draw({ held_by: [DRAFT], deletes: [] });
    await press('Free');
    expect(
      await screen.findByRole('dialog', { name: 'Valley Saddle Club can’t move to GaitDesk Free yet' }),
    ).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it('asks nothing on the way up', async () => {
    draw({ held_by: [], deletes: [] }, { ...COMPANY, plan: 'basic', effective_plan: 'basic' } as ShowCompany);
    await press('Pro');
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(calls).toEqual([{ url: '/api/show-companies/co-1', body: { plan: 'pro' } }]);
  });
});
