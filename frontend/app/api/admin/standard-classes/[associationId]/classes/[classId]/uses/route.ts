import { NextRequest } from 'next/server';
import { relayToBackend } from '@/lib/backend-fetch';

/** The shows and organizations using a class's code. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ associationId: string; classId: string }> },
) {
  const { associationId, classId } = await params;
  return relayToBackend(
    `/standard-class-imports/${encodeURIComponent(associationId)}/classes/${encodeURIComponent(classId)}/uses`,
  );
}
