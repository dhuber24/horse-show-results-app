'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import { joinedLanding } from './landing';

/**
 * Accept an invite from My Organizations with the account signed in (migration 218).
 *
 * Opening the link is accepting it, so this joins on arrival — unless
 * accepting changes the account (an exhibitor taking a place on the staff),
 * when it says what changes and waits for the press. Then it goes on to the
 * shows they now work, with a full page load so the updated session's role
 * is the one every screen reads.
 */
export default function JoinCompany({
  token,
  companyName,
  confirm,
}: {
  token: string;
  companyName: string;
  /** What accepting changes, said before they press; none joins at once. */
  confirm?: { title: string; lines: string[]; button: string };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const join = useCallback(async () => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/user-invites/by-token/${encodeURIComponent(token)}/join`, { method: 'POST' }).catch(
      () => null,
    );
    const body = res ? await res.json().catch(() => null) : null;
    if (!res?.ok) {
      setBusy(false);
      setError(errorMessage(body, `You couldn't be added to ${companyName}. Try the link again.`));
      return;
    }
    window.location.assign(joinedLanding(body?.role, body?.company_id));
  }, [token, companyName]);

  useEffect(() => {
    if (confirm || started.current) return;
    started.current = true;
    void join();
  }, [confirm, join]);

  return (
    <div className="rounded-lg border p-5 space-y-3" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
      <h1 className="text-xl font-bold" style={{ color: 'var(--foreground)' }}>
        {confirm ? confirm.title : `Joining ${companyName}…`}
      </h1>
      {confirm && (
        <div className="text-sm space-y-2" style={{ color: 'var(--text-deep)' }}>
          {confirm.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      {(confirm || error) && (
        <button
          type="button"
          onClick={() => void join()}
          disabled={busy}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
        >
          {busy ? 'Joining…' : confirm ? confirm.button : 'Try again'}
        </button>
      )}
    </div>
  );
}
