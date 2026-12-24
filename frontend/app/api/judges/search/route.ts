import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** The Judge Registry page's search: a page of the judges who match, and how
 *  many do in all. Admin only, and nobody comes back when no filter is set. */
export async function GET(request: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { json, status } = await safeFetchBackend(`${API_URL}/judges/search?${request.nextUrl.searchParams}`, {
    headers,
    cache: 'no-store',
  });
  return NextResponse.json(json, { status });
}
