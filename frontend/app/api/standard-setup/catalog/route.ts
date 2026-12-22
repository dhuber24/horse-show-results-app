import { NextRequest, NextResponse } from 'next/server';
import { getAuthHeaders, API_URL, safeFetchBackend } from '@/lib/backend-fetch';

export async function GET(request: NextRequest) {
  const headers = await getAuthHeaders();
  if (!headers) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const breedAssociationId = searchParams.get('breed_association_id');
  if (!breedAssociationId) {
    return NextResponse.json({ error: 'breed_association_id required' }, { status: 400 });
  }
  const { json, status } = await safeFetchBackend(
    `${API_URL}/standard-setup/catalog?breed_association_id=${encodeURIComponent(breedAssociationId)}`,
    { headers, cache: 'no-store' },
  );
  return NextResponse.json(json, { status });
}
