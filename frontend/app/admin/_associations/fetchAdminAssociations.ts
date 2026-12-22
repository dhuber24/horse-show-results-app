import { API_URL } from '@/lib/backend-fetch';
import type { AdminAssociation } from './AssociationsAdmin';

/** Every breed registry or every club body, with its whole list, for the
 *  admin's page. Server-side: the headers carry the admin's role. */
export async function fetchAdminAssociations(
  type: 'breed' | 'club',
  headers: Record<string, string>,
): Promise<AdminAssociation[]> {
  const res = await fetch(`${API_URL}/associations/admin?type=${type}`, { headers, cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch the ${type === 'breed' ? 'breed associations' : 'clubs'}`);
  return res.json();
}
