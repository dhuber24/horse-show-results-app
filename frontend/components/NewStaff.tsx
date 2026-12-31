'use client';

import { useId, useState } from 'react';
import {
  addedLine,
  confirmationLine,
  sendConfirmationAgain,
  type ConfirmSent,
  type NewStaff,
  type StaffAdded,
} from '@/lib/new-staff';

const inputStyle = { borderColor: 'var(--border)', backgroundColor: 'var(--background)' } as const;

/** Who they are, for *Create new* (`lib/new-staff.ts`): the same boxes on New Show's
 *  first step and on Basics & Staff. No password: they choose their own. */
export function NewStaffFields({
  value,
  onChange,
  organization,
}: {
  value: NewStaff;
  onChange: (next: NewStaff) => void;
  /** The organization a secretary can join the staff of; left out, there is nothing to
   *  ask: it runs no shows of its own, or the role is a scribe's. */
  organization?: string;
}) {
  const id = useId();
  const box = (key: 'first_name' | 'last_name' | 'email', label: string, type = 'text') => (
    <div>
      <label htmlFor={`${id}-${key}`} className="block text-xs mb-1" style={{ color: 'var(--muted)' }}>
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        type={type}
        value={value[key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        className="w-full border rounded px-3 py-2 text-sm"
        style={inputStyle}
        autoComplete="off"
        maxLength={type === 'email' ? 254 : 100}
      />
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        {box('first_name', 'First name')}
        {box('last_name', 'Last name')}
      </div>
      {box('email', 'Email', 'email')}
      {organization && (
        <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
          <input
            type="checkbox"
            checked={value.join}
            onChange={(e) => onChange({ ...value, join: e.target.checked })}
            className="mt-1"
          />
          <span>
            Also add them to {organization}’s staff, so they work every show it runs
            <span className="block text-xs" style={{ color: 'var(--muted)' }}>
              Leave it unchecked for somebody hired for this show only.
            </span>
          </span>
        </label>
      )}
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        They’re on the show right away. We email them a link to confirm their account and choose a password. Somebody
        who has a GaitDesk account already is added with that one.
      </p>
    </div>
  );
}

/** The confirming link, to give them by hand. */
function ConfirmLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The clipboard can fail outside a secure context; the link is still selectable.
    }
  }
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <input
        readOnly
        value={url}
        aria-label="Link to confirm the account"
        className="flex-1 min-w-0 border rounded px-2 py-1 text-xs font-mono"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
        onFocus={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        onClick={copy}
        className="text-xs px-2 py-1 rounded border"
        style={{ borderColor: 'var(--border)', color: 'var(--foreground)', backgroundColor: 'var(--surface)' }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** What became of the email, with the link where it did not go. */
export function ConfirmationNote({ sent }: { sent: ConfirmSent }) {
  return (
    <div className="space-y-2 text-sm">
      <p style={{ color: sent.email_sent ? 'var(--success-strong)' : 'var(--warning-strong)' }}>
        {confirmationLine(sent)}
      </p>
      {!sent.email_sent && sent.accept_url && <ConfirmLink url={sent.accept_url} />}
    </div>
  );
}

/** Under the list, after *Create new*: that they are on it, and what they were sent. */
export function StaffAddedNote({ added }: { added: StaffAdded }) {
  return (
    <div role="status" className="space-y-1">
      <p className="text-sm" style={{ color: 'var(--success-strong)' }}>
        {addedLine(added)}
      </p>
      {added.unconfirmed && <ConfirmationNote sent={added} />}
    </div>
  );
}

/** By somebody on a staff list whose account the office made and they have not
 *  confirmed: that nobody can sign in to it yet, and the email again. */
export function NotConfirmed({ userId }: { userId: string }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<ConfirmSent | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function again() {
    setBusy(true);
    setError(null);
    setSent(null);
    const out = await sendConfirmationAgain(userId);
    setBusy(false);
    if ('error' in out) setError(out.error);
    else setSent(out);
  }
  return (
    <div className="space-y-1 mt-1">
      <p className="text-xs flex items-center gap-2 flex-wrap" style={{ color: 'var(--warning-strong)' }}>
        Not confirmed yet: they can’t sign in until they open the link we emailed.
        <button
          type="button"
          onClick={again}
          disabled={busy}
          className="underline disabled:opacity-50"
          style={{ color: 'var(--accent)' }}
        >
          {busy ? 'Sending…' : 'Send the email again'}
        </button>
      </p>
      {sent && <ConfirmationNote sent={sent} />}
      {error && (
        <p role="alert" className="text-xs" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
