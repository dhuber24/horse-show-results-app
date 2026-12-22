import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The owner withdraws an invite, or clears a declined one from their list. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ inviteId: string }> }) {
  const { inviteId } = await params;
  return relayToBackend(`/horse-invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' });
}
