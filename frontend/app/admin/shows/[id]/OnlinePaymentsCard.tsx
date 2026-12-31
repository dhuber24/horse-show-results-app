'use client';

import { useState } from 'react';
import FoldingSection from '@/components/FoldingSection';
import OnlinePaymentsQuestion, {
  onlinePaymentsSummary,
  type OnlinePaymentsChoice,
} from '@/components/OnlinePaymentsQuestion';
import { errorMessage } from '@/lib/api-error';
import { onlinePaymentsDifference } from '@/lib/organization-settings';

/** `ShowOnlinePaymentsOut` (migration 222). */
export interface ShowOnlinePayments {
  /** `on` is a show turned on by itself before 2026-12-30, when that was a choice. */
  choice: OnlinePaymentsChoice | 'on';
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
 * Whether exhibitors can pay this show online, on Basics & Staff: New Show's own question
 * (`OnlinePaymentsQuestion`), saved on the choice.
 */
export default function OnlinePaymentsCard({ showId, initial }: { showId: string; initial: ShowOnlinePayments }) {
  const [state, setState] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const value = state.choice === 'on' ? null : state.choice;

  const choose = async (choice: OnlinePaymentsChoice) => {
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

  return (
    <FoldingSection
      title="Online Payments"
      hint="Whether exhibitors can pay their balance by card or bank. Saves as you choose."
      summary={onlinePaymentsSummary(value, state.organization_name)}
      difference={
        state.organization_id === null || state.unavailable_reason
          ? undefined
          : onlinePaymentsDifference(state.organization_on, value ?? 'on')
      }
    >
      <OnlinePaymentsQuestion
        organization={{
          id: state.organization_id,
          name: state.organization_name,
          canManage: state.can_manage,
        }}
        value={value}
        onChange={choose}
        disabled={saving}
      />
      {message && (
        <p
          role={message.ok ? 'status' : 'alert'}
          className="text-xs"
          style={{ color: message.ok ? 'var(--success-strong)' : 'var(--error-strong)' }}
        >
          {message.text}
        </p>
      )}
    </FoldingSection>
  );
}
