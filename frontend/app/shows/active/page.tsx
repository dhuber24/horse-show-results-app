import Link from 'next/link';
import { breedCode, type ShowBreedFields } from '@/lib/show-breed-association';
import { getAuthHeaders } from '@/lib/backend-fetch';
import { fetchShows } from '@/lib/api';
import { signUpLink } from '@/lib/show-signup';
import VenueMapLink from '@/components/VenueMapLink';

function formatDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

interface Show extends ShowBreedFields {
  id: string;
  name: string;
  venue?: string | null;
  venue_address?: string | null;
  start_date: string;
  end_date: string;
  status: string;
  signup_open?: boolean;
  /** Locked, so taking nobody new (`show_companies.signup_paused`). */
  signup_paused?: boolean;
}

export default async function ActiveShowsPage() {
  const result = await Promise.allSettled([getAuthHeaders().catch(() => null).then(fetchShows)]);
  const shows: Show[] = result[0].status === 'fulfilled' ? result[0].value : [];
  const loadError = result[0].status === 'rejected';
  const active = shows.filter((s) => s.status === 'ACTIVE');

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6">
      <Link href="/" className="text-sm hover:underline" style={{ color: 'var(--accent)' }}>
        ← Back to Home
      </Link>
      <div className="mt-4 mb-6">
        <h1 className="text-2xl font-bold" style={{ color: 'var(--foreground)' }}>
          <span className="mr-2">🟢</span>Active Shows
        </h1>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          Shows happening now — view schedules, results, and standings live
        </p>
      </div>

      {loadError && (
        <div className="rounded-lg border p-3 mb-4 text-sm"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' }}>
          Shows are temporarily unavailable while the server finishes starting. Refresh in a moment.
        </div>
      )}

      {active.length === 0 ? (
        <div className="rounded-lg border p-6 text-center" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}>
          <p className="text-base font-medium" style={{ color: 'var(--foreground)' }}>No active shows right now</p>
          <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
            Check the <Link href="/shows/upcoming" className="underline" style={{ color: 'var(--accent)' }}>upcoming shows</Link> for events opening soon.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {active.map((show) => {
            const signUp = signUpLink(show.id, show.status, show.signup_open, show.signup_paused);
            return (
            <li key={show.id} className="rounded-lg border overflow-hidden transition hover:shadow-md"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
              {/* The name's link stretched over the card, with the pin above it:
                  see `app/ShowList.tsx`. */}
              <div className="relative p-4">
                <div className="flex items-center gap-2">
                  <Link href={`/shows/${show.id}/live`} className="font-semibold text-lg after:absolute after:inset-0" style={{ color: 'var(--foreground)' }}>{show.name}</Link>
                  <span className="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                    {breedCode(show)}
                  </span>
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full"
                    style={{ backgroundColor: 'var(--success-border)', color: 'var(--success-strong)' }}>
                    In Progress
                  </span>
                </div>
                <div className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
                  {show.venue ? (
                    <>
                      <VenueMapLink venue={show.venue} address={show.venue_address} className="relative z-10" />
                      {' '}&nbsp;·&nbsp;{' '}
                    </>
                  ) : null}
                  📅 {formatDate(show.start_date)} – {formatDate(show.end_date)}
                </div>
              </div>
              {signUp && (
                // Its own link below the card rather than inside it: a link
                // inside a link is not one a phone or a screen reader can
                // trust, and this is the one people came to the list to press.
                <Link
                  href={signUp.href}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 border-t text-sm font-medium transition hover:bg-amber-50"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
                  title={signUp.hint}
                >
                  <span>✍️ {signUp.label}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              )}
            </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
