// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react';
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

// A class whose division does not let in this rider's status (`status_refusal`,
// `backend/rider_status.py`, migration 229) is greyed out the same way.
describe("a class closed to the rider's status", () => {
  it('is listed greyed out with the reason, and cannot be ticked', () => {
    const reason = 'The Amateur division is for Amateur/Non-Pro riders. Your rider status is Open.';
    render(
      <AddClassEntry
        showId="s1"
        classes={[cls('c-am', '12', 'Amateur Trail', { status_refusal: reason }), cls('c-open', '4', 'Open Trail')]}
        horses={[{ id: 'h1', name: 'Dusty' }]}
        existingEntries={[]}
        onAdded={jest.fn()}
      />,
    );
    const amateur = screen.getByRole('checkbox', { name: /Amateur Trail/ }) as HTMLInputElement;
    expect(amateur.disabled).toBe(true);
    expect(screen.getByText(reason)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /Open Trail/ }) as HTMLInputElement).disabled).toBe(false);
  });
});
