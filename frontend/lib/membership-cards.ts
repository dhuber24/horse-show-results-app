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
 */
import { RIDER_STATUS_LABELS, type RiderStatus } from './rider-status';

/** One card an association issues, as `GET /api/associations` lists it. */
export interface AssociationCard {
  id: string;
  name: string;
  /** The rider status it counts as; null for a card nobody rides on (NRHA General). */
  rider_status: RiderStatus | null;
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

/**
 * The body a membership's PATCH or POST sends for its card: a listed card's
 * id, or a typed name, or both null for "not given".
 */
export function cardBody(cardId: string, cardName: string): { card_id: string | null; card_name: string | null } {
  if (cardId) return { card_id: cardId, card_name: null };
  return { card_id: null, card_name: cardName.trim() || null };
}
