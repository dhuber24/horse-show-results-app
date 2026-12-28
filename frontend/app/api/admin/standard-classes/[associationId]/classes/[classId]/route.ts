import { NextRequest, NextResponse } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

type Params = { params: Promise<{ associationId: string; classId: string }> };

async function path(params: Params['params']) {
  const { associationId, classId } = await params;
  return `/standard-class-imports/${encodeURIComponent(associationId)}/classes/${encodeURIComponent(classId)}`;
}

/** Correct a class's code, name or division (migration 249). */
export async function PUT(req: NextRequest, { params }: Params) {
  const body = await req.json().catch(() => null);
  if (body === null) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  return relayToBackend(await path(params), { method: 'PUT', body });
}

/** Take a class off the list. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  return relayToBackend(await path(params), { method: 'DELETE' });
}
