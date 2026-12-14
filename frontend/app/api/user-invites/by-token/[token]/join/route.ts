import { NextResponse } from 'next/server';
import { unstable_update } from '@/auth';
import { API_URL, getAuthHeaders, safeFetchBackend } from '@/lib/backend-fetch';

/**
 * Accept an invite from My Organizations with the account signed in (migration 218).
 * Where accepting changed the account's role — an exhibitor taking a place on
 * the staff or crew — the session is updated, which reads the role again from
 * the backend (`auth.ts`), so the next page already treats them as staff.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ detail: 'Sign in to accept this invite.' }, { status: 401 });

  const { json, status } = await safeFetchBackend(
    `${API_URL}/user-invites/by-token/${encodeURIComponent(token)}/join`,
    { method: 'POST', headers },
  );
  if (status < 300 && (json as { role_changed?: boolean } | null)?.role_changed) {
    await unstable_update({});
  }
  return NextResponse.json(json, { status });
}
