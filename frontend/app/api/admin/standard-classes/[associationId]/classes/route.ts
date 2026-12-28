import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ associationId: string }> };

const path = (id: string) => `/standard-class-imports/${encodeURIComponent(id)}/classes`;

/** An association's class list, to correct by hand (migration 249). */
export async function GET(_req: NextRequest, { params }: Params) {
  return relayToBackend(path((await params).associationId));
}

/** Add a class the file's reader missed. */
export async function POST(req: NextRequest, { params }: Params) {
  const body = await req.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(path((await params).associationId), { method: 'POST', body });
}
