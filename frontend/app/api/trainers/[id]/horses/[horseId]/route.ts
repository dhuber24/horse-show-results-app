import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** Take a horse off a trainer's profile, by trainer id: the trainer's Horses tab
 *  as a GaitDesk admin sees it on the admin user page. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; horseId: string }> },
) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ detail: 'Unauthorized' }, { status: 401 });
  const { id, horseId } = await params;
  const { json, status } = await safeFetchBackend(`${API_URL}/trainers/${id}/horses/${horseId}`, {
    method: 'DELETE',
    headers,
  });
  if (status === 204) return new NextResponse(null, { status: 204 });
  return NextResponse.json(json, { status });
}
