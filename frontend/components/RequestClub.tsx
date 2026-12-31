'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';

/**
 * A club that is not on the list, asked of GaitDesk's admins. One line until
 * somebody needs it, wherever a show's clubs are picked (`ShowAssociationsQuestion`).
 */
export default function RequestClub({
  showId,
}: {
  /** The show it is for, where there is one yet. */
  showId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setName('');
    setNotes('');
    setError(null);
  };

  async function send() {
    const requested = name.trim();
    if (!requested) return;
    setBusy(true);
    setError(null);
    const res = await fetch('/api/sanctioned-association-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requested_name: requested, show_id: showId ?? null, notes: notes.trim() || null }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError(errorMessage(await res?.json().catch(() => null), 'The request could not be sent. Try again.'));
      return;
    }
    close();
    setSent(requested);
  }

  if (sent) {
    return (
      <p
        className="rounded border px-3 py-2 text-sm"
        role="status"
        style={{
          borderColor: 'var(--success-border)',
          backgroundColor: 'var(--success-bg)',
          color: 'var(--success-strong)',
        }}
      >
        You asked GaitDesk to add {sent}. It is listed here once an admin has reviewed it, and the show can have it
        then.
      </p>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm hover:underline"
        style={{ color: 'var(--accent)' }}
      >
        + Request a club that isn&rsquo;t listed
      </button>
    );
  }
  return (
    <section
      aria-label="Request a club"
      className="p-4 rounded-lg border space-y-3"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
    >
      <div>
        <h4 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
          Request a club that isn&rsquo;t listed
        </h4>
        <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
          A GaitDesk admin reviews it, and it is listed here once they have.
        </p>
      </div>
      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}
      <label className="block">
        <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
          Club name *
        </span>
        <input
          type="text"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          className="w-full border rounded px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <label className="block">
        <span className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
          Notes (optional), such as its website
        </span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          maxLength={1000}
          className="w-full border rounded px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={close}
          className="text-sm rounded px-3 py-2 border"
          style={{ borderColor: 'var(--border)', color: 'var(--foreground)', backgroundColor: 'var(--surface)' }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={send}
          disabled={busy || !name.trim()}
          title={name.trim() ? undefined : 'Enter the club’s name first'}
          className="text-sm rounded px-3 py-2 disabled:opacity-50"
          style={{ backgroundColor: 'var(--text-deep)', color: 'var(--surface)' }}
        >
          {busy ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </section>
  );
}
