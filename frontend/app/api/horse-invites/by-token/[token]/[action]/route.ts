import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/**
 * Accept or decline from the emailed link. The token picks the invite; the
 * backend lets only the account under the invited address answer it.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string; action: string }> },
) {
  const { token, action } = await params;
  if (action !== 'accept' && action !== 'decline') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return relayToBackend(`/horse-invites/by-token/${encodeURIComponent(token)}/${action}`, { method: 'POST' });
}
