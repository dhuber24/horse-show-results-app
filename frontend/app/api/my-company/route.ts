import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Create another organization, with the caller its first member. Show
 *  managers and secretaries. Answers with the organization. */
export async function POST(req: NextRequest) {
  return relayToBackend('/my-company', { method: 'POST', body: await req.json() });
}
