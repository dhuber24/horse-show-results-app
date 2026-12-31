'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import ToggleSwitch from '@/components/ToggleSwitch';

export interface Show {
  id: string;
  name: string;
  venue: string | null;
  start_date: string;
  end_date: string;
  status: string;
  /** Testing-only (migration 221): on a GaitDesk admin's list only. */
  is_testing?: boolean;
  /** The organization that runs it, or null for none: on the office's list only. */
  company_id?: string | null;
  company_name?: string | null;
}

const STATUS_TABS = ['ALL', 'DRAFT', 'PUBLISHED', 'ACTIVE', 'COMPLETED'] as const;
type StatusTab = (typeof STATUS_TABS)[number];

const statusStyle = (status: string) => {
  switch (status) {
    case 'DRAFT': return 'bg-stone-200 text-stone-700';
    case 'PUBLISHED': return 'bg-amber-100 text-amber-800';
    case 'ACTIVE': return 'bg-green-100 text-green-800';
    case 'COMPLETED': return 'bg-blue-100 text-blue-800';
    default: return 'bg-gray-100 text-gray-600';
  }
};

export default function ShowList({
  initialShows,
  role,
  company = null,
  nameOrganizations = false,
}: {
  initialShows: Show[];
  role: string;
  /** Lists only this organization's shows; null lists every one. */
  company?: { id: string; name: string } | null;
  /** Says whose each show is, on a list of several organizations'. */
  nameOrganizations?: boolean;
}) {
  const [shows, setShows] = useState<Show[]>(initialShows);
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [search, setSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);
  // Testing-only (migration 221): which rows are saving, and the last failure.
  const [savingTesting, setSavingTesting] = useState<Set<string>>(new Set());
  const [testingError, setTestingError] = useState<{ id: string; message: string } | null>(null);
  const isAdmin = role === 'ADMIN';

  const listed = useMemo(
    () => (company ? shows.filter((s) => s.company_id === company.id) : shows),
    [shows, company],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: listed.length };
    for (const s of listed) c[s.status] = (c[s.status] ?? 0) + 1;
    return c;
  }, [listed]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return listed.filter((s) => {
      if (statusTab !== 'ALL' && s.status !== statusTab) return false;
      if (q) {
        const haystack = [s.name, s.venue].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [listed, statusTab, search]);

  const handleDelete = async (show: Show) => {
    setDeleting(true);
    setDeleteError(null);
    const res = await fetch(`/api/shows/${show.id}`, { method: 'DELETE' });
    setDeleting(false);
    if (res.ok || res.status === 204) {
      setShows((prev) => prev.filter((s) => s.id !== show.id));
      setConfirmDeleteId(null);
    } else {
      const json = await res.json().catch(() => ({}));
      setDeleteError({ id: show.id, message: json.detail ?? 'Failed to delete show.' });
    }
  };

  /** Flip a show's testing-only flag from the list: shown at once, put back
   *  if the save fails. A GaitDesk admin's alone, as the backend insists. */
  const handleTestingToggle = async (show: Show) => {
    const next = !show.is_testing;
    const setFlag = (value: boolean) =>
      setShows((prev) => prev.map((s) => (s.id === show.id ? { ...s, is_testing: value } : s)));
    setFlag(next);
    setTestingError(null);
    setSavingTesting((prev) => new Set(prev).add(show.id));
    try {
      const res = await fetch(`/api/shows/${show.id}/testing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_testing: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFlag(!next);
        setTestingError({ id: show.id, message: json.detail || json.error || 'Could not save. Try again.' });
        return;
      }
      setFlag(Boolean(json.is_testing));
    } catch {
      setFlag(!next);
      setTestingError({ id: show.id, message: 'Could not save. Try again.' });
    } finally {
      setSavingTesting((prev) => {
        const rest = new Set(prev);
        rest.delete(show.id);
        return rest;
      });
    }
  };

  const emptyLabel = company
    ? `${company.name} has no shows yet.`
    : role === 'SHOW_SECRETARY'
      ? 'No shows assigned to you yet.'
      : 'No shows yet.';

  return (
    <section className="space-y-4">
      {/* Status tabs */}
      <div className="flex flex-wrap gap-1 border-b" style={{ borderColor: 'var(--border)' }}>
        {STATUS_TABS.map((tab) => {
          const count = counts[tab] ?? 0;
          const active = statusTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setStatusTab(tab)}
              className={`text-sm px-3 py-2 -mb-px border-b-2 transition-colors ${active ? 'font-semibold' : 'hover:bg-amber-50'}`}
              style={{
                borderColor: active ? 'var(--foreground)' : 'transparent',
                color: active ? 'var(--foreground)' : 'var(--muted)',
              }}
            >
              {tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
              <span className="ml-1.5 text-xs" style={{ color: active ? 'var(--accent)' : 'var(--text-dimmed)' }}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <input
        type="search"
        placeholder="Search by name or venue…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full border rounded px-3 py-2 text-sm"
        style={{ borderColor: 'var(--border)' }}
      />

      {/* List */}
      {listed.length === 0 ? (
        <p style={{ color: 'var(--muted)' }}>{emptyLabel}</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>No shows match your filters.</p>
      ) : (
        <ul className="space-y-3">
          {filtered.map((show) => (
            <li
              key={show.id}
              className="flex items-center justify-between gap-4 p-4 rounded-lg border"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
            >
              <Link href={`/admin/shows/${show.id}`} className="flex-1 min-w-0 hover:opacity-80">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold" style={{ color: 'var(--foreground)' }}>{show.name}</span>
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${statusStyle(show.status)}`}>
                    {show.status}
                  </span>
                  {show.is_testing && (
                    <span
                      className="text-xs font-medium px-2 py-0.5 rounded-full"
                      style={{ color: 'var(--accent)', backgroundColor: 'var(--bg-subtle)' }}
                      title="Listed only to GaitDesk admins and testers"
                    >
                      Testing only
                    </span>
                  )}
                </div>
                <div className="text-sm mt-0.5" style={{ color: 'var(--muted)' }}>
                  {show.venue ? `${show.venue} · ` : ''}{show.start_date} – {show.end_date}
                  {nameOrganizations && ` · ${show.company_name ?? 'No organization'}`}
                </div>
                {deleteError?.id === show.id && (
                  <p className="text-xs text-red-600 mt-1">{deleteError.message}</p>
                )}
                {testingError?.id === show.id && (
                  <p className="text-xs text-red-600 mt-1" role="alert">{testingError.message}</p>
                )}
              </Link>
              <div className="flex items-center gap-3 shrink-0 flex-wrap justify-end">
                {isAdmin && (
                  <TestingSwitch
                    on={Boolean(show.is_testing)}
                    saving={savingTesting.has(show.id)}
                    showName={show.name}
                    onToggle={() => handleTestingToggle(show)}
                  />
                )}
                {confirmDeleteId === show.id ? (
                  <>
                    <span className="text-xs" style={{ color: 'var(--text-deep)' }}>Delete {show.name}?</span>
                    <button
                      onClick={() => handleDelete(show)}
                      disabled={deleting}
                      className="text-xs text-red-600 hover:underline disabled:opacity-50"
                    >
                      {deleting ? 'Deleting…' : 'Yes, delete'}
                    </button>
                    <button
                      onClick={() => { setConfirmDeleteId(null); setDeleteError(null); }}
                      disabled={deleting}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--muted)' }}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => { setConfirmDeleteId(show.id); setDeleteError(null); }}
                    disabled={show.status !== 'DRAFT'}
                    title={show.status !== 'DRAFT' ? 'Only shows in DRAFT status can be deleted. Transition the show back to DRAFT first.' : undefined}
                    className="text-sm text-red-600 hover:text-red-800 disabled:text-stone-400 disabled:cursor-not-allowed disabled:hover:text-stone-400"
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The per-row testing-only switch. Admin only; the label says what it is,
 *  and the title says what it does. */
function TestingSwitch({
  on,
  saving,
  showName,
  onToggle,
}: {
  on: boolean;
  saving: boolean;
  showName: string;
  onToggle: () => void;
}) {
  return (
    <ToggleSwitch
      on={on}
      onToggle={onToggle}
      label="Testing"
      ariaLabel={`Testing only: ${showName}`}
      disabled={saving}
      title={
        saving
          ? 'Saving, please wait…'
          : on
            ? 'Testing only: listed to GaitDesk admins and testers alone. Click to list it to everybody.'
            : 'Click to make this testing only: listed to GaitDesk admins and testers alone.'
      }
    />
  );
}
