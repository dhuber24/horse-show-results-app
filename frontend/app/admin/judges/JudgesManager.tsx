'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import JudgeCertificationsInput from '@/components/JudgeCertificationsInput';
import {
  EMPTY_JUDGE_DETAILS,
  JUDGE_LOCATION_FIELDS,
  certificationLabel,
  judgeDetailsPayload,
  judgeDetailsProblem,
  judgeDetailsToForm,
  judgeLocation,
  type JudgeDetails,
} from '@/lib/judge-details';

export interface AssociationOption {
  id: string;
  code: string;
  name: string;
}

export interface Judge extends JudgeDetails {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  associations: { id: string; code: string; name: string }[];
  user_id: string | null;
  user_email: string | null;
  created_at: string | null;
}

/** `GET /judges/search/options`. */
export interface JudgeSearchOptions {
  total: number;
  active: number;
  judge_types: string[];
  states: string[];
}

interface Props {
  /** Null when they could not be read: the search box still works. */
  options: JudgeSearchOptions | null;
  associations: AssociationOption[];
}

/** Named as `GET /judges/search` takes them. */
const NO_FILTERS = { q: '', association_id: '', judge_type: '', state: '', status: '' };
type Filters = typeof NO_FILTERS;

const PAGE_SIZE = 50;

const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;
const labelStyle = { color: 'var(--text-deep)' } as const;

const emptyForm = { first_name: '', last_name: '', email: '', phone: '', ...EMPTY_JUDGE_DETAILS, association_ids: [] as string[] };
type FormState = typeof emptyForm;

function fullName(judge: Judge): string {
  return `${judge.first_name} ${judge.last_name}`.trim();
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

async function readError(res: Response, fallback: string): Promise<string> {
  const json = await res.json().catch(() => ({}));
  return json?.detail || json?.error || fallback;
}

function FieldRow({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium uppercase tracking-wide" style={labelStyle}>
        {label}
      </label>
      {children}
      {hint && <span className="text-xs" style={{ color: 'var(--muted)' }}>{hint}</span>}
    </div>
  );
}

/** The association cards a judge holds, from `associations`: what a person
 *  is affiliated with. */
function CardPicker({
  associations,
  selected,
  onToggle,
  idPrefix,
}: {
  associations: AssociationOption[];
  selected: string[];
  onToggle: (id: string) => void;
  idPrefix: string;
}) {
  if (associations.length === 0) {
    return <p className="text-xs" style={{ color: 'var(--muted)' }}>No associations are configured.</p>;
  }
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {associations.map((association) => (
        <label
          key={association.id}
          htmlFor={`${idPrefix}-${association.id}`}
          className="flex items-center gap-2 text-sm"
          style={{ color: 'var(--text-deep)' }}
        >
          <input
            id={`${idPrefix}-${association.id}`}
            type="checkbox"
            checked={selected.includes(association.id)}
            onChange={() => onToggle(association.id)}
          />
          <span title={association.name}>{association.code}</span>
        </label>
      ))}
    </div>
  );
}

export default function JudgesManager({ options, associations }: Props) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<FormState>(emptyForm);
  const [accountFor, setAccountFor] = useState<string | null>(null);
  const [accountForm, setAccountForm] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [limit, setLimit] = useState(PAGE_SIZE);
  /** Null until a search has answered. */
  const [found, setFound] = useState<{ total: number; judges: Judge[] } | null>(null);
  /** Judges on screen whether or not the search finds them: one just added,
   *  and one whose form is open. */
  const [held, setHeld] = useState<Judge[]>([]);
  const [searching, setSearching] = useState(false);
  const router = useRouter();

  const isFiltered = Object.values(filters).some((value) => value.trim());

  useEffect(() => {
    if (!isFiltered) return;
    const params = new URLSearchParams({ limit: String(limit) });
    for (const [key, value] of Object.entries(filters)) if (value.trim()) params.set(key, value.trim());
    const controller = new AbortController();
    // Debounced: this runs on every keystroke in the search box.
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/judges/search?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error();
        const answer = await res.json();
        if (controller.signal.aborted) return;
        setFound(answer);
      } catch {
        if (controller.signal.aborted) return;
        // Never the last search's judges under this one's filters.
        setFound(null);
        setError('Could not search the registry. Try again.');
      }
      setSearching(false);
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [filters, limit, isFiltered]);

  const changeFilters = (next: Filters) => {
    const asked = Object.values(next).some((value) => value.trim());
    setFilters(next);
    setLimit(PAGE_SIZE);
    setSearching(asked);
    setError(null);
    if (!asked) setFound(null);
    setHeld((prev) => prev.filter((j) => j.id === editingId || j.id === accountFor));
  };

  /** A judge whose form is opened stays on screen while the search changes. */
  const hold = (judge: Judge) =>
    setHeld((prev) => (prev.some((j) => j.id === judge.id) ? prev : [...prev, judge]));

  const matches = found?.judges ?? [];
  const visible = [...held.filter((h) => !matches.some((j) => j.id === h.id)), ...matches];

  const replace = (updated: Judge) => {
    const swap = (list: Judge[]) => list.map((j) => (j.id === updated.id ? updated : j));
    setHeld(swap);
    setFound((prev) => prev && { ...prev, judges: swap(prev.judges) });
    // The counts and the filters' lists come with the page.
    router.refresh();
  };

  const toggleIn = (setter: React.Dispatch<React.SetStateAction<FormState>>) => (id: string) =>
    setter((prev) => ({
      ...prev,
      association_ids: prev.association_ids.includes(id)
        ? prev.association_ids.filter((a) => a !== id)
        : [...prev.association_ids, id],
    }));

  const handleCreate = async () => {
    if (!form.first_name.trim() || !form.last_name.trim()) return;
    const problem = judgeDetailsProblem(form);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch('/api/judges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        ...judgeDetailsPayload(form),
        association_ids: form.association_ids,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(await readError(res, 'Failed to add judge.'));
      return;
    }
    const created: Judge = await res.json();
    changeFilters(NO_FILTERS);
    hold(created);
    router.refresh();
    setForm(emptyForm);
    setIsAdding(false);
  };

  const startEdit = (judge: Judge) => {
    setError(null);
    setNotice(null);
    setAccountFor(null);
    hold(judge);
    setEditingId(judge.id);
    setEditForm({
      first_name: judge.first_name,
      last_name: judge.last_name,
      email: judge.email ?? '',
      phone: judge.phone ?? '',
      ...judgeDetailsToForm(judge),
      association_ids: judge.associations.map((a) => a.id),
    });
  };

  const handleSaveEdit = async (judge: Judge) => {
    if (!editForm.first_name.trim() || !editForm.last_name.trim()) return;
    const problem = judgeDetailsProblem(editForm);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/judges/${judge.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        first_name: editForm.first_name.trim(),
        last_name: editForm.last_name.trim(),
        email: editForm.email.trim() || null,
        phone: editForm.phone.trim() || null,
        ...judgeDetailsPayload(editForm),
        association_ids: editForm.association_ids,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(await readError(res, 'Failed to save judge.'));
      return;
    }
    replace(await res.json());
    setEditingId(null);
  };

  const handleToggleActive = async (judge: Judge) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/judges/${judge.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: !judge.is_active }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(await readError(res, 'Failed to update judge.'));
      return;
    }
    replace(await res.json());
  };

  const startAccount = (judge: Judge) => {
    setError(null);
    setNotice(null);
    setEditingId(null);
    hold(judge);
    setAccountFor(judge.id);
    setAccountForm({ email: judge.email ?? '', password: '' });
  };

  const handleCreateAccount = async (judge: Judge) => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/judges/${judge.id}/user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: accountForm.email.trim() || null,
        password: accountForm.password,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(await readError(res, 'Failed to create the account.'));
      return;
    }
    const updated: Judge = await res.json();
    replace(updated);
    setAccountFor(null);
    setAccountForm({ email: '', password: '' });
    setNotice(
      `${fullName(updated)} can now sign in as ${updated.user_email}. Pass on the password you just set — it is not shown again.`,
    );
  };

  const selects: { key: keyof Filters; label: string; any: string; choices: [value: string, text: string][] }[] = [
    {
      key: 'association_id',
      label: 'Filter by association',
      any: 'Any association',
      choices: associations.map((a) => [a.id, a.code]),
    },
    { key: 'judge_type', label: 'Filter by type', any: 'Any type', choices: (options?.judge_types ?? []).map((t) => [t, t]) },
    { key: 'state', label: 'Filter by state', any: 'Any state', choices: (options?.states ?? []).map((t) => [t, t]) },
    {
      key: 'status',
      label: 'Filter by status',
      any: 'Active and retired',
      choices: [
        ['active', 'Active'],
        ['retired', 'Retired'],
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <section className="border rounded-lg p-4 space-y-4" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>Judges</h2>
          {!isAdding && (
            <button
              onClick={() => {
                setError(null);
                setNotice(null);
                setIsAdding(true);
              }}
              className="px-4 py-2 rounded text-sm font-medium"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
            >
              Add Judge
            </button>
          )}
        </div>

        {isAdding && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FieldRow label="First name *" htmlFor="new-judge-first-name">
                <input
                  id="new-judge-first-name"
                  value={form.first_name}
                  onChange={(e) => setForm((p) => ({ ...p, first_name: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              <FieldRow label="Last name *" htmlFor="new-judge-last-name">
                <input
                  id="new-judge-last-name"
                  value={form.last_name}
                  onChange={(e) => setForm((p) => ({ ...p, last_name: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              <FieldRow label="Email" htmlFor="new-judge-email" hint="Identifies the judge alongside their name">
                <input
                  id="new-judge-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              <FieldRow label="Phone" htmlFor="new-judge-phone">
                <input
                  id="new-judge-phone"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  className="border rounded px-3 py-2 text-sm"
                  style={inputStyle}
                />
              </FieldRow>
              {JUDGE_LOCATION_FIELDS.map((field) => (
                <FieldRow key={field.key} label={field.label} htmlFor={`new-judge-${field.key}`}>
                  <input
                    id={`new-judge-${field.key}`}
                    value={form[field.key]}
                    maxLength={field.max}
                    onChange={(e) => setForm((p) => ({ ...p, [field.key]: e.target.value }))}
                    className="border rounded px-3 py-2 text-sm"
                    style={inputStyle}
                  />
                </FieldRow>
              ))}
            </div>
            <JudgeCertificationsInput
              nameClass="uppercase tracking-wide"
              value={form.certifications}
              onChange={(certifications) => setForm((p) => ({ ...p, certifications }))}
            />
            <FieldRow
              label="Carded with"
              htmlFor="new-judge-cards"
              hint="What this app has on record. It does not make a judge approved by that association."
            >
              <div id="new-judge-cards">
                <CardPicker
                  associations={associations}
                  selected={form.association_ids}
                  onToggle={toggleIn(setForm)}
                  idPrefix="new-judge-card"
                />
              </div>
            </FieldRow>
            <div className="flex items-center gap-3">
              <button
                onClick={handleCreate}
                disabled={busy}
                className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
              >
                {busy ? 'Adding…' : 'Add Judge'}
              </button>
              <button
                onClick={() => {
                  setForm(emptyForm);
                  setError(null);
                  setIsAdding(false);
                }}
                className="text-sm font-medium hover:underline"
                style={{ color: 'var(--muted)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {notice && (
        <p
          className="text-sm rounded border p-3"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--success-bg)', color: 'var(--text-deep)' }}
        >
          {notice}
        </p>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>
          Find a judge
          {options && (
            <span className="ml-2 text-sm font-normal" style={{ color: 'var(--muted)' }}>
              {options.total} in the registry
              {options.active !== options.total && `, ${options.active} active`}
            </span>
          )}
        </h2>
        <input
          type="search"
          value={filters.q}
          onChange={(e) => changeFilters({ ...filters, q: e.target.value })}
          placeholder="Search by name, email, phone, place or certification…"
          aria-label="Search judges"
          className="w-full border rounded px-3 py-2 text-sm"
          style={inputStyle}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {selects.map((select) => (
            <select
              key={select.key}
              value={filters[select.key]}
              onChange={(e) => changeFilters({ ...filters, [select.key]: e.target.value })}
              aria-label={select.label}
              className="w-full min-w-0 border rounded px-3 py-2 text-sm"
              style={inputStyle}
            >
              <option value="">{select.any}</option>
              {select.choices.map(([value, text]) => (
                <option key={value} value={value}>{text}</option>
              ))}
            </select>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 text-xs" style={{ color: 'var(--muted)' }}>
          <p role="status">
            {!isFiltered
              ? 'Search or choose a filter to see judges.'
              : searching
                ? 'Searching…'
                : found && found.total === 0
                  ? 'No judges match your search.'
                  : found && `Showing ${found.judges.length} of ${found.total}`}
          </p>
          {isFiltered && (
            <button type="button" onClick={() => changeFilters(NO_FILTERS)} className="shrink-0 hover:underline">
              Clear
            </button>
          )}
        </div>
        {visible.length > 0 && (
          <ul className="space-y-2">
            {visible.map((judge) => (
              <li
                key={judge.id}
                className="border rounded p-4"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--surface)',
                  opacity: judge.is_active ? 1 : 0.65,
                }}
              >
                {editingId === judge.id ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <FieldRow label="First name *" htmlFor={`edit-first-${judge.id}`}>
                        <input
                          id={`edit-first-${judge.id}`}
                          value={editForm.first_name}
                          onChange={(e) => setEditForm((p) => ({ ...p, first_name: e.target.value }))}
                          className="border rounded px-3 py-2 text-sm"
                          style={inputStyle}
                        />
                      </FieldRow>
                      <FieldRow label="Last name *" htmlFor={`edit-last-${judge.id}`}>
                        <input
                          id={`edit-last-${judge.id}`}
                          value={editForm.last_name}
                          onChange={(e) => setEditForm((p) => ({ ...p, last_name: e.target.value }))}
                          className="border rounded px-3 py-2 text-sm"
                          style={inputStyle}
                        />
                      </FieldRow>
                      <FieldRow label="Email" htmlFor={`edit-email-${judge.id}`}>
                        <input
                          id={`edit-email-${judge.id}`}
                          type="email"
                          value={editForm.email}
                          onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))}
                          className="border rounded px-3 py-2 text-sm"
                          style={inputStyle}
                        />
                      </FieldRow>
                      <FieldRow label="Phone" htmlFor={`edit-phone-${judge.id}`}>
                        <input
                          id={`edit-phone-${judge.id}`}
                          value={editForm.phone}
                          onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))}
                          className="border rounded px-3 py-2 text-sm"
                          style={inputStyle}
                        />
                      </FieldRow>
                      {JUDGE_LOCATION_FIELDS.map((field) => (
                        <FieldRow key={field.key} label={field.label} htmlFor={`edit-${field.key}-${judge.id}`}>
                          <input
                            id={`edit-${field.key}-${judge.id}`}
                            value={editForm[field.key]}
                            maxLength={field.max}
                            onChange={(e) => setEditForm((p) => ({ ...p, [field.key]: e.target.value }))}
                            className="border rounded px-3 py-2 text-sm"
                            style={inputStyle}
                          />
                        </FieldRow>
                      ))}
                    </div>
                    <JudgeCertificationsInput
                      nameClass="uppercase tracking-wide"
                      value={editForm.certifications}
                      onChange={(certifications) => setEditForm((p) => ({ ...p, certifications }))}
                    />
                    <FieldRow label="Carded with" htmlFor={`edit-cards-${judge.id}`}>
                      <div id={`edit-cards-${judge.id}`}>
                        <CardPicker
                          associations={associations}
                          selected={editForm.association_ids}
                          onToggle={toggleIn(setEditForm)}
                          idPrefix={`edit-card-${judge.id}`}
                        />
                      </div>
                    </FieldRow>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => handleSaveEdit(judge)}
                        disabled={busy}
                        className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
                      >
                        {busy ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="text-sm font-medium hover:underline"
                        style={{ color: 'var(--muted)' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="font-medium" style={{ color: 'var(--foreground)' }}>
                        {fullName(judge)}
                        {!judge.is_active && (
                          <span className="ml-2 text-xs font-normal" style={{ color: 'var(--muted)' }}>Retired</span>
                        )}
                      </p>
                      <dl className="text-sm grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1" style={{ color: 'var(--text-deep)' }}>
                        <div>
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>Email:</dt>
                          <dd className="inline">{judge.email || <span style={{ color: 'var(--muted)' }}>&mdash;</span>}</dd>
                        </div>
                        <div>
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>Phone:</dt>
                          <dd className="inline">{judge.phone || <span style={{ color: 'var(--muted)' }}>&mdash;</span>}</dd>
                        </div>
                        <div>
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>Location:</dt>
                          <dd className="inline">{judgeLocation(judge) || <span style={{ color: 'var(--muted)' }}>&mdash;</span>}</dd>
                        </div>
                        <div className="sm:col-span-2">
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>Type and certification:</dt>
                          <dd className="inline">
                            {judge.certifications.length > 0 ? (
                              judge.certifications.map(certificationLabel).join(' · ')
                            ) : (
                              <span style={{ color: 'var(--muted)' }}>&mdash;</span>
                            )}
                          </dd>
                        </div>
                        <div title="What this app has on record — not a statement that the association has approved them.">
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>Carded with:</dt>
                          <dd className="inline">
                            {judge.associations.length > 0 ? (
                              judge.associations.map((a) => a.code).join(', ')
                            ) : (
                              <span style={{ color: 'var(--muted)' }}>None on file</span>
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>User account:</dt>
                          <dd className="inline">
                            {judge.user_id ? (
                              <Link href={`/admin/users/${judge.user_id}`} className="underline" style={{ color: 'var(--accent)' }}>
                                {judge.user_email ?? 'View user'}
                              </Link>
                            ) : (
                              <span style={{ color: 'var(--muted)' }}>None</span>
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline text-xs uppercase tracking-wide mr-1" style={{ color: 'var(--muted)' }}>Added:</dt>
                          <dd className="inline">{formatDate(judge.created_at)}</dd>
                        </div>
                      </dl>

                      {accountFor === judge.id && (
                        <div className="mt-3 pt-3 border-t space-y-3" style={{ borderColor: 'var(--border)' }}>
                          <p className="text-xs" style={{ color: 'var(--muted)' }}>
                            Creates a Judge login for {fullName(judge)}. The name comes from this record.
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <FieldRow label="Sign-in email *" htmlFor={`account-email-${judge.id}`}>
                              <input
                                id={`account-email-${judge.id}`}
                                type="email"
                                value={accountForm.email}
                                onChange={(e) => setAccountForm((p) => ({ ...p, email: e.target.value }))}
                                className="border rounded px-3 py-2 text-sm"
                                style={inputStyle}
                              />
                            </FieldRow>
                            <FieldRow
                              label="Temporary password *"
                              htmlFor={`account-password-${judge.id}`}
                              hint="At least 8 characters. Shown once — pass it on."
                            >
                              <input
                                id={`account-password-${judge.id}`}
                                type="text"
                                autoComplete="off"
                                value={accountForm.password}
                                onChange={(e) => setAccountForm((p) => ({ ...p, password: e.target.value }))}
                                className="border rounded px-3 py-2 text-sm"
                                style={inputStyle}
                              />
                            </FieldRow>
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              onClick={() => handleCreateAccount(judge)}
                              disabled={busy || !accountForm.email.trim() || accountForm.password.length < 8}
                              title={
                                accountForm.password.length < 8
                                  ? 'The password must be at least 8 characters'
                                  : undefined
                              }
                              className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                              style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
                            >
                              {busy ? 'Creating…' : 'Create account'}
                            </button>
                            <button
                              onClick={() => setAccountFor(null)}
                              className="text-sm font-medium hover:underline"
                              style={{ color: 'var(--muted)' }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <button onClick={() => startEdit(judge)} className="text-sm font-medium underline" style={{ color: 'var(--accent)' }}>
                        Edit
                      </button>
                      {!judge.user_id && accountFor !== judge.id && (
                        <button onClick={() => startAccount(judge)} className="text-sm font-medium underline" style={{ color: 'var(--accent)' }}>
                          Create login
                        </button>
                      )}
                      <button
                        onClick={() => handleToggleActive(judge)}
                        disabled={busy}
                        title={
                          judge.is_active
                            ? 'Keeps the record and its history — show setup stops offering them'
                            : 'Puts them back on the show setup picker'
                        }
                        className="text-sm disabled:opacity-50"
                        style={{ color: judge.is_active ? 'var(--muted)' : 'var(--accent)' }}
                      >
                        {judge.is_active ? 'Retire' : 'Reinstate'}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {isFiltered && found && found.judges.length < found.total && (
          <button
            type="button"
            onClick={() => {
              setSearching(true);
              setLimit(limit + PAGE_SIZE);
            }}
            disabled={searching}
            className="text-sm font-medium underline disabled:opacity-50"
            style={{ color: 'var(--accent)' }}
          >
            Show more
          </button>
        )}
      </section>
      {error && <p className="text-sm" style={{ color: 'var(--error-strong)' }}>{error}</p>}
    </div>
  );
}
