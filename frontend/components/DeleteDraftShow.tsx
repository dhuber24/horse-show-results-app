'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { errorMessage } from '@/lib/api-error';

/** Deletes a draft that was set up on GaitDesk Pro and can't be kept without it
 *  (`backend/plan_moves.py`), once it is confirmed in the same place. `then` is the page to
 *  go to after, and `onDeleted` is told instead where the page stays. */
export default function DeleteDraftShow({
  show,
  label,
  then,
  onDeleted,
}: {
  show: { id: string; name: string };
  label: string;
  then?: string;
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/shows/${show.id}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      setBusy(false);
      setError(
        errorMessage(res ? await res.json().catch(() => null) : null, 'The show could not be deleted. Try again.'),
      );
      return;
    }
    onDeleted?.();
    if (then) {
      router.push(then);
      router.refresh();
    }
  }

  const quiet = 'text-sm font-medium hover:underline disabled:opacity-50';
  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        aria-label={`${label}: ${show.name}`}
        className={quiet}
        style={{ color: 'var(--error)' }}
      >
        {label}
      </button>
    );
  }
  return (
    <span
      className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
      style={{ color: 'var(--text-deep)' }}
    >
      <span>Delete it and everything on it? It can&rsquo;t be brought back.</span>
      <button
        type="button"
        onClick={remove}
        disabled={busy}
        aria-label={`Yes, delete ${show.name}`}
        className={quiet}
        style={{ color: 'var(--error)' }}
      >
        {busy ? 'Deleting…' : 'Yes, delete'}
      </button>
      <button
        type="button"
        onClick={() => {
          setAsking(false);
          setError(null);
        }}
        disabled={busy}
        className={quiet}
        style={{ color: 'var(--muted)' }}
      >
        Cancel
      </button>
      {error && (
        <span role="alert" className="basis-full" style={{ color: 'var(--error)' }}>
          {error}
        </span>
      )}
    </span>
  );
}
