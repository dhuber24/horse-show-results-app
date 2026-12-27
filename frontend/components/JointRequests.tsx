'use client';

import { useEffect, useState } from 'react';
import {
  changeJointRequest,
  loadJointRequests,
  type ReceivedJointRequest,
  type SentJointRequest,
} from '@/lib/joint-requests';

/** Why a request nobody was emailed about still reaches them. */
const NOT_EMAILED =
  'No email went out. Ask them to sign in and open My Account, then Memberships, where the request is waiting.';

/**
 * Joint membership requests above the memberships (migration 247): the ones
 * waiting on this exhibitor, as a primary member, and the ones they sent. The
 * emailed link opens this tab, for whoever signs in; when its request is not
 * this account's to answer, that is said.
 */
export default function JointRequests({
  exhibitorId,
  refreshKey,
  showReceived,
  canAnswer,
  onAccepted,
}: {
  exhibitorId: string;
  /** Bumped when a request is sent, to read them again. */
  refreshKey: number;
  /** Off on a show's registration: accepting changes the profile. */
  showReceived: boolean;
  /** False for an admin looking at somebody's profile: the answer is theirs. */
  canAnswer: boolean;
  /** The holder's own membership, now a joint one. */
  onAccepted: (registration: unknown) => void;
}) {
  const [sent, setSent] = useState<SentJointRequest[]>([]);
  const [received, setReceived] = useState<ReceivedJointRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [notHere, setNotHere] = useState(false);

  useEffect(() => {
    let current = true;
    loadJointRequests(exhibitorId).then((found) => {
      if (!current || !found) return;
      setSent(found.sent);
      setReceived(found.received);
      const linked = new URLSearchParams(window.location.search).get('request');
      setNotHere(!!linked && canAnswer && !found.received.some((r) => r.id === linked));
    });
    return () => { current = false; };
  }, [exhibitorId, refreshKey, canAnswer]);

  const change = async (id: string, action: 'withdraw' | 'accept' | 'decline') => {
    setBusyId(id);
    setError(null);
    setDone(null);
    const asked = received.find((r) => r.id === id);
    const result = await changeJointRequest(exhibitorId, id, action);
    setBusyId(null);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSent((prev) => prev.filter((r) => r.id !== id));
    setReceived((prev) => prev.filter((r) => r.id !== id));
    if (action === 'accept' && asked) {
      setDone(`${asked.requested_by} is now a joint member on your ${asked.association_code} membership.`);
      if (result.registration) onAccepted(result.registration);
    }
  };

  const waiting = showReceived ? received : [];
  if (!waiting.length && !sent.length && !error && !done && !(notHere && showReceived)) return null;

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-sm" style={{ color: 'var(--error)' }}>{error}</p>}
      {done && <p role="status" className="text-sm" style={{ color: 'var(--success-strong)' }}>{done}</p>}
      {notHere && showReceived && !done && (
        <p className="rounded-lg border p-3 text-sm" style={{ borderColor: 'var(--border)', color: 'var(--text-deep)' }}>
          The request in that link isn’t waiting on this account. It may already be answered or withdrawn. If you
          have another GaitDesk account, sign in with the email address the request was sent to.
        </p>
      )}
      {waiting.length > 0 && (
        <section
          aria-label="Joint membership requests"
          className="rounded-lg border p-3"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--warning)' }}>
            {canAnswer ? 'Waiting on you' : 'Waiting for them to answer'}
          </h3>
          <ul className="mt-2 space-y-3">
            {waiting.map((r) => (
              <li key={r.id} className="space-y-2">
                <p className="text-sm" style={{ color: 'var(--text-deep)' }}>
                  <strong>{r.requested_by}</strong> asks to be added as a joint member to {canAnswer ? 'your' : 'the'}{' '}
                  {r.association_code} membership.
                </p>
                {canAnswer && (
                  <>
                    <p className="text-xs" style={{ color: 'var(--text-deep)' }}>
                      Accepting makes yours a joint membership, with you as the primary member.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => change(r.id, 'accept')}
                        disabled={busyId === r.id}
                        aria-label={`Accept ${r.requested_by}`}
                        className="px-3 py-1.5 rounded text-sm font-medium disabled:opacity-50"
                        style={{ backgroundColor: 'var(--success-strong)', color: 'var(--success-bg)' }}
                      >
                        {busyId === r.id ? 'Saving…' : 'Accept'}
                      </button>
                      <button
                        type="button"
                        onClick={() => change(r.id, 'decline')}
                        disabled={busyId === r.id}
                        aria-label={`Deny ${r.requested_by}`}
                        className="px-3 py-1.5 rounded text-sm border disabled:opacity-50"
                        style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
                      >
                        Deny
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {sent.map((r) => (
        <div
          key={r.id}
          className="rounded-lg border p-3 flex items-start justify-between gap-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)' }}
        >
          <div className="text-sm" style={{ color: 'var(--foreground)' }}>
            <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>{r.association_code}</span>{' '}
            {r.member_number}
            <p className="text-xs mt-1" style={{ color: r.state === 'declined' ? 'var(--error)' : 'var(--muted)' }}>
              {r.state === 'declined'
                ? 'Joint membership request denied by the primary member.'
                : 'Joint membership request sent. It’s added to your profile when the primary member accepts.'}
              {r.state === 'open' && r.email_sent !== true && ` ${NOT_EMAILED}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => change(r.id, 'withdraw')}
            disabled={busyId === r.id}
            aria-label={`${r.state === 'declined' ? 'Clear' : 'Withdraw'} the ${r.association_code} request`}
            className="text-xs shrink-0 hover:underline disabled:opacity-50"
            style={{ color: 'var(--muted)' }}
          >
            {r.state === 'declined' ? 'Clear' : 'Withdraw'}
          </button>
        </div>
      ))}
    </div>
  );
}
