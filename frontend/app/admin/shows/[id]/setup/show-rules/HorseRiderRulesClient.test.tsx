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
import { LayoutModeProvider } from '@/components/LayoutMode';

// `useRouter` needs an app router mounted. A context with the one call the
// component makes (`refresh`, after a save) stands in for it.
const ROUTER = { refresh: () => undefined } as unknown as AppRouterInstance;
// An office setup step, so drawn as the office sees it: the desktop layout,
// whose toggles say "click to show".
const render = (ui: ReactElement) =>
  renderDom(
    <LayoutModeProvider layout="desktop">
      <AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>
    </LayoutModeProvider>,
  );

const RULES: HorseRiderRules = {
  answered: false,
  horses_per_rider: 'none',
  riders_per_horse: 'none',
  horses_per_rider_each: false,
  horses_per_rider_count: null,
  riders_per_horse_each: false,
  riders_per_horse_count: null,
  horse_more_than_once: false,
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
  classes: [
    { id: 'c-1', label: 'Class 1 (Barrels)', high_point_eligible: true, horse_more_than_once: false },
    { id: 'c-90', label: 'Class 90 (Egg & Spoon)', high_point_eligible: false, horse_more_than_once: false },
  ],
};

/** What a save sends with nothing chosen: every test changes what it sets. */
const BODY = {
  horses_per_rider: 'none',
  riders_per_horse: 'none',
  horses_per_rider_each: false,
  horses_per_rider_count: null,
  riders_per_horse_each: false,
  riders_per_horse_count: null,
  limits: [],
  horse_more_than_once: false,
  horse_more_than_once_classes: [],
  classes_per_horse_day: null,
  classes_per_horse_show: null,
  conflicts: [],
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

const SAVE = /^save$/i;

describe('HorseRiderRulesClient', () => {
  let puts: Put[];
  beforeEach(() => {
    puts = mockFetch();
  });

  it('starts with no rules in either section, and says it is not saved', () => {
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    expect(screen.getByRole('status').textContent).toMatch(/Not saved yet/);
    expect(screen.getByRole('heading', { name: 'Horses per Rider Rules' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Riders per Horse Rules' })).toBeTruthy();
    const none = screen.getAllByLabelText('No Rules (default) - Nothing will be enforced by GaitDesk') as HTMLInputElement[];
    expect(none).toHaveLength(2);
    expect(none.every((r) => r.checked)).toBe(true);
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('sets one number of horses per rider for all divisions', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division(?! per)/));
    // One number for all is the default; the list for each is not shown.
    expect((screen.getByLabelText(
          'Max number of horses allowed for one rider is the same for all divisions. Enter the Max number here:',
        ) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('button', { name: /Numbers for 2 divisions/ })).toBeNull();
    await user.type(screen.getByLabelText('Horses per rider in all divisions'), '2');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({ ...BODY, horses_per_rider: 'division', horses_per_rider_count: 2 });
  });

  it('asks for the one number of horses per rider for all events only once it is chosen', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Event/));
    expect(
      screen.getByText('Each event has a max number of horses per rider. Enter the max number of horses here:'),
    ).toBeTruthy();
    expect(screen.getByText('Max number of horses per rider depends on the event')).toBeTruthy();
    await user.click(screen.getByLabelText('Max number of horses per rider depends on the event'));
    expect(screen.getByText('Each event has a max number of horses per rider.')).toBeTruthy();
    expect(screen.queryByText(/Enter the max number of horses here/)).toBeNull();
    expect(
      screen.getByText('Max number of horses per rider depends on the event, Enter the max number for each event below'),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Numbers for 2 disciplines — 0 set.*click to show events/ }));
    expect(screen.getByRole('button', { name: /click to hide events/ })).toBeTruthy();
  });

  it('refuses one number for all that is not a number', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Riders per Horse per Event Type\/Discipline/));
    await user.type(screen.getByLabelText('Riders per horse in all event types/disciplines'), '100');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 99/);
  });

  it('sets a different number of horses per rider for each division, from a folded list', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division(?! per)/));
    // Each option asks for its number only once it is chosen.
    expect(screen.queryByText(/Enter the max number for each division below/)).toBeNull();
    await user.click(screen.getByLabelText("Max number of horses per rider depends on the rider's division"));
    expect(screen.getByText(/Enter the max number for each division below/)).toBeTruthy();
    expect(screen.queryByText(/Enter the Max number here/)).toBeNull();
    expect(screen.queryByLabelText('Horses per rider in all divisions')).toBeNull();
    expect(screen.queryByLabelText('Horses per rider in Jr. (11-13)')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Numbers for 2 divisions — 0 set.*click to show divisions/ }));
    expect(screen.getByText('Max #')).toBeTruthy();
    await user.type(screen.getByLabelText('Horses per rider in Jr. (11-13)'), '2');
    expect(screen.getByRole('button', { name: /Numbers for 2 divisions — 1 set.*click to hide divisions/ })).toBeTruthy();
    await user.type(screen.getByLabelText('Horses per rider in Sr.'), '3');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toBe('/api/shows/s1/horse-rider-rules');
    expect(puts[0].body).toEqual({
      ...BODY,
      horses_per_rider: 'division',
      horses_per_rider_each: true,
      limits: [
        { rule: 'horses_per_rider', division_id: 'd-jr', discipline_id: null, max_count: 2 },
        { rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 3 },
      ],
    });
  });

  it('sets a different number of riders per horse for each event type / discipline', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Riders per Horse per Event Type\/Discipline/));
    await user.click(screen.getByLabelText('A different number for each event type/discipline'));
    await user.click(screen.getByRole('button', { name: /click to show disciplines/ }));
    await user.type(screen.getByLabelText('Riders per horse in Barrel Racing'), '1');
    await user.type(screen.getByLabelText('Riders per horse in Pole Bending'), '2');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({
      ...BODY,
      riders_per_horse: 'discipline',
      riders_per_horse_each: true,
      limits: [
        { rule: 'riders_per_horse', division_id: null, discipline_id: 'e-barrels', max_count: 1 },
        { rule: 'riders_per_horse', division_id: null, discipline_id: 'e-poles', max_count: 2 },
      ],
    });
  });

  it('lists division and discipline pairs grouped by discipline', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division per Event/));
    expect(screen.getByLabelText('Max number of horses for one division per event:')).toBeTruthy();
    expect(screen.queryByText(/Enter the max number of horses allowed per division\/event below/)).toBeNull();
    await user.click(screen.getByLabelText('Max number of horses is different for each division and event.'));
    expect(
      screen.getByText(
        'Max number of horses is different for each division and event. Enter the max number of horses allowed per division/event below:',
      ),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: /3 division and discipline pairs.*click to show divisions and disciplines/ }),
    );
    await user.type(screen.getByLabelText('Horses per rider in Barrel Racing, Jr. (11-13)'), '1');
    await user.type(screen.getByLabelText('Horses per rider in Barrel Racing, Sr.'), '2');
    await user.type(screen.getByLabelText('Horses per rider in Pole Bending, Jr. (11-13)'), '3');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body.limits).toEqual([
      { rule: 'horses_per_rider', division_id: 'd-jr', discipline_id: 'e-barrels', max_count: 1 },
      { rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: 'e-barrels', max_count: 2 },
      { rule: 'horses_per_rider', division_id: 'd-jr', discipline_id: 'e-poles', max_count: 3 },
    ]);
  });

  it('refuses a box that is not a number, and opens the list it is in', async () => {
    const user = userEvent.setup();
    render(
      <HorseRiderRulesClient
        showId="s1" backNumberPer="exhibitor"
        initial={{
          ...RULES,
          answered: true,
          horses_per_rider: 'division',
          horses_per_rider_each: true,
          limits: [
            { rule: 'horses_per_rider', division_id: 'd-jr', discipline_id: null, max_count: 2 },
            { rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 4 },
          ],
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Numbers for 2 divisions — 2 set/ }));
    const sr = screen.getByLabelText('Horses per rider in Sr.');
    await user.clear(sr);
    await user.type(sr, '0');
    await user.click(screen.getByRole('button', { name: /click to hide divisions/ }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 99/);
    expect(screen.getByLabelText('Horses per rider in Sr.')).toBeTruthy();
  });

  it('refuses one number for all left blank: no limit is No Rules', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division(?! per)/));
    const box = screen.getByLabelText('Horses per rider in all divisions');
    expect(box.getAttribute('aria-invalid')).toBe('false');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toBe(
      'Horses per rider: enter a number for all divisions, or choose No Rules.',
    );
    expect(box.getAttribute('aria-invalid')).toBe('true');
  });

  it('refuses a number for each with a box left blank, and opens the list it is in', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Riders per Horse per Event Type\/Discipline/));
    await user.click(screen.getByLabelText('A different number for each event type/discipline'));
    await user.click(screen.getByRole('button', { name: /click to show disciplines/ }));
    await user.type(screen.getByLabelText('Riders per horse in Barrel Racing'), '1');
    await user.click(screen.getByRole('button', { name: /click to hide disciplines/ }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toBe(
      'Riders per horse: enter a number for each event type/discipline, or choose No Rules.',
    );
    expect(screen.getByLabelText('Riders per horse in Pole Bending').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Riders per horse in Barrel Racing').getAttribute('aria-invalid')).toBe('false');
  });

  it('keeps the numbers of a choice it is not using', async () => {
    const user = userEvent.setup();
    render(
      <HorseRiderRulesClient
        showId="s1" backNumberPer="exhibitor"
        initial={{
          ...RULES,
          answered: true,
          horses_per_rider: 'division',
          horses_per_rider_each: true,
          limits: [{ rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 4 }],
        }}
      />,
    );
    await user.click(screen.getAllByLabelText('No Rules (default) - Nothing will be enforced by GaitDesk')[0]);
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({
      ...BODY,
      horses_per_rider_each: true,
      limits: [{ rule: 'horses_per_rider', division_id: 'd-sr', discipline_id: null, max_count: 4 }],
    });
  });

  it('lets a horse into the ticked classes more than once, and marks the ones not in high point', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    expect(screen.getByRole('heading', { name: 'One Horse per Class Rule' })).toBeTruthy();
    const box = screen.getByLabelText(/Allow a horse more than once in some classes/) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.queryByLabelText('A horse more than once in Class 90 (Egg & Spoon)')).toBeNull();
    // Ticking the box with nothing ticked under it opens the class list.
    await user.click(box);
    expect(screen.getByRole('button', { name: /Allowed in 0 of 2 classes.*click to hide classes/ })).toBeTruthy();
    expect(screen.getByText('not in high point')).toBeTruthy();
    await user.click(screen.getByLabelText('A horse more than once in Class 90 (Egg & Spoon)'));
    expect(screen.getByRole('button', { name: /Allowed in 1 of 2 classes/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toMatchObject({ horse_more_than_once: true, horse_more_than_once_classes: ['c-90'] });
  });

  it('keeps the ticked classes when the box is cleared', async () => {
    const user = userEvent.setup();
    render(
      <HorseRiderRulesClient
        showId="s1" backNumberPer="exhibitor"
        initial={{
          ...RULES,
          answered: true,
          horse_more_than_once: true,
          classes: RULES.classes.map((c) => ({ ...c, horse_more_than_once: c.id === 'c-90' })),
        }}
      />,
    );
    expect(screen.getByRole('button', { name: /Allowed in 1 of 2 classes.*click to show classes/ })).toBeTruthy();
    await user.click(screen.getByLabelText(/Allow a horse more than once in some classes/));
    expect(screen.queryByRole('button', { name: /Allowed in/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toMatchObject({ horse_more_than_once: false, horse_more_than_once_classes: ['c-90'] });
  });

  it('an answered show with nothing changed has nothing to save', () => {
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={{ ...RULES, answered: true }} />);
    expect(screen.queryByText(/Not saved yet/)).toBeNull();
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('saves a changed back number on the show, and leaves answered rules alone', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={{ ...RULES, answered: true }} />);
    expect(screen.getByRole('heading', { name: 'Back Numbers' })).toBeTruthy();
    await user.click(screen.getByLabelText(/One per horse/));
    expect(screen.getByText(/Saving gives every entered horse a number now/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toEqual([{ url: '/api/shows/s1', body: { back_number_per: 'horse' } }]);
    expect((screen.getByRole('button', { name: SAVE }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('folds each box from its title to a line saying what it is set to', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="horse" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division(?! per)/));
    await user.type(screen.getByLabelText('Horses per rider in all divisions'), '3');

    const back = screen.getByRole('button', { name: 'Back Numbers' });
    expect(back.getAttribute('aria-expanded')).toBe('true');
    await user.click(back);
    expect(back.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText(/One per exhibitor and horse/)).toBeNull();
    expect(screen.getByText('One per horse')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'One Horse per Class Rule' }));
    expect(screen.getByText('One horse per class in every class')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Horses per Rider Rules' }));
    expect(screen.queryByLabelText('Horses per rider in all divisions')).toBeNull();
    expect(screen.getByText('Number of Horses per Rider per Division — 3 for all divisions')).toBeTruthy();

    // Folding keeps what was typed.
    await user.click(screen.getByRole('button', { name: 'Horses per Rider Rules' }));
    expect((screen.getByLabelText('Horses per rider in all divisions') as HTMLInputElement).value).toBe('3');
  });

  it('folds every box to its line once a save succeeds', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="horse" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division(?! per)/));
    await user.type(screen.getByLabelText('Horses per rider in all divisions'), '3');
    await user.click(screen.getByRole('button', { name: SAVE }));

    for (const title of ['Back Numbers', 'One Horse per Class Rule', 'Horses per Rider Rules', 'Riders per Horse Rules']) {
      expect(screen.getByRole('button', { name: title }).getAttribute('aria-expanded')).toBe('false');
    }
    expect(screen.getByText('Number of Horses per Rider per Division — 3 for all divisions')).toBeTruthy();
  });

  it('opens a folded box when a save is stopped by a number in it', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Riders per Horse per Event Type\/Discipline/));
    await user.type(screen.getByLabelText('Riders per horse in all event types/disciplines'), '100');
    await user.click(screen.getByRole('button', { name: 'Riders per Horse Rules' }));
    expect(screen.getByText(/not a number for all event types\/disciplines/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByLabelText('Riders per horse in all event types/disciplines')).toBeTruthy();
  });

  it('saves the back number and an unanswered show’s rules in one press', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="horse" initial={RULES} />);
    await user.click(screen.getByLabelText(/One per exhibitor and horse/));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts.map((p) => p.url)).toEqual(['/api/shows/s1', '/api/shows/s1/horse-rider-rules']);
    expect(puts[0].body).toEqual({ back_number_per: 'pair' });
    expect(puts[1].body).toEqual(BODY);
  });

  // ── Migration 228 ──────────────────────────────────────────────────────────

  it('sets one number of horses per rider for the whole show', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByLabelText(/^Number of Horses per Rider for the Whole Show/));
    // One number: there is no "a different number for each" to choose.
    expect(screen.queryByLabelText(/depends on/)).toBeNull();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toBe(
      'Horses per rider: enter a number for the whole show, or choose No Rules.',
    );
    await user.type(screen.getByLabelText('Horses per rider for the whole show'), '3');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({ ...BODY, horses_per_rider: 'show', horses_per_rider_count: 3 });
  });

  it('sets the most classes one horse goes in, a day and for the show; blank is no limit', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    expect(screen.getAllByPlaceholderText('No limit')).toHaveLength(2);
    await user.type(screen.getByLabelText('Most classes one horse goes in on one day'), '4');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({ ...BODY, classes_per_horse_day: 4 });
  });

  it('refuses a classes-per-horse number that is not 1 to 99', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.type(screen.getByLabelText('Most classes one horse goes in at this show'), '100');
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/1 to 99/);
  });

  it('adds a class conflict between two groups, for a horse', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByRole('button', { name: 'Add a rule' }));
    await user.click(screen.getByLabelText('Rule 1, first group: Jr. (11-13)'));
    // The second group is still empty: not saved.
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/rule 1: choose a division or event for the second group/);
    await user.click(screen.getByLabelText('Rule 1, second group: Barrel Racing'));
    await user.click(screen.getByLabelText('The same horse, whoever rides it'));
    expect(
      screen.getByText(
        'Rule 1: The same horse cannot be shown in both a Jr. class and a Barrel Racing class, whoever rides it',
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({
      ...BODY,
      conflicts: [
        {
          applies_to: 'horse',
          a_division_ids: ['d-jr'],
          a_discipline_ids: [],
          b_every_other: false,
          b_division_ids: [],
          b_discipline_ids: ['e-barrels'],
        },
      ],
    });
  });

  it('a conflict with every other class sends no second group, and a division may not be in both', async () => {
    const user = userEvent.setup();
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={RULES} />);
    await user.click(screen.getByRole('button', { name: 'Add a rule' }));
    await user.click(screen.getByLabelText('Rule 1, first group: Sr.'));
    await user.click(screen.getByLabelText('Rule 1, second group: Sr.'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(screen.getByRole('alert').textContent).toMatch(/can't be in both groups/);
    await user.click(screen.getByLabelText('Every other class'));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body).toEqual({
      ...BODY,
      conflicts: [
        {
          applies_to: 'rider',
          a_division_ids: ['d-sr'],
          a_discipline_ids: [],
          b_every_other: true,
          b_division_ids: [],
          b_discipline_ids: [],
        },
      ],
    });
  });

  it('removes a conflict', async () => {
    const user = userEvent.setup();
    const initial = {
      ...RULES,
      answered: true,
      conflicts: [
        {
          applies_to: 'rider' as const,
          a_division_ids: ['d-jr'],
          a_discipline_ids: [],
          b_every_other: true,
          b_division_ids: [],
          b_discipline_ids: [],
        },
      ],
    };
    render(<HorseRiderRulesClient showId="s1" backNumberPer="exhibitor" initial={initial} />);
    expect(screen.getByText('Rule 1: The same rider cannot enter both a Jr. class and any other class')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(puts[0].body.conflicts).toEqual([]);
  });
});
