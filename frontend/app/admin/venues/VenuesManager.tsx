'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import RegistryDelete from '@/components/registry/RegistryDelete';
import {
  Fact,
  RegistryCard,
  RegistryFacts,
  RegistryFinder,
  RegistrySection,
  registryDate,
  type RegistrySelect,
} from '@/components/registry/RegistryPage';
import { useRegistrySearch } from '@/components/registry/useRegistrySearch';
import { venueAddressLine } from '@/lib/venue';

/** As `VenueOut` gives one, less what this page does not print. */
export interface RegistryVenue {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  created_at: string | null;
}

/** `GET /venues/search/options`. */
export interface VenueSearchOptions {
  total: number;
  states: string[];
}

/** Named as `GET /venues/search` takes them. */
const NO_FILTERS = { q: '', state: '' };
type Filters = typeof NO_FILTERS;

/** The whole directory, for a GaitDesk admin. A show manager's page is
 *  `OrganizationVenues`. `options` is null when they could not be read: the
 *  search box still works. */
export default function VenuesManager({ options }: { options: VenueSearchOptions | null }) {
  const router = useRouter();
  const search = useRegistrySearch<RegistryVenue, Filters>({
    url: '/api/venues/search',
    rowsKey: 'venues',
    noFilters: NO_FILTERS,
  });

  const selects: RegistrySelect<Filters>[] = [
    { key: 'state', label: 'Filter by state', any: 'Any state', choices: (options?.states ?? []).map((s) => [s, s]) },
  ];

  return (
    <div className="space-y-6">
      <RegistrySection
        title="Venues"
        action={
          <Link
            href="/admin/venues/new"
            className="px-4 py-2 rounded text-sm font-medium"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
          >
            Add Venue
          </Link>
        }
      />

      <RegistryFinder
        search={search}
        one="a venue"
        many="venues"
        count={options && `${options.total} in the directory`}
        placeholder="Search by name, street, city, state or zip…"
        selects={selects}
      >
        {(venue) => (
          <RegistryCard
            name={venue.name}
            actions={
              <>
                <Link
                  href={`/admin/venues/${venue.id}`}
                  className="text-sm font-medium underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Edit
                </Link>
                <RegistryDelete
                  name={venue.name}
                  url={`/api/venues/${venue.id}`}
                  fallback="Failed to delete venue. It may be linked to existing shows."
                  onDeleted={() => {
                    search.remove(venue.id);
                    router.refresh();
                  }}
                />
              </>
            }
          >
            <RegistryFacts>
              <Fact name="Address" none="No address" wide>{venueAddressLine(venue)}</Fact>
              <Fact name="Added">{registryDate(venue.created_at)}</Fact>
            </RegistryFacts>
          </RegistryCard>
        )}
      </RegistryFinder>
    </div>
  );
}
