import Link from 'next/link';
import Breadcrumbs from '@/components/Breadcrumbs';
import OrganizationPicker from '../_lib/OrganizationPicker';
import { loadOrganizationRules } from '../_lib/organizationRules';
import { LIST_TABS, pickTab } from '@/lib/show-rules';
import CompanyListsClient from './CompanyListsClient';

const PATH = '/admin/divisions-events';

/**
 * Divisions & Events — an organization's own lists (migration 225), a page of
 * its own in the staff sidebar beneath Venues (2026-12-15).
 *
 * The divisions and events the organization's shows run, typed in or uploaded
 * from a CSV file per list, or added from APHA's own list. Every new show
 * starts with these (`company_show_rules.copy_lists_to_new_show`), and the
 * organization's per-division and per-event rules on Show Rules point at them.
 *
 * Its third tab, *Classes* (migration 248), is the classes standard at every
 * show. The three follow each other: a division or an event added creates its
 * classes, APHA's with their codes, and a class added brings its division and
 * event.
 *
 * `?company=` picks the organization for somebody in several; `?tab=` the list
 * on screen, `divisions`, `events` or `classes`.
 */
export default async function DivisionsEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string; tab?: string }>;
}) {
  const { company: companyParam, tab } = await searchParams;
  const { companies, company, rules } = await loadOrganizationRules(PATH, companyParam);

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Divisions & Events' }]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          {company ? `${company.name} Divisions & Events` : 'Divisions & Events'}
        </h1>
        {company && (
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            The divisions, events and classes your shows run. Pick them from APHA&rsquo;s list or add your own. Every
            new show starts with these, and the rules you set per division and per event on{' '}
            <Link
              href={`/admin/show-rules?company=${company.id}`}
              className="underline"
              style={{ color: 'var(--accent)' }}
            >
              Show Rules
            </Link>{' '}
            use them.
          </p>
        )}
      </div>

      {!company ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          You are not in a show management organization yet.{' '}
          <Link href="/admin/my-company" className="underline" style={{ color: 'var(--accent)' }}>
            Create one on My Organizations
          </Link>{' '}
          to keep its divisions and events.
        </p>
      ) : (
        <>
          <OrganizationPicker path={PATH} companies={companies} currentId={company.id} />
          {rules ? (
            <CompanyListsClient
              key={company.id}
              companyId={company.id}
              initial={rules}
              initialTab={pickTab(LIST_TABS, tab)}
            />
          ) : (
            <p
              className="text-sm rounded border p-3"
              role="alert"
              style={{
                borderColor: 'var(--error-border)',
                backgroundColor: 'var(--error-bg)',
                color: 'var(--error-strong)',
              }}
            >
              Your divisions and events could not be loaded. Refresh in a moment.
            </p>
          )}
        </>
      )}
    </main>
  );
}
