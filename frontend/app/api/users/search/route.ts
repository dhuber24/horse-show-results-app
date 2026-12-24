import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The admin's Users page's search. No filter answers with the first on file. */
export async function GET(request: NextRequest) {
  return relayToBackend(`/users/search?${request.nextUrl.searchParams}`);
}
