'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import HorseInviteSentCallout from '@/components/HorseInviteSentCallout';
import {
  loadMyHorseInvites,
  sendHorseInvite,
  shortDate,
  type HorseInviteSent,
  type SentHorseInvite,
} from '@/lib/horse-invites';
import { useProfilePaths } from '../../profile-subject';

const ROW_STYLE = { backgroundColor: 'var(--background)', borderColor: 'var(--border)' };

/**
 * The owner invites a rider by email (migration 235), and sees the invites
 * still waiting or declined. Nobody is listed to pick from: the owner types an
 * address, and the person becomes a rider of the horse only once they accept,
 * signed in under that address. Somebody new to GaitDesk makes an exhibitor
 * account from the link first.
 */
export default function RiderInvites({ horseId }: { horseId: string }) {
  const paths = useProfilePaths();
  if (paths.isAdmin) return <AdminNote horseId={horseId} />;
  return <OwnerInvites horseId={horseId} />;
}

/** A GaitDesk admin on this person's screen: an invite is the owner's to
 *  send, so the admin adds a rider from the admin horse record instead. */
function AdminNote({ horseId }: { horseId: string }) {
  return (
    <p className="text-xs pt-1" style={{ color: 'var(--muted)' }}>
      The owner invites riders by email from this tab. To add one for them, use the{' '}
      <Link href={`/admin/horses/${horseId}`} className="underline" style={{ color: 'var(--accent)' }}>
        admin horse record
      </Link>
      .
    </p>
  );
}

function OwnerInvites({ horseId }: { horseId: string }) {
  const [invites, setInvites] = useState<SentHorseInvite[]>([]);
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<HorseInviteSent | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const mine = await loadMyHorseInvites(horseId);
    setInvites(mine.sent.filter((i) => i.kind === 'rider'));
  }, [horseId]);

  useEffect(() => {
    load();
  }, [load]);

  const send = async (address: string) => {
    const typed = address.trim();
    if (!typed) {
      setError('Type the email address of the person who rides this horse.');
      return;
    }
    setError(null);
    setSending(typed);
    const outcome = await sendHorseInvite({ horse_id: horseId, kind: 'rider', email: typed });
    setSending(null);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setSent(outcome.result);
    setEmail('');
    await load();
  };

  const withdraw = async (invite: SentHorseInvite) => {
    setBusyId(invite.id);
    setError(null);
    const res = await fetch(`/api/horse-invites/${invite.id}`, { method: 'DELETE' });
    setBusyId(null);
    if (!res.ok && res.status !== 204) {
      setError('Could not withdraw the invite. Please try again.');
      return;
    }
    if (sent?.invite.id === invite.id) setSent(null);
    setInvites((prev) => prev.filter((i) => i.id !== invite.id));
  };

  const describe = (invite: SentHorseInvite) => {
    if (invite.state === 'declined') return 'declined';
    if (invite.state === 'expired') return `ran out ${shortDate(invite.expires_at)}`;
    return `invited ${shortDate(invite.sent_at)}${invite.email_sent === false ? ' · email didn’t send' : ''}`;
  };

  return (
    <div className="space-y-2 pt-1">
      {invites.length > 0 && (
        <ul className="space-y-2" aria-label="Rider invites">
          {invites.map((invite) => (
            <li
              key={invite.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 rounded border text-sm"
              style={{ ...ROW_STYLE, color: 'var(--foreground)' }}
            >
              <span className="min-w-0 break-all">
                {invite.email}
                <span className="text-xs" style={{ color: invite.state === 'open' ? 'var(--muted)' : 'var(--warning)' }}>
                  {' · '}
                  {describe(invite)}
                </span>
              </span>
              <span className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => send(invite.email)}
                  disabled={sending !== null || busyId === invite.id}
                  className="text-xs font-medium hover:underline disabled:opacity-50"
                  style={{ color: 'var(--accent)' }}
                >
                  {sending === invite.email ? 'Sending…' : invite.state === 'declined' ? 'Invite again' : 'Resend'}
                </button>
                <button
                  type="button"
                  onClick={() => withdraw(invite)}
                  disabled={busyId === invite.id}
                  className="text-xs hover:underline disabled:opacity-50"
                  style={{ color: 'var(--muted)' }}
                >
                  {invite.state === 'declined' ? 'Clear' : 'Withdraw'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap gap-2 items-end"
        onSubmit={(e) => {
          e.preventDefault();
          send(email);
        }}
      >
        <label className="flex-1 min-w-[200px] text-xs block" style={{ color: 'var(--muted)' }}>
          Invite a rider by email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="rider@example.com"
            autoComplete="off"
            className="mt-1 w-full border rounded px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border)' }}
          />
        </label>
        <button
          type="submit"
          disabled={sending !== null}
          className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--foreground)', color: 'var(--bg-subtle)' }}
        >
          {sending !== null && sending === email.trim() ? 'Sending…' : 'Send invite'}
        </button>
      </form>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        They get an email with a link, and are listed as a rider once they accept. Somebody new to
        GaitDesk makes their account from the link first.
      </p>

      {sent && (
        <div className="space-y-2">
          <HorseInviteSentCallout email={sent.invite.email} emailSent={sent.email_sent} url={sent.invite_url} />
          <button
            type="button"
            onClick={() => setSent(null)}
            className="text-xs hover:underline"
            style={{ color: 'var(--muted)' }}
          >
            Done
          </button>
        </div>
      )}
      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
