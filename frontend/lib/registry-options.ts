import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';

/**
 * What a registry page is drawn from on the server: how many records there are
 * and what they can be narrowed by, never the records themselves. Null when it
 * could not be read: the search box still works.
 */
export async function fetchRegistryOptions<T>(path: string): Promise<T | null> {
  const headers = await getAuthHeaders();
  if (!headers) return null;
  try {
    const res = await fetch(`${API_URL}${path}`, { headers, cache: 'no-store' });
    return res.ok ? await readJsonBody(res) : null;
  } catch {
    return null;
  }
}
