import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ companyId: string; venueId: string }> };

/** Put a venue GaitDesk already has on the organization's list (migration 223). */
export async function PUT(_req: NextRequest, { params }: Params) {
  const { companyId, venueId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { json, status } = await safeFetchBackend(`${API_URL}/my-company/${companyId}/venues/${venueId}`, {
    method: 'PUT',
    headers,
  });
  return NextResponse.json(json, { status });
}

/** Take it off the list. The venue itself stays in GaitDesk. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { companyId, venueId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { json, status } = await safeFetchBackend(`${API_URL}/my-company/${companyId}/venues/${venueId}`, {
    method: 'DELETE',
    headers,
  });
  if (status === 204) return new NextResponse(null, { status: 204 });
  return NextResponse.json(json, { status });
}
