// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatDay, type ShowCompany, type Subscription } from '@/lib/show-companies';
import { extendedThrough } from '@/lib/subscriptions';
import ProPlusYears from './ProPlusYears';

// The global `jest`, whose mocks are hoisted above the imports: see
// `lib/show-companies.test.ts`.
declare const jest: typeof import('@jest/globals').jest;
jest.mock('../../../lib/backend-fetch', () => ({ API_URL: '', readJsonBody: async () => null }));

/** A GaitDesk admin running an organization's Pro+ year on (the owner, 2026-12-31: "allow
 *  the GaitDesk admin to extend their plan by any number of days"). */

const YEAR = { id: 'y1', starts_on: '2025-01-01', ends_on: '2025-12-31', price_cents: 0 } as Subscription;
const COMPANY = {
  id: 'co-1',
  name: 'Valley Saddle Club',
  plan: 'basic',
  renews_pro_plus: true,
  pro_plus_lapsed_since: '2026-01-01',
  subscriptions: [YEAR],
} as unknown as ShowCompany;

const calls: { url: string; method?: string; body: unknown }[] = [];
const onChange = jest.fn();
const onError = jest.fn();

function draw(company = COMPANY, answer: { ok: boolean; body: unknown } = { ok: true, body: COMPANY }) {
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, body } = init as { method?: string; body?: string };
    calls.push({ url: String(url), method, body: body ? JSON.parse(body) : null });
    return { ok: answer.ok, json: async () => answer.body } as Response;
  }) as unknown as typeof fetch;
  render(
    <ProPlusYears
      company={company}
      plan={undefined}
      open={false}
      onClose={jest.fn()}
      onChange={onChange}
      onError={onError}
    />,
  );
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const EXTEND = 'Extend by a number of days';
const URL = '/api/show-companies/co-1/subscriptions/y1/extension';

async function type(days: string) {
  await press(EXTEND);
  const box = screen.getByLabelText('Days to add');
  await userEvent.clear(box);
  if (days) await userEvent.type(box, days);
}

beforeEach(() => {
  calls.length = 0;
  onChange.mockReset();
  onError.mockReset();
});

describe('extending a Pro+ year', () => {
  it('says the day it would run through, and adds the days', async () => {
    draw();
    await type('45');
    expect(screen.getByRole('status').textContent).toBe(`Through ${formatDay(extendedThrough('2025-12-31', 45))}`);
    expect(document.body.textContent).toContain('Its shows unfreeze and take sign-ups again until then.');
    await press('Extend the year');
    expect(calls).toEqual([{ url: URL, method: 'POST', body: { days: 45 } }]);
    expect(onChange).toHaveBeenCalledWith(COMPANY);
    expect(screen.queryByLabelText('Days to add')).toBeNull();
  });

  it.each(['', '0', '4000'])('says what to type rather than sending "%s"', async (days) => {
    draw();
    await type(days);
    expect(screen.getByRole('status').textContent).toBe('Type a number of days, 1 to 3650');
    expect((screen.getByRole('button', { name: 'Extend the year' }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls).toEqual([]);
  });

  it('keeps the form and says why when it is refused', async () => {
    draw(COMPANY, { ok: false, body: { detail: 'Another Pro+ year follows this one.' } });
    await type('5');
    await press('Extend the year');
    expect(onError).toHaveBeenLastCalledWith('Another Pro+ year follows this one.');
    expect(screen.queryByLabelText('Days to add')).not.toBeNull();
  });

  it('is not offered to one that moved to another plan when its year ended', () => {
    draw({ ...COMPANY, renews_pro_plus: false, pro_plus_lapsed_since: null });
    expect(screen.queryByRole('button', { name: EXTEND })).toBeNull();
  });

  it('is taken back once asked again', async () => {
    const year = { ...YEAR, ends_on: '2099-02-02', extended_from: '2025-12-31' };
    draw({ ...COMPANY, pro_plus_lapsed_since: null, subscriptions: [year] });
    expect(document.body.textContent).toContain('extended from Dec 31, 2025');
    await press('Take back the extension');
    expect(document.body.textContent).toContain('The year ends Dec 31, 2025 again.');
    expect(calls).toEqual([]);
    await press('Take it back');
    expect(calls).toEqual([{ url: URL, method: 'DELETE', body: null }]);
  });
});
