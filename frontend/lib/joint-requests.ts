/**
 * Asking to be put on somebody's joint membership (migration 247,
 * `backend/joint_requests.py`). The number has to be on GaitDesk as somebody's
 * own; they are emailed, and nothing changes until they accept.
 */
import type { RiderCardBody } from './membership-cards';

export interface SentJointRequest {
  id: string;
  association_id: string;
  association_code: string;
  member_number: string;
  state: 'open' | 'declined';
  sent_at: string;
  /** Null: no mail set up here. False: it did not send. */
  email_sent: boolean | null;
}

export interface ReceivedJointRequest {
  id: string;
  association_id: string;
  association_code: string;
  member_number: string;
  requested_by: string;
  sent_at: string;
}

/** What a primary member's number comes to: somebody who can be asked, nobody,
 *  the asker's own, already asked, or already agreed to. */
export type NumberState = 'found' | 'missing' | 'own' | 'pending' | 'accepted';

const base = (exhibitorId: string) => `/api/exhibitors/${exhibitorId}/joint-requests`;

async function refusal(res: Response, fallback: string): Promise<string> {
  const json = await res.json().catch(() => null);
  return typeof json?.detail === 'string' ? json.detail : fallback;
}

export async function loadJointRequests(
  exhibitorId: string,
): Promise<{ sent: SentJointRequest[]; received: ReceivedJointRequest[] } | null> {
  try {
    const res = await fetch(base(exhibitorId), { cache: 'no-store' });
    if (!res.ok) return null;
    const json = await res.json();
    return {
      sent: Array.isArray(json?.sent) ? json.sent : [],
      received: Array.isArray(json?.received) ? json.received : [],
    };
  } catch {
    return null;
  }
}

/** Null where it could not be looked up. */
export async function checkNumber(
  exhibitorId: string, associationId: string, number: string,
): Promise<NumberState | null> {
  try {
    const res = await fetch(`${base(exhibitorId)}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ association_id: associationId, member_number: number }),
    });
    return res.ok ? (await res.json()).state : null;
  } catch {
    return null;
  }
}

/** Send a request. Answers what went wrong, or null. */
export async function sendJointRequest(
  exhibitorId: string,
  body: { association_id: string; member_number: string; rider_card: RiderCardBody | null },
): Promise<string | null> {
  const failed = 'Could not send the request. Try again.';
  try {
    const res = await fetch(base(exhibitorId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok ? null : await refusal(res, failed);
  } catch {
    return failed;
  }
}

/** Withdraw or clear a request, or accept or deny one. `registration` is the
 *  holder's own membership once accepted. */
export async function changeJointRequest(
  exhibitorId: string, requestId: string, action: 'withdraw' | 'accept' | 'decline',
): Promise<{ error: string | null; registration?: unknown }> {
  const failed = 'Could not save that. Try again.';
  try {
    const url = `${base(exhibitorId)}/${requestId}`;
    const res = action === 'withdraw'
      ? await fetch(url, { method: 'DELETE' })
      : await fetch(`${url}/${action}`, { method: 'POST' });
    if (!res.ok) return { error: await refusal(res, failed) };
    if (action === 'withdraw') return { error: null };
    return { error: null, registration: (await res.json())?.registration ?? undefined };
  } catch {
    return { error: failed };
  }
}
