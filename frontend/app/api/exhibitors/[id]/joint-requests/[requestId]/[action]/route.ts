import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The primary member accepts or denies a request to join their membership. */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; requestId: string; action: string }> },
) {
  const { id, requestId, action } = await params;
  if (action !== 'accept' && action !== 'decline') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return relayToBackend(
    `/exhibitors/${encodeURIComponent(id)}/joint-requests/${encodeURIComponent(requestId)}/${action}`,
    { method: 'POST' },
  );
}
