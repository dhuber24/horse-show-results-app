// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';

import ShowbillDocument, { type ShowbillClassRow } from './ShowbillDocument';

/**
 * The generated show bill says whose each class is (the owner, 2026-12-30: "all classes
 * either have the association code or none (for open classes)"), and prints an event once
 * over all of its classes, whichever association's they are.
 */
const row = (class_number: string, class_name: string, whose: Partial<ShowbillClassRow>): ShowbillClassRow => ({
  id: class_number,
  class_number,
  class_name,
  class_date: '2027-03-05',
  discipline_name: null,
  division_name: null,
  ring_name: null,
  entry_fee_cents: 2000,
  sanctioning_codes: [],
  ...whose,
});
const trail = (code: string | null, name = 'Trail') => ({
  discipline_name: name,
  event_name: 'Trail',
  association_code: code,
});

const CLASSES = [
  row('80', 'Amateur Trail', { ...trail('AQHA', 'Trail (AQHA)'), division_name: 'Amateur (AQHA)' }),
  row('80N', 'Amateur Trail NSBA', {
    ...trail('NSBA', 'Trail (NSBA)'),
    division_name: 'Amateur (NSBA)',
    sanctioning_codes: ['NSBA'],
  }),
  row('84', 'All Breed Trail', { ...trail(null), division_name: 'All Breed' }),
  row('85', 'Amateur Reining', {
    discipline_name: 'Reining',
    event_name: 'Reining',
    association_code: 'AQHA',
    division_name: 'Amateur (AQHA)',
  }),
];

const draw = (classes: ShowbillClassRow[]) =>
  render(
    <ShowbillDocument
      show={{ name: 'Winter Circuit', start_date: '2027-03-05', end_date: '2027-03-05', breed_association_code: 'AQHA' }}
      classes={classes}
      judges={[]}
      fees={[]}
    />,
  );
const cells = () => screen.getAllByRole('row').map((r) => within(r).getAllByRole('cell')[1].textContent);

describe('the classes on a generated show bill', () => {
  it('are under one heading for an event, and each is marked with its association', () => {
    draw(CLASSES);
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Trail', 'Reining']);
    expect(cells()).toEqual([
      'Amateur TrailAQHAAmateur',
      'Amateur Trail NSBANSBAAmateur',
      'All Breed TrailAll Breed',
      'Amateur ReiningAQHAAmateur',
    ]);
  });

  it('are not marked where every one is the same association’s', () => {
    draw([CLASSES[0], CLASSES[3]]);
    expect(cells()).toEqual(['Amateur TrailAmateur', 'Amateur ReiningAmateur']);
  });
});
