'use client';

import { useState } from 'react';
import { accountsByRole, switchAccount, type LoginAsAccount } from '@/lib/login-as';
import { useStepAutosaveFlush } from '../admin/shows/[id]/setup/_lib/StepAutosave';

/** The bar's two ways on: another test account, or back to admin. A setup step
 *  on screen is saved first, as the layout toggle does. */
export default function LoginAsControls({
  accounts,
  currentId,
}: {
  accounts: LoginAsAccount[];
  currentId: string;
}) {
  const flush = useStepAutosaveFlush();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = accountsByRole(accounts.filter((a) => a.id !== currentId)).filter((g) => g.accounts.length > 0);

  async function go(userId: string | null) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await flush();
    } catch {
      setBusy(false);
      setError('This step has something to fix before you leave it.');
      return;
    }
    const problem = await switchAccount(userId);
    // Still busy when it worked: the next page is loading.
    if (problem) {
      setBusy(false);
      setError(problem);
    }
  }

  const style = {
    backgroundColor: 'var(--surface)',
    color: 'var(--foreground)',
    borderColor: 'var(--border-strong)',
  };
  const title = busy ? 'Switching account…' : undefined;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {error && (
        <span role="alert" style={{ color: 'var(--error-strong)' }}>
          {error}
        </span>
      )}
      {others.length > 0 && (
        <select
          aria-label="Switch to another test account"
          value=""
          onChange={(e) => go(e.target.value)}
          disabled={busy}
          title={title}
          className="border rounded px-2 py-1.5 text-sm disabled:opacity-50"
          style={style}
        >
          <option value="" disabled>
            Switch to…
          </option>
          {others.map((group) => (
            <optgroup key={group.role} label={group.label}>
              {group.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.full_name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
      <button
        type="button"
        onClick={() => go(null)}
        disabled={busy}
        title={title}
        className="border rounded px-3 py-1.5 text-sm font-medium disabled:opacity-50"
        style={style}
      >
        Back to admin
      </button>
    </div>
  );
}
