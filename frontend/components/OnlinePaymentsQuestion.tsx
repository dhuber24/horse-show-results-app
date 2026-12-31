'use client';

import { useId } from 'react';

/** What a show may answer (`ShowOnlinePaymentsIn`). */
export type OnlinePaymentsChoice = 'organization' | 'off';

const NO_CARDS = 'No credit cards accepted at this show';
const its = (name: string | null) => `${name ?? 'the organization'}’s payment settings`;

/** The answer, for a section that is folded. */
export function onlinePaymentsSummary(value: OnlinePaymentsChoice | null, name: string | null): string {
  if (value === null) return 'Turned on for this show by itself';
  return value === 'off' ? NO_CARDS : `Uses ${its(name)}`;
}

/**
 * Whether exhibitors can pay a show by card or bank, on New Show and on Basics & Staff
 * (the owner, 2026-12-30): as its organization's payment settings say, or no cards at
 * this show. What the organization's settings are is not said here, by the owner's request
 * the same day: the link under the choice opens them.
 */
export default function OnlinePaymentsQuestion({
  organization,
  value,
  onChange,
  disabled = false,
}: {
  organization: {
    id: string | null;
    name: string | null;
    /** The viewer works for it, so can open its settings. */
    canManage: boolean;
  };
  /** Null for a show turned on by itself, while that could be chosen. */
  value: OnlinePaymentsChoice | null;
  onChange: (choice: OnlinePaymentsChoice) => void;
  disabled?: boolean;
}) {
  const group = useId();
  const { id, name, canManage } = organization;
  const option = (choice: OnlinePaymentsChoice, label: string, note?: string) => (
    <div className="space-y-1">
      <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--foreground)' }}>
        <input
          type="radio"
          name={group}
          checked={value === choice}
          onChange={() => onChange(choice)}
          aria-describedby={note && `${group}-${choice}`}
          className="mt-1"
        />
        <span>{label}</span>
      </label>
      {note && (
        <p id={`${group}-${choice}`} className="text-xs pl-6" style={{ color: 'var(--muted)' }}>
          {note}
        </p>
      )}
    </div>
  );
  return (
    <fieldset className="space-y-3" disabled={disabled} title={disabled ? 'Saving, please wait…' : undefined}>
      <legend className="sr-only">Online payments at this show</legend>
      {option('organization', `Use ${its(name)}`)}
      {canManage && id && (
        <a
          href={`/admin/my-company?tab=payments&company=${id}`}
          target="_blank"
          rel="noopener"
          className="-mt-2 block w-fit pl-6 text-xs underline"
          style={{ color: 'var(--accent)' }}
        >
          See {its(name)} (opens a new window)
        </a>
      )}
      {option('off', NO_CARDS, 'Exhibitors pay the show office.')}
      {value === null && (
        <p className="text-xs" style={{ color: 'var(--warning-strong)' }}>
          Online payments were turned on for this show by itself, which is no longer a choice. They stay on until you
          choose one of these.
        </p>
      )}
    </fieldset>
  );
}
