// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import {
  cardBody,
  cardYearChoices,
  cardYearText,
  groupCards,
  runsByYear,
  startingExpiry,
  type AssociationCard,
} from './membership-cards';

const card = (name: string, rider_status: AssociationCard['rider_status']): AssociationCard => ({
  id: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  rider_status,
});

// NRHA's list, in NRHA's order: two cards nobody rides on at the end.
const NRHA = [
  card('Professional', 'open'),
  card('Non Pro', 'amateur'),
  card('Youth', 'youth'),
  card('Youth Non Pro', 'youth'),
  card('General', null),
  card('Associate', null),
];

describe('groupCards', () => {
  it('groups Open, Amateur/Non-Pro, Youth, then the rest, keeping the association’s order', () => {
    expect(groupCards(NRHA).map((g) => [g.label, g.cards.map((c) => c.name)])).toEqual([
      ['Open', ['Professional']],
      ['Amateur/Non-Pro', ['Non Pro']],
      ['Youth', ['Youth', 'Youth Non Pro']],
      ['Other', ['General', 'Associate']],
    ]);
  });

  it('leaves out a group with no cards in it, and a body with no list has none', () => {
    expect(groupCards([card('Amateur', 'amateur')]).map((g) => g.label)).toEqual(['Amateur/Non-Pro']);
    expect(groupCards([])).toEqual([]);
  });
});

describe('cardBody', () => {
  it('sends a listed card by its id, a typed one by its name, and nothing as two nulls', () => {
    expect(cardBody('card-1', 'ignored')).toEqual({ card_id: 'card-1', card_name: null, card_year: null });
    expect(cardBody('', '  Non Pro ')).toEqual({ card_id: null, card_name: 'Non Pro', card_year: null });
    expect(cardBody('', '   ')).toEqual({ card_id: null, card_name: null, card_year: null });
  });

  it('sends a listed card’s year, and never a year without a listed card', () => {
    expect(cardBody('card-1', '', 2026)).toEqual({ card_id: 'card-1', card_name: null, card_year: 2026 });
    expect(cardBody('', 'Non Pro', 2026)).toEqual({ card_id: null, card_name: 'Non Pro', card_year: null });
  });
});

// December 18, 2026.
const TODAY = new Date(2026, 11, 18);

describe('a card’s year (migration 232)', () => {
  it('runs by year only where the card says so', () => {
    expect(runsByYear({ ...card('Amateur', 'amateur'), runs: 'calendar_year' })).toBe(true);
    expect(runsByYear({ ...card('Individual', 'open'), runs: 'membership' })).toBe(false);
    expect(runsByYear(card('Old', 'open'))).toBe(false);
    expect(runsByYear(null)).toBe(false);
  });

  it('offers last year to next, and an older year already held', () => {
    expect(cardYearChoices(TODAY)).toEqual([2025, 2026, 2027]);
    expect(cardYearChoices(TODAY, 2026)).toEqual([2025, 2026, 2027]);
    expect(cardYearChoices(TODAY, 2022)).toEqual([2022, 2025, 2026, 2027]);
  });

  it('reads the year through December 31, or as ended', () => {
    expect(cardYearText(2026, TODAY)).toEqual({ text: '2026 card, through Dec 31, 2026', ended: false });
    expect(cardYearText(2025, TODAY)).toEqual({ text: '2025 card — ended Dec 31, 2025', ended: true });
  });
});

describe('startingExpiry', () => {
  it('starts at December 31 where every membership ends then, else blank', () => {
    expect(startingExpiry('calendar_year', TODAY)).toBe('2026-12-31');
    expect(startingExpiry('from_purchase', TODAY)).toBe('');
    expect(startingExpiry(null, TODAY)).toBe('');
  });
});
