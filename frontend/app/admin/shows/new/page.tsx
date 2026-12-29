import { auth } from '@/auth';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { fetchVenues, fetchAssociations } from '@/lib/api';
import type { BreedAssociationOption } from '@/lib/show-breed-association';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import Breadcrumbs from '@/components/Breadcrumbs';
import { fetchMyFeatures } from '@/lib/show-companies';
import { fetchShowOrganizations, opensOn } from '@/lib/show-organizations';
import WizardStepper from '../_wizard/WizardStepper';
import { buildSteps } from '../_wizard/steps';
import { OrganizationBlocked } from './ShowOrganization';
import Step1Client, { type ExistingSecretary } from './Step1Client';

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

/**
 * New Show: Step 1 of setup, whose first question is which organization the
 * show is for (2026-12-28). It decides everything the show starts with, and
 * until then it was asked only of somebody with two that could set one up --
 * never of a GaitDesk admin, whose shows started with nobody's settings.
 *
 * `?company=` answers it, as on an organization's other pages.
 */
export default async function NewShowPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const { company: companyParam } = await searchParams;
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  const role = user?.role;
  const callerUserId = user?.id ?? null;
  if (!role || !['ADMIN', 'SHOW_MANAGER', 'SHOW_SECRETARY'].includes(role)) {
    redirect('/admin');
  }

  const headers = await getAuthHeaders();
  const [venues, breedAssociations, secretaries, myFeatures, choice] = await Promise.all([
    fetchVenues(),
    // What the show may run under (migration 236); it starts Open, which is none.
    fetchAssociations(headers ?? undefined, 'breed').catch(() => []) as Promise<BreedAssociationOption[]>,
    fetchSecretaries(),
    fetchMyFeatures(headers),
    fetchShowOrganizations(headers),
  ]);

  const heading = (
    <Breadcrumbs
      crumbs={[
        { label: 'Admin', href: '/admin' },
        { label: 'Shows', href: '/admin/shows' },
        { label: 'New Show' },
      ]}
    />
  );
  const title = (
    <h1 className="text-2xl font-bold mt-2" style={{ color: 'var(--foreground)' }}>
      New Show
    </h1>
  );

  // Nothing to ask and nothing to set up yet. For somebody whose only
  // organization is on Free, or owes for a show (migrations 169, 173), this is
  // where they choose a plan or settle up, and the page then becomes Step 1.
  // `POST /shows` refuses it either way; this only decides what to offer.
  const only = choice?.organizations.length === 1 ? choice.organizations[0] : null;
  const instead = !choice ? (
    <p
      className="text-sm rounded border p-3"
      role="alert"
      style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
    >
      Your organizations could not be loaded. Refresh in a moment.
    </p>
  ) : only?.blocked_by ? (
    <OrganizationBlocked organization={only} mine={myFeatures} />
  ) : choice.organizations.length === 0 && role !== 'ADMIN' ? (
    <p className="text-sm" style={{ color: 'var(--muted)' }}>
      You are not in a show management organization yet.{' '}
      <Link href="/admin/my-company" className="underline" style={{ color: 'var(--accent)' }}>
        Create one on My Organizations
      </Link>{' '}
      to set up a show.
    </p>
  ) : null;
  if (!choice || instead) {
    return (
      <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
        <div>
          {heading}
          {title}
        </div>
        {instead}
      </main>
    );
  }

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

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
      <div>
        {heading}
        {title}
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Step 1 of {steps.length}: basic show information and Show Secretary.
        </p>
      </div>

      {/* No hub link: the show does not exist yet, which is also why every step
          here is an unlinked preview of what is coming. */}
      <WizardStepper current="basic" steps={steps} hubHref={null} />

      <Step1Client
        callerRole={role}
        callerUserId={callerUserId}
        venues={venues}
        breedAssociations={breedAssociations}
        secretaries={secretaries}
        organizations={choice.organizations}
        initialCompanyId={opensOn(choice, companyParam)}
        mine={myFeatures}
      />
    </main>
  );
}
