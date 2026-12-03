import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The desk starts a stalling group round one exhibitor, who leads it
 *  (migration 216). The office changes groups at any time. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/desk/stall-groups`, { method: 'POST', body });
}
