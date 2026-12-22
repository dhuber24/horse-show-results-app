import { auth } from '@/auth';
import { notFound, redirect } from 'next/navigation';
import { API_URL } from '@/lib/backend-fetch';

/**
 * The person whose horse screens a GaitDesk admin is opening from Admin → Users,
 * and their exhibitor record: what `/profile/horses/*` reads off the signed-in
 * person's own session. Admins only; no exhibitor record means no horses, and
 * goes back to the user page as /profile goes back to My Account.
 */
export async function loadHorseSubject(userId: string) {
  const session = await auth();
  if (!session?.user) redirect('/login');
  const sessionUser = session.user as any;
  if (sessionUser.role !== 'ADMIN') redirect('/admin');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.INTERNAL_API_KEY || '',
    'X-User-Id': sessionUser.id ?? '',
    'X-User-Role': sessionUser.role ?? '',
  };

  const userRes = await fetch(`${API_URL}/users/${userId}`, { headers, cache: 'no-store' });
  if (!userRes.ok) notFound();
  const user = await userRes.json();

  const exRes = await fetch(`${API_URL}/exhibitors/by-user/${userId}`, { headers, cache: 'no-store' });
  if (!exRes.ok) redirect(`/admin/users/${userId}`);
  const exhibitor = await exRes.json();

  return { headers, user, exhibitor: exhibitor as { id: string } };
}
