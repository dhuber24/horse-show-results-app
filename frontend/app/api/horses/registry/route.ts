import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The Horse Registry page's search (ADMIN only). No filter answers with
 *  the first on file. `/api/horses/search` is the exhibitor's, to link a horse on file. */
export async function GET(request: NextRequest) {
  return relayToBackend(`/horses/registry?${request.nextUrl.searchParams}`);
}
