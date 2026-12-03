import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ showId: string; groupId: string; exhibitorId: string }> };

/** The desk puts somebody in a stalling group, out of any they were in. */
export async function PUT(_request: NextRequest, { params }: Params) {
  const { showId, groupId, exhibitorId } = await params;
  return relayToBackend(`/shows/${showId}/desk/stall-groups/${groupId}/members/${exhibitorId}`, { method: 'PUT' });
}

/** The desk takes somebody out of a stalling group. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { showId, groupId, exhibitorId } = await params;
  return relayToBackend(`/shows/${showId}/desk/stall-groups/${groupId}/members/${exhibitorId}`, {
    method: 'DELETE',
  });
}
