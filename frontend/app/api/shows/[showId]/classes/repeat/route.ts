import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Run every ticked class again on another of the show's days — from the Classes tab. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await request.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(`/shows/${encodeURIComponent(showId)}/classes/repeat`, { method: 'POST', body });
}
