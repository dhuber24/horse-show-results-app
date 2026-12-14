import Link from 'next/link';
import Breadcrumbs from '@/components/Breadcrumbs';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import type { ShowCompany } from '@/lib/show-companies';
import CompaniesManager from './CompaniesManager';

/**
 * Show companies — the business a plan is sold to (migrations 142, 168).
 *
 * A company's plan reaches every account in it, and is changed at Manage Subscriptions. Each company's page
 * issues its invoices (migration 172); the company pays them on My Organizations.
 */
export default async function AdminCompaniesPage() {
  const headers = await getAuthHeaders();
  let companies: ShowCompany[] = [];
  let loadFailed = false;
  if (headers) {
    const res = await fetch(`${API_URL}/show-companies/`, { headers, cache: 'no-store' }).catch(() => null);
    if (res?.ok) companies = (await readJsonBody(res)) ?? [];
    else loadFailed = true;
  }

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Show Management Organizations' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Show Management Organizations</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          The clubs and firms that run shows, the staff accounts that work for them, and the plan
          each is on. Plans are changed at{' '}
          <Link href="/admin/subscriptions" className="underline" style={{ color: 'var(--accent)' }}>Manage Subscriptions</Link>;
          each organization&apos;s page has its usage statement and invoices.
        </p>
      </div>
      {loadFailed ? (
        <p className="text-sm rounded border p-3" style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}>
          The show management organizations could not be loaded.
        </p>
      ) : (
        <CompaniesManager initialCompanies={companies} />
      )}
    </main>
  );
}
