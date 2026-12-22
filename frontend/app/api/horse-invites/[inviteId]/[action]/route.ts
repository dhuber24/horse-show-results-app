import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Accept or decline an invite from "Waiting on you", signed in under its address. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ inviteId: string; action: string }> },
) {
  const { inviteId, action } = await params;
  if (action !== 'accept' && action !== 'decline') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return relayToBackend(`/horse-invites/${encodeURIComponent(inviteId)}/${action}`, { method: 'POST' });
}
