import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchRegistryOptions } from '@/lib/registry-options';
import ExhibitorsManager, { type ExhibitorRegistryOptions } from './ExhibitorsManager';

/**
 * The exhibitor records, and the ones that are the same person twice.
 *
 * **An exhibitor record is not a user**, and that gap is what this page exists
 * to close. `/admin/users` is logins — roles, approval, passwords — and
 * somebody the show office typed in at a registration desk has none of that
 * deliberately: an account belongs to whoever will sign in to it, and the
 * office's job is to get a walk-up entered, not to invent them a password. So
 * since migration 140 there are real exhibitors with back numbers, entries and
 * bills that the Users screen will never show, and before this page there was
 * nowhere in the app that did.
 *
 * Laid out as every registry page is, in the order the questions get asked.
 * **Duplicates** first, because a duplicate is work somebody has to do; the
 * search over every record below it, because a record the office cannot find is
 * one it types in again — which is how the duplicate above gets made in the
 * first place.
 */
export default async function AdminExhibitorsPage() {
  // The admin layout admits secretaries and managers, and everything here is
  // ADMIN-only. No show office merges records (`backend/exhibitor_reach.py`).
  const session = await auth();
  if ((session?.user as { role?: string } | undefined)?.role !== 'ADMIN') redirect('/admin');

  const options = await fetchRegistryOptions<ExhibitorRegistryOptions>('/exhibitors/registry/options');

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Exhibitor Records' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Exhibitor Records</h1>
      </div>
      <ExhibitorsManager options={options} />
    </main>
  );
}
