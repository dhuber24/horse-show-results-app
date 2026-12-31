import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ id: string; subscriptionId: string }> };

async function send({ params }: Params, method: 'POST' | 'DELETE', body?: unknown) {
  const { id, subscriptionId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { json, status } = await safeFetchBackend(
    `${API_URL}/show-companies/${id}/subscriptions/${subscriptionId}/extension`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
  );
  return NextResponse.json(json, { status });
}

/** Run a Pro+ year on for a number of days (migration 264). ADMIN only. */
export const POST = async (req: NextRequest, context: Params) => send(context, 'POST', await req.json());

/** Take the extension back. ADMIN only. */
export const DELETE = async (_req: NextRequest, context: Params) => send(context, 'DELETE');
