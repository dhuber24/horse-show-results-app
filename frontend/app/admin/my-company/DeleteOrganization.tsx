'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import type { MyCompany } from './types';
import { panelClass } from './ui';

/**
 * Deletes an organization the caller is in. Only one with no shows and
 * nothing left to pay goes (`my_company.delete_refusal`); the refusal says what
 * is in the way. Confirmed in place, saying what goes with it.
 */
export default function DeleteOrganization({
  company,
  onDeleted,
}: {
  company: MyCompany;
  /** Told every organization the caller is still in. */
  onDeleted: (next: MyCompany[]) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = company.members.filter((m) => !m.is_me).length + (company.crew?.length ?? 0);

  const remove = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/my-company/${company.id}`, { method: 'DELETE' }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    setConfirming(false);
    if (!res?.ok) {
      setError(errorMessage(body, 'The organization could not be deleted. Try again.'));
      return;
    }
    onDeleted(body as MyCompany[]);
  };

  return (
    <section className={panelClass} style={{ borderColor: 'var(--error-border)', backgroundColor: 'var(--surface)' }}>
      <div>
        <h2 className="text-base font-semibold" style={{ color: 'var(--error-strong)' }}>
          Delete this organization
        </h2>
        <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
          You can delete an organization once it has no shows and nothing left to pay GaitDesk.
        </p>
      </div>
      {confirming ? (
        <div className="space-y-2">
          <p className="text-sm" style={{ color: 'var(--text-deep)' }}>
            Delete {company.name} for good? Its details, staff list, show settings, points templates and waiting invites
            go with it.
            {others > 0 &&
              ` ${others === 1 ? 'One other person comes' : `${others} other people come`} off its staff; ${
                others === 1 ? 'their account is' : 'their accounts are'
              } not affected.`}
          </p>
          <div className="flex items-center gap-4 text-sm">
            <button
              type="button"
              onClick={remove}
              disabled={busy}
              title={busy ? 'Deleting…' : undefined}
              className="font-medium hover:underline disabled:opacity-50"
              style={{ color: 'var(--error)' }}
            >
              {busy ? 'Deleting…' : `Yes, delete ${company.name}`}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={busy}
              title={busy ? 'Deleting…' : undefined}
              className="hover:underline disabled:opacity-50"
              style={{ color: 'var(--muted)' }}
            >
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setConfirming(true);
            setError(null);
          }}
          className="px-3 py-1.5 rounded border text-sm font-medium"
          style={{ borderColor: 'var(--error-border)', color: 'var(--error)', backgroundColor: 'var(--surface)' }}
        >
          Delete organization
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
    </section>
  );
}
