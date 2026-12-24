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
import { coatDescription } from '@/lib/horse-coat';

/** As `HorseOut` gives one, less what this page does not print. */
export interface RegistryHorse {
  id: string;
  name: string;
  barn_name: string | null;
  sex: string | null;
  owner_exhibitor_name: string | null;
  owner_name: string | null;
  trainer_name: string | null;
  breed_names: string[];
  color_name: string | null;
  pattern_name: string | null;
  age: number | null;
  created_at: string | null;
}

/** `GET /horses/registry/options`. */
export interface HorseRegistryOptions {
  total: number;
  breeds: { id: string; name: string }[];
}

/** Named as `GET /horses/registry` takes them. */
const NO_FILTERS = { q: '', sex: '', breed_id: '' };
type Filters = typeof NO_FILTERS;

const LISTS = [
  { href: '/admin/horses/breeds', label: 'Manage Breeds' },
  { href: '/admin/horses/colors', label: 'Manage Colors' },
  { href: '/admin/horses/patterns', label: 'Manage Patterns' },
];

/** `options` is null when they could not be read: the search box still works. */
export default function HorsesManager({ options }: { options: HorseRegistryOptions | null }) {
  const router = useRouter();
  const search = useRegistrySearch<RegistryHorse, Filters>({
    url: '/api/horses/registry',
    rowsKey: 'horses',
    noFilters: NO_FILTERS,
  });

  const selects: RegistrySelect<Filters>[] = [
    {
      key: 'sex',
      label: 'Filter by sex',
      any: 'Any sex',
      choices: ['Mare', 'Gelding', 'Stallion'].map((sex) => [sex, sex]),
    },
    {
      key: 'breed_id',
      label: 'Filter by breed',
      any: 'Any breed',
      choices: (options?.breeds ?? []).map((breed) => [breed.id, breed.name]),
    },
  ];

  return (
    <div className="space-y-6">
      <RegistrySection
        title="Horses"
        action={
          <Link
            href="/admin/horses/new"
            className="px-4 py-2 rounded text-sm font-medium"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
          >
            Add Horse
          </Link>
        }
      >
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {LISTS.map((list) => (
            <Link
              key={list.href}
              href={list.href}
              className="text-sm font-medium underline"
              style={{ color: 'var(--accent)' }}
            >
              {list.label}
            </Link>
          ))}
        </div>
      </RegistrySection>

      <RegistryFinder
        search={search}
        one="a horse"
        many="horses"
        count={options && `${options.total} in the registry`}
        placeholder="Search by name, barn name, owner, trainer, breed or color…"
        selects={selects}
      >
        {(horse) => (
          <RegistryCard
            name={horse.name}
            actions={
              <>
                <Link
                  href={`/admin/horses/${horse.id}`}
                  className="text-sm font-medium underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Edit
                </Link>
                <RegistryDelete
                  name={horse.name}
                  url={`/api/horses/${horse.id}`}
                  fallback="Failed to delete horse."
                  onDeleted={() => {
                    search.remove(horse.id);
                    router.refresh();
                  }}
                />
              </>
            }
          >
            <RegistryFacts>
              <Fact name="Barn name">{horse.barn_name}</Fact>
              <Fact name="Sex">{horse.sex}</Fact>
              <Fact name="Owner">{horse.owner_exhibitor_name ?? horse.owner_name}</Fact>
              <Fact name="Trainer">{horse.trainer_name}</Fact>
              <Fact name="Breed">{horse.breed_names.join(', ')}</Fact>
              <Fact name="Color">{coatDescription(horse.color_name, horse.pattern_name)}</Fact>
              <Fact name="Age">{horse.age?.toString()}</Fact>
              <Fact name="Added">{registryDate(horse.created_at)}</Fact>
            </RegistryFacts>
          </RegistryCard>
        )}
      </RegistryFinder>
    </div>
  );
}
