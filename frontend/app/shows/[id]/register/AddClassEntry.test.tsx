// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import AddClassEntry from './AddClassEntry';
import type { PreviewClass } from './types';

// A class whose division's rider ages this exhibitor is outside is listed,
// greyed out and not tickable, with the reason the preview sent
// (`age_refusal`, `backend/division_ages.py`). The entry door refuses it anyway;
// a class missing from the list would read as the show having pulled it.

const REASON = 'The Youth (14-18) division is for riders aged 14 to 18 on January 1, 2027. You are 13 then.';

function cls(id: string, number: string, name: string, extra: Partial<PreviewClass> = {}): PreviewClass {
  return {
    id,
    class_number: number,
    class_name: name,
    class_date: '2027-03-05',
    score_type: 'rail',
    entry_fee_cents: 2500,
    entered_by_qualification: false,
    sanctioning_codes: [],
    sanction_cents: 0,
    ...extra,
  };
}

function draw() {
  render(
    <AddClassEntry
      showId="s1"
      classes={[cls('c-open', '4', 'Open Trail'), cls('c-youth', '5', 'Youth Trail', { age_refusal: REASON })]}
      horses={[{ id: 'h1', name: 'Dusty' }]}
      existingEntries={[]}
      onAdded={jest.fn()}
    />,
  );
}

describe("a class outside the rider's ages", () => {
  it('is listed greyed out with the reason, and cannot be ticked', async () => {
    const user = userEvent.setup();
    draw();
    const youth = screen.getByRole('checkbox', { name: /Youth Trail/ }) as HTMLInputElement;
    expect(youth.disabled).toBe(true);
    expect(screen.getByText(REASON)).toBeTruthy();
    await user.click(screen.getByText('Youth Trail'));
    expect(youth.checked).toBe(false);

    const open = screen.getByRole('checkbox', { name: /Open Trail/ }) as HTMLInputElement;
    expect(open.disabled).toBe(false);
    await user.click(open);
    expect(open.checked).toBe(true);
    expect(screen.getByRole('button', { name: /^Enter class/ })).toBeTruthy();
  });

  it('leaves every class open where the preview sends no reason', () => {
    render(
      <AddClassEntry
        showId="s1"
        classes={[cls('c-youth', '5', 'Youth Trail', { age_refusal: null })]}
        horses={[{ id: 'h1', name: 'Dusty' }]}
        existingEntries={[]}
        onAdded={jest.fn()}
      />,
    );
    expect((screen.getByRole('checkbox', { name: /Youth Trail/ }) as HTMLInputElement).disabled).toBe(false);
  });
});

// A class's price may be charged once for all the classes at it (migration 259): what an
// entry adds then depends on what else they enter, so it is said and never added up.
describe('a class priced per horse', () => {
  it('says so, and is not added to what the ticked classes come to', async () => {
    const user = userEvent.setup();
    const perHorse = { entry_fee_cents: 5000, entry_fee_unit: 'per_horse', entry_cents: 0 };
    render(
      <AddClassEntry
        showId="s1"
        classes={[
          cls('c1', '4', 'Open Trail'),
          cls('c2', '5', 'Paint Trail', perHorse),
          cls('c3', '6', 'Paint Halter', perHorse),
          cls('c4', '7', 'Paint Rail', { entry_fee_cents: 900, entry_fee_unit: 'per_judge_per_entry', entry_cents: 3600 }),
        ]}
        horses={[{ id: 'h1', name: 'Dusty' }]}
        existingEntries={[]}
        onAdded={jest.fn()}
      />,
    );
    expect(screen.getAllByText('$50.00 per horse')).toHaveLength(2);
    expect(screen.getByText('$36.00')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: /Paint Trail/ }));
    await user.click(screen.getByRole('checkbox', { name: /Paint Halter/ }));
    expect(screen.getByText('$50.00 per horse, charged once')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /Open Trail/ }));
    expect(screen.getByText('$25.00 added to your bill · $50.00 per horse, charged once')).toBeTruthy();
  });
});

// A class this rider's entries rule out under the show's class conflicts
// (`conflict_refusal`, migration 228) is greyed out the same way.
describe("a class the rider's entries rule out", () => {
  it('is listed greyed out with the reason, and cannot be ticked', () => {
    const conflict =
      'You are already entered in a Walk-Trot class. At this show the same rider cannot enter both a Walk-Trot class and any other class.';
    render(
      <AddClassEntry
        showId="s1"
        classes={[cls('c-lope', '7', 'Youth Western Pleasure', { conflict_refusal: conflict })]}
        horses={[{ id: 'h1', name: 'Dusty' }]}
        existingEntries={[]}
        onAdded={jest.fn()}
      />,
    );
    const lope = screen.getByRole('checkbox', { name: /Youth Western Pleasure/ }) as HTMLInputElement;
    expect(lope.disabled).toBe(true);
    expect(screen.getByText(conflict)).toBeTruthy();
  });
});

// Levels (migration 240): a class that asks about the horse's level, where
// nothing on file answers it, is entered only once the rider answers it here.
// The rider's own question is asked and may be left.
describe('a class that asks about levels', () => {
  const rookie = cls('c-rookie', '12', 'Amateur Western Pleasure Rookie', {
    levels: {
      association_id: 'aqha',
      association_code: 'AQHA',
      level: 'rookie',
      division: 'Amateur',
      class_key: 'WESTERN PLEASURE',
      class_name: 'Western Pleasure',
      asks_exhibitor: true,
      asks_horse: true,
    },
  });

  it('holds the entry until the horse question is answered, and sends the answer', async () => {
    const user = userEvent.setup();
    const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ created_entries: [] }) }));
    global.fetch = fetchMock as unknown as typeof fetch;
    render(
      <AddClassEntry
        showId="s1"
        classes={[rookie]}
        horses={[{ id: 'h1', name: 'Dusty', owns_horse: false }]}
        existingEntries={[]}
        knownLevels={[]}
        levelYear={2027}
        onAdded={jest.fn()}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: /Western Pleasure Rookie/ }));
    expect(screen.getByText('Is Dusty eligible for AQHA Rookie in Western Pleasure for 2027?')).toBeTruthy();
    expect(screen.getByText('Are you eligible for AQHA Rookie in Western Pleasure for 2027?')).toBeTruthy();
    expect(screen.getByText(/kept for this show only/)).toBeTruthy();
    const enter = screen.getByRole('button', { name: /^Enter class/ }) as HTMLButtonElement;
    expect(enter.disabled).toBe(true);

    const horseQuestion = screen.getByRole('group', { name: /Is Dusty eligible/ });
    await user.click(within(horseQuestion).getByLabelText('Yes'));
    expect(enter.disabled).toBe(false);
    await user.click(enter);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.level_answers).toEqual([
      {
        association_id: 'aqha',
        subject: 'horse',
        horse_id: 'h1',
        division: null,
        class_key: 'WESTERN PLEASURE',
        level: 'rookie',
        eligible: true,
      },
    ]);
  });

  it('asks nothing that the profiles already answer', async () => {
    const user = userEvent.setup();
    const known = (subject: 'exhibitor' | 'horse', horse_id: string | null) => ({
      association_id: 'aqha',
      subject,
      horse_id,
      division: null,
      class_key: 'WESTERN PLEASURE',
      level: 'rookie' as const,
      eligible: true,
      source: 'profile',
    });
    render(
      <AddClassEntry
        showId="s1"
        classes={[rookie]}
        horses={[{ id: 'h1', name: 'Dusty', owns_horse: true }]}
        existingEntries={[]}
        knownLevels={[known('exhibitor', null), known('horse', 'h1')]}
        levelYear={2027}
        onAdded={jest.fn()}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: /Western Pleasure Rookie/ }));
    expect(screen.queryByText(/eligible for AQHA Rookie/)).toBeNull();
    expect((screen.getByRole('button', { name: /^Enter class/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});
