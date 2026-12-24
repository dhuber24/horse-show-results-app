import Link from 'next/link';
import { auth } from '@/auth';
import { API_URL } from '@/lib/backend-fetch';
import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchRegistryOptions } from '@/lib/registry-options';
import { venueAddressLine } from '@/lib/venue';
import OrganizationVenues from './OrganizationVenues';
import VenuesManager, { type VenueSearchOptions } from './VenuesManager';

async function fetchVenuesForUser(headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/venues/`, { headers, cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/** A show manager's organizations and the venues on each one's list (migration
 *  223). Null when the organizations could not be read. */
async function fetchOrganizationLists(headers: Record<string, string>) {
  const res = await fetch(`${API_URL}/my-company`, { headers, cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return null;
  const companies = ((await res.json()) as { id: string; name: string }[]).map(({ id, name }) => ({ id, name }));
  const lists = await Promise.all(
    companies.map(async ({ id }) => {
      const list = await fetch(`${API_URL}/my-company/${id}/venues`, { headers, cache: 'no-store' }).catch(() => null);
      return [id, list?.ok ? ((await list.json()) as { id: string }[]).map((v) => v.id) : null] as const;
    }),
  );
  return { companies, lists: Object.fromEntries(lists) };
}

/**
 * Venues. A show manager gets each organization's own list and the directory
 * to pick from (`OrganizationVenues`); a GaitDesk admin, who is in no
 * organization, gets the directory itself to keep (`VenuesManager`), laid out as
 * every registry page is.
 */
export default async function AdminVenuesPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string }>;
}) {
  const { company: companyParam } = await searchParams;
  const session = await auth();
  const user = session?.user as any;
  const role = user?.role;
  const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';

  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': INTERNAL_API_KEY,
    'X-User-Id': user?.id ?? '',
    'X-User-Role': role ?? '',
  };

  if (role === 'ADMIN') {
    const options = await fetchRegistryOptions<VenueSearchOptions>('/venues/search/options');
    return (
      <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
        <div>
          <Breadcrumbs crumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Venues' }]} />
          <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Venues</h1>
        </div>
        <VenuesManager options={options} />
      </main>
    );
  }

  const isManager = role === 'SHOW_MANAGER';
  const [venues, organizations] = await Promise.all([
    fetchVenuesForUser(headers),
    isManager ? fetchOrganizationLists(headers) : null,
  ]);

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Venues' },
        ]} />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>Venues</h1>
        {isManager && (
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            The places your organization holds shows. They come first when you pick a show&apos;s venue.
          </p>
        )}
      </div>

      {isManager ? (
        !organizations ? (
          <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
            Your organization&apos;s venues could not be loaded. Refresh in a moment.
          </p>
        ) : organizations.companies.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            You are not in a show management organization yet.{' '}
            <Link href="/admin/my-company" className="underline" style={{ color: 'var(--accent)' }}>
              Create one on My Organizations
            </Link>{' '}
            to keep a list of venues.
          </p>
        ) : (
          <OrganizationVenues
            companies={organizations.companies}
            initialDirectory={venues}
            initialLists={organizations.lists}
            initialCompanyId={
              organizations.companies.find((c) => c.id === companyParam)?.id ?? organizations.companies[0].id
            }
            currentUserId={user?.id}
          />
        )
      ) : venues.length === 0 ? (
        <p style={{ color: 'var(--muted)' }}>No venues yet.</p>
      ) : (
        <ul className="space-y-3">
          {(venues as any[]).map((venue: any) => (
            <li key={venue.id}>
              <Link
                href={`/admin/venues/${venue.id}`}
                className="block p-4 rounded-lg border transition-colors hover:bg-amber-50"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
              >
                <div className="font-semibold" style={{ color: 'var(--foreground)' }}>{venue.name}</div>
                <div className="text-sm mt-0.5" style={{ color: 'var(--muted)' }}>
                  {venueAddressLine(venue) || 'No address'}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
