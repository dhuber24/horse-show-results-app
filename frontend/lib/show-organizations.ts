/**
 * The organizations a new show can be for (`GET /users/me/show-organizations`,
 * `show_organizations` in `backend/show_companies.py`): New Show's first
 * question. A show starts with its organization's settings, rules and lists, so
 * nothing on the page is filled in until it is answered.
 */
import { API_URL, readJsonBody } from '@/lib/backend-fetch';
import type { SelfEntryCloses } from '@/lib/registration-window';

export interface ShowOrganization {
  id: string;
  name: string;
  /** The caller's own (migration 143), named after them. */
  personal: boolean;
  /** Why it can't set up a show yet, and the words for it; null when it can. */
  blocked_by: 'free' | 'pro_plus_lapsed' | 'settle_up' | null;
  blocked_message: string | null;
  /** Its Show Settings for the two questions Step 1 asks (migration 217). */
  entry_deadline_days_before: number | null;
  self_entry_closes: SelfEntryCloses | null;
  self_entry_days_before: number | null;
  /** The venues on its own list (migration 223), offered first. */
  venue_ids: string[];
}

export interface ShowOrganizations {
  organizations: ShowOrganization[];
  /** The one a show is for until another is picked; null asks. */
  default_id: string | null;
}

/** For a server component. Null when they could not be read. */
export async function fetchShowOrganizations(
  headers: Record<string, string> | null,
): Promise<ShowOrganizations | null> {
  if (!headers) return null;
  const res = await fetch(`${API_URL}/users/me/show-organizations`, { headers, cache: 'no-store' }).catch(() => null);
  const body = res?.ok ? await readJsonBody(res) : null;
  return Array.isArray(body?.organizations) ? (body as ShowOrganizations) : null;
}

/** The organization a page opens on: the one already said, in its address or
 *  with an upload, else the default. '' is none yet, and the page asks. */
export function opensOn({ organizations, default_id }: ShowOrganizations, said?: string | null): string {
  return [said, default_id].find((id) => organizations.some((o) => o.id === id)) ?? '';
}

/** Keeps the answer in the page's address, as on an organization's other
 *  pages, so a refresh or the browser's Back still has it. */
export function keepInAddress(id: string): void {
  window.history.replaceState(null, '', id ? `?company=${id}` : window.location.pathname);
}
