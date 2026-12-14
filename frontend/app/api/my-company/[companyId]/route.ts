import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** Delete an organization that has no shows and nothing left to pay. Show
 *  managers and secretaries. Answers with every organization the caller is still in. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return relayToBackend(`/my-company/${companyId}`, { method: 'DELETE' });
}
