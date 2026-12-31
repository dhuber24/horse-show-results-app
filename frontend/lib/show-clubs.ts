/**
 * The clubs that sanction a show. Step 1 picks them (2026-12-29); what each one
 * charges and which classes it approves are the *Club Fees & Classes* step's,
 * which needs the show's classes.
 */
import { unitLabel, type ClubSanctionUnit } from '@/lib/fee-units';
import { formatMoney } from '@/lib/my-shows';

/** One of them, as `GET /shows/{id}/classes/sanctioning` gives it. */
export type ShowClub = {
  association_id: string;
  code: string;
  name: string;
  fee_amount_cents: number;
  /** What that amount counts. `per_entry`, per class entered, is what every club
   *  charged before migration 133, and where each one starts. */
  fee_unit: ClubSanctionUnit;
  /** The classes it approves. Its fee is charged on these and nowhere else. */
  class_ids: string[];
};

/** Where that step is. */
export const clubStepHref = (showId: string) => `/admin/shows/${showId}/setup/sanctioning`;

/**
 * What saving Step 1 without this club takes off the show with it, said while it
 * can still be checked again; null where there is nothing. Its approval goes with
 * it (`show_clubs.set_clubs`): left on the classes, it would go on keeping the
 * show's own per-class fees off them.
 */
export function goesWithClub({ code, fee_amount_cents, fee_unit, class_ids }: ShowClub): string | null {
  const classes = class_ids.length;
  const has = [
    classes > 0 && `approves ${classes} class${classes === 1 ? '' : 'es'} at this show`,
    fee_amount_cents > 0 && `charges ${formatMoney(fee_amount_cents)} ${unitLabel(fee_unit)}`,
  ].filter(Boolean);
  if (has.length === 0) return null;
  const what = has.length > 1 ? 'both' : classes > 0 ? 'its approval' : 'its fee';
  return `${code} ${has.join(' and ')}. Saving without it takes ${what} off the show.`;
}
