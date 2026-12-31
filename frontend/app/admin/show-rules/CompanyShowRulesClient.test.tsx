// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render as renderDom, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';

import { LayoutModeProvider } from '@/components/LayoutMode';
import type { CompanyShowRules } from '@/lib/show-rules';
import CompanyShowRulesClient from './CompanyShowRulesClient';

const render = (ui: ReactElement) => renderDom(<LayoutModeProvider layout="desktop">{ui}</LayoutModeProvider>);
const SAVE = /^save$/i;

const EMPTY: CompanyShowRules = {
  divisions: [],
  disciplines: [],
  classes: [],
  horses_riders: {
    answered: false,
    back_number_per: 'exhibitor',
    horses_per_rider: 'none',
    riders_per_horse: 'none',
    horses_per_rider_each: false,
    horses_per_rider_count: null,
    riders_per_horse_each: false,
    riders_per_horse_count: null,
    horse_more_than_once: false,
    classes_per_horse_day: null,
    classes_per_horse_show: null,
    conflicts: [],
    limits: [],
  },
  entry_requirements: { requires_membership_card_check: true, requires_registration_papers_check: true },
  judging: { places_required: null, ties_must_be_broken: false },
  updated_at: null,
  updated_by_name: null,
};

const division = (id: string, name: string) => ({
  id,
  name,
  label: name,
  age_min: null,
  age_max: null,
  age_as_of: 'date' as const,
  age_date_month: 1,
  age_date_day: 1,
  age_date_year_before: false,
  requires_relationship_to_owner: false,
  attestation_text: null,
});

const WITH_LISTS: CompanyShowRules = {
  ...EMPTY,
  divisions: [division('d-am', 'Amateur'), division('d-youth', 'Youth')],
  disciplines: [
    { id: 'e-wp', name: 'Western Pleasure', default_score_type: 'placement' },
    { id: 'e-trail', name: 'Trail', default_score_type: 'pattern' },
  ],
};

type Call = { part: string; body: Record<string, unknown> };

/** jsdom has no `structuredClone`; the page is plain JSON. */
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The organization's backend: the page it holds, and what each save did. */
function mockBackend(start: CompanyShowRules): Call[] {
  const calls: Call[] = [];
  let page = copy(start);
  global.fetch = jest.fn(async (input: unknown, init?: unknown) => {
    const part = String(input).split('/').pop()!;
    const body = JSON.parse(String((init as { body: string }).body)) as Record<string, unknown>;
    calls.push({ part, body });
    if (part === 'horses-riders') {
      page = {
        ...page,
        horses_riders: { ...page.horses_riders, ...body, answered: true } as CompanyShowRules['horses_riders'],
      };
    } else if (part === 'judging') {
      page = { ...page, judging: body as CompanyShowRules['judging'] };
    }
    const answer = copy(page);
    return { ok: true, status: 200, json: async () => answer } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

const draw = (initial: CompanyShowRules, tab: 'horses' | 'entry' | 'judging' = 'horses') =>
  render(<CompanyShowRulesClient companyId="co-1" initial={initial} initialTab={tab} />);

describe('CompanyShowRulesClient', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/show-rules');
  });

  it('has the three tabs, and remembers the one open in the address', async () => {
    const user = userEvent.setup();
    mockBackend(EMPTY);
    draw(EMPTY);
    // The lists are a page of their own (`/admin/divisions-events`).
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Horses & Riders',
      'Entry Requirements',
      'Judging & Results',
    ]);
    await user.click(screen.getByRole('tab', { name: 'Judging & Results' }));
    expect(screen.getByRole('tab', { name: 'Judging & Results' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Places Required' })).toBeTruthy();
    expect(window.location.search).toBe('?tab=judging');
  });

  it('opens each tab on the rules as last saved', async () => {
    const user = userEvent.setup();
    mockBackend(WITH_LISTS);
    draw(WITH_LISTS, 'judging');
    await user.click(screen.getByLabelText('Each judge places at least'));
    await user.type(screen.getByLabelText('Places each judge must give'), '4');
    await user.click(screen.getByRole('button', { name: SAVE }));
    await user.click(screen.getByRole('tab', { name: 'Entry Requirements' }));
    await user.click(screen.getByRole('tab', { name: 'Judging & Results' }));
    expect((screen.getByLabelText('Places each judge must give') as HTMLInputElement).value).toBe('4');
  });

  it('says where the divisions come from when the organization has none', async () => {
    const user = userEvent.setup();
    mockBackend(EMPTY);
    draw(EMPTY, 'entry');
    expect(screen.getByText(/Add them on the Divisions & Events page/)).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Horses & Riders' }));
    expect(screen.getByRole('heading', { name: 'Horses per Rider Rules' })).toBeTruthy();
  });

  it('sets numbers per division per event with blanks for no limit, and sends the back number with them', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(WITH_LISTS);
    draw(WITH_LISTS, 'horses');
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division per Event/));
    await user.click(screen.getByLabelText('Max number of horses is different for each division and event.'));
    expect(screen.getByText('Leave a division blank under an event for no limit there.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: SAVE }));
    expect(calls).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/at least one division and event/);

    // The refusal opened the list of pairs: every division under every event.
    expect(
      screen.getByRole('button', { name: /Numbers for 4 division and discipline pairs — 0 set.*hide/ }),
    ).toBeTruthy();
    // A blank pair is no limit, so none is marked.
    expect(screen.getAllByRole('spinbutton').filter((box) => box.getAttribute('aria-invalid') === 'true')).toHaveLength(
      0,
    );
    await user.type(screen.getByLabelText('Horses per rider in Trail, Youth'), '2');
    await user.click(screen.getByRole('radio', { name: /One per horse/ }));
    await user.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].part).toBe('horses-riders');
    expect(calls[0].body).toMatchObject({
      back_number_per: 'horse',
      horses_per_rider: 'division_discipline',
      horses_per_rider_each: true,
      limits: [{ rule: 'horses_per_rider', division_id: 'd-youth', discipline_id: 'e-trail', max_count: 2 }],
    });
    expect(calls[0].body).not.toHaveProperty('horse_more_than_once_classes');
  });

  it('says whose a division and an event are where two associations have the name, and sets each its own rules', async () => {
    const user = userEvent.setup();
    const from = <T extends object>(association_code: string, row: T) => ({ ...row, association_code });
    const trail = (id: string) => ({ id, name: 'Trail', default_score_type: 'pattern' });
    const page: CompanyShowRules = {
      ...EMPTY,
      divisions: [
        from('APHA', { ...division('d-apha', 'Amateur'), age_min: 19 }),
        from('AQHA', division('d-aqha', 'Amateur')),
        division('d-fry', 'Small Fry'),
      ],
      disciplines: [
        from('APHA', trail('e-apha')),
        from('AQHA', trail('e-aqha')),
        { id: 'e-costume', name: 'Costume', default_score_type: 'placing' },
      ],
    };
    const calls = mockBackend(page);
    draw(page, 'horses');
    await user.click(screen.getByLabelText(/^Number of Horses per Rider per Division per Event/));
    await user.click(screen.getByLabelText('Max number of horses is different for each division and event.'));
    // An association's division goes with its own events, and the organization's with its own:
    // no class is in one's division and another's event.
    await user.click(screen.getByRole('button', { name: /Numbers for 3 division and discipline pairs/ }));
    expect(screen.getAllByLabelText(/^Horses per rider in /).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Horses per rider in Trail (APHA), Amateur (APHA, 19 & Over)',
      'Horses per rider in Trail (AQHA), Amateur (AQHA)',
      'Horses per rider in Costume, Small Fry',
    ]);
    await user.type(screen.getByLabelText('Horses per rider in Trail (AQHA), Amateur (AQHA)'), '2');
    await user.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.limits).toEqual([
      { rule: 'horses_per_rider', division_id: 'd-aqha', discipline_id: 'e-aqha', max_count: 2 },
    ]);

    await user.click(screen.getByRole('tab', { name: 'Entry Requirements' }));
    for (const label of ['Amateur (APHA, 19 & Over)', 'Amateur (AQHA)', 'Small Fry']) {
      expect(screen.getByLabelText(`${label}: exhibitors sign a statement`)).toBeTruthy();
    }
  });

  it('leaves the classes a horse may go more than once in to each show', async () => {
    const user = userEvent.setup();
    mockBackend(WITH_LISTS);
    draw(WITH_LISTS, 'horses');
    await user.click(screen.getByLabelText(/Allow a horse more than once in some classes/));
    expect(screen.getByText('Each show picks the classes on its own Show Rules step.')).toBeTruthy();
    expect(screen.queryByText(/This show has no classes yet/)).toBeNull();
  });

  it('saves Judging & Results', async () => {
    const user = userEvent.setup();
    const calls = mockBackend(WITH_LISTS);
    draw(WITH_LISTS, 'judging');
    await user.click(screen.getByLabelText('Each judge places at least'));
    await user.type(screen.getByLabelText('Places each judge must give'), '5');
    await user.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ part: 'judging', body: { places_required: 5, ties_must_be_broken: false } });
  });
});
