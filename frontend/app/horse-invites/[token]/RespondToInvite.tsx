'use client';

import Link from 'next/link';
import { useState } from 'react';
import { inviteRefusal, type HorseInviteByToken } from '@/lib/horse-invites';

type Outcome =
  | { kind: 'deciding' }
  | { kind: 'saving'; action: 'accept' | 'decline' }
  | { kind: 'accepted' }
  | { kind: 'declined' }
  | { kind: 'refused'; message: string };

/**
 * Accept or decline a horse invite, signed in under the address it was sent
 * to. Unlike a stalling-group link, opening it is not the yes: being made the
 * rider (or owner) of somebody's horse is asked, and answered with a button.
 */
export default function RespondToInvite({ token, invite }: { token: string; invite: HorseInviteByToken }) {
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'deciding' });
  const transfer = invite.kind === 'transfer';

  async function answer(action: 'accept' | 'decline') {
    setOutcome({ kind: 'saving', action });
    try {
      const res = await fetch(`/api/horse-invites/by-token/${encodeURIComponent(token)}/${action}`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => null);
      if (res.ok) {
        setOutcome({ kind: action === 'accept' ? 'accepted' : 'declined' });
        return;
      }
      setOutcome({ kind: 'refused', message: inviteRefusal(json, 'Could not save your answer. Please try again.') });
    } catch {
      setOutcome({ kind: 'refused', message: 'Network error — please try again.' });
    }
  }

  const title =
    outcome.kind === 'accepted'
      ? transfer
        ? `${invite.horse_name} is yours`
        : `You ride ${invite.horse_name}`
      : outcome.kind === 'declined'
        ? 'Invite declined'
        : transfer
          ? `Take over ${invite.horse_name}?`
          : `Ride ${invite.horse_name}?`;

  const saving = outcome.kind === 'saving';

  return (
    <div className="rounded-lg border p-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
      <h1 className="text-xl font-bold" style={{ color: 'var(--foreground)' }}>{title}</h1>

      {(outcome.kind === 'deciding' || outcome.kind === 'saving' || outcome.kind === 'refused') && (
        <div className="mt-3 space-y-3 text-sm" style={{ color: 'var(--foreground)' }}>
          <p>
            {transfer
              ? `${invite.invited_by} would like to transfer ownership of ${invite.horse_name} to you. Accepting makes you its owner of record and puts it on your profile.`
              : `${invite.invited_by} has invited you to ride their horse ${invite.horse_name}. Accepting puts it on your profile, so you can enter it in shows.`}
          </p>
          {invite.message && (
            <blockquote
              className="border-l-4 pl-3 italic"
              style={{ borderColor: 'var(--border)', color: 'var(--text-deep)' }}
            >
              {invite.message}
            </blockquote>
          )}
          {invite.already_done && (
            <p style={{ color: 'var(--muted)' }}>
              {transfer
                ? `You already own ${invite.horse_name}.`
                : `${invite.horse_name} is already on your profile.`}{' '}
              Accepting changes nothing.
            </p>
          )}
          {outcome.kind === 'refused' && (
            <p role="alert" style={{ color: 'var(--error-strong)' }}>
              {outcome.message}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={() => answer('accept')}
              className="text-sm font-medium px-4 py-2 rounded disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
            >
              {saving && outcome.action === 'accept' ? 'Accepting…' : 'Accept'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => answer('decline')}
              className="text-sm font-medium px-4 py-2 rounded border disabled:opacity-50"
              style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
            >
              {saving && outcome.action === 'decline' ? 'Declining…' : 'Decline'}
            </button>
          </div>
        </div>
      )}

      {outcome.kind === 'accepted' && (
        <div className="mt-3 space-y-3 text-sm" style={{ color: 'var(--foreground)' }}>
          <p>
            {transfer
              ? `You are now the owner of ${invite.horse_name}. Its papers and health records are yours to keep up to date.`
              : `${invite.horse_name} is on your profile, and you can enter it in shows.`}
          </p>
          <Link
            href="/profile?tab=horses"
            className="inline-block text-sm font-medium px-3 py-2 rounded"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
          >
            Go to my horses
          </Link>
        </div>
      )}

      {outcome.kind === 'declined' && (
        <p className="mt-3 text-sm" style={{ color: 'var(--foreground)' }}>
          Nothing has changed. {invite.invited_by} can see you declined.
        </p>
      )}
    </div>
  );
}
