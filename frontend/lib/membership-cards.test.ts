// Globals are imported rather than declared ambiently: see `safe-next.test.ts`.
import { describe, expect, it } from '@jest/globals';
import {
  BLANK_CARD,
  cardBody,
  cardDateAsk,
  cardHint,
  cardYearChoices,
  draftOf,
  eligibilityName,
  groupCards,
  heldCardText,
  isDateAlone,
  membershipHint,
  pickCard,
  standing,
  startingExpiry,
  startsLife,
  withMembershipText,
  type AssociationCard,
  type CardEnds,
  type HeldCard,
} from './membership-cards';

const card = (
  name: string,
  rider_status: AssociationCard['rider_status'],
  ends: CardEnds | null = null,
): AssociationCard => ({
  id: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  rider_status,
  ends,
});

const YEARLY = card('Amateur', 'amateur', 'december_31');
const WITH_MEMBERSHIP = card('Non Pro', 'amateur', 'with_membership');
const WITH_DATED = card('Professional', 'open', 'with_dated_membership');
const OWN_DATE = card('Novice Amateur', 'amateur', 'own_date');
const NOT_SAID = card('Non Pro', 'amateur');

// December 21, 2026.
const TODAY = new Date(2026, 11, 21);

const held = (over: Partial<HeldCard> = {}): HeldCard => ({
  card_id: 'amateur',
  name: 'Amateur',
  expires_at: '2026-12-31',
  ends_on: '2026-12-31',
  is_life: false,
  with_membership: false,
  ...over,
});

// The owner, 2026-12-25: AQHA's is Skill Level, APHA's is Rider Card (migration 245).
describe('eligibilityName', () => {
  it('is the association’s own, and Rider Card where nobody has given one', () => {
    expect(eligibilityName({ eligibility_name: 'Skill Level' })).toBe('Skill Level');
    expect(eligibilityName({ eligibility_name: ' Skill Level ' })).toBe('Skill Level');
    for (const none of [{ eligibility_name: null }, { eligibility_name: '  ' }, {}, null, undefined]) {
      expect(eligibilityName(none)).toBe('Rider Card');
    }
  });
});

describe('groupCards', () => {
  it('groups Open, Amateur/Non-Pro, Youth, then the rest, keeping the association’s order', () => {
    const list = [
      card('Professional', 'open'), card('Non Pro', 'amateur'), card('Youth Non Pro', 'youth'), card('Other', null),
      card('Novice', 'amateur'),
    ];
    expect(groupCards(list).map((g) => [g.label, g.cards.map((c) => c.name)])).toEqual([
      ['Open', ['Professional']],
      ['Amateur/Non-Pro', ['Non Pro', 'Novice']],
      ['Youth', ['Youth Non Pro']],
      ['Other', ['Other']],
    ]);
    expect(groupCards([])).toEqual([]);
  });
});

describe('the base membership', () => {
  it('starts its date at December 31 where every membership ends then, else blank', () => {
    expect(startingExpiry('calendar_year', TODAY)).toBe('2026-12-31');
    expect(startingExpiry('from_purchase', TODAY)).toBe('');
    expect(startingExpiry(null, TODAY)).toBe('');
    expect(startingExpiry('life', TODAY)).toBe('');
  });

  it('starts with Life ticked only where every membership is for life', () => {
    expect(startsLife('life')).toBe(true);
    expect(startsLife('calendar_year')).toBe(false);
    expect(startsLife(null)).toBe(false);
  });

  it('says how the association’s memberships run', () => {
    expect(membershipHint('PtHA', 'calendar_year')).toBe('PtHA memberships end December 31.');
    expect(membershipHint('NRHA', 'from_purchase')).toMatch(/run from when you join/);
    expect(membershipHint('LIFE', 'life')).toBe('LIFE memberships are for life, with no expiry date.');
    expect(membershipHint('WSCA', null)).toBeNull();
  });
});

// How each association's rule asks for a card's date (migration 233).
describe('cardDateAsk', () => {
  it.each([
    ['APHA, PtHA and ApHC cards', YEARLY, 'year', 'year'],
    ['NRHA’s Non Pro', WITH_MEMBERSHIP, 'membership', 'membership'],
    ['AQHA’s Amateur, dated on a life membership', WITH_DATED, 'membership', 'date'],
    ['FQHR’s cards', OWN_DATE, 'date', 'date'],
    ['NSBA’s, whose rules give no date', NOT_SAID, 'date', 'date'],
    ['a typed card', null, 'date', 'date'],
  ])('%s', (_name, which, dated, life) => {
    expect(cardDateAsk(which as AssociationCard | null, false)).toBe(dated);
    expect(cardDateAsk(which as AssociationCard | null, true)).toBe(life);
  });

  it('says why, in a line, where the association has a rule', () => {
    expect(cardHint(YEARLY, false)).toBeNull();
    expect(cardHint(WITH_MEMBERSHIP, true)).toBe('Non Pro is good for as long as the membership is.');
    expect(cardHint(WITH_DATED, false)).toBe('Professional runs with the membership.');
    expect(cardHint(WITH_DATED, true)).toBe('On a life membership, Professional has a date of its own.');
    expect(cardHint(OWN_DATE, false)).toBe('Novice Amateur runs from the day it was issued, so use the date on yours.');
    expect([cardHint(NOT_SAID, false), cardHint(null, false)]).toEqual([null, null]);
  });
});

describe('the date of a card', () => {
  it('offers last December 31 to next year’s, and an older one already held', () => {
    expect(cardYearChoices(TODAY)).toEqual(['2025-12-31', '2026-12-31', '2027-12-31']);
    expect(cardYearChoices(TODAY, '2026-12-31')).toEqual(['2025-12-31', '2026-12-31', '2027-12-31']);
    expect(cardYearChoices(TODAY, '2022-12-31')).toEqual(['2022-12-31', '2025-12-31', '2026-12-31', '2027-12-31']);
  });

  it('says what the membership’s date comes to', () => {
    expect(withMembershipText({ expires_at: '2027-06-30', is_life: false })).toBe('With the membership, Jun 30, 2027');
    expect(withMembershipText({ expires_at: null, is_life: true })).toBe('With the membership, for life');
    expect(withMembershipText({ expires_at: null, is_life: false })).toBe('With the membership');
  });

  it('starts a December 31 card at this year and any other with no date', () => {
    expect(pickCard(YEARLY, TODAY)).toEqual({ ...BLANK_CARD, card_id: 'amateur', expires_at: '2026-12-31' });
    expect(pickCard(OWN_DATE, TODAY)).toEqual({ ...BLANK_CARD, card_id: 'novice-amateur' });
    expect(pickCard(null, TODAY)).toEqual(BLANK_CARD);
  });
});

describe('what is sent', () => {
  it('sends a listed card by its id and a typed one by its name, each with its date', () => {
    expect(cardBody(pickCard(YEARLY, TODAY), YEARLY, false)).toEqual({
      card_id: 'amateur', card_name: null, expires_at: '2026-12-31',
    });
    expect(cardBody({ ...BLANK_CARD, card_name: '  Ranch ', expires_at: '2027-01-05' }, null, false)).toEqual({
      card_id: null, card_name: 'Ranch', expires_at: '2027-01-05',
    });
  });

  it('sends no date for a card that goes with the membership, unless it has its own', () => {
    const picked = pickCard(WITH_DATED, TODAY);
    // A date left in the box from before is not sent while it goes with the membership.
    expect(cardBody({ ...picked, expires_at: '2027-01-05' }, WITH_DATED, false)?.expires_at).toBeNull();
    expect(cardBody({ ...picked, own: true, expires_at: '2027-01-05' }, WITH_DATED, false)?.expires_at).toBe('2027-01-05');
    // On a life membership this one always has a date of its own.
    expect(cardBody({ ...picked, expires_at: '2027-01-05' }, WITH_DATED, true)?.expires_at).toBe('2027-01-05');
  });

  it('sends null for no card, and knows a date that has none', () => {
    expect(cardBody(BLANK_CARD, null, false)).toBeNull();
    expect(cardBody({ ...BLANK_CARD, card_name: '  ' }, null, false)).toBeNull();
    expect(isDateAlone({ ...BLANK_CARD, expires_at: '2027-01-05' })).toBe(true);
    expect(isDateAlone({ ...BLANK_CARD, card_name: 'Ranch', expires_at: '2027-01-05' })).toBe(false);
    expect(isDateAlone(BLANK_CARD)).toBe(false);
  });

  it('opens the held card with its own date, or going with the membership', () => {
    expect(draftOf(held(), true)).toEqual({ card_id: 'amateur', card_name: '', expires_at: '2026-12-31', own: true });
    expect(draftOf(held({ expires_at: null, with_membership: true }), true)).toMatchObject({ expires_at: '', own: false });
    expect(draftOf(null, true)).toEqual(BLANK_CARD);
  });

  it('opens a typed card as typed, or blank where there is a list to pick from now', () => {
    const typed = held({ card_id: null, name: 'Ranch' });
    expect(draftOf(typed, false)).toMatchObject({ card_id: '', card_name: 'Ranch', expires_at: '2026-12-31' });
    expect(draftOf(typed, true)).toEqual(BLANK_CARD);
  });
});

describe('how a date stands', () => {
  it('is current through its last day, and soon within thirty days', () => {
    expect(standing('2026-12-21', false, TODAY)).toBe('soon');
    expect(standing('2026-12-20', false, TODAY)).toBe('expired');
    expect(standing('2027-01-20', false, TODAY)).toBe('soon');
    expect(standing('2027-01-21', false, TODAY)).toBe('valid');
    expect(standing(null, false, TODAY)).toBe('unknown');
    expect(standing(null, true, TODAY)).toBe('life');
    // Late in the evening is still that day.
    expect(standing('2026-12-21', false, new Date(2026, 11, 21, 23, 30))).toBe('soon');
  });

  it('counts whole days across a daylight-saving change', () => {
    // March 14, 2027 is the short day in the US.
    expect(standing('2027-04-10', false, new Date(2027, 2, 11))).toBe('soon');
    expect(standing('2027-04-11', false, new Date(2027, 2, 11))).toBe('valid');
  });

  it('reads beside the card’s name', () => {
    expect(heldCardText(held({ ends_on: '2027-12-31' }), TODAY)).toEqual({
      text: 'Current — expires Dec 31, 2027', standing: 'valid',
    });
    expect(heldCardText(held(), TODAY).text).toBe('Expires soon — Dec 31, 2026');
    expect(heldCardText(held({ ends_on: '2025-12-31' }), TODAY).text).toBe('Expired Dec 31, 2025');
    expect(heldCardText(held({ ends_on: null }), TODAY).text).toBe('No expiry given');
    expect(heldCardText(held({ ends_on: null, is_life: true, with_membership: true }), TODAY).text).toBe(
      'For life, with the membership',
    );
    expect(heldCardText(held({ ends_on: '2027-06-30', with_membership: true }), TODAY).text).toBe(
      'Current — expires Jun 30, 2027, with the membership',
    );
  });
});
