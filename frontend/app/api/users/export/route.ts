import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Every account the Users search matches, for its CSV (ADMIN only). No filter
 *  answers with everybody. */
export async function GET(request: NextRequest) {
  return relayToBackend(`/users/export?${request.nextUrl.searchParams}`);
}
