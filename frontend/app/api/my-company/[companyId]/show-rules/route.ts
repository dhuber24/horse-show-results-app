import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** An organization's Show Rules, all four tabs (migration 225). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return relayToBackend(`/my-company/${encodeURIComponent(companyId)}/show-rules`);
}
