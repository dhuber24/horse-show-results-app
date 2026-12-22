import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/**
 * The registry of bodies a horse or person can be affiliated with. A show
 * runs under one of the breed ones, or none (Open, migration 236).
 * Optional `type` filter: "breed" | "club".
 */
export async function GET(req: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const qs = new URLSearchParams();
  const type = req.nextUrl.searchParams.get('type');
  if (type) qs.set('type', type);
  if (req.nextUrl.searchParams.get('include_inactive') === 'true') {
    qs.set('include_inactive', 'true');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const { json, status } = await safeFetchBackend(`${API_URL}/associations/${suffix}`, { headers, cache: 'no-store' });
  return NextResponse.json(json, { status });
}
