import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Take back a certificate no horse has been made from. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; readId: string }> }) {
  const { id, readId } = await params;
  return relayToBackend(`/exhibitors/${id}/certificates/${readId}`, { method: 'DELETE' });
}
