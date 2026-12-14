'use client';

import { useId, useState } from 'react';

/**
 * How late an exhibitor may cancel their own registration, as the show company
 * chooses it (`show_companies.self_cancel_days_before`, migration 157).
 *
 * Two answers, because that is the whole of the question: until the show
 * starts, or until a number of days before its first day. From then on the
 * show office cancels from the desk, which is never on a clock. Stored as one
 * number — 0 is "until the show starts" — so there is no second field that
 * could disagree with it.
 *
 * My Organizations asks it among its Show Settings (`SelfCancelChoice`, saved
 * with the rest of that form); the company's admin page has it on its own
 * (`SelfCancelPolicy`).
 */

/** The column's CHECK: further out than this is not taking online
 *  cancellations at all. Mirrors `cancellations.MAX_SELF_CANCEL_DAYS_BEFORE`. */
export const MAX_SELF_CANCEL_DAYS_BEFORE = 90;

/** The policy in a sentence, for anywhere that states it without editing it. */
export function selfCancelPolicyText(daysBefore: number): string {
  return daysBefore > 0
    ? `Exhibitors can cancel their own registration until ${daysBefore} ${
        daysBefore === 1 ? 'day' : 'days'
      } before the show.`
    : 'Exhibitors can cancel their own registration until the show starts.';
}

/** The choice as it is being made: the box is a string, so it can be cleared
 *  while somebody types a new number. */
export type SelfCancelDraft = { mode: 'start' | 'days'; days: string };

export function selfCancelDraft(daysBefore: number): SelfCancelDraft {
  return { mode: daysBefore > 0 ? 'days' : 'start', days: String(daysBefore > 0 ? daysBefore : 14) };
}

/** The number to store, or null while the box holds none that could be. */
export function selfCancelDays(draft: SelfCancelDraft): number | null {
  if (draft.mode === 'start') return 0;
  const days = Number(draft.days);
  return draft.days.trim() !== '' && Number.isInteger(days) && days >= 1 && days <= MAX_SELF_CANCEL_DAYS_BEFORE
    ? days
    : null;
}

/** What a box that can't be stored is told. */
export const SELF_CANCEL_DAYS_RULE = `A whole number of days from 1 to ${MAX_SELF_CANCEL_DAYS_BEFORE}.`;

/** The two answers, with no save of their own: My Organizations saves them with
 *  its Show Settings, and the admin page through `SelfCancelPolicy`. */
export function SelfCancelChoice({
  draft,
  onChange,
}: {
  draft: SelfCancelDraft;
  onChange: (draft: SelfCancelDraft) => void;
}) {
  const group = useId();
  const invalid = selfCancelDays(draft) === null;
  const radioLabel = 'flex items-center gap-2 text-sm';
  return (
    <fieldset className="space-y-1.5">
      <legend className="sr-only">When exhibitors can cancel their own registration</legend>
      <label className={radioLabel} style={{ color: 'var(--foreground)' }}>
        <input
          type="radio"
          name={group}
          checked={draft.mode === 'start'}
          onChange={() => onChange({ ...draft, mode: 'start' })}
        />
        Until the show starts
      </label>
      <label className={`${radioLabel} flex-wrap`} style={{ color: 'var(--foreground)' }}>
        <input
          type="radio"
          name={group}
          checked={draft.mode === 'days'}
          onChange={() => onChange({ ...draft, mode: 'days' })}
        />
        Until
        <input
          type="number"
          min={1}
          max={MAX_SELF_CANCEL_DAYS_BEFORE}
          value={draft.days}
          onChange={(e) => onChange({ mode: 'days', days: e.target.value })}
          aria-label="Days before the show that exhibitors stop cancelling their own registration"
          aria-invalid={invalid || undefined}
          className="w-16 border rounded px-2 py-1 text-sm text-center"
          style={{
            borderColor: invalid ? 'var(--error)' : 'var(--border)',
            backgroundColor: 'var(--background)',
          }}
        />
        days before the show&apos;s first day
      </label>
    </fieldset>
  );
}

/** The choice with its own Save button, for the organization's admin page. */
export default function SelfCancelPolicy({
  value,
  onSave,
}: {
  /** The saved cut-off in days; 0 is until the show starts. */
  value: number;
  /** Save the new cut-off. Resolves to an error to show, or null. */
  onSave: (daysBefore: number) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(() => selfCancelDraft(value));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const next = selfCancelDays(draft);
  const invalid = next === null;
  const dirty = next !== value;

  const save = async () => {
    if (next === null || !dirty) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    const problem = await onSave(next);
    setSaving(false);
    if (problem) setError(problem);
    else setSaved(true);
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
        Exhibitor cancellations
      </h3>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        How late an exhibitor can cancel their own registration, at every show this organization runs.
        After that, the show office cancels from the desk.
      </p>
      <SelfCancelChoice
        draft={draft}
        onChange={(changed) => {
          setDraft(changed);
          setSaved(false);
        }}
      />
      <div className="flex items-center gap-3 flex-wrap">
        <button
          type="button"
          onClick={save}
          disabled={saving || invalid || !dirty}
          title={invalid ? SELF_CANCEL_DAYS_RULE : !dirty ? 'Nothing has changed' : undefined}
          className="px-3 py-1.5 rounded text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--surface)' }}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        {invalid && (
          <span className="text-xs" style={{ color: 'var(--error)' }}>
            {SELF_CANCEL_DAYS_RULE}
          </span>
        )}
        {saved && !dirty && (
          <span className="text-xs" style={{ color: 'var(--success-strong)' }}>
            Saved — {selfCancelPolicyText(value).toLowerCase()}
          </span>
        )}
        {error && (
          <span className="text-xs" role="alert" style={{ color: 'var(--error)' }}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
