import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The leader hands the group to another member (migration 216). */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await request.json().catch(() => ({}));
  return relayToBackend(`/shows/${showId}/register/stall-group/leader`, { method: 'PUT', body });
}
