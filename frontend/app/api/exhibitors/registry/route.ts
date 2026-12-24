import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/**
 * The Exhibitor Records page's search, over every exhibitor record, which is not
 * the same list as every user. No filter answers with the first on file.
 *
 * `/admin/users` is logins. A person the show office typed in at a desk has
 * none, deliberately — so this is the only list they appear in.
 */
export async function GET(request: NextRequest) {
  return relayToBackend(`/exhibitors/registry?${request.nextUrl.searchParams}`);
}
