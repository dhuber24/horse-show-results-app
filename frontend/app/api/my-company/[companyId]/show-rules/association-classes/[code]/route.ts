import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The classes on one association's list in the organization's own divisions
 *  and events: what its Classes tab offers to add. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ companyId: string; code: string }> }) {
  const { companyId, code } = await params;
  return relayToBackend(
    `/my-company/${encodeURIComponent(companyId)}/show-rules/association-classes/${encodeURIComponent(code)}`,
  );
}
