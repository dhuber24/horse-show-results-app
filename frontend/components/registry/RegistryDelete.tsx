'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';

/** A card's Delete, confirmed in place. What refused it is printed beside the
 *  button, not at the foot of fifty records. */
export default function RegistryDelete({
  name,
  url,
  fallback,
  onDeleted,
}: {
  name: string;
  url: string;
  /** Said when the API gives no reason. */
  fallback: string;
  onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    const res = await fetch(url, { method: 'DELETE' }).catch(() => null);
    if (res?.ok) {
      onDeleted();
      return;
    }
    setDeleting(false);
    setError(errorMessage(await res?.json().catch(() => null), fallback));
  };

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className="text-sm" style={{ color: 'var(--error)' }}>
        Delete
      </button>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1 text-xs max-w-40 text-right">
      <span style={{ color: 'var(--text-deep)' }}>Delete {name}?</span>
      <span className="flex gap-3">
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting}
          title={deleting ? 'Deleting…' : undefined}
          className="font-medium hover:underline disabled:opacity-50"
          style={{ color: 'var(--error)' }}
        >
          {deleting ? 'Deleting…' : 'Yes, delete'}
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
          disabled={deleting}
          title={deleting ? 'Deleting…' : undefined}
          className="hover:underline"
          style={{ color: 'var(--muted)' }}
        >
          Cancel
        </button>
      </span>
      {error && <span role="alert" style={{ color: 'var(--error-strong)' }}>{error}</span>}
    </div>
  );
}
