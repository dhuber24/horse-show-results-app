import { redirect } from 'next/navigation';

/**
 * Where an organization's Show Rules were, in My Organizations, until they got
 * a page of their own (2026-12-15). Its Divisions & Events tab became the
 * Divisions & Events page; the rest is the Show Rules page.
 */
export default async function OldShowRulesPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string; tab?: string }>;
}) {
  const { company, tab } = await searchParams;
  const query = new URLSearchParams();
  if (company) query.set('company', company);
  const at = (path: string) => (query.toString() ? `${path}?${query}` : path);
  if (tab === 'lists') redirect(at('/admin/divisions-events'));
  if (tab) query.set('tab', tab);
  redirect(at('/admin/show-rules'));
}
