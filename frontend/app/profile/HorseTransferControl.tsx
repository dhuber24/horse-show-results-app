'use client';

import { useState } from 'react';
import HorseInviteSentCallout from '@/components/HorseInviteSentCallout';
import { sendHorseInvite, type HorseInviteSent } from '@/lib/horse-invites';

/**
 * Hand a horse to its new owner, by email (migration 235).
 *
 * The recipient has to accept: ownership carries the paperwork obligations
 * (Coggins, registrations) that gate entries, and nobody should acquire those
 * because somebody else clicked a button. The owner types the new owner's
 * address rather than picking from a list of everybody on GaitDesk, and only
 * the account under that address can accept. Somebody new to GaitDesk makes an
 * exhibitor account from the link first.
 */
export default function HorseTransferControl({
  horseId,
  horseName,
  onSent,
}: {
  horseId: string;
  horseName: string;
  onSent?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<HorseInviteSent | null>(null);

  const submit = async () => {
    if (!email.trim()) {
      setError('Type the email address of the new owner.');
      return;
    }
    setError(null);
    setSending(true);
    const outcome = await sendHorseInvite({
      horse_id: horseId,
      kind: 'transfer',
      email,
      message: note.trim() || null,
    });
    setSending(false);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setSent(outcome.result);
    onSent?.();
  };

  const reset = () => {
    setSent(null);
    setOpen(false);
    setEmail('');
    setNote('');
    setError(null);
  };

  if (sent) {
    return (
      <div className="mt-3 space-y-2">
        <p className="text-xs" style={{ color: 'var(--text-deep)' }}>
          Transfer of <strong>{horseName}</strong> offered to {sent.invite.email}. You stay the owner
          until they accept.
        </p>
        <HorseInviteSentCallout email={sent.invite.email} emailSent={sent.email_sent} url={sent.invite_url} />
        <button onClick={reset} className="text-xs hover:underline" style={{ color: 'var(--muted)' }}>
          Done
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="text-xs font-medium hover:underline"
        style={{ color: 'var(--accent)' }}
        title={`Transfer ownership of ${horseName} to somebody else`}
      >
        Transfer ownership
      </button>
    );
  }

  return (
    <form
      className="mt-3 w-full rounded border p-3 space-y-2"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="text-xs" style={{ color: 'var(--text-deep)' }}>
        Transfer <strong>{horseName}</strong> to its new owner. We email them a link, and nothing
        changes until they accept, signed in under that address.
      </p>
      <label className="text-xs block" style={{ color: 'var(--muted)' }}>
        New owner&apos;s email
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="new.owner@example.com"
          autoComplete="off"
          className="mt-1 w-full border rounded px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <label className="text-xs block" style={{ color: 'var(--muted)' }}>
        Note (optional)
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="e.g. sold at the June sale — congratulations!"
          className="mt-1 w-full border rounded px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border)' }}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={sending}
          className="px-3 py-1.5 rounded text-xs font-medium text-white disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          {sending ? 'Sending…' : 'Send transfer'}
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); setError(null); }}
          className="text-xs hover:underline"
          style={{ color: 'var(--muted)' }}
        >
          Cancel
        </button>
      </div>
      {error && <p className="text-xs" style={{ color: 'var(--error-strong)' }}>{error}</p>}
    </form>
  );
}
