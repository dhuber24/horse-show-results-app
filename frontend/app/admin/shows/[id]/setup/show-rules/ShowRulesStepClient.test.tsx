// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactElement } from 'react';

import { LayoutModeProvider } from '@/components/LayoutMode';
import type { EntryRequirements } from '@/lib/show-rules';
import type { HorseRiderRules } from './HorseRiderRulesClient';
import ShowRulesStepClient from './ShowRulesStepClient';

const refresh = jest.fn();
const ROUTER = { refresh } as unknown as AppRouterInstance;
const render = (ui: ReactElement) =>
  renderDom(
    <LayoutModeProvider layout="desktop">
      <AppRouterContext.Provider value={ROUTER}>{ui}</AppRouterContext.Provider>
    </LayoutModeProvider>,
  );
const SAVE = /^save$/i;
const PLACES_OFF = 'Off — a class is posted with however many places the judge gives.';

const RULES: HorseRiderRules = {
  answered: true,
  horses_per_rider: 'none',
  riders_per_horse: 'none',
  horses_per_rider_each: false,
  horses_per_rider_count: null,
  riders_per_horse_each: false,
  riders_per_horse_count: null,
  horse_more_than_once: false,
  limits: [],
  divisions: [{ id: 'd-am', name: 'Amateur', class_count: 3 }],
  disciplines: [{ id: 'e-trail', name: 'Trail', class_count: 3 }],
  pairs: [{ division_id: 'd-am', discipline_id: 'e-trail', class_count: 3 }],
  classes: [],
};
const ENTRY: EntryRequirements = {
  show_start_date: '2027-03-05',
  requires_membership_card_check: true,
  requires_registration_papers_check: true,
  divisions: [
    {
      id: 'd-am',
      name: 'Amateur',
      label: 'Amateur',
      age_min: null,
      age_max: null,
      age_as_of: 'date',
      age_date_month: 1,
      age_date_day: 1,
      age_date_year_before: false,
      requires_relationship_to_owner: false,
      attestation_text: null,
      required_card: null,
      rider_statuses: null,
    },
  ],
};

type Call = { method: string; url: string; body: Record<string, unknown> };

function mockFetch(): Call[] {
  const calls: Call[] = [];
  global.fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const opts = init as { method: string; body: string };
    const body = JSON.parse(opts.body) as Record<string, unknown>;
    calls.push({ method: opts.method, url: String(url), body });
    const answer = String(url).endsWith('/entry-requirements')
      ? { ...ENTRY, ...body, divisions: ENTRY.divisions.map((d) => ({ ...d, ...(body.divisions as object[])[0] })) }
      : { id: 's1', name: 'Fall Classic', ...body };
    return { ok: true, status: 200, json: async () => answer } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

const draw = (tab: 'horses' | 'entry' | 'judging') =>
  render(
    <ShowRulesStepClient
      showId="s1"
      initialTab={tab}
      rules={RULES}
      backNumberPer="exhibitor"
      entry={ENTRY}
      judging={{ places_required: 7, ties_must_be_broken: true }}
    />,
  );

describe('ShowRulesStepClient', () => {
  let calls: Call[];
  beforeEach(() => {
    refresh.mockReset();
    calls = mockFetch();
    window.history.replaceState(null, '', '/admin/shows/s1/setup/show-rules');
  });

  it("has the show's three rule tabs; its lists are a step of their own", async () => {
    const user = userEvent.setup();
    draw('horses');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Horses & Riders',
      'Entry Requirements',
      'Judging & Results',
    ]);
    expect(screen.getByRole('heading', { name: 'Horses per Rider Rules' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Entry Requirements' }));
    expect(screen.getByRole('heading', { name: 'What Each Division Asks For' })).toBeTruthy();
    expect(window.location.search).toBe('?tab=entry');
  });

  it("saves the show's own Judging & Results on the show", async () => {
    const user = userEvent.setup();
    draw('judging');
    expect((screen.getByLabelText('Places each judge must give') as HTMLInputElement).value).toBe('7');
    const placesOff = screen.getByLabelText(PLACES_OFF);
    await user.click(placesOff);
    await user.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: 'PATCH',
      url: '/api/shows/s1',
      body: { places_required: null, ties_must_be_broken: true },
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("saves the show's own Entry Requirements", async () => {
    const user = userEvent.setup();
    draw('entry');
    await user.click(screen.getByLabelText("Amateur: ask the rider's relationship to the horse's owner"));
    await user.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].method).toBe('PUT');
    expect(calls[0].url).toBe('/api/shows/s1/entry-requirements');
    expect(calls[0].body.divisions).toEqual([
      {
        id: 'd-am',
        age_as_of: 'date',
        age_date_month: 1,
        age_date_day: 1,
        age_date_year_before: false,
        requires_relationship_to_owner: true,
        attestation_text: null,
        required_card: null,
        rider_statuses: null,
      },
    ]);
  });

  it('keeps what a tab saved when it is opened again', async () => {
    const user = userEvent.setup();
    draw('judging');
    const placesOff = screen.getByLabelText(PLACES_OFF);
    await user.click(placesOff);
    await user.click(screen.getByRole('button', { name: SAVE }));
    await screen.findByText('Saved.');
    await user.click(screen.getByRole('tab', { name: 'Horses & Riders' }));
    await user.click(screen.getByRole('tab', { name: 'Judging & Results' }));
    const off = screen.getByLabelText(PLACES_OFF) as HTMLInputElement;
    expect(off.checked).toBe(true);
  });
});
