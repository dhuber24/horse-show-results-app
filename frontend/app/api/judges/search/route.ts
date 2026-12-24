import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The Judge Registry page's search: a page of the judges who match, and how
 *  many do in all. Admin only. No filter answers with the first on file. */
export async function GET(request: NextRequest) {
  return relayToBackend(`/judges/search?${request.nextUrl.searchParams}`);
}
