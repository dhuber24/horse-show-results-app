import { NextRequest, NextResponse } from 'next/server';
import { safeFetchBackend } from '@/lib/backend-fetch';
import { errorMessage } from '@/lib/api-error';
import { withTermsVersion } from '@/lib/legal/acceptance';

const API_URL = process.env.API_URL || 'http://backend:8000';

export async function POST(request: NextRequest) {
  const body = await request.json();

  const { json, status } = await safeFetchBackend(`${API_URL}/auth/register/trainer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Which Terms were agreed to is stamped here, never taken from the browser.
    body: JSON.stringify(withTermsVersion(body)),
  });

  if (status >= 400) {
    // A listing missing its business name or public contact is a Pydantic 422,
    // whose `detail` is a list -- flattened here so the form can print it.
    return NextResponse.json({ error: errorMessage(json, 'Registration failed') }, { status });
  }

  return NextResponse.json(json);
}
