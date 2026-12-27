import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** An association's name, whether it is offered, how its memberships run,
 *  whether it numbers its members and its own name for a rider card. Answers
 *  the association as the admin page shows it. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await req.json();
  const { json, status } = await safeFetchBackend(`${API_URL}/associations/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  return NextResponse.json(json, { status });
}
