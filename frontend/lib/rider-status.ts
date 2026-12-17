/**
 * A rider's status (migration 229): Youth, Amateur/Non-Pro or Open — one of
 * the three, never two. The rider's own answer, on their profile; each show
 * reads its own copy first, taken with the registration's details step.
 *
 * Which statuses may enter a division is the organizer's (Show Rules › Entry
 * Requirements › Rider Status). Every status, the default, is `null` and
 * checks nothing. The rule is `backend/rider_status.py`'s: a rider whose status
 * a division does not let in — or who has none — is refused, as a division's
 * ages refuse; the desk may enter them anyway.
 */

export const RIDER_STATUSES = ['youth', 'amateur', 'open'] as const;
export type RiderStatus = (typeof RIDER_STATUSES)[number];

/** What a rider and an organizer read. */
export const RIDER_STATUS_LABELS: Record<RiderStatus, string> = {
  youth: 'Youth',
  amateur: 'Amateur/Non-Pro',
  open: 'Open',
};

export function isRiderStatus(value: unknown): value is RiderStatus {
  return typeof value === 'string' && (RIDER_STATUSES as readonly string[]).includes(value);
}

/** "Amateur/Non-Pro" for `amateur`; null for none. */
export function riderStatusLabel(value: string | null | undefined): string | null {
  return isRiderStatus(value) ? RIDER_STATUS_LABELS[value] : null;
}

/**
 * The statuses a division's saved value lets in, in the page's order, or null
 * for every one — no value, or all three.
 */
export function allowedStatuses(values: readonly string[] | null | undefined): RiderStatus[] | null {
  if (!values || values.length === 0) return null;
  const allowed = RIDER_STATUSES.filter((s) => values.includes(s));
  return allowed.length === 0 || allowed.length === RIDER_STATUSES.length ? null : allowed;
}

/** Who a division is for: "for Amateur/Non-Pro riders", "for Youth or Open riders". */
export function forStatuses(allowed: readonly string[]): string {
  return `for ${RIDER_STATUSES.filter((s) => allowed.includes(s))
    .map((s) => RIDER_STATUS_LABELS[s])
    .join(' or ')} riders`;
}

/** A class's rider statuses at the desk (`ShowDeskStatusRuleOut`). */
export type DeskStatusRule = {
  allowed: RiderStatus[];
  /** "for Amateur/Non-Pro riders". */
  words: string;
};

/**
 * Why `name` may not be entered in a class of `division`, or null: their
 * status is let in, or the division lets in every one. "The Amateur division
 * is for Amateur/Non-Pro riders. Sam Reed's rider status is Open."
 */
export function statusMismatch(
  rule: DeskStatusRule | null | undefined,
  status: string | null | undefined,
  name: string,
  division: string | null | undefined,
): string | null {
  if (!rule) return null;
  if (isRiderStatus(status) && rule.allowed.includes(status)) return null;
  const which = division ? `The ${division} division` : 'This division';
  const label = riderStatusLabel(status);
  return label
    ? `${which} is ${rule.words}. ${name}'s rider status is ${label}.`
    : `${which} is ${rule.words}. ${name} has no rider status on file.`;
}
