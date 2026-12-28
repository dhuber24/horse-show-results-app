'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import RegistryDelete from '@/components/registry/RegistryDelete';
import {
  Fact,
  RegistryCard,
  RegistryFacts,
  RegistryFinder,
  RegistrySection,
  RegistryTag,
  registryDate,
  type RegistrySelect,
} from '@/components/registry/RegistryPage';
import TestingOnlyToggle from '@/components/TestingOnlyToggle';
import { useRegistrySearch } from '@/components/registry/useRegistrySearch';
import { errorMessage } from '@/lib/api-error';

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Admin',
  SHOW_MANAGER: 'Show Manager',
  SHOW_SECRETARY: 'Show Secretary',
  SCRIBE: 'Scribe',
  GATE_STEWARD: 'Gate Steward',
  JUDGE: 'Judge',
  EXHIBITOR: 'Exhibitor',
  TRAINER: 'Trainer',
};

/** As `AdminUserOut` gives one, less what this page does not print. */
export interface RegistryUser {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_approved: boolean;
  /** Sees testing-only shows (migration 221). */
  is_tester: boolean;
  last_login_at: string | null;
  created_at: string;
}

/** `GET /users/search/options`. */
export interface UserSearchOptions {
  total: number;
  pending: number;
  roles: { role: string; users: number }[];
}

/** Named as `GET /users/search` takes them. */
const NO_FILTERS = { q: '', role: '', status: '' };
type Filters = typeof NO_FILTERS;

/** An office account nobody has approved, as `status=pending` finds them. */
const isPending = (user: RegistryUser) =>
  (user.role === 'SHOW_SECRETARY' || user.role === 'SHOW_MANAGER') && !user.is_approved;

function formatLastLogin(value: string | null): string {
  if (!value) return 'Never';
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  return registryDate(value);
}

function downloadCsv(users: RegistryUser[]) {
  const header = ['Name', 'Email', 'Role', 'Last Login', 'Joined'];
  const rows = users.map((u) => [
    u.full_name,
    u.email,
    u.role,
    u.last_login_at ? new Date(u.last_login_at).toISOString() : 'Never',
    new Date(u.created_at).toISOString(),
  ]);
  const csv = [header, ...rows]
    .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** `options` is null when they could not be read: the search box still works. */
export default function UsersManager({ options }: { options: UserSearchOptions | null }) {
  const router = useRouter();
  const search = useRegistrySearch<RegistryUser, Filters>({
    url: '/api/users/search',
    rowsKey: 'users',
    noFilters: NO_FILTERS,
  });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const [approveError, setApproveError] = useState<{ id: string; message: string } | null>(null);

  /** Everybody the search matches, not only the 50 on screen; with no search,
   *  everybody. */
  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(search.filters)) if (value.trim()) params.set(key, value.trim());
    const res = await fetch(`/api/users/export?${params}`).catch(() => null);
    const body = await res?.json().catch(() => null);
    setExporting(false);
    if (!res?.ok || !Array.isArray(body)) {
      setExportError(errorMessage(body, 'Could not export the users. Try again.'));
      return;
    }
    downloadCsv(body);
  };

  const handleApprove = async (user: RegistryUser) => {
    setApproving(user.id);
    setApproveError(null);
    const res = await fetch(`/api/users/${user.id}/approve`, { method: 'POST' }).catch(() => null);
    setApproving(null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      setApproveError({ id: user.id, message: errorMessage(body, 'Failed to approve user.') });
      return;
    }
    search.replace({ ...user, is_approved: true });
    router.refresh();
  };

  const inRole = (role: string) => options?.roles.find((r) => r.role === role)?.users ?? 0;
  const selects: RegistrySelect<Filters>[] = [
    {
      key: 'role',
      label: 'Filter by role',
      any: 'Any role',
      choices: Object.entries(ROLE_LABELS).map(([role, label]) => [
        role,
        options ? `${label} (${inRole(role)})` : label,
      ]),
    },
    {
      key: 'status',
      label: 'Filter by status',
      any: 'Any status',
      choices: [
        ['pending', 'Waiting for approval'],
        ['tester', 'Tester'],
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <RegistrySection
        title="Users"
        action={
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              title={exporting ? 'Exporting…' : undefined}
              className="px-4 py-2 rounded border text-sm font-medium disabled:opacity-50"
              style={{ borderColor: 'var(--border)', color: 'var(--accent)' }}
            >
              {exporting ? 'Exporting…' : search.isFiltered ? 'Export matches (CSV)' : 'Export all (CSV)'}
            </button>
            <Link
              href="/admin/users/new"
              className="px-4 py-2 rounded text-sm font-medium"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
            >
              Add User
            </Link>
          </div>
        }
      >
        {/* This page is logins. An exhibitor a show office typed in at a
            registration desk has none — deliberately, an account belongs to
            whoever will sign in to it — so they are real, entered, billed, and
            will never show up here. Said plainly because the first place
            somebody looks for a missing exhibitor is this screen. */}
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Exhibitors added at a registration desk have no login — find them under{' '}
          <Link href="/admin/exhibitors" className="underline" style={{ color: 'var(--accent)' }}>
            Exhibitor Records
          </Link>
          .
        </p>
        {options !== null && options.pending > 0 && (
          <p className="text-sm" style={{ color: 'var(--warning-strong)' }}>
            {options.pending} waiting for approval —{' '}
            <button
              type="button"
              onClick={() => search.change({ ...NO_FILTERS, status: 'pending' })}
              className="underline"
            >
              show them
            </button>
            .
          </p>
        )}
        {exportError && <p className="text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>{exportError}</p>}
      </RegistrySection>

      <RegistryFinder
        search={search}
        one="a user"
        many="users"
        count={options && `${options.total} with a login`}
        placeholder="Search by name or email…"
        selects={selects}
      >
        {(user) => (
          <>
            <RegistryCard
              name={
                <span className="flex items-center gap-2 flex-wrap">
                  {user.full_name}
                  {isPending(user) && <RegistryTag tone="warning">Pending</RegistryTag>}
                  {user.is_tester && <RegistryTag tone="muted" title="Sees testing-only shows">Tester</RegistryTag>}
                </span>
              }
              actions={
                <>
                  {isPending(user) && (
                    <button
                      type="button"
                      onClick={() => handleApprove(user)}
                      disabled={approving !== null}
                      title={approving !== null ? 'Approving…' : undefined}
                      className="text-sm font-medium underline disabled:opacity-50"
                      style={{ color: 'var(--success)' }}
                    >
                      {approving === user.id ? 'Approving…' : 'Approve'}
                    </button>
                  )}
                  <Link
                    href={`/admin/users/${user.id}`}
                    className="text-sm font-medium underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Edit
                  </Link>
                  <RegistryDelete
                    name={user.full_name}
                    url={`/api/users/${user.id}`}
                    fallback="Failed to delete user."
                    onDeleted={() => {
                      search.remove(user.id);
                      router.refresh();
                    }}
                  />
                </>
              }
            >
              <RegistryFacts>
                <Fact name="Email" wide>{user.email}</Fact>
                <Fact name="Role">{ROLE_LABELS[user.role] ?? user.role}</Fact>
                <Fact name="Last login">{formatLastLogin(user.last_login_at)}</Fact>
                <Fact name="Added">{registryDate(user.created_at)}</Fact>
              </RegistryFacts>
              <div className="pt-1">
                <TestingOnlyToggle
                  endpoint={`/api/users/${user.id}/tester`}
                  field="is_tester"
                  initial={user.is_tester}
                  label="Sees testing-only shows"
                  description="Testing-only shows appear on this account's show lists, and GaitDesk admins can log in as it from Log In As."
                  compactFor={user.full_name}
                  onSaved={(is_tester) => search.replace({ ...user, is_tester })}
                />
              </div>
            </RegistryCard>
            {approveError?.id === user.id && (
              <p className="mt-2 text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>{approveError.message}</p>
            )}
          </>
        )}
      </RegistryFinder>
    </div>
  );
}
