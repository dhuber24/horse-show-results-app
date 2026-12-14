'use client';

import { useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import type { MyCompany } from './types';
import { inputClass, inputStyle, primaryButton } from './ui';

/**
 * Makes another organization: a name, and it exists, with whoever made it its
 * first member. Its own staff, settings, plan and invoices are filled in on
 * its tabs. A button until it is wanted.
 */
export default function NewOrganization({ onCreated }: { onCreated: (company: MyCompany) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setName('');
    setError(null);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/my-company', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim() }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (!res?.ok) {
      setBusy(false);
      setError(errorMessage(body, 'The organization could not be created. Try again.'));
      return;
    }
    // Still busy: the page is on its way to the new organization.
    onCreated(body as MyCompany);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm px-3 py-1 rounded-full border border-dashed"
        style={{ borderColor: 'var(--accent-border)', color: 'var(--accent)', backgroundColor: 'var(--surface)' }}
      >
        + New organization
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !busy) void create();
      }}
      className="w-full rounded-lg border p-4 space-y-2"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
    >
      <label htmlFor="new-organization-name" className="block text-sm font-medium" style={{ color: 'var(--foreground)' }}>
        New organization&apos;s name
      </label>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        It gets its own staff, show settings, plan and invoices, separate from your other organizations.
      </p>
      <div className="flex gap-2 flex-wrap items-center">
        <input
          id="new-organization-name"
          value={name}
          autoFocus
          required
          maxLength={200}
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          className={`${inputClass} flex-1`}
          style={inputStyle}
        />
        <button
          type="submit"
          disabled={busy || !name.trim()}
          title={busy ? 'Creating…' : !name.trim() ? 'Type its name first' : undefined}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={primaryButton}
        >
          {busy ? 'Creating…' : 'Create organization'}
        </button>
        <button
          type="button"
          onClick={close}
          disabled={busy}
          title={busy ? 'Creating…' : undefined}
          className="text-sm hover:underline disabled:opacity-50"
          style={{ color: 'var(--muted)' }}
        >
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
    </form>
  );
}
