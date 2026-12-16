import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL } from '@/lib/backend-fetch';

/**
 * One association's entries file (migration 225): `?association=<code>` names
 * the body, one of those the show runs under. Streams CSV, so it is one of the
 * route handlers CI allows to call `fetch()` itself.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const association = request.nextUrl.searchParams.get('association');
  const query = association ? `?association=${encodeURIComponent(association)}` : '';
  const res = await fetch(`${API_URL}/shows/${showId}/association-export${query}`, { headers });

  if (!res.ok) {
    const json = await res.json().catch(() => ({ detail: 'Export failed' }));
    return NextResponse.json(json, { status: res.status });
  }

  const csv = await res.text();
  const disposition = res.headers.get('Content-Disposition') ?? `attachment; filename="association_entries_${showId}.csv"`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv',
      'Content-Disposition': disposition,
    },
  });
}
