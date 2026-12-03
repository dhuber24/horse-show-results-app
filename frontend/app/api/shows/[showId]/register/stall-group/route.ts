import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ showId: string }> };

/**
 * The caller's stalling group at this show (migration 216): whether the show
 * takes groups and until when, and the group itself — start one (POST), the
 * leader's changes (PATCH), or break it up (DELETE).
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const { showId } = await params;
  return relayToBackend(`/shows/${showId}/register/stall-group`);
}

export async function POST(request: NextRequest, { params }: Params) {
  const { showId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/register/stall-group`, { method: 'POST', body });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const { showId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/register/stall-group`, { method: 'PATCH', body });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { showId } = await params;
  return relayToBackend(`/shows/${showId}/register/stall-group`, { method: 'DELETE' });
}
