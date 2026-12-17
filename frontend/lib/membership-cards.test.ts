// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import { cardBody, groupCards, type AssociationCard } from './membership-cards';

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
    expect(cardBody('card-1', 'ignored')).toEqual({ card_id: 'card-1', card_name: null });
    expect(cardBody('', '  Non Pro ')).toEqual({ card_id: null, card_name: 'Non Pro' });
    expect(cardBody('', '   ')).toEqual({ card_id: null, card_name: null });
  });
});
