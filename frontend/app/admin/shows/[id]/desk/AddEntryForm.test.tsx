// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AddEntryForm from './AddEntryForm';
import type { Desk, DeskClass, DeskExhibitor } from './types';

const person = (id: string, name: string, detailsShared: boolean) =>
  ({
    exhibitor_id: id,
    exhibitor_name: name,
    back_number: null,
    back_numbers: [],
    entries: [],
    horses: [],
    side_pot_ids: [],
    details_shared: detailsShared,
  }) as unknown as DeskExhibitor;

const TRAIL = {
  id: 'class-1',
  class_number: '14',
  class_name: 'Trail',
  class_date: '2026-06-01',
  status: 'OPEN',
} as unknown as DeskClass;

const draw = (...exhibitors: DeskExhibitor[]) => {
  const desk = { exhibitors, classes: [TRAIL], side_pots: [], futurities: [] } as unknown as Desk;
  render(<AddEntryForm showId="show-1" desk={desk} cls={TRAIL} onAdded={async () => {}} />);
};

describe('filling a class', () => {
  it('leaves out somebody who never registered for this show, and says why', () => {
    draw(person('ex-1', 'Pat Lee', false), person('ex-2', 'Sam Reed', true));
    fireEvent.focus(screen.getByRole('combobox', { name: 'Exhibitor' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Sam Reed']);
    expect(screen.getByText(/Pat Lee isn’t listed because they haven’t registered for this show/)).toBeTruthy();
  });

  it('says nothing about it when everybody registered', () => {
    draw(person('ex-2', 'Sam Reed', true));
    expect(screen.queryByText(/listed because/)).toBeNull();
  });

  it('does not say everyone is in when the only people left cannot be entered', () => {
    draw(person('ex-1', 'Pat Lee', false), person('ex-3', 'Lee Moss', false));
    expect(screen.getByPlaceholderText('Nobody else can be entered')).toBeTruthy();
    expect(screen.getByText(/2 people on the roster aren’t listed/)).toBeTruthy();
  });
});

// A division's rider ages (`lib/division-ages.ts`): a class whose ages the rider
// is outside is greyed out with the reason, and stays tickable -- the press is
// refused, and the office may enter them anyway.
describe("a class outside the rider's ages", () => {
  const YOUTH_TRAIL = {
    id: 'class-2',
    class_number: '15',
    class_name: 'Youth Trail',
    class_date: '2026-06-01',
    status: 'OPEN',
    division_name: 'Youth',
    age_rule: {
      age_min: 14,
      age_max: 18,
      counted_on: '2027-01-01',
      age_as_of: 'date',
      words: 'for riders aged 14 to 18 on January 1, 2027',
    },
  } as unknown as DeskClass;
  const REASON = 'The Youth division is for riders aged 14 to 18 on January 1, 2027. Sam Reed is 13 then.';
  const born = (dateOfBirth: string | null) =>
    ({
      ...person('ex-2', 'Sam Reed', true),
      contact: { has_any: false, date_of_birth: dateOfBirth },
    }) as unknown as DeskExhibitor;
  const horses = () => {
    global.fetch = jest.fn(
      async () => ({ ok: true, json: async () => [{ id: 'h1', name: 'Dusty' }] }) as Response,
    ) as unknown as typeof fetch;
  };

  it("greys it out on the exhibitor's panel with the reason, still tickable", async () => {
    horses();
    const rider = born('2013-06-01');
    const desk = {
      exhibitors: [rider],
      classes: [TRAIL, YOUTH_TRAIL],
      side_pots: [],
      futurities: [],
    } as unknown as Desk;
    render(<AddEntryForm showId="show-1" desk={desk} exhibitor={rider} onAdded={async () => {}} />);
    expect(await screen.findByText(`${REASON} The office may still enter them.`)).toBeTruthy();
    const youth = screen.getByRole('checkbox', { name: /Youth Trail/ }) as HTMLInputElement;
    expect(youth.disabled).toBe(false);
    expect((youth.closest('label') as HTMLElement).style.opacity).toBe('0.6');
    fireEvent.click(youth);
    expect(youth.checked).toBe(true);
    const trail = screen.getByRole('checkbox', { name: /^14 Trail/ }) as HTMLInputElement;
    expect((trail.closest('label') as HTMLElement).style.opacity).toBe('');
  });

  it('says a date of birth is missing, which the press is refused for too', async () => {
    horses();
    const rider = born(null);
    const desk = { exhibitors: [rider], classes: [YOUTH_TRAIL], side_pots: [], futurities: [] } as unknown as Desk;
    render(<AddEntryForm showId="show-1" desk={desk} exhibitor={rider} onAdded={async () => {}} />);
    expect(
      await screen.findByText(/Sam Reed has no date of birth on file\. The office may still enter them\./),
    ).toBeTruthy();
  });

  it('says so once somebody outside the ages is picked for the class', async () => {
    horses();
    const rider = born('2013-06-01');
    const desk = { exhibitors: [rider], classes: [YOUTH_TRAIL], side_pots: [], futurities: [] } as unknown as Desk;
    render(<AddEntryForm showId="show-1" desk={desk} cls={YOUTH_TRAIL} onAdded={async () => {}} />);
    expect(screen.queryByText(REASON, { exact: false })).toBeNull();
    fireEvent.focus(screen.getByRole('combobox', { name: 'Exhibitor' }));
    fireEvent.mouseDown(screen.getByRole('option', { name: /Sam Reed/ }));
    expect(screen.getByText(`${REASON} The office may still enter them.`)).toBeTruthy();
    // Their horses load once they are picked.
    await waitFor(() => expect(screen.queryByPlaceholderText('Loading horses…')).toBeNull());
  });
});
