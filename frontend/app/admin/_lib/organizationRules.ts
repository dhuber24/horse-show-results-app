import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import type { CompanyShowRules } from '@/lib/show-rules';
import type { MyCompany } from '../my-company/types';

export type OrganizationRules = {
  /** Every organization the signed-in office works for. */
  companies: { id: string; name: string }[];
  /** The one the page is for: `?company=`, else the first. Null for somebody
   *  in no organization. */
  company: { id: string; name: string } | null;
  /** Its Show Rules and lists, or null when they could not be read. */
  rules: CompanyShowRules | null;
};

/**
 * What an organization's Divisions & Events page and its Show Rules page load
 * (migration 225): the organizations the signed-in manager or secretary works
 * for, the one picked, and its rules and lists (`GET /my-company/{id}/show-rules`).
 *
 * Signed out goes to the login and back to `path`. A GaitDesk admin, who is in
 * no organization, goes to the organizations list; anybody else to `/admin`.
 */
export async function loadOrganizationRules(path: string, companyParam: string | undefined): Promise<OrganizationRules> {
  const session = await auth();
  if (!session?.user) {
    const here = companyParam ? `${path}?company=${encodeURIComponent(companyParam)}` : path;
    redirect(`/login?next=${encodeURIComponent(here)}`);
  }
  const role = (session.user as { role?: string }).role;
  if (role === 'ADMIN') redirect('/admin/companies');
  if (role !== 'SHOW_MANAGER' && role !== 'SHOW_SECRETARY') redirect('/admin');

  const headers = await getAuthHeaders();
  const get = async <T,>(apiPath: string): Promise<T | null> => {
    if (!headers) return null;
    const res = await fetch(`${API_URL}${apiPath}`, { headers, cache: 'no-store' }).catch(() => null);
    return res?.ok ? ((await readJsonBody(res)) as T) : null;
  };

  const companies = ((await get<MyCompany[]>('/my-company')) ?? []).map(({ id, name }) => ({ id, name }));
  const company = companies.find((c) => c.id === companyParam) ?? companies[0] ?? null;
  const rules = company ? await get<CompanyShowRules>(`/my-company/${company.id}/show-rules`) : null;
  return { companies, company, rules };
}
