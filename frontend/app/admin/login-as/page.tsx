import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import type { LoginAsAccount } from '@/lib/login-as';
import LoginAsList from './LoginAsList';

/** Log In As: try GaitDesk as each role, without signing out. ADMIN only. */
export default async function LoginAsPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (session.user.role !== 'ADMIN') redirect('/admin');

  const headers = await getAuthHeaders();
  const res = headers
    ? await fetch(`${API_URL}/login-as`, { headers, cache: 'no-store' }).catch(() => null)
    : null;
  const body = res?.ok ? await readJsonBody(res) : null;
  const accounts: LoginAsAccount[] | null = Array.isArray(body) ? body : null;

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Log In As' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Log In As</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Use GaitDesk as one of your test accounts. What you do there is real: entries, results and payments are saved
          under that account. A bar at the top of every page takes you back to admin.
        </p>
        <p className="text-sm mt-2" style={{ color: 'var(--muted)' }}>
          To add an account here, find it in{' '}
          <Link href="/admin/users" className="hover:underline" style={{ color: 'var(--accent)' }}>Users</Link>{' '}
          and turn on <strong>Sees testing-only shows</strong>.
        </p>
      </div>

      {accounts ? (
        <LoginAsList accounts={accounts} />
      ) : (
        <p className="text-sm" style={{ color: 'var(--error)' }}>
          The test accounts could not be loaded. Refresh to try again.
        </p>
      )}
    </main>
  );
}
