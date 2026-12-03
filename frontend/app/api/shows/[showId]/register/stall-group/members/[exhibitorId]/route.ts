import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Leave the group (your own id), or as its leader take somebody out (migration 216). */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ showId: string; exhibitorId: string }> },
) {
  const { showId, exhibitorId } = await params;
  return relayToBackend(`/shows/${showId}/register/stall-group/members/${exhibitorId}`, { method: 'DELETE' });
}
