import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Withdraw a request still waiting, or clear a denied one. */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; requestId: string }> },
) {
  const { id, requestId } = await params;
  return relayToBackend(
    `/exhibitors/${encodeURIComponent(id)}/joint-requests/${encodeURIComponent(requestId)}`,
    { method: 'DELETE' },
  );
}
