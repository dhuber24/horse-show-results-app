'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import VenueOptions from '@/components/VenueOptions';
import FoldingSection from '@/components/FoldingSection';
import RegistrationQuestions from '@/components/RegistrationQuestions';
import { errorMessage } from '@/lib/api-error';
import { formatDateRange } from '@/lib/my-shows';
import type { CompanyRef } from '@/lib/show-companies';
import type { SelfEntryCloses } from '@/lib/registration-window';
import type { ShowDefaults } from '@/app/admin/my-company/types';
import { OPEN_LABEL, type BreedAssociationOption } from '@/lib/show-breed-association';

type Venue = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
};


export type ExistingSecretary = {
  id: string;
  email: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  borderSoft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
  warn: 'var(--text-deep)',
  warnSoft: 'var(--warning-bg)',
} as const;

type SecretaryMode = 'pick' | 'create';

/** `YYYY-MM-DD` minus whole days, counted in UTC so no time zone moves it. */
function daysBefore(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

type RegistrationAnswers = {
  start_date: string;
  end_date: string;
  entry_deadline: string;
  self_entry_closes: SelfEntryCloses | '';
  self_entry_closes_on: string;
};

/**
 * Step 1's sign-up questions as the company's Show Settings answer them
 * (migration 217), for whatever the office has not answered itself
 * (`touched`). The sign-up deadline and an `on_date` window are counted back
 * from the first day, so they wait for it; the window never passes the last.
 */
export function prefillRegistration<T extends RegistrationAnswers>(
  form: T,
  defaults: Pick<ShowDefaults, 'entry_deadline_days_before' | 'self_entry_closes' | 'self_entry_days_before'> | undefined,
  touched: { entry_deadline: boolean; self_entry: boolean },
): T {
  if (!defaults) return form;
  const next = { ...form };
  if (!touched.entry_deadline && defaults.entry_deadline_days_before != null && form.start_date) {
    next.entry_deadline = daysBefore(form.start_date, defaults.entry_deadline_days_before);
  }
  if (!touched.self_entry && defaults.self_entry_closes) {
    next.self_entry_closes = defaults.self_entry_closes;
    if (defaults.self_entry_closes === 'on_date' && form.start_date) {
      const closes = daysBefore(form.start_date, defaults.self_entry_days_before ?? 0);
      next.self_entry_closes_on = form.end_date && closes > form.end_date ? form.end_date : closes;
    } else if (defaults.self_entry_closes !== 'on_date') {
      next.self_entry_closes_on = '';
    }
  }
  return next;
}

export default function Step1Client({
  callerRole,
  callerUserId,
  venues,
  breedAssociations,
  secretaries,
  companies = [],
  defaultCompanyId = null,
  companyDefaults = {},
  companyVenues = {},
}: {
  callerRole: string;
  callerUserId: string | null;
  venues: Venue[];
  /** What the show may run under; none is Open, where every show starts
   *  (migration 236). */
  breedAssociations: BreedAssociationOption[];
  secretaries: ExistingSecretary[];
  /** The companies this show could run under (`show_setup_companies`). Asked
   *  only when there is more than one; otherwise the backend picks the only one. */
  companies?: CompanyRef[];
  /** The one it runs under unless the office picks another — preselected. */
  defaultCompanyId?: string | null;
  /** Each company's Show Settings (migration 217), which prefill the sign-up
   *  questions until the office answers them itself. */
  companyDefaults?: Record<string, ShowDefaults>;
  /** The venue ids on each company's own list (migration 223), offered first. */
  companyVenues?: Record<string, string[]>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Both sections are saved by *Create show*, so they start open; either folds
  // from its title (`FoldingSection`), and a refusal opens the one at fault.
  const [folded, setFolded] = useState({ details: false, secretary: false });
  const reopen = (key: 'details' | 'secretary') => setFolded((prev) => ({ ...prev, [key]: false }));
  const asksCompany = companies.length > 1;
  const [companyId, setCompanyId] = useState<string>(
    defaultCompanyId && companies.some((c) => c.id === defaultCompanyId) ? defaultCompanyId : '',
  );

  // The company whose Show Settings prefill the sign-up questions: the one
  // picked, or the one the show runs under when nobody is asked.
  const defaultsFor = (id: string) => companyDefaults[id || defaultCompanyId || companies[0]?.id || ''];
  const [touched, setTouched] = useState({ entry_deadline: false, self_entry: false });

  const [form, setForm] = useState(() =>
    prefillRegistration(
      {
        name: '',
        breed_association_id: '',
        venue_id: '',
        start_date: '',
        end_date: '',
        entry_deadline: '',
        self_entry_closes: '' as SelfEntryCloses | '',
        self_entry_closes_on: '',
      },
      defaultsFor(companyId),
      { entry_deadline: false, self_entry: false },
    ),
  );
  const activeDefaults = defaultsFor(companyId);
  const prefilled =
    (activeDefaults?.entry_deadline_days_before != null && !touched.entry_deadline && Boolean(form.entry_deadline)) ||
    (Boolean(activeDefaults?.self_entry_closes) && !touched.self_entry);

  const callerIsSecretary = callerRole === 'SHOW_SECRETARY';

  const [secretaryMode, setSecretaryMode] = useState<SecretaryMode>(
    callerIsSecretary || secretaries.length > 0 ? 'pick' : 'create',
  );
  const [secretaryUserId, setSecretaryUserId] = useState<string>(
    callerIsSecretary ? 'SELF' : '',
  );
  const [newSecretary, setNewSecretary] = useState({
    first_name: '',
    last_name: '',
    email: '',
    password: '',
  });

  function handleField<K extends keyof typeof form>(key: K, value: string) {
    if (key === 'entry_deadline') setTouched((prev) => ({ ...prev, entry_deadline: true }));
    if (key === 'self_entry_closes_on') setTouched((prev) => ({ ...prev, self_entry: true }));
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      // New dates move whatever the company's settings filled in.
      return key === 'start_date' || key === 'end_date'
        ? prefillRegistration(next, defaultsFor(companyId), touched)
        : next;
    });
  }

  function pickCompany(id: string) {
    setCompanyId(id);
    setForm((prev) => prefillRegistration(prev, defaultsFor(id), touched));
  }

  function handleNewSecField<K extends keyof typeof newSecretary>(
    key: K,
    value: string,
  ) {
    setNewSecretary((prev) => ({ ...prev, [key]: value }));
  }

  function validateBasics(): string | null {
    if (asksCompany && !companyId) return 'Choose the show management organization that runs this show.';
    if (!form.name.trim()) return 'Show name is required.';
    if (!form.start_date) return 'Start date is required.';
    if (!form.end_date) return 'End date is required.';
    if (form.end_date < form.start_date) return 'End date must be on or after start date.';
    // Asked of every show (migration 159). Required here, where every show
    // starts, and again to publish — for a show created some other way.
    if (!form.entry_deadline) return 'Choose the last day exhibitors can sign up online.';
    if (form.entry_deadline > form.end_date)
      return 'The last day to sign up online can be no later than the show’s last day.';
    if (!form.self_entry_closes) return 'Choose until when exhibitors can enter and scratch their own classes.';
    if (form.self_entry_closes === 'on_date') {
      if (!form.self_entry_closes_on)
        return 'Choose the last day exhibitors can enter and scratch their own classes online.';
      if (form.self_entry_closes_on > form.end_date)
        return 'The last day for exhibitors’ own class changes can be no later than the show’s last day.';
    }
    return null;
  }

  function validateSecretary(): string | null {
    if (callerIsSecretary && secretaryUserId === 'SELF') return null;
    if (secretaryMode === 'pick') {
      if (!secretaryUserId) return null; // skippable — but if a row is highlighted, leaving blank means skip
      return null;
    }
    if (secretaryMode === 'create') {
      const partial =
        newSecretary.first_name.trim() ||
        newSecretary.last_name.trim() ||
        newSecretary.email.trim() ||
        newSecretary.password.trim();
      if (!partial) return null; // skipped
      if (!newSecretary.first_name.trim() || !newSecretary.last_name.trim())
        return 'First and last name are required for the new secretary.';
      if (!newSecretary.email.trim()) return 'Email is required for the new secretary.';
      if (newSecretary.password.length < 8)
        return 'Secretary password must be at least 8 characters.';
    }
    return null;
  }

  async function submit() {
    const basicsError = validateBasics();
    if (basicsError) {
      setError(basicsError);
      reopen('details');
      return;
    }
    const secError = validateSecretary();
    if (secError) {
      setError(secError);
      reopen('secretary');
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const createRes = await fetch('/api/shows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          breed_association_id: form.breed_association_id || null,
          venue_id: form.venue_id || null,
          start_date: form.start_date,
          end_date: form.end_date,
          entry_deadline: form.entry_deadline,
          self_entry_closes: form.self_entry_closes,
          self_entry_closes_on: form.self_entry_closes === 'on_date' ? form.self_entry_closes_on : null,
          status: 'DRAFT',
          ...(asksCompany ? { company_id: companyId } : {}),
        }),
      });
      const created = await createRes.json().catch(() => null);
      if (!createRes.ok) {
        // A Pydantic 422 carries a list, not a string (`lib/api-error.ts`).
        setError(errorMessage(created, 'Failed to create show.'));
        reopen('details');
        return;
      }
      const showId: string = created.id;

      let secretaryId: string | null = null;
      if (callerIsSecretary && secretaryUserId === 'SELF') {
        secretaryId = callerUserId;
      } else if (secretaryMode === 'pick' && secretaryUserId) {
        secretaryId = secretaryUserId;
      } else if (secretaryMode === 'create') {
        const partial =
          newSecretary.first_name.trim() ||
          newSecretary.last_name.trim() ||
          newSecretary.email.trim() ||
          newSecretary.password.trim();
        if (partial) {
          const userRes = await fetch('/api/users', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              first_name: newSecretary.first_name.trim(),
              last_name: newSecretary.last_name.trim(),
              email: newSecretary.email.trim(),
              password: newSecretary.password,
              role: 'SHOW_SECRETARY',
            }),
          });
          const userJson = await userRes.json().catch(() => null);
          if (!userRes.ok) {
            setError(
              `Show created, but secretary account could not be created: ${userJson?.detail || 'unknown error'}. You can assign one from the show page.`,
            );
            router.push(`/admin/shows/${showId}/setup`);
            return;
          }
          secretaryId = userJson.id;
        }
      }

      if (secretaryId) {
        const assignRes = await fetch(`/api/shows/${showId}/admins`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: secretaryId }),
        });
        if (!assignRes.ok && assignRes.status !== 409) {
          const j = await assignRes.json().catch(() => null);
          setError(
            `Show created, but secretary assignment failed: ${j?.detail || 'unknown error'}. You can assign one from the show page.`,
          );
          router.push(`/admin/shows/${showId}/setup`);
          return;
        }
      }

      router.push(`/admin/shows/${showId}/setup`);
    } finally {
      setBusy(false);
    }
  }

  // Folded, each section in one line.
  const detailsSummary =
    [
      form.name.trim() || 'No name yet',
      breedAssociations.find((a) => a.id === form.breed_association_id)?.code ?? OPEN_LABEL,
      form.start_date && form.end_date ? formatDateRange(form.start_date, form.end_date) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const pickedSecretary = secretaries.find((x) => x.id === secretaryUserId);
  const secretarySummary =
    callerIsSecretary && secretaryUserId === 'SELF'
      ? 'You'
      : secretaryMode === 'pick'
        ? pickedSecretary
          ? pickedSecretary.full_name
          : 'None yet'
        : [newSecretary.first_name, newSecretary.last_name].join(' ').trim() || 'A new account, not filled in yet';

  return (
    <div className="space-y-6">
      {error && (
        <div
          className="rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)', color: 'var(--error-strong)' }}
          role="alert"
        >
          {error}
        </div>
      )}

      <FoldingSection
        title="Show details"
        summary={detailsSummary}
        open={!folded.details}
        onToggle={() => setFolded((prev) => ({ ...prev, details: !prev.details }))}
      >

        {asksCompany && (
          <Field label="Show management organization *">
            <select
              value={companyId}
              onChange={(e) => pickCompany(e.target.value)}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            >
              <option value="" disabled>Choose an organization…</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.personal ? ' (independent)' : ''}
                </option>
              ))}
            </select>
            <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
              Everyone at this organization works the show. You can move it later on Basics &amp; Staff.
            </p>
          </Field>
        )}

        <Field label="Show name *">
          <input
            type="text"
            value={form.name}
            onChange={(e) => handleField('name', e.target.value)}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
            placeholder="e.g. Spring Classic 2026"
          />
        </Field>

        <Field label="Breed association">
          <select
            value={form.breed_association_id}
            onChange={(e) => handleField('breed_association_id', e.target.value)}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
          >
            <option value="">{OPEN_LABEL} (no breed association)</option>
            {breedAssociations.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </select>
          <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
            Leave it Open unless a breed association approves the show. Clubs that sanction it are added later in setup.
          </p>
        </Field>

        <Field label="Venue (optional)">
          <select
            value={form.venue_id}
            onChange={(e) => handleField('venue_id', e.target.value)}
            className="w-full border rounded px-3 py-2"
            style={{ borderColor: COLORS.border }}
          >
            <option value="">No venue selected</option>
            <VenueOptions venues={venues} ownIds={companyVenues[companyId || defaultCompanyId || companies[0]?.id || '']} />
          </select>
        </Field>

        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Start date *">
            <input
              type="date"
              value={form.start_date}
              onChange={(e) => handleField('start_date', e.target.value)}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </Field>
          <Field label="End date *">
            <input
              type="date"
              value={form.end_date}
              onChange={(e) => handleField('end_date', e.target.value)}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            />
          </Field>
        </div>

        <div className="border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <RegistrationQuestions
            entryDeadline={form.entry_deadline}
            selfEntryCloses={form.self_entry_closes}
            selfEntryClosesOn={form.self_entry_closes_on}
            endDate={form.end_date}
            onSelfEntryClosesOn={(value) => handleField('self_entry_closes_on', value)}
            onEntryDeadline={(value) => handleField('entry_deadline', value)}
            onSelfEntryCloses={(value) => {
              setTouched((prev) => ({ ...prev, self_entry: true }));
              setForm((prev) => ({ ...prev, self_entry_closes: value }));
            }}
            unansweredNote={null}
          />
          {prefilled && (
            <p className="text-xs mt-2" style={{ color: COLORS.muted }}>
              Filled in from your organization&apos;s Show Settings on My Organizations — change anything for this show.
            </p>
          )}
        </div>
      </FoldingSection>

      <FoldingSection
        title="Show Secretary"
        hint="Optional now — you can add or change later."
        summary={secretarySummary}
        open={!folded.secretary}
        onToggle={() => setFolded((prev) => ({ ...prev, secretary: !prev.secretary }))}
      >

        {callerIsSecretary && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="sec-mode"
              checked={secretaryUserId === 'SELF'}
              onChange={() => {
                setSecretaryUserId('SELF');
                setSecretaryMode('pick');
              }}
            />
            <span style={{ color: COLORS.text }}>Assign me as the secretary.</span>
          </label>
        )}

        <div className="flex gap-2 flex-wrap">
          <ModeButton
            active={secretaryMode === 'pick' && secretaryUserId !== 'SELF'}
            onClick={() => {
              setSecretaryMode('pick');
              if (callerIsSecretary && secretaryUserId === 'SELF') {
                setSecretaryUserId('');
              }
            }}
          >
            Pick existing
          </ModeButton>
          <ModeButton
            active={secretaryMode === 'create'}
            onClick={() => {
              setSecretaryMode('create');
              if (callerIsSecretary && secretaryUserId === 'SELF') {
                setSecretaryUserId('');
              }
            }}
          >
            Create new
          </ModeButton>
        </div>

        {secretaryMode === 'pick' && secretaryUserId !== 'SELF' && (
          <Field label="Existing secretary">
            <select
              value={secretaryUserId}
              onChange={(e) => setSecretaryUserId(e.target.value)}
              className="w-full border rounded px-3 py-2"
              style={{ borderColor: COLORS.border }}
            >
              <option value="">— Skip for now —</option>
              {secretaries.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({s.email})
                </option>
              ))}
            </select>
            {secretaries.length === 0 && (
              <p className="text-xs mt-1" style={{ color: COLORS.muted }}>
                There are no show secretaries to pick from. Switch to &quot;Create new&quot; to make an account for one.
              </p>
            )}
          </Field>
        )}

        {secretaryMode === 'create' && (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="First name">
                <input
                  type="text"
                  value={newSecretary.first_name}
                  onChange={(e) => handleNewSecField('first_name', e.target.value)}
                  className="w-full border rounded px-3 py-2"
                  style={{ borderColor: COLORS.border }}
                />
              </Field>
              <Field label="Last name">
                <input
                  type="text"
                  value={newSecretary.last_name}
                  onChange={(e) => handleNewSecField('last_name', e.target.value)}
                  className="w-full border rounded px-3 py-2"
                  style={{ borderColor: COLORS.border }}
                />
              </Field>
            </div>
            <Field label="Email">
              <input
                type="email"
                value={newSecretary.email}
                onChange={(e) => handleNewSecField('email', e.target.value)}
                className="w-full border rounded px-3 py-2"
                style={{ borderColor: COLORS.border }}
                autoComplete="off"
              />
            </Field>
            <Field label="Initial password (≥ 8 chars)">
              <input
                type="password"
                value={newSecretary.password}
                onChange={(e) => handleNewSecField('password', e.target.value)}
                className="w-full border rounded px-3 py-2 font-mono"
                style={{ borderColor: COLORS.border }}
                autoComplete="new-password"
                placeholder="Share this with the secretary to log in"
              />
            </Field>
            <p className="text-xs" style={{ color: COLORS.muted }}>
              Leave all four fields blank to skip creating a secretary now.
            </p>
          </div>
        )}

        {callerRole !== 'ADMIN' && secretaryUserId !== 'SELF' && (
          <p className="text-xs" style={{ color: COLORS.muted }}>
            For a show secretary from outside your organizations who already has a GaitDesk account, create the show
            first, then invite them by email on the Basics &amp; Staff step.
          </p>
        )}
      </FoldingSection>

      <div
        className="p-4 rounded-lg border flex items-center justify-end gap-3 flex-wrap"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.warnSoft }}
      >
        <button
          type="button"
          onClick={() => router.push('/admin/shows')}
          className="text-sm rounded px-3 py-2 border"
          style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: 'var(--surface)' }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={submit}
          className="text-sm rounded px-4 py-2 disabled:opacity-50"
          style={{ backgroundColor: COLORS.warn, color: 'var(--surface)' }}
        >
          {busy ? 'Creating…' : 'Create show & continue →'}
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs mb-1" style={{ color: COLORS.muted }}>
        {label}
      </span>
      {children}
    </label>
  );
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-sm rounded px-3 py-1.5 border"
      style={{
        borderColor: active ? COLORS.warn : COLORS.border,
        backgroundColor: active ? COLORS.warnSoft : 'var(--surface)',
        color: active ? COLORS.warn : COLORS.text,
        fontWeight: active ? 600 : 400,
      }}
    >
      {children}
    </button>
  );
}
