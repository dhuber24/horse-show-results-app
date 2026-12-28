/**
 * Log In As: an admin opens a test account to see GaitDesk as its role does.
 * The switch itself is in `auth.ts`; who may, and which accounts, is decided
 * by `backend/routers/login_as.py`.
 */
import { errorMessage } from './api-error';

/** `GET /login-as`: an account flagged *Sees testing-only shows*. */
export interface LoginAsAccount {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

/** Every role but ADMIN, in the order the page and the bar list them. */
export const LOGIN_AS_ROLES: [role: string, label: string][] = [
  ['EXHIBITOR', 'Exhibitor'],
  ['SHOW_MANAGER', 'Show Manager'],
  ['SHOW_SECRETARY', 'Show Secretary'],
  ['SCRIBE', 'Scribe'],
  ['GATE_STEWARD', 'Gate Steward'],
  ['TRAINER', 'Trainer'],
  ['JUDGE', 'Judge'],
];

export function loginAsRoleLabel(role: string | null | undefined): string {
  return LOGIN_AS_ROLES.find(([key]) => key === role)?.[1] ?? role ?? '';
}

/** The accounts under each role, every role included so a gap shows. */
export function accountsByRole(accounts: LoginAsAccount[]) {
  return LOGIN_AS_ROLES.map(([role, label]) => ({
    role,
    label,
    accounts: accounts.filter((a) => a.role === role),
  }));
}

/**
 * Switch to a test account, or back to the admin's own with null. Loads the
 * next page whole, never a soft navigation: the navbar, the sidebar and
 * everything Next has cached were built for the account being left. Returns
 * what went wrong, or null once the browser is on its way.
 */
export async function switchAccount(userId: string | null): Promise<string | null> {
  const failed = userId
    ? 'Could not log in as that account. Refresh the page and try again.'
    : 'Could not go back to your admin account. Try again.';
  const res = await fetch('/api/login-as', {
    method: userId ? 'POST' : 'DELETE',
    ...(userId && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId }),
    }),
  }).catch(() => null);
  if (!res?.ok) return errorMessage(await res?.json().catch(() => null), failed);
  // Where signing in puts that account, or the admin's own home.
  window.location.assign(userId ? '/' : '/admin');
  return null;
}
