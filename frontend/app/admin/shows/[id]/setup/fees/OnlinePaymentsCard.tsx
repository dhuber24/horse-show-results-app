'use client';

import { useState } from 'react';
import Link from 'next/link';
import { errorMessage } from '@/lib/api-error';

type Choice = 'organization' | 'on' | 'off';

/** `ShowOnlinePaymentsOut` (migration 222). */
export interface ShowOnlinePayments {
  choice: Choice;
  organization_id: string | null;
  organization_name: string | null;
  /** What following the organization comes to today. */
  organization_on: boolean;
  /** Why the show can take nothing online whatever it answers, or null. */
  unavailable_reason: string | null;
  /** The viewer works for the organization, so can open its Payment Settings. */
  can_manage: boolean;
}

/**
 * Whether exhibitors can pay this show online: as its organization's switch
 * says (My Organizations, Payment Settings), or this show's own answer.
 * Saves on the choice. While the show can take nothing online at all -- no
 * Stripe account, say -- it says why instead of asking.
 */
export default function OnlinePaymentsCard({ showId, initial }: { showId: string; initial: ShowOnlinePayments }) {
  const [state, setState] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const choose = async (choice: Choice) => {
    const before = state;
    setState({ ...state, choice });
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/shows/${showId}/online-payments`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ choice }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (!res?.ok) {
      setState(before);
      setMessage({ ok: false, text: errorMessage(json, 'Could not save. Try again.') });
      return;
    }
    setState(json as ShowOnlinePayments);
    setMessage({ ok: true, text: 'Saved.' });
  };

  const options: { value: Choice; label: string }[] = [
    {
      value: 'organization',
      label: `Same as ${state.organization_name ?? 'the organization'} (${state.organization_on ? 'on' : 'off'} now)`,
    },
    { value: 'on', label: 'On for this show' },
    { value: 'off', label: 'Off for this show. Exhibitors pay the show office' },
  ];

  return (
    <section
      className="rounded-lg border p-4 space-y-3 text-sm"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)', color: 'var(--text-deep)' }}
    >
      <div>
        <h2 className="text-lg font-semibold" style={{ color: 'var(--foreground)' }}>Online payments</h2>
        <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
          Whether exhibitors can pay their balance by card or bank through your organization&apos;s Stripe account.
        </p>
      </div>
      {state.unavailable_reason ? (
        <p>{state.unavailable_reason}</p>
      ) : (
        <fieldset className="space-y-2" disabled={saving} title={saving ? 'Saving, please wait…' : undefined}>
          <legend className="sr-only">Online payments at this show</legend>
          {options.map((o) => (
            <label key={o.value} className="flex items-start gap-2">
              <input
                type="radio"
                name="show-online-payments"
                checked={state.choice === o.value}
                onChange={() => choose(o.value)}
                className="mt-1"
              />
              <span>{o.label}</span>
            </label>
          ))}
        </fieldset>
      )}
      {state.can_manage && (
        <Link
          href={`/admin/my-company?tab=payments&company=${state.organization_id}`}
          className="inline-block underline"
          style={{ color: 'var(--accent)' }}
        >
          {state.organization_name} Payment Settings
        </Link>
      )}
      {message && (
        <p
          role={message.ok ? 'status' : 'alert'}
          className="text-xs"
          style={{ color: message.ok ? 'var(--success-strong)' : 'var(--error-strong)' }}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
