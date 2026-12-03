import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The leader invites people into the group by email (migration 216). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/register/stall-group/invites`, { method: 'POST', body });
}
