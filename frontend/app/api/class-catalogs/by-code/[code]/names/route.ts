import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The divisions, with their age splits, and the events on one association's
 *  class list: what the Divisions & Events page offers to add. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return relayToBackend(`/class-catalogs/by-code/${encodeURIComponent(code)}/names`);
}
