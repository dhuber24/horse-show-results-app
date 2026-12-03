import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The desk sets a stalling group's stall order. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ showId: string; groupId: string }> }) {
  const { showId, groupId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/desk/stall-groups/${groupId}/order`, { method: 'PUT', body });
}
