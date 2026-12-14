import Link from 'next/link';
import { fetchShow, fetchShowFeesPublic, fetchShowMaps, fetchShowStallPeriodsPublic } from '@/lib/api';
import { MAP_KINDS, mapFileHref } from '@/lib/show-maps';
import { unitLabel } from '@/lib/fee-units';
import { classEntryText, signupClosedText, signupDeadlineText } from '@/lib/registration-window';
import { signupIsOpen } from '@/lib/show-signup';
import ShowHubHeader from '../_components/ShowHubHeader';
import { showHubBack } from '../_components/showHubBack';
import BackToShow from '../_components/BackToShow';
import VenueMapLink from '@/components/VenueMapLink';
import MoveInSummary, { hasMoveInSummary, type MoveInFee } from '../_components/MoveInSummary';

/**
 * The show, described.
 *
 * One page, one audience, nothing personal on it. A spectator at the rail and
 * an exhibitor arriving from the same show menu are asking the same question
 * here — what is this show, where and when is it, who sanctions it, and until
 * when it takes entries online — and none of that depends on who is reading.
 *
 * It briefly carried the reader's own balance and a button to their entries.
 * Both belong with the reader, not with the show: *What I Owe* is a tile on the
 * show menu, and everything about a registration is on the registration screen,
 * which is now one screen rather than two.
 *
 * The **show bill** — judges, the class schedule, the fee schedule and the
 * rules — is not on this page. It was, embedded below the facts, and at a show
 * that uploaded its own bill that meant a PDF viewer followed by the whole
 * generated bill again under a second heading: the facts card this page exists
 * for became the first screen of three. The bill is `/shows/[id]/showbill`, a
 * tile of its own on the show menu and a link at the foot of this page.
 */

function formatDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  });
}

function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** The status in words. Published past its last day to sign up online
 *  (migration 159) is still taking entries, through the office. */
function statusText(show: { status: string; signup_open?: boolean }): string {
  if (show.status === 'PUBLISHED') {
    return show.signup_open === false
      ? 'Online sign-up closed — entries through the show office'
      : 'Open for registration';
  }
  if (show.status === 'ACTIVE') {
    return signupIsOpen(show) ? 'In progress — still taking sign-ups' : 'In progress';
  }
  if (show.status === 'COMPLETED') return 'Completed';
  return show.status;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-3 py-3 border-b last:border-b-0"
      style={{ borderColor: 'var(--border-subtle)' }}>
      <div className="text-sm font-medium sm:w-40 shrink-0" style={{ color: 'var(--muted)' }}>{label}</div>
      <div className="text-sm" style={{ color: 'var(--foreground)' }}>{children}</div>
    </div>
  );
}

export default async function ShowDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [show, fees, maps, stallPeriods] = await Promise.all([
    fetchShow(id),
    fetchShowFeesPublic(id),
    fetchShowMaps(id),
    fetchShowStallPeriodsPublic(id),
  ]);
  // The stall and RV maps the office uploaded at setup (migration 182).
  const mapsOnFile = MAP_KINDS.filter(({ kind }) => maps[kind]);
  const back = showHubBack(id);
  // The shavings policy only where the show sells bedding — the same rule as
  // the show bill's Rules & paperwork. A show whose Lodging step was skipped
  // has no bags to order, and saying it does is a promise nobody keeps.
  const sellsBedding = (fees as { unit: string }[]).some((fee) => fee.unit === 'per_bag');
  // When and how exhibitors move in — stalls open or each stall period with its
  // Early Move-In Pass and move-in notes — worded as the show bill words it
  // (`MoveInSummary`). This page has no price list, so the passes are read here.
  const moveIn = {
    stallingNotes: show.stalling_notes,
    stallsOpenDate: show.stalls_open_date,
    stallsOpenTime: show.stalls_open_time,
    periods: stallPeriods,
    fees: fees as MoveInFee[],
  };

  const clubs: {
    association_id: string;
    code: string;
    name: string;
    fee_amount_cents: number;
    fee_unit: string;
  }[] = show.sanctioning ?? [];

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6">
      <ShowHubHeader show={show} backHref={back.backHref} backLabel={back.backLabel} />

      <h2 className="text-lg font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Show Details</h2>

      <div className="rounded-lg border px-4" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
        <Row label="Show name">{show.name}</Row>
        {show.venue && (
          <Row label="Location">
            <VenueMapLink venue={show.venue} address={show.venue_address} />
            {show.venue_address && (
              <div className="mt-0.5" style={{ color: 'var(--muted)' }}>{show.venue_address}</div>
            )}
          </Row>
        )}
        <Row label="Dates">
          {formatDate(show.start_date)}
          {show.end_date !== show.start_date && <> – {formatDate(show.end_date)}</>}
        </Row>
        {hasMoveInSummary(moveIn) && (
          <Row label="Move-in">
            <MoveInSummary {...moveIn} />
          </Row>
        )}
        {mapsOnFile.length > 0 && (
          <Row label="Maps">
            <ul className="space-y-0.5">
              {mapsOnFile.map(({ kind, label }) => (
                <li key={kind}>
                  <a
                    href={mapFileHref(id, kind)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline font-medium"
                    style={{ color: 'var(--accent)' }}
                  >
                    {label} →
                  </a>
                </li>
              ))}
            </ul>
          </Row>
        )}
        <Row label="Status">{statusText(show)}</Row>
        {/* The show office's two answers (migration 159), while they still
            decide anything. These were on the signed-out show page's own
            details card before that page became the show menu. Past the last
            day the sentence says so, rather than inviting a sign-up by a date
            that has gone. */}
        {(show.status === 'PUBLISHED' || show.status === 'ACTIVE') && show.entry_deadline && (
          <Row label="Online entries">
            {show.signup_open === false
              ? signupClosedText(show.entry_deadline)
              : signupDeadlineText(show.entry_deadline)}{' '}
            {classEntryText(show.self_entry_closes, show.self_entry_closes_on)}
          </Row>
        )}
        {show.show_type_code && (
          <Row label="Show type">
            {show.show_type_name ? `${show.show_type_name} (${show.show_type_code})` : show.show_type_code}
          </Row>
        )}
        {show.affiliations && show.affiliations.length > 0 && (
          <Row label="Approved by">
            <div className="flex flex-wrap gap-1.5">
              {show.affiliations.map((a: { show_type_id: string; show_type_code: string; show_type_name?: string }) => (
                <span key={a.show_type_id}
                  className="text-xs font-mono font-semibold px-2 py-0.5 rounded"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' }}
                  title={a.show_type_name}>
                  {a.show_type_code}
                </span>
              ))}
            </div>
          </Row>
        )}
        {/* Clubs are a separate question from the breed approval above: an
            NSBA- or WSCA-sanctioned show is usually an Open or breed show
            carrying the club overlay, and which of your memberships earn
            points here is exactly what an exhibitor is trying to work out. */}
        {clubs.length > 0 && (
          <Row label="Clubs">
            <ul className="space-y-0.5">
              {clubs.map((club) => (
                <li key={club.association_id}>
                  <span className="font-mono font-semibold text-xs px-1.5 py-0.5 rounded mr-1.5"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent)' }}>
                    {club.code}
                  </span>
                  {club.name}
                  {club.fee_amount_cents > 0 && (
                    <span style={{ color: 'var(--muted)' }}>
                      {' '}— {formatMoney(club.fee_amount_cents)}{' '}
                      {unitLabel(club.fee_unit)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Row>
        )}
        {sellsBedding && (
          <Row label="Shavings">
            {show.shavings_ban_outside
              ? 'Outside shavings are not allowed — bedding must be bought from the show.'
              : 'Outside shavings are allowed. Bags can also be ordered from the show.'}
          </Row>
        )}
        {show.apha_show_number && <Row label="APHA show #">{show.apha_show_number}</Row>}
        {show.aqha_show_number && <Row label="AQHA show #">{show.aqha_show_number}</Row>}
      </div>

      {/* The show office's general notes for exhibitors (migration 184), as
          typed — line breaks included. Its own card, not a Row: it is prose,
          often several lines, and a label column would squeeze it. */}
      {show.public_notes && (
        <section className="mt-5">
          <h2 className="text-lg font-semibold mb-3" style={{ color: 'var(--foreground)' }}>Show Notes</h2>
          <div className="rounded-lg border px-4 py-3 text-sm whitespace-pre-wrap"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--foreground)' }}>
            {show.public_notes}
          </div>
        </section>
      )}

      <div className="mt-5 flex flex-wrap gap-3 text-sm font-medium">
        <Link href={`/shows/${id}/showbill`} className="hover:underline" style={{ color: 'var(--accent)' }}>
          Show bill — judges, classes and fees →
        </Link>
        <Link href={`/shows/${id}/contact`} className="hover:underline" style={{ color: 'var(--accent)' }}>
          Message the show office →
        </Link>
      </div>

      <BackToShow showId={id} />
    </main>
  );
}
