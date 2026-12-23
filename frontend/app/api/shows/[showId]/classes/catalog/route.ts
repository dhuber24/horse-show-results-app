import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** The class lists the Class Builder offers this show: its breed association's,
 *  then each sanctioning club's that keeps one (2026-12-23). */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ showId: string }> },
) {
  const { showId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { json, status } = await safeFetchBackend(`${API_URL}/shows/${showId}/classes/catalog`, {
    headers,
    cache: 'no-store',
  });
  return NextResponse.json(json, { status });
}
