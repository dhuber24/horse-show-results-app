import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** What the show's organization has set, for a setup step to read again once it changes
 *  what it compares (`lib/organization-settings.ts`). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { showId } = await params;
  const url = `${API_URL}/shows/${encodeURIComponent(showId)}/organization-settings`;
  const { json, status } = await safeFetchBackend(url, { headers, cache: 'no-store' });
  return NextResponse.json(json, { status });
}
