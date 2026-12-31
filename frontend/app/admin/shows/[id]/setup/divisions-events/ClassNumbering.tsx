'use client';

import { useId, useState } from 'react';
import { messageOf, saveJson } from '@/lib/save-json';
import { renumbered, sharedNumbers, type ShowClass } from '@/lib/show-schedule';
import ConfirmLine from './ConfirmLine';

/** The two ways a show's classes are numbered. `manual` is `class_numbers_as_printed`
 *  (`backend/class_numbers.py`). */
const CHOICES = [
  {
    manual: false,
    title: 'System-generated class numbers',
    description:
      'GaitDesk will automatically number your classes sequentially as you create them or reorder them. Grand/Reserve classes will never receive a number',
  },
  {
    manual: true,
    title: 'Assign class numbers manually',
    description: 'You choose class numbers and enter them accordingly, or leave some/all blank',
  },
] as const;

/**
 * Who numbers this show's classes: GaitDesk, 1 to N down the schedule, or the office. A
 * show read off its bill starts on the bill's own numbers, any other on GaitDesk's.
 *
 * Going back to GaitDesk's renumbers the whole show and loses the typed ones, so where any
 * number would change it asks first.
 */
export default function ClassNumbering({
  showId,
  classes,
  manual,
  onChosen,
}: {
  showId: string;
  classes: ShowClass[];
  manual: boolean;
  /** Saved. The page reads the schedule again where that renumbered it. */
  onChosen: (manual: boolean) => Promise<void>;
}) {
  const name = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changes = manual ? renumbered(classes) : 0;
  const shared = manual ? sharedNumbers(classes).spelled : [];

  async function choose(next: boolean) {
    const failed = 'Could not change how the classes are numbered.';
    setError(null);
    setBusy(true);
    try {
      await saveJson(`/api/shows/${showId}/classes/numbering`, 'PUT', { class_numbers_as_printed: next }, failed);
      await onChosen(next);
      setAsking(false);
    } catch (e) {
      setError(messageOf(e, failed));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="rounded border px-3 pb-3 pt-1" style={{ borderColor: 'var(--border)' }}>
      <legend className="text-sm font-medium px-1" style={{ color: 'var(--foreground)' }}>
        Class numbers
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {CHOICES.map((choice) => {
          const checked = choice.manual === manual;
          return (
            <label
              key={choice.title}
              className="flex items-start gap-2 rounded border px-3 py-2 text-sm cursor-pointer"
              style={{
                borderColor: checked ? 'var(--accent)' : 'var(--border)',
                backgroundColor: checked ? 'var(--accent-bg)' : 'var(--surface)',
              }}
            >
              <input
                type="radio"
                name={name}
                checked={checked}
                disabled={busy}
                onChange={() => {
                  if (!choice.manual && changes > 0) setAsking(true);
                  else void choose(choice.manual);
                }}
                className="mt-1 shrink-0"
              />
              <span>
                <span className="block font-medium" style={{ color: 'var(--foreground)' }}>
                  {choice.title}
                </span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                  {choice.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {asking && (
        <div
          className="mt-2 rounded border px-3 py-2"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)' }}
        >
          <ConfirmLine
            label="Confirm switching to system-generated class numbers"
            question={`Switch to system-generated numbers? ${changes} class${changes === 1 ? '' : 'es'} will get a new number, and the numbers entered by hand are replaced.`}
            yes={busy ? 'Renumbering…' : `Yes, renumber ${changes}`}
            busy={busy}
            onYes={() => void choose(false)}
            onCancel={() => setAsking(false)}
          />
        </div>
      )}
      {error && (
        <p className="text-xs mt-2" role="alert" style={{ color: 'var(--error-strong)' }}>
          {error}
        </p>
      )}
      {shared.length > 0 && (
        <p className="text-xs mt-2" role="status" style={{ color: 'var(--error-strong)' }}>
          More than one class has {shared.map((n) => `#${n}`).join(', ')}. Give each class its own number, or leave the
          others blank.
        </p>
      )}
    </fieldset>
  );
}
