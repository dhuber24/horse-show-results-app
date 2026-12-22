/**
 * Horse invites (migration 235): an owner invites a rider, or a new owner, by
 * email, and only the GaitDesk account under that address can accept. There is
 * no list of exhibitors to pick from; the owner types an address and learns who
 * it is once they accept.
 */

export type HorseInviteKind = 'rider' | 'transfer';

export type HorseInviteState = 'open' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'superseded';

/** An invite the caller sent: still waiting, run out, or declined. */
export type SentHorseInvite = {
  id: string;
  kind: HorseInviteKind;
  horse_id: string;
  horse_name: string;
  email: string;
  state: HorseInviteState;
  sent_at: string;
  expires_at: string;
  declined_at: string | null;
  email_sent: boolean | null;
};

/** An invite waiting on the caller: sent to the address they sign in with. */
export type ReceivedHorseInvite = {
  id: string;
  kind: HorseInviteKind;
  horse_id: string;
  horse_name: string;
  invited_by: string;
  message: string | null;
  expires_at: string;
};

export type MyHorseInvites = { sent: SentHorseInvite[]; received: ReceivedHorseInvite[] };

export type HorseInviteSent = {
  invite: SentHorseInvite;
  email_sent: boolean | null;
  /** The link, once, to pass on by hand where the email did not go. */
  invite_url: string;
};

/** What an invite link is for, as `/horse-invites/[token]` reads it. */
export type HorseInviteByToken = {
  kind: HorseInviteKind;
  horse_name: string;
  invited_by: string;
  email: string;
  message: string | null;
  state: HorseInviteState;
  expires_at: string;
  has_account: boolean;
  signed_in: boolean;
  for_you: boolean;
  signed_in_email: string | null;
  is_exhibitor: boolean;
  already_done: boolean;
};

/** The backend's refusal message, whether `detail` is a string or `{code, message}`. */
export function inviteRefusal(json: unknown, fallback: string): string {
  const detail = (json as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string') return detail;
  const message = (detail as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : fallback;
}

export async function loadMyHorseInvites(horseId?: string): Promise<MyHorseInvites> {
  const query = horseId ? `?horse_id=${encodeURIComponent(horseId)}` : '';
  try {
    const res = await fetch(`/api/horse-invites${query}`, { cache: 'no-store' });
    if (!res.ok) return { sent: [], received: [] };
    const json = await res.json();
    return {
      sent: Array.isArray(json?.sent) ? json.sent : [],
      received: Array.isArray(json?.received) ? json.received : [],
    };
  } catch {
    return { sent: [], received: [] };
  }
}

/** Send (or resend) an invite. Resolves to the result or to the refusal's text. */
export async function sendHorseInvite(body: {
  horse_id: string;
  kind: HorseInviteKind;
  email: string;
  message?: string | null;
}): Promise<{ ok: true; result: HorseInviteSent } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/horse-invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: inviteRefusal(json, 'Could not send the invite. Please try again.') };
    return { ok: true, result: json as HorseInviteSent };
  } catch {
    return { ok: false, error: 'Network error — please try again.' };
  }
}

/** "Dec 22", for when an invite was sent or runs out. */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
