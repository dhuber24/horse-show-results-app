// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlanInfo } from '@/lib/show-companies';
import PlanBlock from './PlanBlock';
import { hasLockedDrafts, type MyCompany, type MyPlan } from './types';

declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

/** Pro ending on its own (the owner, 2026-12-30): a draft set up on it can't be kept
 *  without Pro. My Organizations says so before it ends, and after it offers both ways out. */

const draft = (id: string, name: string) => ({
  id,
  name,
  start_date: '2027-05-07',
  end_date: '2027-05-09',
  exhibitors: 0,
});
const SPRING = draft('s1', 'Spring Show');
const FALL = draft('s2', 'Fall Show');

const plan = (over: Partial<MyPlan>): MyPlan => ({
  plan: 'basic',
  plan_label: 'GaitDesk Basic',
  effective_plan: 'basic',
  effective_plan_label: 'GaitDesk Basic',
  rate_cents: 500,
  sets_up_shows: true,
  pro_plus: null,
  pro_plus_requested_at: null,
  ...over,
});
const club = (its: MyPlan) => ({ id: 'c1', name: 'River City', personal: false, plan: its }) as MyCompany;
const PLANS = [
  { key: 'basic', label: 'GaitDesk Basic', rate_cents: 500, includes: [], features: [], self_serve: true },
  { key: 'pro', label: 'GaitDesk Pro', rate_cents: 800, includes: [], features: [], self_serve: true },
] as unknown as PlanInfo[];

let sent: string[];
let changed: MyCompany[];
const show = (its: MyPlan, answer = { ok: true, body: {} as unknown }) => {
  globalThis.fetch = jest.fn(async (url: unknown, init: RequestInit = {}) => {
    sent.push(`${init.method ?? 'GET'} ${url}`);
    return { ok: answer.ok, json: async () => answer.body };
  }) as unknown as typeof fetch;
  render(<PlanBlock company={club(its)} plans={PLANS} canBuyOnline={false} onChange={(next) => changed.push(next)} />);
};
const said = () => screen.getByRole('region', { name: 'Draft shows set up on GaitDesk Pro' }).textContent;

beforeEach(() => {
  sent = [];
  changed = [];
});

describe('drafts set up on Pro', () => {
  it('are named before it ends, with the day and what keeps them', () => {
    show(plan({ grant_kind: 'trial', pro_drafts: { shows: [SPRING], locked_after: '2027-03-31' } }));
    expect(said()).toContain('Your GaitDesk Pro ends');
    expect(said()).toContain('This draft show was set up on GaitDesk Pro and can’t be kept on GaitDesk Basic.');
    expect(said()).toContain('Choose Pro or Pro+ to keep it. If it is still in draft after that day, it is locked');
    // It is still theirs to set up and publish: nothing to press here.
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Change plan' })).toBeTruthy();
  });

  it('are locked after it, with the plans open and each one theirs to delete', async () => {
    show(plan({ pro_drafts: { shows: [SPRING, FALL], locked_after: null } }));
    expect(said()).toContain('2 draft shows are locked.');
    expect(said()).toContain('Choose Pro or Pro+ to go on with them, or delete them.');
    expect(screen.queryByRole('button', { name: 'Change plan' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Delete: Spring Show' }));
    expect(said()).toContain('Delete it and everything on it? It can’t be brought back.');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Delete: Spring Show' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete Spring Show' }));
    expect(sent).toEqual(['DELETE /api/shows/s1']);
    expect(changed.map((c) => c.plan?.pro_drafts?.shows)).toEqual([[FALL]]);
  });

  it('are off the page once the last one is gone', async () => {
    show(plan({ pro_drafts: { shows: [FALL], locked_after: null } }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete: Fall Show' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete Fall Show' }));
    expect(changed.map((c) => c.plan?.pro_drafts)).toEqual([null]);
  });

  it('say why one could not be deleted, and stay', async () => {
    show(plan({ pro_drafts: { shows: [FALL], locked_after: null } }), { ok: false, body: { detail: 'Not today.' } });
    await userEvent.click(screen.getByRole('button', { name: 'Delete: Fall Show' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete Fall Show' }));
    expect(screen.getByRole('alert').textContent).toBe('Not today.');
    expect(changed).toEqual([]);
  });

  it('are not mentioned where Pro does not end, and mark the tab only once locked', () => {
    show(plan({ pro_drafts: null }));
    expect(screen.queryByRole('region')).toBeNull();
    const at = (locked_after: string | null) => hasLockedDrafts(plan({ pro_drafts: { shows: [FALL], locked_after } }));
    expect([at(null), at('2027-03-31'), hasLockedDrafts(plan({})), hasLockedDrafts(null)]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
