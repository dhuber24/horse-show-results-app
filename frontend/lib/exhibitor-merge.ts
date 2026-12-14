import { formatMoney } from '@/lib/financials';

/**
 * What one exhibitor record is carrying, as `backend/exhibitor_merge.py`
 * reports it.
 *
 * Deliberately the things a person would *miss* if the wrong record were the
 * one removed — their classes, their number, their horses, their money — and
 * not a row count per table. A merge is chosen on these figures, so they are
 * the sentence the screens read out before the press.
 */
export interface MergeSummary {
  shows: number;
  class_entries: number;
  horses: number;
  memberships: number;
  signatures: number;
  payments_cents: number;
}

export interface MergeCandidate {
  exhibitor_id: string;
  full_name: string;
  email: string | null;
  has_account: boolean;
  office_record: boolean;
  /** `email` — the office wrote down the address an account was opened with.
   *  `name` — the names match and nothing else does. */
  matched_on: 'email' | 'name' | string;
  created_at: string;
  summary: MergeSummary | null;
}

/**
 * One line naming what a record holds.
 *
 * Here rather than in each screen because three of them print it — the desk's
 * merge control, the admin duplicate list, and the registry's pick-two — and
 * three copies is how "2 horses" and "2 horse" end up on the same page.
 */
export function holdingText(summary: MergeSummary): string {
  const parts: string[] = [];
  if (summary.shows) parts.push(`${summary.shows} show${summary.shows === 1 ? '' : 's'}`);
  if (summary.class_entries) {
    parts.push(`${summary.class_entries} class${summary.class_entries === 1 ? '' : 'es'}`);
  }
  if (summary.horses) parts.push(`${summary.horses} horse${summary.horses === 1 ? '' : 's'}`);
  if (summary.memberships) {
    parts.push(`${summary.memberships} membership${summary.memberships === 1 ? '' : 's'}`);
  }
  if (summary.signatures) {
    parts.push(`${summary.signatures} signature${summary.signatures === 1 ? '' : 's'}`);
  }
  if (summary.payments_cents) parts.push(`${formatMoney(summary.payments_cents)} paid`);
  return parts.length ? parts.join(' · ') : 'Nothing entered yet';
}

/**
 * What a show office stops reading once a typed-in record is folded into an
 * account, or null where the records are alike.
 *
 * A typed-in record is its show's office's to read. An account's details are read
 * only at shows its owner registered for (`backend/exhibitor_reach.py`).
 */
export function accountMergeNote(records: { full_name: string; has_account: boolean }[]): string | null {
  const account = records.find((r) => r.has_account);
  if (!account || records.every((r) => r.has_account)) return null;
  return (
    `${account.full_name} has a GaitDesk account, so after this a show office can read their details only at ` +
    'shows they registered for online. At any other show it keeps their name, back number, classes and bill.'
  );
}

/** One question two records answer differently (`merge_conflicts`). The admin
 *  picks `kept` (the record being viewed) or `other` for each before a merge at a
 *  desk goes through. */
export interface MergeConflict {
  key: string;
  label: string;
  /** The show, for a field of one show's registration. */
  context: string | null;
  kept_value: string;
  other_value: string;
}
