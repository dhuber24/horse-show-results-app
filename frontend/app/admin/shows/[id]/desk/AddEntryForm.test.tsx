// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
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
