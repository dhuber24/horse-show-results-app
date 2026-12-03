import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Join the stalling group an invite link is for, as whoever is signed in (migration 216). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/stall-group-invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body });
}
