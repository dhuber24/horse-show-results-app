'use client';

import { useState } from 'react';
import { accountsByRole, switchAccount, type LoginAsAccount } from '@/lib/login-as';

export default function LoginAsList({ accounts }: { accounts: LoginAsAccount[] }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);

  async function go(id: string) {
    setBusyId(id);
    setError(null);
    const message = await switchAccount(id);
    if (message) {
      setBusyId(null);
      setError({ id, message });
    }
  }

  return (
    <ul className="rounded-lg border divide-y" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
      {accountsByRole(accounts).map((group) => (
        <li key={group.role} className="p-4" style={{ borderColor: 'var(--border)' }}>
          <h2 className="font-semibold" style={{ color: 'var(--foreground)' }}>{group.label}</h2>
          {group.accounts.length === 0 && (
            <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>No test account yet</p>
          )}
          {group.accounts.map((account) => (
            <div key={account.id} className="mt-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0 text-sm">
                  <p style={{ color: 'var(--foreground)' }}>{account.full_name}</p>
                  <p className="break-all" style={{ color: 'var(--muted)' }}>{account.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => go(account.id)}
                  disabled={busyId !== null}
                  title={busyId !== null ? 'Switching account…' : undefined}
                  aria-label={`Log in as ${group.label}, ${account.full_name}`}
                  className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
                >
                  {busyId === account.id ? 'Logging in…' : `Log in as ${group.label}`}
                </button>
              </div>
              {error?.id === account.id && (
                <p role="alert" className="text-sm mt-1" style={{ color: 'var(--error-strong)' }}>{error.message}</p>
              )}
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}
