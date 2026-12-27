import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/**
 * Joint membership requests (migration 247). GET: what this exhibitor sent
 * that is waiting or was denied, and what is waiting on them. POST: ask the
 * primary member of a number to put them on their membership.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return relayToBackend(`/exhibitors/${encodeURIComponent(id)}/joint-requests`);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  return relayToBackend(`/exhibitors/${encodeURIComponent(id)}/joint-requests`, { method: 'POST', body });
}
