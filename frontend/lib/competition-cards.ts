/**
 * Competition cards — an Amateur card, a Novice card — and the one date they
 * expire on.
 *
 * A card is issued to a member of an association, for a kind of division, for
 * one competition year: it runs 1 January to 31 December and is renewed
 * annually. So the exhibitor is asked for a **year**, never a date.
 * `cardExpiry()` is here only to print what the backend already derived; the
 * row's authority is its year.
 *
 * The kind is free text in the office's or the exhibitor's own words (migration
 * 225). Which divisions ask for a card, and of which kind, is the show
 * organizer's answer (Show Rules, Entry Requirements); the backend matches
 * kinds ignoring case, spaces and punctuation (`card_kind_key` in
 * `backend/division_requirements.py`), so "Novice Amateur" and "novice amateur"
 * are one card.
 */

/** The longest kind the backend takes (`MAX_KIND_LENGTH`). */
export const MAX_CARD_KIND_LENGTH = 60;

/** Suggestions for the kind box, not a list it is held to. */
export const COMMON_CARD_KINDS = ['Amateur', 'Novice Amateur', 'Youth', 'Novice Youth', 'Walk-Trot'] as const;

/**
 * How a stored kind reads. A card filed before migration 225 carries an
 * upper-case code ("NOVICE_AMATEUR"), which reads as words. Mirrors
 * `card_kind_label` in `backend/division_requirements.py`.
 */
export function cardKindLabel(kind: string): string {
  if (kind && kind === kind.toUpperCase() && /[A-Z]/.test(kind)) {
    return kind
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
      .join(' ');
  }
  return kind;
}

/** Two kinds are one card when they match ignoring case, spaces and punctuation. */
export function cardKindKey(kind: string | null | undefined): string {
  return (kind ?? '').toLowerCase().replace(/[^0-9a-z]+/g, '');
}

/** 31 December of the competition year — the whole rule. */
export function cardExpiry(validYear: number): string {
  return `${validYear}-12-31`;
}

export type CardStanding = 'current' | 'expiring' | 'expired';

/**
 * Where the card stands **today**, which is the only date the profile has to
 * judge against — it has no show in hand, the same exception the profile horse
 * card already makes for health paperwork. A show office asks the harder
 * question against the show's own end date.
 *
 * `expiring` is the last two months of the card's year: a card is renewed
 * annually and the renewal is the thing to prompt, so a warning that only
 * appeared on 31 December would be a warning nobody could act on in time.
 */
export function cardStanding(validYear: number, today = new Date()): CardStanding {
  const year = today.getFullYear();
  if (validYear < year) return 'expired';
  if (validYear > year) return 'current';
  return today.getMonth() >= 10 ? 'expiring' : 'current';
}
