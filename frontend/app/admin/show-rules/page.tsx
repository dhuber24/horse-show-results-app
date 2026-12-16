import Link from 'next/link';
import Breadcrumbs from '@/components/Breadcrumbs';
import { RULE_TABS, pickTab } from '@/lib/show-rules';
import OrganizationPicker from '../_lib/OrganizationPicker';
import { loadOrganizationRules } from '../_lib/organizationRules';
import CompanyShowRulesClient from './CompanyShowRulesClient';

const PATH = '/admin/show-rules';

/**
 * Show Rules — an organization's own (migration 225), a page of its own in the
 * staff sidebar beneath Divisions & Events (2026-12-15; it was part of My
 * Organizations until then).
 *
 * The rules GaitDesk applies at the organization's shows, set once: the Horses
 * & Riders rules, what an entry in each division needs, and how classes are
 * judged and posted. Every new show starts with a copy
 * (`backend/company_show_rules.py`), and each show's Show Rules setup step
 * changes its own. A rule left off is managed outside GaitDesk. The rules per
 * division and per event point at the Divisions & Events page's lists.
 *
 * `?company=` picks the organization for somebody in several; `?tab=` the tab.
 */
export default async function ShowRulesPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string; tab?: string }>;
}) {
  const { company: companyParam, tab } = await searchParams;
  const { companies, company, rules } = await loadOrganizationRules(PATH, companyParam);

  return (
    <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Show Rules' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          {company ? `${company.name} Show Rules` : 'Show Rules'}
        </h1>
        {company && (
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            The rules GaitDesk applies at your shows. Every new show starts with a copy, and each show&apos;s setup can
            change its own. A rule left off is managed outside GaitDesk, by your show office. Rules per division and per
            event use the lists on your{' '}
            <Link
              href={`/admin/divisions-events?company=${company.id}`}
              className="underline"
              style={{ color: 'var(--accent)' }}
            >
              Divisions &amp; Events
            </Link>{' '}
            page.
          </p>
        )}
      </div>

      {!company ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          You are not in a show management organization yet.{' '}
          <Link href="/admin/my-company" className="underline" style={{ color: 'var(--accent)' }}>
            Create one on My Organizations
          </Link>{' '}
          to set its show rules.
        </p>
      ) : (
        <>
          <OrganizationPicker path={PATH} companies={companies} currentId={company.id} />
          {rules ? (
            <CompanyShowRulesClient
              key={company.id}
              companyId={company.id}
              initial={rules}
              initialTab={pickTab(RULE_TABS, tab)}
            />
          ) : (
            <p
              className="text-sm rounded border p-3"
              role="alert"
              style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
            >
              Your show rules could not be loaded. Refresh in a moment.
            </p>
          )}
        </>
      )}
    </main>
  );
}
