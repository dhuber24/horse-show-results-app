import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/**
 * Horse invites (migration 235). GET: what the caller sent that is still
 * waiting or was declined, and what is waiting on them (`?horse_id=` narrows
 * both to one horse). POST: the owner invites a rider or a new owner by email.
 */
export async function GET(request: NextRequest) {
  const horseId = request.nextUrl.searchParams.get('horse_id');
  const query = horseId ? `?horse_id=${encodeURIComponent(horseId)}` : '';
  return relayToBackend(`/horse-invites${query}`);
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  return relayToBackend('/horse-invites', { method: 'POST', body });
}
