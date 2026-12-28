import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Run every ticked class on one of the show's days — the Class Builder's bulk bar. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await request.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(`/shows/${encodeURIComponent(showId)}/classes/day`, { method: 'POST', body });
}
