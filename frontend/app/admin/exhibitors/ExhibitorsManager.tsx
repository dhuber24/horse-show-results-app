'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  Fact,
  RegistryCard,
  RegistryFacts,
  RegistryFinder,
  RegistrySection,
  registryDate,
  type RegistrySelect,
} from '@/components/registry/RegistryPage';
import { useRegistrySearch } from '@/components/registry/useRegistrySearch';
import { errorMessage } from '@/lib/api-error';
import { accountMergeNote, holdingText, type MergeSummary } from '@/lib/exhibitor-merge';
import DuplicatesManager from './DuplicatesManager';

export interface RegistryRow {
  id: string;
  full_name: string;
  email: string | null;
  has_account: boolean;
  office_record: boolean;
  created_at: string;
  shows: number;
  class_entries: number;
}

/** `GET /exhibitors/registry/options`. */
export interface ExhibitorRegistryOptions {
  total: number;
  with_account: number;
}

/** Named as `GET /exhibitors/registry` takes them. */
const NO_FILTERS = { q: '', scope: '' };
type Filters = typeof NO_FILTERS;

const SELECTS: RegistrySelect<Filters>[] = [
  {
    key: 'scope',
    label: 'Filter by account',
    any: 'With an account or not',
    choices: [
      ['accounts', 'Has an account'],
      ['no_account', 'No account'],
      ['office', 'No account, added by the office'],
    ],
  },
];

const NOTICE = {
  borderColor: 'var(--border)',
  backgroundColor: 'var(--success-bg)',
  color: 'var(--text-deep)',
} as const;

/**
 * Every exhibitor record, which is not the same list as every user.
 *
 * `/admin/users` is logins — roles, approval, passwords — and somebody the show
 * office typed in at a desk has none of that on purpose: an account belongs to
 * whoever will sign in to it. So from migration 140 there are real exhibitors,
 * with back numbers and entries and bills, that the Users screen will never
 * show, and this is the list they appear in.
 *
 * **Not deduplicated.** A picker collapses records sharing a name because it
 * wants one row per person; a registry is asking which
 * records exist, and hiding one behind another is the question it was opened to
 * answer. Duplicates get their own section above this one.
 *
 * **Any two rows can be joined from here**, which is the half the duplicate
 * section above cannot do. That section lists pairs the app *spotted* — a
 * shared name or a shared email — and deliberately never offers an accountless
 * row nobody claims, so two records of one person spelled differently, or one
 * of them a seed leftover, appear in neither. Finding them is the thing a human
 * is better at, and a screen that shows you a duplicate and gives you no button
 * is worse than one that never showed you.
 *
 * The rename is here because nowhere else offers one. A name typed wrong at the
 * counter is printed on entries, back-number lists and published results, and
 * until this the only fix was to delete the record and lose what it held.
 * Offered only where there is **no account**: a linked record's name mirrors
 * `users.first_name`/`last_name` (`_sync_linked_exhibitor_name`), so editing it
 * here would be overwritten the next time that person touched their profile —
 * rename the account under Users instead.
 *
 * **Remove** is offered on the same rows, for a record nobody needs — a seed
 * leftover, a walk-up typed in for somebody who never came. It is disabled on
 * a row with show history, because back numbers, bills and results are kept
 * and the answer there is Join. The backend is the authority
 * (`exhibitor_merge.removal_refusal`), and refuses a signed waiver too, which
 * this list has no count for; its 409 is the sentence printed on the record.
 */
export default function ExhibitorsManager({ options }: { options: ExhibitorRegistryOptions | null }) {
  const router = useRouter();
  /** Why the last change was refused: beside the record it was asked of, or in
   *  the join panel when `id` is null. */
  const [error, setError] = useState<{ id: string | null; message: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [saving, setSaving] = useState(false);
  /** First of the two picked for a join. The second press names the pair. */
  const [pairFrom, setPairFrom] = useState<RegistryRow | null>(null);
  const [pairWith, setPairWith] = useState<RegistryRow | null>(null);
  const [keepId, setKeepId] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, MergeSummary>>({});
  const [merged, setMerged] = useState<string | null>(null);
  /** The row whose removal is being confirmed, and the name last removed. */
  const [removing, setRemoving] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);

  /** The join is asked about above the list, and the second record may have
   *  been picked from far down it. */
  const joinPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pairWith) joinPanel.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [pairWith]);

  const search = useRegistrySearch<RegistryRow, Filters>({
    url: '/api/exhibitors/registry',
    rowsKey: 'exhibitors',
    noFilters: NO_FILTERS,
    stays: (row) => row.id === editing || row.id === removing,
  });

  /** Both records' full holdings, read before the direction is chosen. */
  const pickPair = async (from: RegistryRow, to: RegistryRow) => {
    setPairWith(to);
    // The record holding the login survives by default — it is the identity the
    // person goes on using. Only a default; the radios are on screen.
    setKeepId(to.has_account && !from.has_account ? to.id : from.id);
    setError(null);
    const loaded = await Promise.all(
      [from, to].map(async (row) => {
        const res = await fetch(`/api/exhibitors/${row.id}/merge-summary`);
        return [row.id, res.ok ? await res.json().catch(() => null) : null] as const;
      }),
    );
    setSummaries((prev) => {
      const next = { ...prev };
      for (const [id, summary] of loaded) if (summary) next[id] = summary;
      return next;
    });
  };

  /** One record fewer, and the one kept holds more. */
  const joined = () => {
    search.again();
    router.refresh();
  };

  const clearPair = () => {
    setPairFrom(null);
    setPairWith(null);
    setKeepId(null);
  };

  const merge = async () => {
    if (!pairFrom || !pairWith || !keepId) return;
    const removeId = keepId === pairFrom.id ? pairWith.id : pairFrom.id;
    const keptName = (keepId === pairFrom.id ? pairFrom : pairWith).full_name;
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/exhibitors/${keepId}/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ remove_exhibitor_id: removeId }),
    });
    setSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError({ id: null, message: errorMessage(body, 'Could not join those records.') });
      return;
    }
    clearPair();
    setMerged(keptName);
    joined();
  };

  /** Open the inline confirmation, reading what the record holds for it. */
  const askRemove = async (row: RegistryRow) => {
    search.hold(row);
    setRemoving(row.id);
    setMerged(null);
    setRemoved(null);
    setError(null);
    if (summaries[row.id]) return;
    const res = await fetch(`/api/exhibitors/${row.id}/merge-summary`);
    const summary = res.ok ? await res.json().catch(() => null) : null;
    if (summary) setSummaries((prev) => ({ ...prev, [row.id]: summary }));
  };

  const remove = async (row: RegistryRow) => {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/exhibitors/${row.id}`, { method: 'DELETE' });
    setSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError({ id: row.id, message: errorMessage(body, 'Could not remove that record.') });
      setRemoving(null);
      return;
    }
    setRemoving(null);
    setRemoved(row.full_name);
    search.remove(row.id);
    router.refresh();
  };

  const cancelRename = () => {
    setEditing(null);
    setError(null);
  };

  const rename = async (row: RegistryRow) => {
    const name = draftName.trim();
    if (!name || name === row.full_name) {
      setEditing(null);
      return;
    }
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/exhibitors/${row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: name }),
    });
    setSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError({ id: row.id, message: errorMessage(body, 'Could not rename that record.') });
      return;
    }
    setEditing(null);
    search.replace({ ...row, full_name: name });
  };

  const actions = (row: RegistryRow) => {
    if (pairFrom) {
      return (
        pairFrom.id !== row.id &&
        !pairWith && (
          <button
            type="button"
            onClick={() => pickPair(pairFrom, row)}
            className="text-sm font-semibold underline max-w-40 text-right"
            style={{ color: 'var(--accent)' }}
          >
            Join with {pairFrom.full_name}
          </button>
        )
      );
    }
    const hasHistory = row.shows > 0 || row.class_entries > 0;
    return (
      <>
        {!row.has_account && (
          <button
            type="button"
            onClick={() => {
              search.hold(row);
              setError(null);
              setEditing(row.id);
              setDraftName(row.full_name);
            }}
            className="text-sm font-medium underline"
            style={{ color: 'var(--accent)' }}
          >
            Rename
          </button>
        )}
        {/* Two presses, not a checkbox column: joining is rare and
            destructive, and a row of ticks invites one. */}
        <button
          type="button"
          onClick={() => {
            setPairFrom(row);
            setError(null);
            setMerged(null);
            setRemoved(null);
            setRemoving(null);
          }}
          className="text-sm font-medium underline"
          style={{ color: 'var(--accent)' }}
        >
          Join with…
        </button>
        {!row.has_account && (
          <button
            type="button"
            onClick={() => askRemove(row)}
            disabled={hasHistory}
            title={
              hasHistory
                ? 'This record has show history — back numbers, bills and results are kept. Join it with the record it belongs with instead, or take them off each show at its registration desk first.'
                : undefined
            }
            className="text-sm disabled:cursor-not-allowed disabled:opacity-60"
            style={{ color: hasHistory ? 'var(--muted)' : 'var(--error)' }}
          >
            Remove
          </button>
        )}
      </>
    );
  };

  return (
    <div className="space-y-6">
      <RegistrySection title="On file more than once">
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Usually a record the office typed in at a desk and the account that person opened
          afterwards. Joining them moves every entry, back number, horse, membership and
          payment onto the record you keep.
        </p>
        <DuplicatesManager onJoined={joined} />
      </RegistrySection>

      {merged && (
        <p className="rounded border p-3 text-sm" role="status" style={NOTICE}>
          Joined. Everything now sits on <strong>{merged}</strong>.
        </p>
      )}

      {removed && (
        <p className="rounded border p-3 text-sm" role="status" style={NOTICE}>
          Removed <strong>{removed}</strong>.
        </p>
      )}

      {pairFrom && !pairWith && (
        <p
          className="rounded border p-2.5 text-sm flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: 'var(--accent)', backgroundColor: 'var(--bg-subtle)', color: 'var(--foreground)' }}
        >
          <span>
            Joining <strong>{pairFrom.full_name}</strong> — now pick the other record.
          </span>
          <button
            type="button"
            onClick={clearPair}
            className="text-xs hover:underline shrink-0"
            style={{ color: 'var(--muted)' }}
          >
            Cancel
          </button>
        </p>
      )}

      {pairFrom && pairWith && keepId && (
        <div
          ref={joinPanel}
          className="rounded-lg border p-3 space-y-2.5"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
        >
          <fieldset className="space-y-1.5">
            <legend className="text-xs font-semibold" style={{ color: 'var(--foreground)' }}>
              Which record should everything end up on?
            </legend>
            {[pairFrom, pairWith].map((row) => (
              <label
                key={row.id}
                className="flex items-start gap-2 text-sm"
                style={{ color: 'var(--foreground)' }}
              >
                <input
                  type="radio"
                  name="registry-keep"
                  checked={keepId === row.id}
                  onChange={() => setKeepId(row.id)}
                  className="mt-1"
                />
                <span>
                  {row.full_name}
                  <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                    {row.has_account ? 'Has an account' : 'No account'}
                    {row.office_record ? ' · added by the office' : ''}
                    {row.email ? ` · ${row.email}` : ''}
                  </span>
                  <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                    {summaries[row.id] ? holdingText(summaries[row.id]) : 'Reading what it holds…'}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          <div
            className="rounded border p-2.5 text-xs"
            style={{
              borderColor: 'var(--warning-border)',
              backgroundColor: 'var(--warning-bg)',
              color: 'var(--text-deep)',
            }}
          >
            Classes, back numbers, horses, memberships, signed waivers and payments move onto{' '}
            <strong>{(keepId === pairFrom.id ? pairFrom : pairWith).full_name}</strong>, and the
            other record is removed. Nothing here has checked that these are the same person.
            This cannot be undone in one press.
            {accountMergeNote([pairFrom, pairWith]) && (
              <p className="mt-1.5">{accountMergeNote([pairFrom, pairWith])}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={merge}
              disabled={saving}
              className="px-3 py-1.5 rounded text-sm font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {saving ? 'Joining…' : 'Yes, join them'}
            </button>
            <button
              type="button"
              onClick={clearPair}
              className="text-xs hover:underline"
              style={{ color: 'var(--muted)' }}
            >
              Cancel
            </button>
          </div>
          {error?.id === null && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>{error.message}</p>
          )}
        </div>
      )}

      <RegistryFinder
        search={search}
        one="an exhibitor"
        many="exhibitors"
        count={options && `${options.total} on file, ${options.with_account} with an account`}
        placeholder="Search by name or email…"
        selects={SELECTS}
        onChange={() => setError(null)}
      >
        {(row) => (
          <>
            {editing === row.id ? (
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`rename-${row.id}`}
                  className="text-xs font-medium uppercase tracking-wide"
                  style={{ color: 'var(--text-deep)' }}
                >
                  Name
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    id={`rename-${row.id}`}
                    autoFocus
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') rename(row);
                      if (e.key === 'Escape') cancelRename();
                    }}
                    className="flex-1 min-w-0 basis-48 border rounded px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}
                  />
                  <button
                    type="button"
                    onClick={() => rename(row)}
                    disabled={saving}
                    title={saving ? 'Saving…' : undefined}
                    className="shrink-0 px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={cancelRename}
                    className="shrink-0 text-sm font-medium hover:underline"
                    style={{ color: 'var(--muted)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <RegistryCard name={row.full_name} actions={actions(row)}>
                <RegistryFacts>
                  <Fact name="Email">{row.email}</Fact>
                  <Fact name="Account">
                    {row.has_account ? 'Has an account' : row.office_record ? 'None, added by the office' : 'None'}
                  </Fact>
                  <Fact name="Shows">{row.shows.toString()}</Fact>
                  <Fact name="Class entries">{row.class_entries.toString()}</Fact>
                  <Fact name="Added">{registryDate(row.created_at)}</Fact>
                </RegistryFacts>
              </RegistryCard>
            )}
            {error?.id === row.id && (
              <p className="mt-2 text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>{error.message}</p>
            )}
            {removing === row.id && (
              <div
                className="mt-2 rounded border p-2.5 text-xs space-y-2"
                style={{
                  borderColor: 'var(--error-border)',
                  backgroundColor: 'var(--error-bg)',
                  color: 'var(--text-deep)',
                }}
              >
                <p>
                  Remove <strong>{row.full_name}</strong>?{' '}
                  {summaries[row.id] ? `Holds: ${holdingText(summaries[row.id])}.` : 'Reading what it holds…'}
                </p>
                <p>
                  Memberships and documents on this record are deleted with it. Horses stay on
                  file, keeping this name as their owner. This cannot be undone.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => remove(row)}
                    disabled={saving}
                    title={saving ? 'Removing…' : undefined}
                    className="px-3 py-1.5 rounded text-sm font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--error)', color: 'var(--surface)' }}
                  >
                    {saving ? 'Removing…' : 'Yes, remove'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoving(null)}
                    className="text-xs hover:underline"
                    style={{ color: 'var(--muted)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </RegistryFinder>
    </div>
  );
}
