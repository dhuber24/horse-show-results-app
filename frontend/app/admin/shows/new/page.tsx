import { auth } from '@/auth';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { fetchVenues, fetchAssociations } from '@/lib/api';
import type { BreedAssociationOption } from '@/lib/show-breed-association';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import Breadcrumbs from '@/components/Breadcrumbs';
import AutomateShowCard from '@/components/AutomateShowCard';
import ChoosePlanPanel from '@/components/ChoosePlanPanel';
import { PRO_PLUS, fetchMyFeatures } from '@/lib/show-companies';
import WizardStepper from '../_wizard/WizardStepper';
import { buildSteps } from '../_wizard/steps';
import type { ShowDefaults } from '@/app/admin/my-company/types';
import Step1Client, { type ExistingSecretary } from './Step1Client';

/** One thing each company the show could run under keeps, by company id. A
 *  company that can't be read is left out. */
async function fetchPerCompany<T>(companyIds: string[], path: string): Promise<Record<string, T>> {
  const headers = await getAuthHeaders();
  if (!headers || companyIds.length === 0) return {};
  const byCompany: Record<string, T> = {};
  await Promise.all(
    companyIds.map(async (id) => {
      const res = await fetch(`${API_URL}/my-company/${id}/${path}`, { headers, cache: 'no-store' }).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
      if (body) byCompany[id] = body;
    }),
  );
  return byCompany;
}

async function fetchSecretaries(): Promise<ExistingSecretary[]> {
  const headers = await getAuthHeaders();
  if (!headers) return [];
  const res = await fetch(`${API_URL}/users/by-role?role=SHOW_SECRETARY`, {
    headers,
    cache: 'no-store',
  });
  if (!res.ok) return [];
  return res.json();
}

export default async function NewShowPage() {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  const role = user?.role;
  const callerUserId = user?.id ?? null;
  if (!role || !['ADMIN', 'SHOW_MANAGER', 'SHOW_SECRETARY'].includes(role)) {
    redirect('/admin');
  }

  const [venues, breedAssociations, secretaries, myFeatures] = await Promise.all([
    fetchVenues(),
    // What the show may run under (migration 236); it starts Open, which is none.
    getAuthHeaders()
      .then((h) => fetchAssociations(h ?? undefined, 'breed') as Promise<BreedAssociationOption[]>)
      .catch(() => [] as BreedAssociationOption[]),
    fetchSecretaries(),
    getAuthHeaders().then(fetchMyFeatures),
  ]);

  // The same list every setup step and the hub draw, read from `buildSteps`
  // rather than typed out here — a hand-written copy fell behind the wizard
  // twice and showed a five-step order that no longer existed. Nothing is
  // linkable or done yet, because the show does not exist until this step saves.
  const steps = buildSteps({
    showId: '',
    judgeCount: 0,
    sanctioningCount: 0,
    lodgingFeeCount: 0,
    feesCount: 0,
    divisionCount: 0,
    eventCount: 0,
    classCount: 0,
    futurityCount: 0,
    sidePotCount: 0,
    scoredClassCount: 0,
    cardedClassCount: 0,
    scoringChosenCount: 0,
    cardTypeCounts: { placing: 0, scored: 0, equitation: 0, timed: 0 },
    highPointChosen: false,
    healthPaperCount: 0,
    showbillReady: false,
  }).map((step) => ({ ...step, href: null, done: false }));

  // A company on GaitDesk Free sets up no show (migration 169): the office picks
  // Basic or Pro here, where it meets the wall, and the page then becomes Step
  // 1. `POST /shows` refuses it either way; this only decides what to offer.
  if (role !== 'ADMIN' && !myFeatures.can_set_up_shows) {
    return (
      <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
        <div>
          <Breadcrumbs
            crumbs={[
              { label: 'Admin', href: '/admin' },
              { label: 'Shows', href: '/admin/shows' },
              { label: 'New Show' },
            ]}
          />
          <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
            New Show
          </h1>
          {/* Migration 175: an unpaid Pro+ renewal is on no plan too, but it
              never chose Free, so it is told what happened instead. */}
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            {myFeatures.pro_plus_lapsed_message ??
              'Your organization is on GaitDesk Free, which lets you build your team but not set up a show yet.'}
          </p>
        </div>
        <div className="rounded-lg border p-5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
          <ChoosePlanPanel
            companies={myFeatures.companies}
            plans={myFeatures.plans}
            proPlusRequested={myFeatures.upgrade_requests.some((r) => r.feature === PRO_PLUS)}
            canBuyOnline={myFeatures.can_pay_online === true}
            buyProPlusLabel={myFeatures.pro_plus_lapsed_message ? 'Renew Pro+' : undefined}
          />
        </div>
      </main>
    );
  }

  // A finished show to pay for (migration 173): the next one waits until it is
  // settled — online on My Organizations, or by check that GaitDesk marks paid.
  // `POST /shows` refuses it either way; this only says so up front.
  if (role !== 'ADMIN' && myFeatures.settle_up_message) {
    return (
      <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
        <div>
          <Breadcrumbs
            crumbs={[
              { label: 'Admin', href: '/admin' },
              { label: 'Shows', href: '/admin/shows' },
              { label: 'New Show' },
            ]}
          />
          <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
            New Show
          </h1>
        </div>
        <div
          className="rounded-lg border p-5 space-y-3"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--text-deep)' }}
        >
          <p className="font-semibold" style={{ color: 'var(--foreground)' }}>
            Settle up your last show first
          </p>
          <p className="text-sm">{myFeatures.settle_up_message}</p>
          <Link
            href="/admin/my-company?tab=subscription"
            className="inline-block text-sm font-medium px-4 py-2 rounded"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
          >
            Settle up on My Organizations
          </Link>
        </div>
      </main>
    );
  }

  // An ADMIN belongs to no company and reads nobody's My Organizations.
  const setupCompanyIds = [
    ...new Set(
      [...(myFeatures.show_setup_companies ?? []).map((c) => c.id), myFeatures.default_show_company_id].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  // What each starts a new show with (migration 217), to prefill Step 1, and the
  // venues on its own list (migration 223), offered first.
  const [companyDefaults, companyVenues] = await Promise.all(
    role === 'ADMIN'
      ? [{}, {}]
      : [
          fetchPerCompany<ShowDefaults>(setupCompanyIds, 'show-defaults'),
          fetchPerCompany<{ id: string }[]>(setupCompanyIds, 'venues'),
        ],
  );

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        <Breadcrumbs
          crumbs={[
            { label: 'Admin', href: '/admin' },
            { label: 'Shows', href: '/admin/shows' },
            { label: 'New Show' },
          ]}
        />
        <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
          New Show
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Step 1 of {steps.length}: basic show information and Show Secretary.
        </p>
      </div>

      {/* No hub link: the show does not exist yet, which is also why every step
          here is an unlinked preview of what is coming. */}
      <WizardStepper current="basic" steps={steps} hubHref={null} />

      {/* The other door: a show whose club has already laid out its bill can
          start from that instead of being keyed in step by step. A paid
          feature (migration 142): the card is the same for everybody, and
          only the button knows whether their company is on the plan. */}
      <AutomateShowCard mine={myFeatures} />

      <Step1Client
        callerRole={role}
        callerUserId={callerUserId}
        venues={venues}
        breedAssociations={breedAssociations}
        secretaries={secretaries}
        companies={myFeatures.show_setup_companies ?? []}
        defaultCompanyId={myFeatures.default_show_company_id ?? null}
        companyDefaults={companyDefaults}
        companyVenues={Object.fromEntries(Object.entries(companyVenues).map(([id, list]) => [id, list.map((v) => v.id)]))}
      />
    </main>
  );
}
