import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** A show's Entry Requirements, a tab of its Show Rules step (migration 225). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  return relayToBackend(`/shows/${encodeURIComponent(showId)}/entry-requirements`);
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;
  const body = await req.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(`/shows/${encodeURIComponent(showId)}/entry-requirements`, { method: 'PUT', body });
}
