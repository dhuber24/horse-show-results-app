import { NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/**
 * Name + id of everybody with an account, for the pickers on somebody's own
 * horse: who to transfer it to, and who rides it. Nobody a show office typed in:
 * they are seen only at the show they were typed in at.
 */
export async function GET() {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { json, status } = await safeFetchBackend(`${API_URL}/exhibitors/names`, {
    headers,
    cache: 'no-store',
  });
  return NextResponse.json(json, { status });
}
