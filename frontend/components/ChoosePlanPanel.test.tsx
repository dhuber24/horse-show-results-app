// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlanInfo } from '@/lib/show-companies';
import ChoosePlanPanel from './ChoosePlanPanel';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`. `lib/backend-fetch` pulls in NextAuth, which
// Jest cannot load, and nothing here uses it.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

const plan = (key: 'basic' | 'pro', label: string, rate_cents: number) =>
  ({
    key,
    label,
    rate_cents,
    annual_cents: null,
    upcoming_cents: null,
    upcoming_on: null,
    self_serve: true,
    includes: [],
  }) as unknown as PlanInfo;
const PLANS = [plan('basic', 'GaitDesk Basic', 200), plan('pro', 'GaitDesk Pro', 400)];

const sent: { url: string; body: unknown }[] = [];
const onChosen = jest.fn();

function answer(ok: boolean, body: unknown) {
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    sent.push({ url: String(url), body: JSON.parse(String((init as { body: string }).body)) });
    return { ok, json: async () => body } as Response;
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  sent.length = 0;
  onChosen.mockReset();
  answer(true, { id: 'co-1' });
});

const draw = () =>
  render(
    <ChoosePlanPanel
      companies={[{ id: 'co-1', name: 'Valley Saddle Club', personal: false }]}
      plans={PLANS}
      onChosen={onChosen}
    />,
  );
const chooseBasic = () => userEvent.click(screen.getByRole('button', { name: 'Choose Basic' }));

describe('choosing a plan', () => {
  it('asks for the agreement in a pop-up, with no box to tick first', async () => {
    draw();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/I agree that GaitDesk bills/)).toBeNull();

    await chooseBasic();
    const dialog = screen.getByRole('dialog', { name: /Choose GaitDesk Basic for Valley Saddle Club/ });
    expect(within(dialog).getByText(/I agree that GaitDesk bills my organization, after each show/)).toBeTruthy();
    expect(within(dialog).getByText(/\$2 per exhibitor, per show/)).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it('does not put the focus on I accept, so the press that chose a plan cannot accept it', async () => {
    draw();
    await chooseBasic();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('changes nothing when it is cancelled', async () => {
    draw();
    await chooseBasic();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await chooseBasic();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('saves the plan once it is accepted', async () => {
    draw();
    await chooseBasic();
    await userEvent.click(screen.getByRole('button', { name: 'I accept' }));
    await waitFor(() => expect(onChosen).toHaveBeenCalledWith({ id: 'co-1' }));
    expect(sent).toEqual([{ url: '/api/my-company/co-1/plan', body: { plan: 'basic', agree: true } }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says in the pop-up why a plan was refused', async () => {
    answer(false, { detail: 'You can only manage an organization you work for.' });
    draw();
    await chooseBasic();
    await userEvent.click(screen.getByRole('button', { name: 'I accept' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(onChosen).not.toHaveBeenCalled();
  });
});
