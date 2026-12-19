/**
 * The card an exhibitor holds with an association (migration 230).
 *
 * Adding a membership offers the card, always optional (many shows ask for
 * none: an open show, grade horses). A card that is given is the exact one — an
 * APHA Amateur Walk-Trot, not just an APHA member: a body with a list (AQHA,
 * APHA, PtHA, ApHC and NRHA, each as its own pages give it) is picked from; any
 * other body takes the card's name as typed text. The backend refuses a typed
 * name where there is a list (`backend/membership_cards.py`).
 *
 * Each listed card counts as one of the three rider statuses (migration 229),
 * which is how the picker groups them. No rule reads that yet.
 *
 * **A card runs one of two ways** (migration 232, `runs`): with the membership,
 * until its own date, or for a calendar year apart from it — APHA's six show
 * cards and AQHA's Level 1 cards — when the membership says which year
 * (`card_year`). A membership may also be for life, with no date (`is_life`).
 * Display only: nothing refuses or flags a card for a past year.
 */
import { RIDER_STATUS_LABELS, type RiderStatus } from './rider-status';

/** How long a card runs (`association_cards.runs`, migration 232). */
export type CardRuns = 'membership' | 'calendar_year';

/** How an association's memberships run (`associations.membership_term`). */
export type MembershipTerm = 'calendar_year' | 'from_purchase';

/** One card an association issues, as `GET /api/associations` lists it. */
export interface AssociationCard {
  id: string;
  name: string;
  /** The rider status it counts as; null for a card nobody rides on (NRHA General). */
  rider_status: RiderStatus | null;
  /** With the membership, or January 1 to December 31 of a year of its own.
   *  Missing from a payload cached before migration 232: with the membership. */
  runs?: CardRuns;
}

export interface CardGroup {
  label: string;
  cards: AssociationCard[];
}

/** The longest card name anyone may type (the backend's CHECK). */
export const MAX_CARD_NAME_LENGTH = 60;

const GROUP_ORDER: (RiderStatus | null)[] = ['open', 'amateur', 'youth', null];

/**
 * The picker's groups — Open, Amateur/Non-Pro, Youth, then any card nobody
 * rides on — each in the association's own order, empty ones left out.
 */
export function groupCards(cards: readonly AssociationCard[]): CardGroup[] {
  return GROUP_ORDER.map((status) => ({
    label: status ? RIDER_STATUS_LABELS[status] : 'Other',
    cards: cards.filter((card) => (card.rider_status ?? null) === status),
  })).filter((group) => group.cards.length > 0);
}

/** Whether a listed card runs January 1 to December 31 of a year of its own. */
export function runsByYear(card: AssociationCard | null | undefined): boolean {
  return card?.runs === 'calendar_year';
}

/**
 * The years the picker offers: last year's card, still on a profile, to next
 * year's, bought in December — and a year the membership already holds, where
 * it is older, so saving leaves it as it was.
 */
export function cardYearChoices(today: Date, held?: number | null): number[] {
  const year = today.getFullYear();
  const years = [year - 1, year, year + 1];
  if (held && !years.includes(held)) years.push(held);
  return years.sort((a, b) => a - b);
}

/**
 * A calendar-year card's year as it reads beside the card: "2026 card,
 * through Dec 31, 2026", or for a year that has ended, "2025 card — ended Dec
 * 31, 2025". `today` is the profile's clock; a show judges by its own year.
 */
export function cardYearText(year: number, today: Date): { text: string; ended: boolean } {
  const ended = year < today.getFullYear();
  return {
    text: ended ? `${year} card — ended Dec 31, ${year}` : `${year} card, through Dec 31, ${year}`,
    ended,
  };
}

/** The date the add form starts at: December 31 of this year where every
 *  membership of the body ends then (PtHA, ApHC, NRHA), else blank. */
export function startingExpiry(term: MembershipTerm | null | undefined, today: Date): string {
  return term === 'calendar_year' ? `${today.getFullYear()}-12-31` : '';
}

/**
 * The body a membership's PATCH or POST sends for its card: a listed card's
 * id, or a typed name, or both null for "not given" — and the year a
 * calendar-year card is for, null for any other.
 */
export function cardBody(
  cardId: string,
  cardName: string,
  cardYear: number | null = null,
): { card_id: string | null; card_name: string | null; card_year: number | null } {
  if (cardId) return { card_id: cardId, card_name: null, card_year: cardYear };
  return { card_id: null, card_name: cardName.trim() || null, card_year: null };
}
