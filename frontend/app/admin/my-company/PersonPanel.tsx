'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '@/lib/api-error';
import { formatDateRange } from '@/lib/my-shows';
import { ROLE_LABELS, type MyCompany, type Person, type PersonCard, type ShowWorked } from './types';
import { Badge, Field, Message, TextBox, inputClass, inputStyle, primaryButton, shortDate } from './ui';

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ACTIVE: 'In Progress',
  COMPLETED: 'Completed',
};

const CARD_FIELDS = [
  'phone',
  'address',
  'city',
  'state',
  'zip',
  'emergency_contact_name',
  'emergency_contact_phone',
  'notes',
] as const;
type CardForm = Record<(typeof CARD_FIELDS)[number], string>;

function toForm(card: PersonCard): CardForm {
  return Object.fromEntries(CARD_FIELDS.map((k) => [k, card[k] ?? ''])) as CardForm;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
      <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 text-sm">
      <dt style={{ color: 'var(--muted)' }}>{label}</dt>
      <dd className="min-w-0 break-words" style={{ color: 'var(--text-deep)' }}>
        {children}
      </dd>
    </div>
  );
}

function ShowRow({ show }: { show: ShowWorked }) {
  const extras = [
    show.card_photos > 0 ? `${show.card_photos} card ${show.card_photos === 1 ? 'photo' : 'photos'}` : null,
    show.placings_changed > 0
      ? `${show.placings_changed} posted ${show.placings_changed === 1 ? 'placing' : 'placings'} changed`
      : null,
  ].filter(Boolean);
  return (
    <li className="px-3 py-2 space-y-1">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <Link href={`/admin/shows/${show.show_id}`} className="font-medium hover:underline" style={{ color: 'var(--accent)' }}>
          {show.name}
        </Link>
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {formatDateRange(show.start_date, show.end_date)} · {STATUS_LABEL[show.status] ?? show.status}
        </span>
      </div>
      <div className="flex gap-1.5 flex-wrap items-center">
        {show.roles.map((role) => (
          <Badge key={role}>{role}</Badge>
        ))}
        {extras.length > 0 && (
          <span className="text-xs" style={{ color: 'var(--muted)' }}>
            {extras.join(' · ')}
          </span>
        )}
      </div>
    </li>
  );
}

/**
 * One of the company's people, opened from the Staff tab (migration 217).
 *
 * Three kinds of fact, kept apart because they come from different places:
 * their **account** (the email they sign in with, what role, since when, and
 * who added them here); the **contact details the company keeps** on them,
 * which the office types and every one of its staff reads -- never their own
 * profile, since a company adds people by email without asking them; and the
 * **shows of this company's they worked**. What they said on their profile
 * about their association certifications shows only once GaitDesk has
 * verified the company.
 */
export default function PersonPanel({
  company,
  userId,
  onClose,
}: {
  company: MyCompany;
  userId: string;
  onClose: () => void;
}) {
  const [person, setPerson] = useState<Person | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<CardForm>(() => toForm({} as PersonCard));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // A close refused because the card has edits nobody saved.
  const [held, setHeld] = useState(false);
  const url = `/api/my-company/${company.id}/people/${userId}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
      const body = res ? await res.json().catch(() => null) : null;
      if (cancelled) return;
      if (!res?.ok) {
        setLoadError(errorMessage(body, 'Their details could not be loaded. Try again in a moment.'));
        return;
      }
      setPerson(body as Person);
      setForm(toForm((body as Person).card));
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  // Typed into and not saved: the card stays open until the edits are saved
  // or discarded, however it is asked to close (the backdrop, Escape, ×).
  const changed = editing && person !== null && JSON.stringify(form) !== JSON.stringify(toForm(person.card));
  const close = useCallback(() => {
    if (saving) return;
    if (changed) {
      setHeld(true);
      formRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    onClose();
  }, [onClose, saving, changed]);

  // Focus starts on the close button, so a keyboard user lands inside the panel.
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const discard = () => {
    setEditing(false);
    if (person) setForm(toForm(person.card));
    setMessage(null);
    setHeld(false);
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (!res?.ok) {
      setMessage({ ok: false, text: errorMessage(body, 'Their details could not be saved. Try again.') });
      return;
    }
    setPerson(body as Person);
    setForm(toForm((body as Person).card));
    setEditing(false);
    setHeld(false);
    setMessage({ ok: true, text: 'Saved.' });
  };

  const card = person?.card;
  const hasCard = card ? CARD_FIELDS.some((k) => card[k]) : false;
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = (person?.shows ?? []).filter((s) => s.end_date >= today).reverse();
  const past = (person?.shows ?? []).filter((s) => s.end_date < today);
  const address = card
    ? [card.address, [card.city, card.state].filter(Boolean).join(', '), card.zip].filter(Boolean).join(' ')
    : '';

  // Centred over the whole window, and rendered on the page's body so no
  // container it is opened from can move or clip it.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="person-panel-title"
    >
      <div className="absolute inset-0 bg-black/40" onClick={close} />
      <div
        className="relative w-full max-w-xl max-h-full overflow-y-auto rounded-lg shadow-xl p-5 space-y-4"
        style={{ backgroundColor: 'var(--surface)' }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="person-panel-title" className="text-xl font-bold flex items-center gap-2 flex-wrap" style={{ color: 'var(--foreground)' }}>
              {person?.full_name ?? 'Loading…'}
              {person?.is_me && <Badge>You</Badge>}
            </h2>
            {person && (
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                {ROLE_LABELS[person.role] ?? person.role} · {person.kind === 'staff' ? `${company.name} staff` : `${company.name} crew`}
              </p>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            aria-label="Close"
            title={changed ? 'Save or discard your changes first' : undefined}
            className="text-2xl leading-none px-2 rounded hover:opacity-70"
            style={{ color: 'var(--muted)' }}
          >
            ×
          </button>
        </div>

        {loadError && <Message message={{ ok: false, text: loadError }} />}

        {person && (
          <>
            <Section title="Account">
              <dl className="space-y-1.5">
                <Row label="Email">
                  <a href={`mailto:${person.email}`} className="hover:underline" style={{ color: 'var(--accent)' }}>
                    {person.email}
                  </a>
                </Row>
                {person.on_gaitdesk_since && <Row label="On GaitDesk since">{shortDate(person.on_gaitdesk_since)}</Row>}
                {person.added_at && (
                  <Row label={person.kind === 'staff' ? 'Joined the staff' : 'Joined the crew'}>
                    {shortDate(person.added_at)}
                    {person.added_by_name ? `, added by ${person.added_by_name}` : ''}
                  </Row>
                )}
              </dl>
            </Section>

            <Section title={`Contact details ${company.name} keeps`}>
              {!editing ? (
                <>
                  {hasCard ? (
                    <dl className="space-y-1.5">
                      {card?.phone && (
                        <Row label="Phone">
                          <a href={`tel:${card.phone}`} className="hover:underline" style={{ color: 'var(--accent)' }}>
                            {card.phone}
                          </a>
                        </Row>
                      )}
                      {address && <Row label="Address">{address}</Row>}
                      {(card?.emergency_contact_name || card?.emergency_contact_phone) && (
                        <Row label="Emergency contact">
                          {[card?.emergency_contact_name, card?.emergency_contact_phone].filter(Boolean).join(' · ')}
                        </Row>
                      )}
                      {card?.notes && (
                        <Row label="Notes">
                          <span className="whitespace-pre-line">{card.notes}</span>
                        </Row>
                      )}
                    </dl>
                  ) : (
                    <p className="text-sm" style={{ color: 'var(--muted)' }}>
                      Nothing on file yet. Add their phone, address and an emergency contact for show days.
                    </p>
                  )}
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(true);
                        setMessage(null);
                      }}
                      className="px-3 py-1.5 rounded text-sm font-medium"
                      style={primaryButton}
                    >
                      {hasCard ? 'Edit details' : 'Add details'}
                    </button>
                    {card?.updated_at && (
                      <span className="text-xs" style={{ color: 'var(--muted)' }}>
                        Updated {shortDate(card.updated_at)}
                        {card.updated_by_name ? ` by ${card.updated_by_name}` : ''}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <form
                  ref={formRef}
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                  }}
                >
                  <Field label="Phone">
                    <TextBox type="tel" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} maxLength={40} />
                  </Field>
                  <Field label="Street address">
                    <TextBox value={form.address} onChange={(v) => setForm({ ...form, address: v })} maxLength={300} />
                  </Field>
                  <div className="grid grid-cols-[1fr_5rem_7rem] gap-2">
                    <Field label="City">
                      <TextBox value={form.city} onChange={(v) => setForm({ ...form, city: v })} maxLength={100} />
                    </Field>
                    <Field label="State">
                      <TextBox value={form.state} onChange={(v) => setForm({ ...form, state: v })} maxLength={50} />
                    </Field>
                    <Field label="ZIP">
                      <TextBox value={form.zip} onChange={(v) => setForm({ ...form, zip: v })} maxLength={20} />
                    </Field>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <Field label="Emergency contact">
                      <TextBox
                        value={form.emergency_contact_name}
                        onChange={(v) => setForm({ ...form, emergency_contact_name: v })}
                        maxLength={200}
                      />
                    </Field>
                    <Field label="Their phone">
                      <TextBox
                        type="tel"
                        value={form.emergency_contact_phone}
                        onChange={(v) => setForm({ ...form, emergency_contact_phone: v })}
                        maxLength={40}
                      />
                    </Field>
                  </div>
                  <Field label="Notes" hint="Availability, day rate, what they're best at — whatever helps you staff a show.">
                    <textarea
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      rows={4}
                      maxLength={5000}
                      className={`${inputClass} w-full`}
                      style={inputStyle}
                    />
                  </Field>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    Everyone on {company.name}&apos;s staff can read these
                    {person.kind === 'staff' ? `, ${person.is_me ? 'you' : person.full_name.split(' ')[0]} included` : ''}.
                  </p>
                  {held && changed && (
                    <p
                      role="alert"
                      className="text-sm rounded border px-3 py-2"
                      style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: 'var(--warning)' }}
                    >
                      You have changes that aren&apos;t saved. Save them, or discard them, before you close.
                    </p>
                  )}
                  <div className="flex items-center gap-3">
                    <button type="submit" disabled={saving} title={saving ? 'Saving…' : undefined} className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50" style={primaryButton}>
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={discard}
                      className="text-sm hover:underline"
                      style={{ color: changed ? 'var(--error)' : 'var(--muted)' }}
                    >
                      {changed ? 'Discard changes' : 'Cancel'}
                    </button>
                  </div>
                </form>
              )}
              <Message message={message} />
            </Section>

            <Section title="Certifications">
              {person.certifications === null ? (
                <p className="text-sm" style={{ color: 'var(--muted)' }}>
                  The association certifications on their profile show here once GaitDesk verifies {company.name} —
                  see the Details tab.
                </p>
              ) : person.certifications.length === 0 && !person.aqha_workshop_completed_on ? (
                <p className="text-sm" style={{ color: 'var(--muted)' }}>None on their profile.</p>
              ) : (
                <dl className="space-y-1.5">
                  {person.certifications.map((cert) => (
                    <Row key={cert.association_code} label={cert.association_code}>
                      {cert.association_name}
                      {cert.secretary_id_number ? ` · #${cert.secretary_id_number}` : ''}
                    </Row>
                  ))}
                  {person.aqha_workshop_completed_on && (
                    <Row label="AQHA workshop">Show management workshop completed {shortDate(person.aqha_workshop_completed_on)}</Row>
                  )}
                </dl>
              )}
            </Section>

            <Section title={`Shows worked for ${company.name}`}>
              {person.shows.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--muted)' }}>
                  {person.kind === 'crew'
                    ? 'Not assigned to any show yet. Assign them from a show’s setup, Step 1.'
                    : 'No shows yet.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {upcoming.length > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                        Coming up
                      </h4>
                      <ul className="divide-y rounded border" style={{ borderColor: 'var(--border-subtle)' }}>
                        {upcoming.map((show) => (
                          <ShowRow key={show.show_id} show={show} />
                        ))}
                      </ul>
                    </div>
                  )}
                  {past.length > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                        Worked
                      </h4>
                      <ul className="divide-y rounded border" style={{ borderColor: 'var(--border-subtle)' }}>
                        {past.map((show) => (
                          <ShowRow key={show.show_id} show={show} />
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    {person.kind === 'staff'
                      ? 'Staff work every show the organization runs, so every show since they joined is listed, with anything they were assigned to or did there.'
                      : 'The shows they were assigned to. Only your own organization’s shows are listed.'}
                  </p>
                </div>
              )}
            </Section>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
