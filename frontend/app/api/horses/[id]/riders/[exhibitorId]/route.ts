import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** The owner says a rider co-owns the horse, or how they are related to them
 *  (migration 246). */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; exhibitorId: string }> },
) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, exhibitorId } = await params;
  const body = await request.json();
  const { json, status } = await safeFetchBackend(`${API_URL}/horses/${id}/riders/${exhibitorId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  return NextResponse.json(json, { status });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; exhibitorId: string }> },
) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, exhibitorId } = await params;
  const { json, status } = await safeFetchBackend(`${API_URL}/horses/${id}/riders/${exhibitorId}`, {
    method: 'DELETE',
    headers,
  });
  if (status === 204) return new NextResponse(null, { status: 204 });
  return NextResponse.json(json, { status });
}
