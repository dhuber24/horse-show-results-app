'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { refusalText } from '@/lib/stall-groups';
import type { GroupInviteSummary } from './page';

type Outcome =
  | { kind: 'joining' }
  | { kind: 'joined' }
  | { kind: 'ask'; message: string }
  | { kind: 'refused'; message: string };

/**
 * Accepts the invite on arrival — opening the link signed in is the yes (the
 * user's call, 2026-12-03). Somebody in another group at the show is asked
 * first, and a leader with others in their group is told to hand over.
 */
export default function JoinGroup({ token, invite }: { token: string; invite: GroupInviteSummary }) {
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'joining' });
  const started = useRef(false);

  async function accept(move: boolean) {
    setOutcome({ kind: 'joining' });
    try {
      const res = await fetch(`/api/stall-group-invites/${encodeURIComponent(token)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ move }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok) {
        setOutcome({ kind: 'joined' });
        return;
      }
      const code = json?.detail?.code;
      const message = refusalText(json, 'Could not join the group. Please try again.');
      setOutcome(code === 'IN_ANOTHER_GROUP' ? { kind: 'ask', message } : { kind: 'refused', message });
    } catch {
      setOutcome({ kind: 'refused', message: 'Network error — please try again.' });
    }
  }

  useEffect(() => {
    // Once: a second request would find the invite already used.
    if (started.current) return;
    started.current = true;
    accept(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signup = `/shows/${invite.show_id}/signup`;
  const leader = invite.leader_name ?? 'The group’s leader';
  const paying =
    invite.pays === 'leader'
      ? `${leader} books and pays for the group's stalls, so you won't book stalls of your own.`
      : 'Each member books and pays for their own stalls — book yours on your sign-up.';

  return (
    <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
      <h1 className="text-xl font-bold" style={{ color: 'var(--foreground)' }}>
        {outcome.kind === 'joined' ? `You’re in ${invite.group_name}` : `Join ${invite.group_name}`}
      </h1>
      <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
        A stalling group at {invite.show_name}, led by {leader}.
      </p>

      {outcome.kind === 'joining' && (
        <p className="text-sm mt-4" style={{ color: 'var(--foreground)' }} role="status">
          Joining…
        </p>
      )}

      {outcome.kind === 'joined' && (
        <div className="mt-4 space-y-3 text-sm" style={{ color: 'var(--foreground)' }}>
          <p>{paying}</p>
          <p>
            Your sign-up for the show lists everyone in the group, their horses and their stalls.
          </p>
          <Link
            href={signup}
            className="inline-block text-sm font-medium px-3 py-2 rounded"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
          >
            Go to your sign-up for {invite.show_name}
          </Link>
        </div>
      )}

      {outcome.kind === 'ask' && (
        <div className="mt-4 space-y-3 text-sm" style={{ color: 'var(--foreground)' }}>
          <p>{outcome.message}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="text-sm font-medium px-3 py-2 rounded"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
              onClick={() => accept(true)}
            >
              Join {invite.group_name} instead
            </button>
            <Link
              href={signup}
              className="text-sm font-medium px-3 py-2 rounded border"
              style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
            >
              Stay in {invite.your_group?.name ?? 'my group'}
            </Link>
          </div>
        </div>
      )}

      {outcome.kind === 'refused' && (
        <div className="mt-4 space-y-3 text-sm">
          <p role="alert" style={{ color: 'var(--error-strong)' }}>
            {outcome.message}
          </p>
          <Link href={signup} className="underline" style={{ color: 'var(--accent)' }}>
            Go to your sign-up for {invite.show_name}
          </Link>
        </div>
      )}
    </div>
  );
}
