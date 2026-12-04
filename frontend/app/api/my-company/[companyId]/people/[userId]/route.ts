import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ companyId: string; userId: string }> };

/** One of the company's staff or crew, opened from the Staff tab (migration
 *  217): the company's card on them and the shows of its they worked. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { companyId, userId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { json, status } = await safeFetchBackend(`${API_URL}/my-company/${companyId}/people/${userId}`, {
    headers,
    cache: 'no-store',
  });
  return NextResponse.json(json, { status });
}

/** Save the company's card on them. */
export async function PUT(req: NextRequest, { params }: Params) {
  const { companyId, userId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { json, status } = await safeFetchBackend(`${API_URL}/my-company/${companyId}/people/${userId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(await req.json()),
  });
  return NextResponse.json(json, { status });
}
