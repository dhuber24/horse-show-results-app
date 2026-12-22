import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/**
 * GaitDesk's admin keeps each association's own list here (the Breed
 * Associations and Clubs pages, 2026-12-22). GET: every breed registry or every
 * club body (`?type=breed|club`), with its whole list and how many riders hold
 * each row. POST: a new association. The backend refuses anyone but an admin.
 */
export async function GET(req: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const type = req.nextUrl.searchParams.get('type') === 'club' ? 'club' : 'breed';
  const { json, status } = await safeFetchBackend(`${API_URL}/associations/admin?type=${type}`, {
    headers,
    cache: 'no-store',
  });
  return NextResponse.json(json, { status });
}

export async function POST(req: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { json, status } = await safeFetchBackend(`${API_URL}/associations/`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return NextResponse.json(json, { status });
}
