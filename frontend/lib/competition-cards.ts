/**
 * The card a division asks for (Show Rules, Entry Requirements: `required_card`).
 *
 * The organizer names the card in their own words, and an entry is flagged
 * unless a membership the show holds for the rider carries a card of that name
 * (migration 230 — the card is picked on the membership, which replaced the
 * Competition Cards box). Names match ignoring case, spaces and punctuation
 * (`card_kind_key` in `backend/division_requirements.py`), so "Novice Amateur"
 * and "novice amateur" are one card.
 */

/** The longest card name the backend takes (`MAX_KIND_LENGTH`). */
export const MAX_CARD_KIND_LENGTH = 60;

/**
 * Suggestions for the required-card box, not a list it is held to. Each is a
 * name the association lists use (migration 230), so a suggestion matches the
 * card an exhibitor picks: a bare "Walk-Trot" matched nobody's, since the
 * cards are an Amateur Walk-Trot and a Youth Walk-Trot.
 */
export const COMMON_CARD_KINDS = [
  'Amateur',
  'Novice Amateur',
  'Amateur Walk-Trot',
  'Youth',
  'Novice Youth',
  'Youth Walk-Trot',
] as const;
