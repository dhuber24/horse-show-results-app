import { NextRequest, NextResponse } from 'next/server';
import { API_URL, safeFetchBackend } from '@/lib/backend-fetch';
import { withTermsVersion } from '@/lib/legal/acceptance';

const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';

// Public-ish: invitee accepting their invite is not signed in yet.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const body = await request.json();
  const { json, status } = await safeFetchBackend(
    `${API_URL}/user-invites/by-token/${encodeURIComponent(token)}/accept`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': INTERNAL_API_KEY,
      },
      // Which Terms were agreed to is stamped here, never taken from the browser.
    body: JSON.stringify(withTermsVersion(body)),
    },
  );
  return NextResponse.json(json, { status });
}
