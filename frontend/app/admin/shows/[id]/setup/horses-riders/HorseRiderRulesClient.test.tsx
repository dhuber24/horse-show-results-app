// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactElement } from 'react';

import HorseRiderRulesClient, { type HorseRiderRules } from './HorseRiderRulesClient';

// `useRouter` needs an app router mounted. A context with the one call the
// component makes (`refresh`, after a save) stands in for it.
const ROUTER = { refresh: () => undefined } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(<AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>);

const RULES: HorseRiderRules = {
  answered: false,
  horses_per_rider: 'none',
  riders_per_horse: 'none',
  limits: [],
  divisions: [
    { id: 'd-jr', name: 'Jr.', label: 'Jr. (11-13)', class_count: 4 },
    { id: 'd-sr', name: 'Sr.', class_count: 2 },
  ],
  disciplines: [
    { id: 'e-barrels', name: 'Barrel Racing', class_count: 2 },
    { id: 'e-poles', name: 'Pole Bending', class_count: 4 },
  ],
  pairs: [
    { division_id: 'd-jr', discipline_id: 'e-barrels', class_count: 1 },
    { division_id: 'd-sr', discipline_id: 'e-barrels', class_count: 1 },
    { division_id: 'd-jr', discipline_id: 'e-poles', class_count: 3 },
  ],
};

type Put = { url: string; body: Record<string, unknown> };

function mockFetch(): Put[] {
  const puts: Put[] = [];
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const body = JSON.parse(String((init as { body?: string } | undefined)?.body ?? '{}'));
    puts.push({ url: String(url), body });
    const saved: HorseRiderRules = { ...RULES, answered: true, ...body };
    return { ok: true, json: async () => saved } as Response;
  }) as unknown as typeof fetch;
  return puts;
}

const SAVE = /save rules/i;

describe('HorseRiderRulesClient', () => {
  let puts: Put[];
  beforeEach(() => {
    puts = mockFetch();
  });

  it('starts with no rules in either section, and says it is not saved', () => {
    render(<HorseRiderRulesClient showId="s1" initial={RULES} />);
    expect(screen.getByRole('status').textContent).toMatch(/Not saved yet/);
    expect(screen.getByRole('heading', { name: 'Horses per Rider Rules' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Riders per Horse Rules' })).toBeTruthy();
    const none = screen.getAllByLabelText('No Rules (default)') as HTMLInputElement[];
    expect(none).toHaveLength(2);
    expect(none.every((r) => r.checked)).toBe(true);
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('sets horses per rider by division, from a folded list', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider by Division(?! and)/));
    expect(screen.queryByLabelText('Horses per rider in Jr. (11-13)')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Numbers for 2 divisions — 0 set.*click to expand divisions/ }));
    await user.type(screen.getByLabelText('Horses per rider in Jr. (11-13)'), '2');
    expect(screen.getByRole('button', { name: /Numbers for 2 divisions — 1 set.*click to collapse divisions/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toBe('/api/shows/s1/horse-rider-rules');
    expect(puts[0].body).toEqual({
      horses_per_rider: 'division',
      riders_per_horse: 'none',
      limits: [{ rule: 'horses_per_rider', division_id: 'd-jr', discipline_id: null, max_count: 2 }],
    });
  });

  it('sets riders per horse by event type / discipline', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Riders per Horse by Event Type\/Discipline/));
    await user.click(screen.getByRole('button', { name: /click to expand disciplines/ }));
    await user.type(screen.getByLabelText('Riders per horse in Barrel Racing'), '1');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({
      horses_per_rider: 'none',
      riders_per_horse: 'discipline',
      limits: [{ rule: 'riders_per_horse', division_id: null, discipline_id: 'e-barrels', max_count: 1 }],
    });
  });

  it('lists division and discipline pairs grouped by discipline', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider by Division and Event Type\/Discipline/));
    await user.click(
      screen.getByRole('button', { name: /3 division and discipline pairs.*click to expand divisions and disciplines/ }),
    );
    await user.type(screen.getByLabelText('Horses per rider in Pole Bending, Jr. (11-13)'), '3');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body.limits).toEqual([
      { rule: 'horses_per_rider', division_id: 'd-jr', discipline_id: 'e-poles', max_count: 3 },
    ]);
  });

  it('refuses a box that is not a number, and opens the list it is in', async () => {
    const user = userEvent.setup();
    render(
      <HorseRiderRulesClient
        showId="s1"
        initial={{
          ...RULES,
          answered: true,
          horses_per_rider: 'division',
          limits: [{ rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 4 }],
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Numbers for 2 divisions — 1 set/ }));
    const sr = screen.getByLabelText('Horses per rider in Sr.');
    await user.clear(sr);
    await user.type(sr, '0');
    await user.click(screen.getByRole('button', { name: /click to collapse divisions/ }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 99/);
    expect(screen.getByLabelText('Horses per rider in Sr.')).toBeTruthy();
  });

  it('keeps the numbers of a choice it is not using', async () => {
    const user = userEvent.setup();
    render(
      <HorseRiderRulesClient
        showId="s1"
        initial={{
          ...RULES,
          answered: true,
          horses_per_rider: 'division',
          limits: [{ rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 4 }],
        }}
      />,
    );
    await user.click(screen.getAllByLabelText('No Rules (default)')[0]);
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({
      horses_per_rider: 'none',
      riders_per_horse: 'none',
      limits: [{ rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 4 }],
    });
  });

  it('an answered show with nothing changed has nothing to save', () => {
    render(<HorseRiderRulesClient showId="s1" initial={{ ...RULES, answered: true }} />);
    expect(screen.queryByText(/Not saved yet/)).toBeNull();
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(true);
  });
});
