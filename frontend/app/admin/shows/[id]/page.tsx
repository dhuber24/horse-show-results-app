import Link from 'next/link';
import { auth } from '@/auth';
import { fetchShow, fetchClasses } from '@/lib/api';
import { API_URL, getAuthHeaders, readJsonBody } from '@/lib/backend-fetch';
import UpgradeToProLink from '@/components/UpgradeToProLink';
import {
  ASSOCIATION_EXPORT,
  NO_FEATURES,
  fetchMyFeatures,
  fetchShowPlan,
  showHasFeature,
  upgradeScopeForShow,
  type MyFeatures,
  type ShowPlan,
} from '@/lib/show-companies';
import ShowStatusControl from './ShowStatusControl';
import TestingOnlyToggle from '@/components/TestingOnlyToggle';
import { registrationAnswered } from '@/lib/registration-window';
import Breadcrumbs from '@/components/Breadcrumbs';
import VenueMapLink from '@/components/VenueMapLink';
import { featureDeclined, featureStepHref } from '../_wizard/steps';
import { fetchStepCounts } from './setup/_lib/fetchStepCounts';
import { showSections, type ShowSection as Tile } from './sections';
import { BOARD_NOT_LIVE, boardReadable } from '@/lib/show-board';
import { classesInNoFile, exportBodies } from '@/lib/association-export';
import { inWords } from '@/lib/company-associations';
import { breedCode, showBreeds } from '@/lib/show-breed-association';

/**
 * A tile whose setup step was skipped (migration 154): the show said it does not
 * use this. Greyed out and not a link, like a disabled Score Classes, so the
 * dashboard stops offering something the show has declined — with the one way
 * back named on the tile, since the setup step is where that decision lives.
 */
function SkippedTile({ tile, stepHref }: { tile: Tile; stepHref: string }) {
  const reason = `Skipped in setup — this show does not use ${tile.title === 'High Point' ? 'a high point' : tile.title.toLowerCase()}.`;
  return (
    <div
      className="block p-6 rounded-lg border border-dashed cursor-not-allowed"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}
      aria-disabled="true"
      title={reason}
    >
      <div className="flex items-start gap-4">
        <div className="text-3xl opacity-40" aria-hidden>{tile.icon}</div>
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--muted)' }}>
            {tile.title}
          </h2>
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            {reason}
          </p>
          <Link
            href={stepHref}
            className="inline-block text-sm mt-2 hover:underline cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            Change this in setup →
          </Link>
        </div>
      </div>
    </div>
  );
}

function ScoringTile({ tile, status }: { tile: Tile; status: string }) {
  if (status === 'ACTIVE') {
    return (
      <Link
        href={tile.href}
        className="block p-6 rounded-lg border transition-colors hover:bg-amber-50"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      >
        <div className="flex items-start gap-4">
          <div className="text-3xl" aria-hidden>{tile.icon}</div>
          <div>
            <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
              {tile.title}
            </h2>
            <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
              {tile.description}
            </p>
          </div>
        </div>
      </Link>
    );
  }

  // Not active: shown disabled rather than omitted, so the tile is never
  // simply missing — the explanation is the reason to reach for the status
  // control above instead of a dead end.
  const reason =
    status === 'COMPLETED'
      ? 'Scoring is closed — this show is marked Completed.'
      : 'Set the show to "In Progress" above to enable scoring.';
  return <DisabledTile tile={tile} reason={reason} />;
}

/** A tile that isn't a link yet, saying why in place of its description. */
function DisabledTile({ tile, reason }: { tile: Tile; reason: string }) {
  return (
    <div
      className="block p-6 rounded-lg border cursor-not-allowed"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-subtle)' }}
      aria-disabled="true"
      title={reason}
    >
      <div className="flex items-start gap-4">
        <div className="text-3xl opacity-40" aria-hidden>{tile.icon}</div>
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--muted)' }}>
            {tile.title}
          </h2>
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            {reason}
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * The association export at a show whose company is on GaitDesk Basic (migration 168).
 * The section stays, so the office knows the export exists and what it needs;
 * the endpoint refuses a Basic show itself (`require_show_feature`).
 */
function AssociationExportLocked({ plan, mine }: { plan: ShowPlan | null; mine: MyFeatures }) {
  const scope = upgradeScopeForShow(mine, plan);
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
      <p className="text-sm flex-1" style={{ color: 'var(--muted)' }}>
        Exporting entries in an association&apos;s format is part of GaitDesk Pro
        {plan?.company_name ? `, and ${plan.company_name} is on ${plan.plan_label}` : ''}.
        {!scope && ' Ask the show’s manager about upgrading.'}
      </p>
      {scope && <UpgradeToProLink mine={scope} feature={ASSOCIATION_EXPORT} compact />}
    </div>
  );
}

async function fetchScribeNames(
  showId: string,
  headers: Record<string, string>,
): Promise<string[]> {
  const res = await fetch(`${API_URL}/shows/${showId}/scribes`, {
    headers,
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const rows: { full_name: string }[] = await res.json();
  return rows.map((r) => r.full_name);
}

/** The office's own notes (migration 184), or null when there are none or
 *  they could not be read — the dashboard then simply shows no card. */
async function fetchOfficeNotes(showId: string): Promise<string | null> {
  const headers = await getAuthHeaders();
  if (!headers) return null;
  const res = await fetch(`${API_URL}/shows/${showId}/office-notes`, { headers, cache: 'no-store' });
  if (!res.ok) return null;
  const body = await readJsonBody(res);
  return (body?.office_notes as string | null | undefined) ?? null;
}

/** Whether the show is testing-only (migration 221). Admin only. */
async function fetchIsTesting(showId: string, headers: Record<string, string>): Promise<boolean> {
  const res = await fetch(`${API_URL}/shows/${showId}/testing`, { headers, cache: 'no-store' });
  if (!res.ok) return false;
  return Boolean((await res.json()).is_testing);
}

export default async function AdminShowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [show, classes, stepCounts, officeNotes] = await Promise.all([
    fetchShow(id),
    fetchClasses(id),
    fetchStepCounts(id),
    fetchOfficeNotes(id),
  ]);
  // Read the way the wizard reads it -- declined, and still none set up -- so a
  // tile is greyed out exactly when the setup step says the show has declined it.
  const declined = (feature: Tile['feature']) => (feature ? featureDeclined(stepCounts, feature) : false);
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  const isAdmin = user?.role === 'ADMIN';
  const isShowAdmin = user?.role === 'SHOW_SECRETARY';

  let scribeNames: string[] = [];
  let showPlan: ShowPlan | null = null;
  let mine: MyFeatures = NO_FEATURES;
  let isTesting = false;
  if ((isAdmin || isShowAdmin) && user?.id) {
    const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';
    const headers = {
      'Content-Type': 'application/json',
      'X-API-Key': INTERNAL_API_KEY,
      'X-User-Id': user.id,
      'X-User-Role': user.role ?? '',
    };
    scribeNames = await fetchScribeNames(id, headers);
    // Testing-only (migration 221) is a GaitDesk admin's flag alone.
    if (isAdmin) isTesting = await fetchIsTesting(id, headers);
  }

  // The association export is GaitDesk Pro (migration 168), and the show's
  // plan -- not the caller's -- decides it, for whichever office role is reading.
  // Offered for every body the show runs under (migration 225).
  const bodies = exportBodies(show);
  const inNoFile = classesInNoFile(show, classes);
  // The number and region each breed association gave the show, or an Open show's own.
  const breeds = showBreeds(show);
  const numbers: { code?: string; show_number?: string | null; region?: string | null }[] =
    breeds.length > 0 ? breeds : [show];
  const unnumbered = numbers.filter((its) => !its.show_number);
  if (bodies.length > 0) {
    const authHeaders = await getAuthHeaders();
    [showPlan, mine] = await Promise.all([fetchShowPlan(id, authHeaders), fetchMyFeatures(authHeaders)]);
  }

  return (
    <main className="max-w-3xl mx-auto p-4 md:p-6 space-y-8">
      <div>
        <Breadcrumbs crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: 'Shows', href: '/admin/shows' },
          { label: show.name },
        ]} />
        <div className="flex items-center gap-2 mt-2">
          <h1 className="text-2xl font-bold" style={{ color: 'var(--foreground)' }}>{show.name}</h1>
          <span className="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
            {breedCode(show)}
          </span>
        </div>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          {show.venue ? (
            <>
              <VenueMapLink venue={show.venue} address={show.venue_address} />
              {' · '}
            </>
          ) : null}
          📅 {show.start_date} – {show.end_date}
        </p>
        <div className="mt-2">
          <ShowStatusControl
            showId={id}
            currentStatus={show.status}
            classCount={classes.length}
            startDate={show.start_date}
            endDate={show.end_date}
            venueId={show.venue_id ?? null}
            registrationAnswered={registrationAnswered(show)}
          />
        </div>
        {isAdmin && (
          <div
            className="mt-3 rounded-lg border px-4 py-3"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
          >
            <TestingOnlyToggle
              endpoint={`/api/shows/${id}/testing`}
              field="is_testing"
              initial={isTesting}
              label="Testing only"
              description="Left out of every public list of shows and circuit standings except a GaitDesk admin's and a tester's. Anyone handed the link can still open it. Only GaitDesk admins see this setting."
            />
          </div>
        )}
        {(isAdmin || isShowAdmin) && (
          <p className="text-sm mt-2" style={{ color: 'var(--muted)' }}>
            {scribeNames.length > 0 ? (
              <>Scribes: {scribeNames.join(' · ')}</>
            ) : (
              <>
                No scribes assigned yet —{' '}
                <Link
                  href={`/admin/shows/${id}/edit`}
                  className="underline"
                  style={{ color: 'var(--accent)' }}
                >
                  manage staff
                </Link>
                .
              </>
            )}
          </p>
        )}
        {/* The office's standing reminders (migration 184), above the tiles
            because a reminder nobody passes on the way in is not one. */}
        {officeNotes && (
          <div
            className="mt-4 rounded-lg border px-4 py-3"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
          >
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
                Office notes
              </h2>
              <Link
                href={`/admin/shows/${id}/edit`}
                className="text-xs hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Edit
              </Link>
            </div>
            <p className="text-sm mt-1 whitespace-pre-wrap" style={{ color: 'var(--foreground)' }}>
              {officeNotes}
            </p>
            <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
              Only this show&apos;s office staff see these.
            </p>
          </div>
        )}
      </div>

      <div className="grid sm:grid-cols-2 desktop:grid-cols-3 gap-4">
        {showSections(id).map((tile) => tile.scoring ? (
          <ScoringTile key={tile.href} tile={tile} status={show.status} />
        ) : tile.board && !boardReadable(show.status) ? (
          <DisabledTile key={tile.href} tile={tile} reason={BOARD_NOT_LIVE} />
        ) : declined(tile.feature) ? (
          <SkippedTile key={tile.href} tile={tile} stepHref={featureStepHref(id, tile.feature!)} />
        ) : (
          <Link
            key={tile.href}
            href={tile.href}
            {...(tile.newTab ? { target: '_blank', rel: 'noopener' } : {})}
            className="block p-6 rounded-lg border transition-colors hover:bg-amber-50"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
          >
            <div className="flex items-start gap-4">
              <div className="text-3xl" aria-hidden>{tile.icon}</div>
              <div>
                <h2 className="text-lg font-semibold flex items-center gap-2" style={{ color: 'var(--foreground)' }}>
                  {tile.title}
                </h2>
                <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
                  {tile.description}
                </p>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {bodies.length > 0 && (
        <div className="border rounded-lg p-4 space-y-3" style={{ borderColor: 'var(--border)' }}>
          <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>Association Export</h2>
          {numbers.map((its) => (
            <p key={its.code ?? ''} className="text-sm" style={{ color: 'var(--muted)' }}>
              {breeds.length > 1 ? `${its.code} show #` : 'Show #'}:{' '}
              <span className="font-mono" style={{ color: 'var(--foreground)' }}>{its.show_number || 'Not set'}</span>
              {its.region ? (
                <>
                  {' '}· Region:{' '}
                  <span className="font-mono" style={{ color: 'var(--foreground)' }}>{its.region}</span>
                </>
              ) : null}
            </p>
          ))}
          {!showHasFeature(showPlan, ASSOCIATION_EXPORT) ? (
            <AssociationExportLocked plan={showPlan} mine={mine} />
          ) : (
            <>
              {/* One file per body the show runs under: each body's own class
                  codes, registration and membership numbers (migration 225). */}
              <div className="flex flex-wrap gap-2">
                {bodies.map((code) => (
                  <a
                    key={code}
                    href={`/api/shows/${id}/association-export?association=${encodeURIComponent(code)}`}
                    download
                    className="px-4 py-2 rounded text-sm font-medium"
                    style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
                  >
                    Export {code} Entries (CSV)
                  </a>
                ))}
              </div>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                One row per entry: show number and year, back number, the horse&apos;s registration number,
                class code and name, and the exhibitor&apos;s membership number with that association.
                {unnumbered.length > 0 &&
                  ` The show number column${
                    breeds.length > 1 ? ` in ${inWords(unnumbered.map((its) => `${its.code}'s`))}` : ''
                  } stays empty until one is set.`}
                {inNoFile > 0 &&
                  ` ${
                    inNoFile === 1 ? '1 open class is' : `${inNoFile} open classes are`
                  } in no association’s file.`}
              </p>
            </>
          )}
          <a href={`/admin/shows/${id}/edit`} className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
            Update show number and region
          </a>
        </div>
      )}

    </main>
  );
}
