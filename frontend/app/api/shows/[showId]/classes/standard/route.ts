import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The organization's standard classes that are for this show, and whose others there are. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  return relayToBackend(`/shows/${encodeURIComponent(showId)}/classes/standard`, { method: 'GET' });
}

/** Put some of the organization's standard classes on one of the show's days. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await request.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(`/shows/${encodeURIComponent(showId)}/classes/standard`, { method: 'POST', body });
}
