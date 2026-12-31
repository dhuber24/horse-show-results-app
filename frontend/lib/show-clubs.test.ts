import { describe, expect, it } from '@jest/globals';
import { goesWithClub, type ShowClub } from './show-clubs';

const club = (over: Partial<ShowClub>): ShowClub => ({
  association_id: 'a-nsba',
  code: 'NSBA',
  name: 'National Snaffle Bit Association',
  fee_amount_cents: 0,
  fee_unit: 'per_entry',
  class_ids: [],
  ...over,
});

describe('what a show loses with a club taken off it', () => {
  it('says the classes it approves and what it charges', () => {
    expect(goesWithClub(club({ class_ids: ['c1', 'c2'], fee_amount_cents: 300 }))).toBe(
      'NSBA approves 2 classes at this show and charges $3.00 per class. Saving without it takes both off the show.',
    );
  });

  it('says the one of them it has', () => {
    expect(goesWithClub(club({ class_ids: ['c1'] }))).toBe(
      'NSBA approves 1 class at this show. Saving without it takes its approval off the show.',
    );
    expect(goesWithClub(club({ fee_amount_cents: 4500, fee_unit: 'per_horse' }))).toContain('charges $45.00 per horse');
  });

  it('says nothing of a club nothing hangs on', () => {
    expect(goesWithClub(club({}))).toBeNull();
  });
});
