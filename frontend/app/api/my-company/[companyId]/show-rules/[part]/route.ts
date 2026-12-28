import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The tabs of an organization's Show Rules, each saved on its own
 *  (migration 225). Each answers with the whole page. */
const PARTS = new Set(['lists', 'classes', 'horses-riders', 'entry-requirements', 'judging']);

export async function PUT(req: NextRequest, { params }: { params: Promise<{ companyId: string; part: string }> }) {
  const { companyId, part } = await params;
  if (!PARTS.has(part)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await req.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(`/my-company/${encodeURIComponent(companyId)}/show-rules/${part}`, { method: 'PUT', body });
}
