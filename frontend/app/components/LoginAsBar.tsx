import { auth } from '@/auth';
import { API_URL, readJsonBody } from '@/lib/backend-fetch';
import { loginAsRoleLabel, type LoginAsAccount } from '@/lib/login-as';
import LoginAsControls from './LoginAsControls';

/** Read as the admin, not as the account on screen, which may not ask. */
async function fetchAccounts(adminId: string): Promise<LoginAsAccount[]> {
  try {
    const res = await fetch(`${API_URL}/login-as`, {
      headers: { 'X-API-Key': process.env.INTERNAL_API_KEY || '', 'X-User-Id': adminId },
      cache: 'no-store',
    });
    const body = res.ok ? await readJsonBody(res) : null;
    return Array.isArray(body) ? body : [];
  } catch {
    return [];
  }
}

/**
 * Above the navbar on every page while an admin is logged in as a test
 * account, and nothing at all otherwise. The only thing on screen the account
 * itself would not see. Without the list there is still the way back.
 */
export default async function LoginAsBar() {
  const session = await auth();
  if (!session?.loginAs) return null;
  const accounts = await fetchAccounts(session.loginAs.adminId);

  return (
    <aside
      aria-label="Logged in as a test account"
      className="px-4 md:px-6 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm border-b print:hidden"
      style={{ backgroundColor: 'var(--warning-bg)', color: 'var(--warning-strong)', borderColor: 'var(--warning-border)' }}
    >
      <p>
        Logged in as <strong>{loginAsRoleLabel(session.user.role)}</strong>
        {session.loginAs.name && ` · ${session.loginAs.name}`}
      </p>
      <LoginAsControls accounts={accounts} currentId={session.user.id} />
    </aside>
  );
}
