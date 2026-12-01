// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactElement } from 'react';

import DivisionAgesClient from './DivisionAgesClient';

const ROUTER = { refresh: () => undefined } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(<AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>);

const DIVISIONS = [
  { id: 'd-pw', name: 'PW', class_count: 7, age_min: null, age_max: 10 },
  { id: 'd-jr', name: 'Jr.', class_count: 11, age_min: null, age_max: null },
  { id: 'd-empty', name: 'Sr+++', class_count: 0, age_min: null, age_max: null },
  { id: 'd-none', name: 'Unassigned', class_count: 9, age_min: null, age_max: null },
];

type Call = { url: string; body: Record<string, unknown> };

function mockFetch(): Call[] {
  const calls: Call[] = [];
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    calls.push({ url: String(url), body: JSON.parse(String((init as { body?: string }).body ?? '{}')) });
    return { ok: true, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

describe('DivisionAgesClient', () => {
  let calls: Call[];
  beforeEach(() => {
    calls = mockFetch();
  });

  it('starts folded, saying how many divisions have ages', async () => {
    const user = userEvent.setup();
    render(<DivisionAgesClient showId="s1" divisions={DIVISIONS} />);
    expect(screen.getByText('1 of 2 divisions have riders’ ages')).toBeTruthy();
    expect(screen.queryByLabelText('Youngest rider in Jr.')).toBeNull();
    await user.click(screen.getByRole('button', { name: /click to expand divisions/ }));
    // Only divisions a class runs in, and never the importer's placeholder.
    expect(screen.queryByText('Sr+++')).toBeNull();
    expect(screen.queryByLabelText('Youngest rider in Unassigned')).toBeNull();
    expect(screen.getByText('PW (10 & Under)')).toBeTruthy();
  });

  it('saves the divisions changed, showing how each will read', async () => {
    const user = userEvent.setup();
    render(<DivisionAgesClient showId="s1" divisions={DIVISIONS} />);
    await user.click(screen.getByRole('button', { name: /click to expand divisions/ }));
    await user.type(screen.getByLabelText('Youngest rider in Jr.'), '11');
    await user.type(screen.getByLabelText('Oldest rider in Jr.'), '13');
    expect(screen.getByText('Jr. (11-13)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save ages' }));
    expect(calls).toEqual([{ url: '/api/shows/s1/divisions/d-jr', body: { age_min: 11, age_max: 13 } }]);
    expect(screen.getByRole('status').textContent).toBe('Saved the ages for 1 division.');
  });

  it('refuses ages that run backwards', async () => {
    const user = userEvent.setup();
    render(<DivisionAgesClient showId="s1" divisions={DIVISIONS} />);
    await user.click(screen.getByRole('button', { name: /click to expand divisions/ }));
    await user.type(screen.getByLabelText('Youngest rider in Jr.'), '14');
    await user.type(screen.getByLabelText('Oldest rider in Jr.'), '13');
    await user.click(screen.getByRole('button', { name: 'Save ages' }));
    expect(calls).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/youngest age is older than the oldest/);
  });
});
