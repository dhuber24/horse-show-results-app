import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

export async function GET(request: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const breedAssociationId = searchParams.get('breed_association_id');
  const url = breedAssociationId
    ? `${API_URL}/standard-setup/disciplines?breed_association_id=${encodeURIComponent(breedAssociationId)}`
    : `${API_URL}/standard-setup/disciplines`;
  const { json, status } = await safeFetchBackend(url, { headers, cache: 'no-store' });
  return NextResponse.json(json, { status });
}
