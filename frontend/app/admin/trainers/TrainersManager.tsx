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
  RegistryTag,
  registryDate,
  type RegistrySelect,
} from '@/components/registry/RegistryPage';
import { useRegistrySearch } from '@/components/registry/useRegistrySearch';
import { trainerSubscriptionHref } from '@/lib/subscriptions';

/** As `TrainerOut` gives one, less what this page does not print. */
export interface RegistryTrainer {
  id: string;
  user_id: string | null;
  name: string;
  business_name: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  private_phone: string | null;
  phone: string | null;
  email: string | null;
  user_email: string | null;
  horse_count: number;
  created_at: string;
  is_public: boolean;
  is_pro: boolean;
  pro_request_plan: 'monthly' | 'annual' | null;
}

/** `GET /trainers/search/options`. */
export interface TrainerSearchOptions {
  total: number;
  listed: number;
  pro_requests: number;
  states: string[];
}

/** Named as `GET /trainers/search` takes them. */
const NO_FILTERS = { q: '', state: '', listing: '', plan: '', account: '' };
type Filters = typeof NO_FILTERS;

/** `options` is null when they could not be read: the search box still works. */
export default function TrainersManager({ options }: { options: TrainerSearchOptions | null }) {
  const router = useRouter();
  const search = useRegistrySearch<RegistryTrainer, Filters>({
    url: '/api/trainers/search',
    rowsKey: 'trainers',
    noFilters: NO_FILTERS,
  });

  const selects: RegistrySelect<Filters>[] = [
    { key: 'state', label: 'Filter by state', any: 'Any state', choices: (options?.states ?? []).map((s) => [s, s]) },
    {
      key: 'listing',
      label: 'Filter by listing',
      any: 'Listed or not',
      choices: [
        ['listed', 'Listed'],
        ['not_listed', 'Not listed'],
      ],
    },
    {
      key: 'plan',
      label: 'Filter by plan',
      any: 'Any plan',
      choices: [
        ['basic', 'Basic'],
        ['pro', 'Pro'],
        ['requested', 'Asked for Pro'],
      ],
    },
    {
      key: 'account',
      label: 'Filter by account',
      any: 'Any account',
      choices: [
        ['linked', 'Has an account'],
        ['not_linked', 'Not linked'],
      ],
    },
  ];

  return (
    <div className="space-y-6">
      {/* No Add Trainer (2026-11-13): a trainer exists because they signed up.
          A row typed in here, like one typed in from a horse form, was a trainer
          who had never seen GaitDesk, so neither is offered any more. */}
      <RegistrySection title="Trainers">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          A trainer is added by signing up for their own trainer account at{' '}
          <Link href="/register/trainer" className="underline" style={{ color: 'var(--accent)' }}>/register/trainer</Link>.
          Only trainers with an account can be picked on a horse; a trainer shown as <em>Not linked</em> below
          was typed in before that and stays on the horses that already name them.
        </p>
        {options !== null && options.pro_requests > 0 && (
          <p className="text-sm" style={{ color: 'var(--warning-strong)' }}>
            {options.pro_requests} asking for Trainer Registry Pro —{' '}
            <Link href="/admin/subscriptions?tab=trainers" className="underline">answer at Manage Subscriptions</Link>.
          </p>
        )}
      </RegistrySection>

      <RegistryFinder
        search={search}
        one="a trainer"
        many="trainers"
        count={options && `${options.total} in the registry, ${options.listed} listed`}
        placeholder="Search by name, business, email, phone or place…"
        selects={selects}
      >
        {(trainer) => (
          <RegistryCard
            name={
              <span className="flex items-center gap-2 flex-wrap">
                {trainer.name}
                {trainer.is_public && <RegistryTag tone="muted">Listed</RegistryTag>}
                {trainer.is_pro && <RegistryTag tone="accent">Pro</RegistryTag>}
                {trainer.pro_request_plan && <RegistryTag tone="warning">Asked for Pro</RegistryTag>}
              </span>
            }
            actions={
              <>
                <Link
                  href={`/admin/trainers/${trainer.id}`}
                  className="text-sm font-medium underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Manage
                </Link>
                <Link
                  href={trainerSubscriptionHref(trainer.id)}
                  className="text-sm font-medium underline text-right max-w-24 sm:max-w-none"
                  style={{ color: 'var(--accent)' }}
                >
                  Manage subscription
                </Link>
                <RegistryDelete
                  name={trainer.name}
                  url={`/api/trainers/${trainer.id}`}
                  fallback="Failed to delete trainer."
                  onDeleted={() => {
                    search.remove(trainer.id);
                    router.refresh();
                  }}
                />
              </>
            }
          >
            <RegistryFacts>
              <Fact name="Business">{trainer.business_name}</Fact>
              <Fact name="Location">{[trainer.city, trainer.state, trainer.country].filter(Boolean).join(', ')}</Fact>
              <Fact name="Public email">{trainer.email}</Fact>
              <Fact name="Public phone">{trainer.phone}</Fact>
              <Fact name="Private phone">{trainer.private_phone}</Fact>
              <Fact name="User account" none="Not linked">
                {trainer.user_id && (
                  <Link href={`/admin/users/${trainer.user_id}`} className="underline" style={{ color: 'var(--accent)' }}>
                    {trainer.user_email ?? 'View user'}
                  </Link>
                )}
              </Fact>
              <Fact name="Horses">{trainer.horse_count.toString()}</Fact>
              <Fact name="Added">{registryDate(trainer.created_at)}</Fact>
            </RegistryFacts>
          </RegistryCard>
        )}
      </RegistryFinder>
    </div>
  );
}
