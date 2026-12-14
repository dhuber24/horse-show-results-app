'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Field, Message, TextBox, panelClass, panelStyle, primaryButton } from '@/app/admin/my-company/ui';
import { errorMessage } from '@/lib/api-error';
import SearchPicker from '@/app/admin/shows/[id]/desk/SearchPicker';
import type { DirectoryVenue } from '@/lib/showbill-import';
import { venueAddressLine } from '@/lib/venue';

export type Venue = DirectoryVenue & { created_by_user_id?: string | null };

const BLANK = { name: '', address: '', city: '', state: '', zip: '' };
const byName = (a: Venue, b: Venue) => a.name.localeCompare(b.name);

function VenueText({ venue }: { venue: Venue }) {
  return (
    <div className="min-w-0">
      <div className="font-semibold" style={{ color: 'var(--foreground)' }}>{venue.name}</div>
      <div className="text-sm mt-0.5" style={{ color: 'var(--muted)' }}>{venueAddressLine(venue) || 'No address'}</div>
    </div>
  );
}

/**
 * The venues each of the caller's organizations uses (migration 223), picked
 * from the directory every organization shares. One the directory does not have
 * is created here: it goes on this organization's list, and everybody else can
 * find it from then on.
 */
export default function OrganizationVenues({
  companies,
  initialDirectory,
  initialLists,
  initialCompanyId,
  currentUserId,
}: {
  companies: { id: string; name: string }[];
  /** Every venue in GaitDesk. */
  initialDirectory: Venue[];
  /** Each organization's venue ids; null when its list could not be read. */
  initialLists: Record<string, string[] | null>;
  initialCompanyId: string;
  currentUserId?: string;
}) {
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const [directory, setDirectory] = useState<Venue[]>(initialDirectory);
  const [lists, setLists] = useState(initialLists);
  const [draft, setDraft] = useState<typeof BLANK | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const company = companies.find((c) => c.id === companyId) ?? companies[0];
  const ids = lists[company.id];
  const kept = new Set(ids ?? []);
  const mine = directory.filter((v) => kept.has(v.id)).sort(byName);
  const options = directory
    .filter((v) => !kept.has(v.id))
    .map((v) => ({ id: v.id, label: v.name, hint: venueAddressLine(v) || 'No address' }));

  const formError = draft !== null && message !== null && !message.ok;

  const pickCompany = (id: string) => {
    setCompanyId(id);
    setDraft(null);
    setMessage(null);
    window.history.replaceState(null, '', `?company=${id}`);
  };
  const setKept = (change: (list: string[]) => string[]) =>
    setLists((prev) => ({ ...prev, [company.id]: change(prev[company.id] ?? []) }));

  /** One request at a time, and what went wrong in words. */
  async function send(key: string, path: string, init: RequestInit, failed: string): Promise<Response | null> {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch(`/api/my-company/${company.id}/venues${path}`, init);
      if (res.ok) return res;
      setMessage({ ok: false, text: errorMessage(await res.json().catch(() => null), failed) });
    } catch {
      setMessage({ ok: false, text: failed });
    } finally {
      setBusy(null);
    }
    return null;
  }

  async function add(id: string) {
    const venue = directory.find((v) => v.id === id);
    if (!venue) return;
    if (!(await send(venue.id, `/${venue.id}`, { method: 'PUT' }, `${venue.name} could not be added. Try again.`))) return;
    setKept((list) => [...list, venue.id]);
    setMessage({ ok: true, text: `${venue.name} is on ${company.name}'s list.` });
  }

  async function remove(venue: Venue) {
    if (!(await send(venue.id, `/${venue.id}`, { method: 'DELETE' }, `${venue.name} could not be removed. Try again.`))) return;
    setKept((list) => list.filter((id) => id !== venue.id));
    setMessage({ ok: true, text: `${venue.name} is off ${company.name}'s list. It is still in GaitDesk, and no show changed.` });
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const res = await send(
      'create',
      '',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) },
      'The venue could not be created. Try again.',
    );
    if (!res) return;
    const venue = (await res.json()) as Venue;
    setDirectory((list) => [...list, venue].sort(byName));
    setKept((list) => [...list, venue.id]);
    setDraft(null);
    setMessage({ ok: true, text: `${venue.name} is on ${company.name}'s list, and other organizations can now find it in GaitDesk.` });
  }

  const link = 'text-sm font-medium hover:underline disabled:opacity-50';

  return (
    <div className="space-y-6">
      {companies.length > 1 && (
        <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Which organization">
          {companies.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => pickCompany(c.id)}
              aria-pressed={c.id === company.id}
              className="text-sm px-3 py-1 rounded-full border"
              style={
                c.id === company.id
                  ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)', borderColor: 'var(--accent)' }
                  : { borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }
              }
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      <section className="space-y-4" aria-labelledby="own-venues">
        <h2 id="own-venues" className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>
          {company.name}&apos;s venues
        </h2>

        {ids !== null && (
          <div>
            <p className="text-sm font-medium mb-1" style={{ color: 'var(--foreground)' }}>Add a venue</p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[16rem]">
                {/* The desk's drop-down: opens on every venue, and typing narrows it. */}
                <SearchPicker
                  options={options}
                  value=""
                  onChange={(id) => id && add(id)}
                  placeholder={options.length > 0 ? 'Choose a venue already in GaitDesk…' : 'Every venue in GaitDesk is on your list.'}
                  disabled={busy !== null}
                  ariaLabel="Add a venue"
                />
                <span aria-hidden className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-xs" style={{ color: 'var(--muted)' }}>
                  ▼
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMessage(null);
                  setDraft(BLANK);
                }}
                disabled={draft !== null}
                className={link}
                style={{ color: 'var(--accent)' }}
              >
                Not in the list? Create a new venue
              </button>
            </div>
          </div>
        )}

        {draft && (
          <form onSubmit={create} className={panelClass} style={panelStyle}>
            <div>
              <h3 className="font-semibold" style={{ color: 'var(--foreground)' }}>New venue</h3>
              <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
                Every organization on GaitDesk will be able to find and use it, so it needs its full address.
              </p>
            </div>
            <Field label="Name *">
              <TextBox value={draft.name} onChange={(name) => setDraft({ ...draft, name })} maxLength={200} required />
            </Field>
            <Field label="Street address *">
              <TextBox value={draft.address} onChange={(address) => setDraft({ ...draft, address })} maxLength={300} required />
            </Field>
            <div className="flex flex-wrap gap-3">
              <Field label="City *" className="flex-1 min-w-[12rem]">
                <TextBox value={draft.city} onChange={(city) => setDraft({ ...draft, city })} maxLength={100} required />
              </Field>
              <Field label="State *" className="w-24">
                <TextBox value={draft.state} onChange={(state) => setDraft({ ...draft, state })} maxLength={50} required />
              </Field>
              <Field label="Zip *" className="w-28">
                <TextBox value={draft.zip} onChange={(zip) => setDraft({ ...draft, zip })} maxLength={20} required />
              </Field>
            </div>
            {formError && <Message message={message} />}
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={busy !== null || Object.values(draft).some((value) => !value.trim())}
                className="text-sm font-medium px-4 py-2 rounded disabled:opacity-50"
                style={primaryButton}
              >
                {busy === 'create' ? 'Creating…' : 'Create venue'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setMessage(null);
                }}
                className={link}
                style={{ color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* With the new-venue form open, what went wrong is said beside it. */}
        {!formError && <Message message={message} />}

        {ids === null ? (
          <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
            This list could not be loaded. Refresh in a moment.
          </p>
        ) : mine.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>No venues yet. Add your first one above.</p>
        ) : (
          <ul className="space-y-3">
            {mine.map((venue) => (
              <li key={venue.id} className="flex items-center justify-between gap-4 p-4 rounded-lg border" style={panelStyle}>
                <VenueText venue={venue} />
                <div className="flex items-center gap-3 shrink-0">
                  <Link href={`/admin/venues/${venue.id}`} className={link} style={{ color: 'var(--accent)' }}>
                    {currentUserId && venue.created_by_user_id === currentUserId ? 'Edit' : 'View'}
                  </Link>
                  <button
                    type="button"
                    onClick={() => remove(venue)}
                    disabled={busy !== null}
                    aria-label={`Remove ${venue.name}`}
                    className={link}
                    style={{ color: 'var(--text-deep)' }}
                  >
                    {busy === venue.id ? 'Removing…' : 'Remove'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
