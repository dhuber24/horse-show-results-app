import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

/** What moving the organization to `?plan=` does to its shows (`lib/plan-move.ts`). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const plan = encodeURIComponent(req.nextUrl.searchParams.get('plan') ?? '');
  const { json, status } = await safeFetchBackend(`${API_URL}/my-company/${companyId}/plan-move?plan=${plan}`, {
    headers,
    cache: 'no-store',
  });
  return NextResponse.json(json, { status });
}
