'use client';

import { useCallback, useEffect, useState } from 'react';
import ApprovalLinkCallout from './ApprovalLinkCallout';
import {
  inviteRefusal,
  loadMyHorseInvites,
  shortDate,
  type ReceivedHorseInvite,
  type SentHorseInvite,
} from '@/lib/horse-invites';

export type HorseAccessRequest = {
  id: string;
  kind: 'link' | 'transfer';
  status: string;
  horse_id: string;
  horse_name: string;
  requested_by_name: string;
  approver_name: string;
  approver_email: string | null;
  message: string | null;
  email_sent: boolean | null;
  expires_at: string;
  created_at: string | null;
  is_mine_to_approve: boolean;
  /** Only present on requests you sent, so the link survives closing the page
   *  you first saw it on. */
  approval_url: string | null;
};

/**
 * Pending horse-access requests in both directions, and horse invites
 * (migration 235).
 *
 * Requests you *sent* are listed so you can chase or cancel them. Requests
 * waiting on *you* are listed because the email may not have arrived — the app
 * has to be a place you can find them, not just a thing that sends mail.
 *
 * Invites waiting on you are the ones sent to the address you sign in with:
 * an owner asking you to ride their horse, or offering it to you. Transfers you
 * offered are listed here too, beside the horse's Transfer button; rider
 * invites you sent are on that horse's People tab.
 */
export default function HorseAccessRequestsPanel({
  refreshKey = 0,
  onChanged,
}: {
  refreshKey?: number;
  onChanged?: () => void;
}) {
  const [requests, setRequests] = useState<HorseAccessRequest[]>([]);
  const [received, setReceived] = useState<ReceivedHorseInvite[]>([]);
  const [transfers, setTransfers] = useState<SentHorseInvite[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [linkShownId, setLinkShownId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    const pending = fetch('/api/horse-access-requests?status=pending')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setRequests(Array.isArray(rows) ? rows : []))
      .catch(() => setRequests([]));
    const invites = loadMyHorseInvites().then((mine) => {
      setReceived(mine.received);
      setTransfers(mine.sent.filter((i) => i.kind === 'transfer'));
    });
    Promise.all([pending, invites]).finally(() => setLoaded(true));
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const cancel = async (id: string) => {
    setCancellingId(id);
    const res = await fetch(`/api/horse-access-requests/${id}`, { method: 'DELETE' });
    setCancellingId(null);
    setConfirmCancelId(null);
    if (res.ok || res.status === 204) {
      setRequests((prev) => prev.filter((r) => r.id !== id));
      onChanged?.();
    }
  };

  const respond = async (id: string, action: 'approve' | 'decline') => {
    setError(null);
    setRespondingId(id);
    const res = await fetch(`/api/horse-access-requests/${id}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    setRespondingId(null);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(
        typeof json?.detail === 'string' ? json.detail : 'Could not record your answer. Try again.',
      );
      return;
    }
    setRequests((prev) => prev.filter((r) => r.id !== id));
    onChanged?.();
  };

  const answerInvite = async (id: string, action: 'accept' | 'decline') => {
    setError(null);
    setRespondingId(id);
    const res = await fetch(`/api/horse-invites/${id}/${action}`, { method: 'POST' });
    setRespondingId(null);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(inviteRefusal(json, 'Could not record your answer. Try again.'));
      return;
    }
    setReceived((prev) => prev.filter((i) => i.id !== id));
    onChanged?.();
  };

  const withdrawTransfer = async (id: string) => {
    setCancellingId(id);
    const res = await fetch(`/api/horse-invites/${id}`, { method: 'DELETE' });
    setCancellingId(null);
    setConfirmCancelId(null);
    if (res.ok || res.status === 204) {
      setTransfers((prev) => prev.filter((i) => i.id !== id));
      onChanged?.();
    }
  };

  if (!loaded || requests.length + received.length + transfers.length === 0) return null;

  const waitingOnMe = requests.filter((r) => r.is_mine_to_approve);
  const sentByMe = requests.filter((r) => !r.is_mine_to_approve);

  return (
    <div className="space-y-3">
      {error && (
        <div
          className="rounded border p-2 text-xs"
          style={{ backgroundColor: 'var(--error-bg)', borderColor: 'var(--error-border)', color: 'var(--error-strong)' }}
        >
          {error}
        </div>
      )}
      {(waitingOnMe.length > 0 || received.length > 0) && (
        <section
          className="rounded-lg border p-3"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--warning)' }}>
            Waiting on you
          </h3>
          <ul className="mt-2 space-y-2">
            {waitingOnMe.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs" style={{ color: 'var(--warning)' }}>
                  {r.kind === 'transfer'
                    ? `${r.requested_by_name} is transferring ${r.horse_name} to you`
                    : `${r.requested_by_name} wants to add ${r.horse_name} to their profile`}
                </span>
                {/* Decided in place rather than via the emailed token: being
                    signed in as the approver is at least as strong a claim as
                    holding the link, and the email may never have arrived. */}
                <span className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => respond(r.id, 'approve')}
                    disabled={respondingId === r.id}
                    className="text-xs font-medium px-2.5 py-1 rounded disabled:opacity-50"
                    style={{ backgroundColor: 'var(--success-strong)', color: 'var(--success-bg)' }}
                  >
                    {respondingId === r.id ? 'Saving…' : r.kind === 'transfer' ? 'Accept' : 'Approve'}
                  </button>
                  <button
                    onClick={() => respond(r.id, 'decline')}
                    disabled={respondingId === r.id}
                    className="text-xs hover:underline disabled:opacity-50"
                    style={{ color: 'var(--warning)' }}
                  >
                    Decline
                  </button>
                </span>
              </li>
            ))}
            {received.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs" style={{ color: 'var(--warning)' }}>
                  {i.kind === 'transfer'
                    ? `${i.invited_by} is transferring ${i.horse_name} to you`
                    : `${i.invited_by} invited you to ride ${i.horse_name}`}
                  {i.message && <span className="italic"> — “{i.message}”</span>}
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => answerInvite(i.id, 'accept')}
                    disabled={respondingId === i.id}
                    className="text-xs font-medium px-2.5 py-1 rounded disabled:opacity-50"
                    style={{ backgroundColor: 'var(--success-strong)', color: 'var(--success-bg)' }}
                  >
                    {respondingId === i.id ? 'Saving…' : 'Accept'}
                  </button>
                  <button
                    onClick={() => answerInvite(i.id, 'decline')}
                    disabled={respondingId === i.id}
                    className="text-xs hover:underline disabled:opacity-50"
                    style={{ color: 'var(--warning)' }}
                  >
                    Decline
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(sentByMe.length > 0 || transfers.length > 0) && (
        <section
          className="rounded-lg border p-3"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
            Waiting on someone else
          </h3>
          <ul className="mt-2 space-y-2">
            {sentByMe.map((r) => (
              <li key={r.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs" style={{ color: 'var(--text-deep)' }}>
                  {r.kind === 'transfer'
                    ? `${r.horse_name} → ${r.approver_name}`
                    : `${r.horse_name} · asked ${r.approver_name}`}
                  {r.email_sent === false && (
                    <span style={{ color: 'var(--warning)' }}> · email didn&apos;t send</span>
                  )}
                </span>
                {confirmCancelId === r.id ? (
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-xs" style={{ color: 'var(--text-deep)' }}>Cancel it?</span>
                    <button
                      onClick={() => cancel(r.id)}
                      disabled={cancellingId === r.id}
                      className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50"
                    >
                      {cancellingId === r.id ? 'Cancelling…' : 'Yes'}
                    </button>
                    <button
                      onClick={() => setConfirmCancelId(null)}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--muted)' }}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <span className="flex items-center gap-3 shrink-0">
                    {r.approval_url && (
                      <button
                        onClick={() => setLinkShownId(linkShownId === r.id ? null : r.id)}
                        className="text-xs font-medium hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        {linkShownId === r.id ? 'Hide link' : 'Show link'}
                      </button>
                    )}
                    <button
                      onClick={() => setConfirmCancelId(r.id)}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--muted)' }}
                    >
                      Cancel request
                    </button>
                  </span>
                )}
                </div>
                {linkShownId === r.id && r.approval_url && (
                  <ApprovalLinkCallout
                    url={r.approval_url}
                    emailSent={r.email_sent}
                    approverName={r.approver_name}
                  />
                )}
              </li>
            ))}
            {transfers.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs break-all" style={{ color: 'var(--text-deep)' }}>
                  {`${i.horse_name} → ${i.email}`}
                  {i.state === 'declined' ? (
                    <span style={{ color: 'var(--warning)' }}> · declined</span>
                  ) : i.state === 'expired' ? (
                    <span style={{ color: 'var(--warning)' }}> · ran out {shortDate(i.expires_at)}</span>
                  ) : (
                    i.email_sent === false && (
                      <span style={{ color: 'var(--warning)' }}> · email didn&apos;t send</span>
                    )
                  )}
                </span>
                {i.state === 'open' && confirmCancelId === i.id ? (
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-xs" style={{ color: 'var(--text-deep)' }}>Withdraw it?</span>
                    <button
                      onClick={() => withdrawTransfer(i.id)}
                      disabled={cancellingId === i.id}
                      className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50"
                    >
                      {cancellingId === i.id ? 'Withdrawing…' : 'Yes'}
                    </button>
                    <button
                      onClick={() => setConfirmCancelId(null)}
                      className="text-xs hover:underline"
                      style={{ color: 'var(--muted)' }}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => (i.state === 'open' ? setConfirmCancelId(i.id) : withdrawTransfer(i.id))}
                    disabled={cancellingId === i.id}
                    className="text-xs hover:underline shrink-0 disabled:opacity-50"
                    style={{ color: 'var(--muted)' }}
                  >
                    {i.state === 'open' ? 'Withdraw transfer' : 'Clear'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
