import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** The card shapes available — how a judge's card is marked, and the penalties
 *  each system recognises. `association` (a breed association's code, or OPEN)
 *  narrows to that association's, plus the generic ones, the same fallback the
 *  standard-class library uses. */
export async function GET(req: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const association = req.nextUrl.searchParams.get('association');
  const query = association ? `?association=${encodeURIComponent(association)}` : '';
  const { json, status } = await safeFetchBackend(
    `${API_URL}/judging-systems/${query}`,
    { headers },
  );
  return NextResponse.json(json, { status });
}
