import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The leader withdraws an invite nobody has accepted (migration 216). */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ showId: string; inviteId: string }> },
) {
  const { showId, inviteId } = await params;
  return relayToBackend(`/shows/${showId}/register/stall-group/invites/${inviteId}`, { method: 'DELETE' });
}
