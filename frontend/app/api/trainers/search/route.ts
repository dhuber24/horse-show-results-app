import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The admin's Trainer Registry page's search, listed or not. No filter answers
 *  with the first on file. */
export async function GET(request: NextRequest) {
  return relayToBackend(`/trainers/search?${request.nextUrl.searchParams}`);
}
