/**
 * *Create new* on a show's staff: a name and an email, and that person is on the show
 * at once (`POST /user-invites`, `backend/account_setup.py`). New Show's first step and
 * Basics & Staff ask it the same way (the owner, 2026-12-30).
 *
 * Somebody with no account gets one, and an email that asks them to confirm it. A show
 * manager or secretary who has one is added with it, and there is nothing to confirm.
 */
import { errorMessage } from '@/lib/api-error';

export type NewStaffRole = 'SHOW_SECRETARY' | 'SCRIBE' | 'GATE_STEWARD';

export interface NewStaff {
  first_name: string;
  last_name: string;
  email: string;
  /** A secretary: onto the organization's staff, and so every show it runs. */
  join: boolean;
}

export const NO_NEW_STAFF: NewStaff = { first_name: '', last_name: '', email: '', join: true };

/** `StaffAddedOut`. */
export interface StaffAdded {
  user_id: string;
  added_name: string;
  email: string;
  role: string;
  /** The organization whose staff they joined; null is this show alone. */
  joined: string | null;
  /** Their account waits for them to confirm it. */
  unconfirmed: boolean;
  /** Whether that email went; null where email is not set up. */
  email_sent: boolean | null;
  /** Its link; null when this office may not see it. */
  accept_url: string | null;
}

/** `ConfirmSentOut`: the same email, sent again. */
export type ConfirmSent = Pick<StaffAdded, 'email' | 'email_sent' | 'accept_url'>;

export function isBlank({ first_name, last_name, email }: NewStaff): boolean {
  return ![first_name, last_name, email].some((text) => text.trim());
}

/** What is missing, or null. */
export function newStaffProblem(person: NewStaff): string | null {
  if (!person.first_name.trim() || !person.last_name.trim()) return 'Type their first and last name.';
  if (!/^\S+@\S+\.\S+$/.test(person.email.trim())) return 'Type the email address to send their confirmation to.';
  return null;
}

async function send<T>(url: string, body: unknown, fallback: string): Promise<T | { error: string }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  const json = res ? await res.json().catch(() => null) : null;
  return res?.ok && json ? (json as T) : { error: errorMessage(json, fallback) };
}

export function addNewStaff(
  showId: string,
  role: NewStaffRole,
  person: NewStaff,
): Promise<StaffAdded | { error: string }> {
  return send<StaffAdded>(
    '/api/user-invites',
    {
      first_name: person.first_name.trim(),
      last_name: person.last_name.trim(),
      email: person.email.trim(),
      role,
      show_id: showId,
      join_organization: role === 'SHOW_SECRETARY' && person.join,
    },
    'They could not be added. Try again.',
  );
}

export function sendConfirmationAgain(userId: string): Promise<ConfirmSent | { error: string }> {
  return send<ConfirmSent>(`/api/user-invites/confirm/${userId}`, {}, 'The email could not be sent. Try again.');
}

/** What became of the email that asks them to confirm. */
export function confirmationLine({ email, email_sent, accept_url }: ConfirmSent): string {
  if (email_sent) return `We emailed ${email} a link to confirm the account and choose a password.`;
  const why =
    email_sent === null ? 'Email isn’t set up here, so nothing was sent' : `The email to ${email} could not be sent`;
  return accept_url ? `${why}. Give them this link to confirm the account and choose a password.` : `${why}.`;
}

/** Where they work now, and with which account. */
export function addedLine({ added_name, joined, unconfirmed }: StaffAdded): string {
  const where = joined ? `is on ${joined}’s staff, and works every show it runs` : 'works this show now';
  return unconfirmed ? `${added_name} ${where}.` : `${added_name} already has a GaitDesk account, and ${where}.`;
}
