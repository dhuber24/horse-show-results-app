import type { StallCheck } from './stall-periods';

/**
 * Stalling groups (migration 216): exhibitors who stall together. The stall
 * checks count a group as one booking, and its leader picks whether each
 * member books their own stalls or the leader books everybody's. The rules are
 * `backend/stall_groups.py`'s; this is what the screens read.
 */

export type GroupPays = 'each' | 'leader';

export type GroupStall = {
  show_fee_id: string;
  label: string;
  period: string | null;
  kind: string | null;
  quantity: number;
  rate_cents: number;
  amount_cents: number;
};

export type GroupMember = {
  exhibitor_id: string;
  name: string;
  is_leader: boolean;
  you: boolean;
  /** Signed up or added by the office, and not cancelled: only then do their
   *  stalls and horses count toward the group's. */
  at_show: boolean;
  horses: string[];
  stalls: GroupStall[];
  stalls_cents: number;
};

export type GroupInvite = {
  id: string;
  email: string;
  sent_at: string | null;
  created_at: string;
};

export type StallGroup = {
  id: string;
  name: string;
  notes: string | null;
  pays: GroupPays;
  you_lead: boolean;
  leader: { exhibitor_id: string; name: string } | null;
  members: GroupMember[];
  /** Open invites — sent to the leader only. */
  invites: GroupInvite[];
  /** What the rest of the group holds, by fee line: counted when an Early
   *  Move-In Pass is capped at the stalls it can move in. */
  others_booked: Record<string, number>;
  checks: StallCheck[];
};

export type StallGroupState = {
  /** The show takes stalling groups. */
  offered: boolean;
  /** Exhibitors may still change them. */
  open: boolean;
  close_on: string | null;
  /** "through August 31, 2026" / "until the show starts on September 23". */
  closes: string;
  group: StallGroup | null;
};

export const PAYS_LABEL: Record<GroupPays, string> = {
  each: 'Each member books and pays for their own stalls',
  leader: 'The leader books and pays for everyone’s stalls',
};

/** Whether this exhibitor's own stall booking is the leader's to make: a
 *  member, not the leader, of a group whose leader pays. */
export function stallsLocked(group: StallGroup | null | undefined): boolean {
  return Boolean(group && group.pays === 'leader' && !group.you_lead);
}

/** What the group's stalls cost, everybody's together. */
export function groupTotalCents(group: StallGroup): number {
  return group.members.reduce((sum, m) => sum + m.stalls_cents, 0);
}

/** "2 × Box stall · Full show". */
export function stallLineText(stall: GroupStall): string {
  const what = stall.quantity === 1 ? stall.label : `${stall.quantity} × ${stall.label}`;
  return stall.period && !stall.label.includes(stall.period) ? `${what} · ${stall.period}` : what;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Addresses typed or pasted into the invite box — one per line, or separated
 * by commas, semicolons or spaces, as an address book pastes them. Lowercased
 * and each once. Anything that is not an address comes back in `bad`, so the
 * box can say which, rather than the server refusing the lot.
 */
export function parseEmails(text: string): { emails: string[]; bad: string[] } {
  const emails: string[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const piece = raw.trim().replace(/^<|>$/g, '').toLowerCase();
    if (!piece) continue;
    if (!EMAIL.test(piece)) {
      bad.push(raw.trim());
    } else if (!emails.includes(piece)) {
      emails.push(piece);
    }
  }
  return { emails, bad };
}

/** The members' ids with one moved up (-1) or down (+1); unchanged at an end. */
export function moveMember(ids: string[], id: string, delta: -1 | 1): string[] {
  const at = ids.indexOf(id);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= ids.length) return ids;
  const next = [...ids];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

/** The server's refusal as a sentence, or `fallback`. */
export function refusalText(json: unknown, fallback: string): string {
  const detail = (json as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string') return detail;
  const message = (detail as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : fallback;
}
