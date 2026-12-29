import Link from 'next/link';
import Breadcrumbs from '@/components/Breadcrumbs';
import OrganizationPicker from '../_lib/OrganizationPicker';
import { loadOrganizationRules } from '../_lib/organizationRules';
import { SHOWS_QUESTION, showsLine } from '@/lib/company-associations';
import { LIST_TABS, pickTab } from '@/lib/show-rules';
import CompanyListsClient from './CompanyListsClient';

const PATH = '/admin/divisions-events';

/**
 * Divisions & Events — an organization's own lists (migration 225), a page of
 * its own in the staff sidebar beneath Venues (2026-12-15).
 *
 * The divisions and events the organization's shows run, typed in or uploaded
 * from a CSV file per list, or added from an association's own list. Every new
 * show starts with these (`company_show_rules.copy_lists_to_new_show`), and the
 * organization's per-division and per-event rules on Show Rules point at them.
 *
 * Its third tab, *Classes* (migration 248), is the classes standard at every
 * show, an association's with their codes. A class added brings its division and
 * event; adding one of those creates no class.
 *
 * **Whose names and classes it offers is asked on My Organizations** (migration
 * 251): only those of the associations whose shows the organization puts on. The
 * page says which, and asks for an answer where there is none.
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
            The divisions, events and classes your shows run. Every new show starts with these, and the rules you set
            per division and per event on{' '}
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
            <>
              {rules.associations && <ShowsPutOn companyId={company.id} said={showsLine(rules.associations)} />}
              <CompanyListsClient
                key={company.id}
                companyId={company.id}
                companyName={company.name}
                initial={rules}
                initialTab={pickTab(LIST_TABS, tab)}
              />
            </>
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

/** What shows the organization puts on, or the question where nobody has answered it. */
function ShowsPutOn({ companyId, said }: { companyId: string; said: string | null }) {
  return (
    <div
      className="text-sm rounded border p-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--text-deep)' }}
    >
      {said ? (
        <p>{said}</p>
      ) : (
        <>
          <p className="font-medium" style={{ color: 'var(--foreground)' }}>
            {SHOWS_QUESTION}
          </p>
          <p>
            <Link
              href={`/admin/my-company?tab=details&company=${companyId}`}
              className="underline"
              style={{ color: 'var(--accent)' }}
            >
              Answer on My Organizations
            </Link>
            , and you can pick from their divisions, events and classes here. Until then, add your own.
          </p>
        </>
      )}
    </div>
  );
}
