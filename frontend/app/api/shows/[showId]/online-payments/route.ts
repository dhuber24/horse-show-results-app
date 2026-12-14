import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ showId: string }> };

/** One show's own answer to taking payments online (migration 222): its
 *  organization's switch, on, or off. */
export async function PUT(req: NextRequest, { params }: Params) {
  const { showId } = await params;
  return relayToBackend(`/shows/${showId}/online-payments`, { method: 'PUT', body: await req.json().catch(() => ({})) });
}
