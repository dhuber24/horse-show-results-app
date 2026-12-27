/**
 * What an exhibitor holds with an association: a base membership, and the
 * rider card on it (migrations 230, 233).
 *
 * **"Rider card" is this code's word, not every association's** (the owner,
 * 2026-12-25: AQHA calls them a Skill Level, APHA a Rider Card). A screen reads
 * the association's own name for it, `eligibilityName` below, which GaitDesk's
 * admin keeps on the Exhibitor Eligibility tab (migration 245).
 *
 * **Two things, each running out on a day of its own.** The base membership has
 * a number (where the body gives one), a type (Individual, Youth) and a date,
 * or is for life. On top of it a rider buys a card for the division they show
 * in: one with each association at a time, so a new one takes its place.
 *
 * The card is optional (many shows ask for none: an open show, grade horses).
 * One that is given is the exact one — an APHA Amateur Walk-Trot, not just an
 * Amateur: a body with a list (AQHA, APHA, PtHA, ApHC, NRHA, NSBA and FQHR, each
 * as its own rules give it) is picked from; any other body takes the card's
 * name as typed text. The backend refuses a typed name where there is a list
 * (`backend/membership_cards.py`).
 *
 * Each listed card counts as one of three rider statuses — Youth,
 * Amateur/Non-Pro or Open — which is how the picker groups them. No rule reads
 * that yet: the card is what division rules are to use, in place of the rider
 * status a rider used to give themselves (removed 2026-12-18).
 *
 * **When a listed card runs out is its association's rule** (`ends`), which is
 * what decides how the form asks for its date (`cardDateAsk`). Display only:
 * nothing refuses or flags a card for a date gone by.
 */

/** An association's name for a rider card where nobody has given one. */
export const DEFAULT_ELIGIBILITY_NAME = 'Rider Card';

/** The longest it may be given (the backend's CHECK, migration 245). */
export const MAX_ELIGIBILITY_NAME_LENGTH = 40;

/** The association's own name for a rider card: "Skill Level" (AQHA), "Rider
 *  Card" (APHA). Takes anything that carries `eligibility_name`: an
 *  association, a membership, a check at the desk. */
export function eligibilityName(from: { eligibility_name?: string | null } | null | undefined): string {
  return from?.eligibility_name?.trim() || DEFAULT_ELIGIBILITY_NAME;
}

/** The status a listed card counts as (`association_cards.rider_status`). */
export type RiderStatus = 'youth' | 'amateur' | 'open';

export const RIDER_STATUS_LABELS: Record<RiderStatus, string> = {
  youth: 'Youth',
  amateur: 'Amateur/Non-Pro',
  open: 'Open',
};

/**
 * When a listed rider card runs out (`association_cards.ends`, migration 233):
 * December 31 of the year it is for, whatever the membership's date (APHA,
 * PtHA, ApHC, AQHA's Level 1); with the membership, for life on a life one
 * (NRHA's Non Pro); with the membership, but on a date of its own on a life one
 * (AQHA's Amateur, NRHA's Professional); or on the date on the card (FQHR).
 */
export type CardEnds = 'december_31' | 'with_membership' | 'with_dated_membership' | 'own_date';

/** How an association's base memberships run (`associations.membership_term`):
 *  `life` for a body whose memberships never run out (migration 238). */
export type MembershipTerm = 'calendar_year' | 'from_purchase' | 'life';

/** One row of an association's list, as `GET /api/associations` gives it: a
 *  type of base membership it sells, or a rider card it issues. */
export interface AssociationCard {
  id: string;
  name: string;
  /** A card's rider status; null for one nobody rides on, and on every
   *  membership type (the owner, 2026-12-22). */
  rider_status: RiderStatus | null;
  /** Null where the association does not say (NSBA), and on a membership type. */
  ends?: CardEnds | null;
}

/** The rider card on a membership, as the backend answers it (`card_fields`). */
export interface HeldCard {
  /** The listed card, or null for a typed name; `name` reads either way. */
  card_id: string | null;
  name: string;
  /** The date it was given; null for none, which may still mean "with the
   *  membership". */
  expires_at: string | null;
  /** The day it runs out: its own date, or the membership's where it goes with
   *  it. Null where nobody has said, or where it is for life. */
  ends_on: string | null;
  is_life: boolean;
  with_membership: boolean;
}

/** The rider card as a membership's POST or PATCH sends it. */
export interface RiderCardBody {
  card_id: string | null;
  card_name: string | null;
  expires_at: string | null;
}

/** The dates of a base membership a card may go with. */
export interface MembershipDates {
  expires_at: string | null;
  is_life: boolean;
}

export interface CardGroup {
  label: string;
  cards: AssociationCard[];
}

/** The longest card name anyone may type (the backend's CHECK). */
export const MAX_CARD_NAME_LENGTH = 60;

/** The longest membership number the backend takes. */
export const MAX_MEMBER_NUMBER_LENGTH = 50;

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

const december31 = (year: number) => `${year}-12-31`;

// ── The base membership ──────────────────────────────────────────────────────

/** The date the add form starts at: December 31 of this year where every
 *  membership of the body ends then (PtHA, ApHC, NSBA, MNSPHC), else blank. */
export function startingExpiry(term: MembershipTerm | null | undefined, today: Date): string {
  return term === 'calendar_year' ? december31(today.getFullYear()) : '';
}

/** Whether the add form starts with Life ticked: where every membership of the
 *  body is for life (migration 238). A starting value only, as the date is. */
export function startsLife(term: MembershipTerm | null | undefined): boolean {
  return term === 'life';
}

/** What to say about a membership's own date, or null for nothing. */
export function membershipHint(code: string, term: MembershipTerm | null | undefined): string | null {
  if (term === 'calendar_year') return `${code} memberships end December 31.`;
  if (term === 'from_purchase') return `${code} memberships run from when you join, so use the date on yours.`;
  if (term === 'life') return `${code} memberships are for life, with no expiry date.`;
  return null;
}

// ── When a rider card runs out ───────────────────────────────────────────────

/** How the form asks for a card's date: which December 31; with the membership
 *  or a date of its own; or a plain date box. */
export type CardDateAsk = 'year' | 'membership' | 'date';

/** `card` is the listed card, or null for a typed one. */
export function cardDateAsk(card: AssociationCard | null | undefined, isLife: boolean): CardDateAsk {
  switch (card?.ends) {
    case 'december_31':
      return 'year';
    case 'with_membership':
      return 'membership';
    case 'with_dated_membership':
      return isLife ? 'date' : 'membership';
    default:
      return 'date';
  }
}

/**
 * The December 31sts the picker offers: last year's card, still on a profile,
 * to next year's, bought in December — and the one a card already holds, where
 * it is older, so saving leaves it as it was.
 */
export function cardYearChoices(today: Date, held?: string | null): string[] {
  const year = today.getFullYear();
  const days = [year - 1, year, year + 1].map(december31);
  if (held && !days.includes(held)) days.push(held);
  return days.sort();
}

/** What to say about a card's date, in a line under its box, or null. Nothing
 *  for a December 31 card: its drop-down of December 31sts says it (the
 *  owner's call, 2026-12-22). */
export function cardHint(card: AssociationCard | null | undefined, isLife: boolean): string | null {
  switch (card?.ends) {
    case 'with_membership':
      return `${card.name} is good for as long as the membership is.`;
    case 'with_dated_membership':
      return isLife
        ? `On a life membership, ${card.name} has a date of its own.`
        : `${card.name} runs with the membership.`;
    case 'own_date':
      return `${card.name} runs from the day it was issued, so use the date on yours.`;
    default:
      return null;
  }
}

/** "Dec 31, 2026": a date-only value read as a plain day, not an instant. */
export function formatDay(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
  });
}

/** What "with the membership" comes to, for the membership as it stands. */
export function withMembershipText({ expires_at, is_life }: MembershipDates): string {
  if (is_life) return 'With the membership, for life';
  return expires_at ? `With the membership, ${formatDay(expires_at)}` : 'With the membership';
}

// ── A card being picked ──────────────────────────────────────────────────────

/** The rider card as the boxes hold it. */
export interface CardDraft {
  card_id: string;
  card_name: string;
  expires_at: string;
  /** Whether a card that goes with the membership has a date of its own. */
  own: boolean;
}

export const BLANK_CARD: CardDraft = { card_id: '', card_name: '', expires_at: '', own: false };

/** Whether a date was given with no card for it to be the date of. */
export function isDateAlone(draft: CardDraft): boolean {
  return !draft.card_id && !draft.card_name.trim() && !!draft.expires_at;
}

/** The boxes for a listed card just picked: a December 31 card starts at this
 *  year's, and any other with no date. */
export function pickCard(card: AssociationCard | null, today: Date): CardDraft {
  if (!card) return BLANK_CARD;
  return {
    ...BLANK_CARD,
    card_id: card.id,
    expires_at: card.ends === 'december_31' ? december31(today.getFullYear()) : '',
  };
}

/** The boxes for the card already on a membership, if any. Blank for a name
 *  typed before its association had a list: the list is what it is picked from
 *  now, and the backend refuses a typed one. */
export function draftOf(held: HeldCard | null, hasList: boolean): CardDraft {
  if (!held || (hasList && !held.card_id)) return BLANK_CARD;
  return {
    card_id: held.card_id ?? '',
    card_name: held.card_id ? '' : held.name,
    expires_at: held.expires_at ?? '',
    own: !!held.expires_at,
  };
}

/** The boxes, as the server takes them: null for no card. A card that goes with
 *  the membership sends no date, so it follows the membership when that is
 *  renewed. */
export function cardBody(
  draft: CardDraft,
  card: AssociationCard | null | undefined,
  isLife: boolean,
): RiderCardBody | null {
  const typed = draft.card_name.trim();
  if (!draft.card_id && !typed) return null;
  const dated = cardDateAsk(card, isLife) !== 'membership' || draft.own;
  return {
    card_id: draft.card_id || null,
    card_name: draft.card_id ? null : typed,
    expires_at: dated ? draft.expires_at || null : null,
  };
}

// ── How a date stands ────────────────────────────────────────────────────────

/** Where a membership or a card stands on a day: `soon` within thirty days,
 *  and `unknown` where nobody has given a date, which is never "current". */
export type Standing = 'expired' | 'soon' | 'valid' | 'unknown' | 'life';

export function standing(endsOn: string | null, isLife: boolean, today: Date): Standing {
  if (isLife) return 'life';
  if (!endsOn) return 'unknown';
  const day = new Date(`${endsOn}T00:00:00`);
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  // Rounded: a daylight-saving change makes one of the days 23 or 25 hours.
  const days = Math.round((day.getTime() - from.getTime()) / 86_400_000);
  if (days < 0) return 'expired';
  return days <= 30 ? 'soon' : 'valid';
}

/** A rider card's date as it reads beside its name. */
export function heldCardText(held: HeldCard, today: Date): { text: string; standing: Standing } {
  const state = standing(held.ends_on, held.is_life, today);
  const day = held.ends_on ? formatDay(held.ends_on) : '';
  const text = {
    life: 'For life',
    unknown: 'No expiry given',
    expired: `Expired ${day}`,
    soon: `Expires soon — ${day}`,
    valid: `Current — expires ${day}`,
  }[state];
  return { text: held.with_membership ? `${text}, with the membership` : text, standing: state };
}
