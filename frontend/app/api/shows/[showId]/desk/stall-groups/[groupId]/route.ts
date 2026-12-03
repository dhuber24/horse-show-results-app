import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ showId: string; groupId: string }> };

/** The desk renames a stalling group, rewrites its notes or changes who pays. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { showId, groupId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/desk/stall-groups/${groupId}`, { method: 'PATCH', body });
}

/** The desk breaks a stalling group up. Every stall stays on its own bill. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { showId, groupId } = await params;
  return relayToBackend(`/shows/${showId}/desk/stall-groups/${groupId}`, { method: 'DELETE' });
}
