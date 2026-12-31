// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlanMove } from '@/lib/plan-move';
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
const NOTHING: PlanMove = { held_by: [], deletes: [] };

/** `move` is what moving to Basic does to the shows there are; null where that can't be read. */
function answer(ok: boolean, body: unknown, move: PlanMove | null = NOTHING) {
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    if (String(url) === '/api/my-company/co-1/plan-move?plan=basic')
      return { ok: move !== null, json: async () => move } as Response;
    sent.push({ url: String(url), body: JSON.parse(String((init as { body: string }).body)) });
    return { ok, json: async () => body } as Response;
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  sent.length = 0;
  onChosen.mockReset();
  answer(true, { id: 'co-1' });
});

const draw = (freeBasic = false) =>
  render(
    <ChoosePlanPanel
      companies={[{ id: 'co-1', name: 'Valley Saddle Club', personal: false }]}
      plans={PLANS}
      onChosen={onChosen}
      freeBasic={freeBasic}
    />,
  );
/** Basic is asked about before its pop-up opens. */
async function chooseBasic() {
  await userEvent.click(screen.getByRole('button', { name: 'Choose Basic' }));
  await screen.findByRole('dialog');
}

describe('choosing a plan', () => {
  it('says Pro is not free to one GaitDesk gave Basic to, before it accepts', async () => {
    const { unmount } = draw(true);
    await userEvent.click(screen.getByRole('button', { name: 'Choose Pro' }));
    expect(screen.getByRole('dialog').textContent).toContain(
      'You will be on Pro right away. GaitDesk gave you Basic free, not Pro',
    );
    unmount();
    draw();
    await userEvent.click(screen.getByRole('button', { name: 'Choose Pro' }));
    expect(screen.getByRole('dialog').textContent).not.toContain('gave you Basic free');
  });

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

/** The owner, 2026-12-30: "Once a show is created with a Pro license, the organization
 *  cannot downgrade and keep that show." */
describe('moving down from Pro', () => {
  const aShow = (id: string, name: string, exhibitors = 0) => ({
    id,
    name,
    start_date: '2027-05-07',
    end_date: '2027-05-08',
    exhibitors,
  });

  it('names the drafts it deletes, and sends the ones that were named', async () => {
    answer(true, { id: 'co-1' }, { held_by: [], deletes: [aShow('s1', 'Spring Show', 12), aShow('s2', 'Fall Show')] });
    draw();
    await chooseBasic();
    const goes = within(screen.getByRole('group', { name: 'Shows this deletes' }));
    expect(goes.getByText('This deletes 2 draft shows set up on GaitDesk Pro.')).toBeTruthy();
    expect(goes.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Spring Show, May 7.*12 exhibitors signed up$/),
      expect.stringMatching(/^Fall Show, May 7/),
    ]);
    expect(sent).toEqual([]);

    await userEvent.click(
      screen.getByRole('button', { name: 'I accept. Delete 2 shows and move to GaitDesk Basic' }),
    );
    await waitFor(() => expect(onChosen).toHaveBeenCalled());
    expect(sent[0].body).toEqual({ plan: 'basic', agree: true, delete_shows: ['s1', 's2'] });
  });

  it('waits for a show that is published or in progress, and offers nothing to accept', async () => {
    answer(true, { id: 'co-1' }, { held_by: [aShow('s1', 'Spring Show')], deletes: [aShow('s2', 'Fall Show')] });
    draw();
    await chooseBasic();
    const dialog = screen.getByRole('dialog', { name: 'Valley Saddle Club can’t move to GaitDesk Basic yet' });
    expect(within(dialog).getByText(/A show is published or in progress on GaitDesk Pro/)).toBeTruthy();
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('changes nothing where the shows could not be checked, and says so', async () => {
    answer(true, { id: 'co-1' }, null);
    draw();
    await userEvent.click(screen.getByRole('button', { name: 'Choose Basic' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be checked, so the plan was not changed/);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is said before Pro is agreed to, and not asked about', async () => {
    draw();
    await userEvent.click(screen.getByRole('button', { name: 'Choose Pro' }));
    expect(screen.getByText(/A show set up on Pro can't be kept on Basic/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'I accept' }));
    await waitFor(() => expect(onChosen).toHaveBeenCalled());
    expect(sent).toEqual([{ url: '/api/my-company/co-1/plan', body: { plan: 'pro', agree: true } }]);
  });
});
