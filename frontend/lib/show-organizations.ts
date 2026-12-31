/**
 * The organizations a new show can be for (`GET /users/me/show-organizations`,
 * `show_organizations` in `backend/show_companies.py`): New Show's first
 * question. A show starts with its organization's settings, rules and lists, so
 * nothing on the page is filled in until it is answered.
 */
import type { AssociationOption } from '@/components/AssociationSelect';
import { API_URL, readJsonBody } from '@/lib/backend-fetch';
import type { SelfEntryCloses } from '@/lib/registration-window';
import { SHOWBILL_IMPORT, type MyFeatures } from '@/lib/show-companies';

export interface ShowOrganization {
  id: string;
  name: string;
  /** The caller's own (migration 143), named after them. */
  personal: boolean;
  /** Why it can't set up a show yet, and the words for it; null when it can. */
  blocked_by: 'free' | 'pro_plus_lapsed' | 'settle_up' | null;
  blocked_message: string | null;
  /** The paid features its own plan includes; every one for a GaitDesk admin. */
  features: string[];
  /** Its Show Settings for the two questions Step 1 asks (migration 217). */
  entry_deadline_days_before: number | null;
  self_entry_closes: SelfEntryCloses | null;
  self_entry_days_before: number | null;
  /** The venues on its own list (migration 223), offered first. */
  venue_ids: string[];
  /** The breed associations and clubs whose shows it puts on (migration 251),
   *  which Step 1 starts with. An API from before 2026-12-29 leaves it out. */
  association_ids?: string[];
  /** Its show secretaries, who work every show it runs. This and its payments are left
   *  out by an API from before 2026-12-30. */
  secretaries?: { id: string; full_name: string; email: string }[];
  /** Its own online payments switch (migration 222). */
  online_payments_on?: boolean;
  /** Why its shows can take nothing online whatever that says; null when they can. */
  online_payments_unavailable?: string | null;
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

/** The breed associations and clubs a new show starts with: the ones its
 *  organization puts on shows for (migration 251), of those there are to check, in
 *  the order they are listed. */
export function startingAssociations(
  organization: ShowOrganization | undefined,
  options: AssociationOption[],
): string[] {
  return options.map((a) => a.id).filter((id) => organization?.association_ids?.includes(id));
}

/**
 * For an organization whose own plan doesn't read show bills: the person's
 * features narrowed to that one, which the locked card and pages name and
 * whose upgrade they link to. Null when its plan does, and for one that can't
 * set up any show yet, which is said instead (`blocked_by`).
 *
 * Another of the person's organizations being on GaitDesk Pro is no help: that
 * used to be all anybody asked, and a Basic one's show bill was read
 * (2026-12-29). The upload and Create refuse it whatever a page shows.
 */
export function showBillLock(organization: ShowOrganization | undefined, mine: MyFeatures): MyFeatures | null {
  // `?.`: a page can be served by an API from before `features`.
  if (!organization || organization.blocked_by || organization.features?.includes(SHOWBILL_IMPORT)) return null;
  return {
    ...mine,
    features: organization.features ?? [],
    companies: mine.companies.filter((c) => c.id === organization.id),
  };
}

/** Keeps the answer in the page's address, as on an organization's other
 *  pages, so a refresh or the browser's Back still has it. */
export function keepInAddress(id: string): void {
  window.history.replaceState(null, '', id ? `?company=${id}` : window.location.pathname);
}
