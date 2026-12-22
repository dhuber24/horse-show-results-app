import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ id: string; rowId: string }> };

/** Changes a row's name, or a card's rider status or end. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, rowId } = await params;
  const body = await req.json();
  const { json, status } = await safeFetchBackend(`${API_URL}/associations/${id}/list/${rowId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  return NextResponse.json(json, { status });
}

/** Removes a row. `?move_to=` says where riders holding it go: another row of
 *  the same kind, or `none`; the backend refuses without it when anyone does. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, rowId } = await params;
  const moveTo = req.nextUrl.searchParams.get('move_to');
  const suffix = moveTo ? `?move_to=${encodeURIComponent(moveTo)}` : '';
  const { json, status } = await safeFetchBackend(`${API_URL}/associations/${id}/list/${rowId}${suffix}`, {
    method: 'DELETE',
    headers,
  });
  return NextResponse.json(json, { status });
}
