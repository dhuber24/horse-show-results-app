import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, safeFetchBackend, API_URL } from '@/lib/backend-fetch';

/** Post a class's placings to the public /results and class results pages.
 *  Until this runs, results autosave as a staff-only draft. */
export async function POST(request: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { showId, classId, acknowledge_incomplete, acknowledge_ties } = await request.json();
  const { json, status } = await safeFetchBackend(
    `${API_URL}/shows/${showId}/classes/${classId}/results/publish`,
    {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      // Two separate questions the backend can refuse on, each with its own
      // acknowledgement: a placing-depth shortfall asks whether the card is
      // finished, an unbroken tie asks which of two horses won (both the show's
      // own Show Rules, migration 225). The backend names each; a human decides.
      body: JSON.stringify({
        acknowledge_incomplete: acknowledge_incomplete === true,
        acknowledge_ties: acknowledge_ties === true,
      }),
    },
  );
  return NextResponse.json(json, { status });
}
