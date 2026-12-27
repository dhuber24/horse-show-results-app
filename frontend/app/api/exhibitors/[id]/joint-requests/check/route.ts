import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Whether anybody on GaitDesk has a membership number, and can be asked. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  return relayToBackend(`/exhibitors/${encodeURIComponent(id)}/joint-requests/check`, { method: 'POST', body });
}
