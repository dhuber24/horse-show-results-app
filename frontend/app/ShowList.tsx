'use client';

import { useState } from 'react';
import Link from 'next/link';
import { signUpLink } from '@/lib/show-signup';
import VenueMapLink from '@/components/VenueMapLink';
import { breedCode, OPEN_LABEL, showBreeds, type ShowBreedFields } from '@/lib/show-breed-association';

interface Show extends ShowBreedFields {
  id: string;
  name: string;
  venue: string;
  venue_address?: string | null;
  start_date: string;
  end_date: string;
  status: string;
  /** Online sign-up still open today (`self_entry.signup_open`). */
  signup_open?: boolean;
  /** Locked, so taking nobody new (`show_companies.signup_paused`). */
  signup_paused?: boolean;
}

/** The filter's value for an Open show, which has no association id. */
const OPEN_FILTER = 'OPEN';

/** One filter option per breed association the listed shows run under, and
 *  Open if any runs under none: a choice that matches nothing is left off. */
function breedOptions(shows: Show[]): { value: string; label: string }[] {
  const byId = new Map<string, string>();
  for (const show of shows) {
    for (const { association_id, code, name } of showBreeds(show)) {
      byId.set(association_id, name ? `${code} — ${name}` : code);
    }
  }
  const options = [...byId.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (shows.some((show) => runsUnder(show, OPEN_FILTER))) options.push({ value: OPEN_FILTER, label: OPEN_LABEL });
  return options;
}

/** Whether a filter option takes a show: a show under two breed associations is
 *  found by either. */
function runsUnder(show: Show, option: string): boolean {
  const breeds = showBreeds(show);
  return option === OPEN_FILTER ? breeds.length === 0 : breeds.some((b) => b.association_id === option);
}

const STATUS_BADGE: Record<string, { label: string; bg: string; text: string }> = {
  PUBLISHED: { label: 'Open for Registration', bg: 'var(--accent-bg)', text: 'var(--accent-hover)' },
  ACTIVE: { label: 'In Progress', bg: 'var(--success-bg)', text: 'var(--success-strong)' },
  COMPLETED: { label: 'Completed', bg: 'var(--bg-subtle)', text: 'var(--muted)' },
};

/** Published and past its last day to sign up online (migration 159): still
 *  taking entries, through the office, so not "Open for Registration". */
function badgeFor(show: Show): { label: string; bg: string; text: string } | undefined {
  if (show.status === 'PUBLISHED' && show.signup_open === false) {
    return { label: 'Online Sign-Up Closed', bg: 'var(--warning-bg)', text: 'var(--warning)' };
  }
  return STATUS_BADGE[show.status];
}

export default function ShowList({ shows }: { shows: Show[] }) {
  const [query, setQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [breed, setBreed] = useState('');
  const [activeFilters, setActiveFilters] = useState<{ query: string; fromDate: string; toDate: string; breed: string } | null>(null);

  const hasFilters = activeFilters !== null;

  const visibleShows = shows.filter((show) => show.status !== 'DRAFT');
  const breeds = breedOptions(visibleShows);

  const filtered = visibleShows.filter((show) => {
    if (!activeFilters) return true;
    if (activeFilters.query.trim()) {
      const q = activeFilters.query.toLowerCase();
      if (!show.name.toLowerCase().includes(q) && !show.venue.toLowerCase().includes(q)) {
        return false;
      }
    }
    if (activeFilters.fromDate && show.end_date < activeFilters.fromDate) return false;
    if (activeFilters.toDate && show.start_date > activeFilters.toDate) return false;
    if (activeFilters.breed && !runsUnder(show, activeFilters.breed)) return false;
    return true;
  });

  const handleSearch = () => {
    if (!query.trim() && !fromDate && !toDate && !breed) return;
    setActiveFilters({ query, fromDate, toDate, breed });
  };

  const clearFilters = () => {
    setQuery('');
    setFromDate('');
    setToDate('');
    setBreed('');
    setActiveFilters(null);
  };

  return (
    <>
      <div className="space-y-3 mb-4">
        <input
          type="text"
          placeholder="Search by name or venue..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full border rounded-lg px-4 py-2"
          style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
        />
        {breeds.length > 1 && (
          <div>
            <label className="text-sm" style={{ color: 'var(--muted)' }}>Breed association</label>
            <select
              value={breed}
              onChange={(e) => setBreed(e.target.value)}
              className="w-full border rounded-lg px-4 py-2"
              style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
            >
              <option value="">All shows</option>
              {breeds.map((b) => (
                <option key={b.value} value={b.value}>{b.label}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex gap-3 items-end">
          <div className="flex-1">
            <label className="text-sm" style={{ color: 'var(--muted)' }}>From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full border rounded-lg px-4 py-2"
              style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
            />
          </div>
          <div className="flex-1">
            <label className="text-sm" style={{ color: 'var(--muted)' }}>To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full border rounded-lg px-4 py-2"
              style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
            />
          </div>
          <button
            onClick={handleSearch}
            className="text-sm px-4 py-2 rounded-lg text-white"
            style={{ backgroundColor: 'var(--foreground)' }}
          >
            Search
          </button>
          {hasFilters && (
            <button
              onClick={clearFilters}
              className="text-sm px-3 py-2 rounded-lg border hover:bg-gray-50"
              style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
            >
              Clear
            </button>
          )}
        </div>
      </div>
      {filtered.length === 0 ? (
        <p style={{ color: 'var(--muted)' }}>
          {hasFilters ? 'No shows match your search.' : 'No shows found.'}
        </p>
      ) : (
        <ul className="space-y-3">
          {filtered.map((show) => {
            const signUp = signUpLink(show.id, show.status, show.signup_open, show.signup_paused);
            const badge = badgeFor(show);
            return (
            <li key={show.id} className="rounded-lg border overflow-hidden transition hover:shadow-md"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
              {/* The whole card opens the show, but the pin opens a maps app,
                  and a link inside a link is not valid HTML. So the name's link
                  is stretched over the card (`after:inset-0`, bounded by this
                  `relative` box so it stops short of the sign-up link below)
                  and the pin sits above it (`z-10`). */}
              <div className="relative p-4">
                <div className="flex items-center gap-2">
                  <Link href={`/shows/${show.id}`} className="font-semibold text-lg after:absolute after:inset-0" style={{ color: 'var(--foreground)' }}>{show.name}</Link>
                  <span className="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                    {breedCode(show)}
                  </span>
                  {badge && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{
                      backgroundColor: badge.bg,
                      color: badge.text,
                    }}>
                      {badge.label}
                    </span>
                  )}
                </div>
                <div className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
                  {show.venue ? (
                    <>
                      <VenueMapLink venue={show.venue} address={show.venue_address} className="relative z-10" />
                      {' '}&nbsp;·&nbsp;{' '}
                    </>
                  ) : null}
                  📅 {show.start_date} – {show.end_date}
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
    </>
  );
}
