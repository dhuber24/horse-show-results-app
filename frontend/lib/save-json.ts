import { errorMessage } from '@/lib/api-error';

/** Sends a change to one of the app's own routes and answers what came back. Throws an
 *  Error that says why it was refused, or `fallback` where nothing does. */
export async function saveJson<T = unknown>(url: string, method: string, body: unknown, fallback: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error(`${fallback} Check your connection and try again.`);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(json, fallback));
  return json as T;
}

/** What a thrown Error says, or `fallback`. */
export const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
