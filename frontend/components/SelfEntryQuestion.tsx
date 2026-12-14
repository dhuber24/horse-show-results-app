'use client';

import { useId, type ReactNode } from 'react';
import { SELF_ENTRY_OPTIONS, type SelfEntryCloses } from '@/lib/registration-window';

/**
 * Until when exhibitors enter and scratch their own classes
 * (`shows.self_entry_closes`): the question, its answers and what each means.
 *
 * Asked in two places that must read the same — a show's setup
 * (`RegistrationQuestions`) and the organization's Show Settings, which a new
 * show starts from — so both draw this one. What differs is how "Until a date"
 * is answered: a show picks the day, the organization a number of days before
 * the first one. That box is `children`, shown once the answer is picked.
 */
export default function SelfEntryQuestion({
  value,
  onChange,
  required = false,
  noDefault,
  legendClassName = 'text-sm mb-1',
  children,
}: {
  /** '' while unanswered; null is `noDefault`, where that is offered. */
  value: SelfEntryCloses | '' | null;
  onChange: (value: SelfEntryCloses) => void;
  required?: boolean;
  /** The organization may leave it to each show: that answer's words. */
  noDefault?: { label: string; onChoose: () => void };
  legendClassName?: string;
  /** Where the "Until a date" answer is given. */
  children: ReactNode;
}) {
  // One radio group per form: the name must not collide with another on the page.
  const group = useId();
  return (
    <fieldset className="space-y-1.5">
      <legend className={legendClassName} style={{ color: 'var(--foreground)' }}>
        Until when can exhibitors enter and scratch their own classes?{required ? ' *' : ''}
      </legend>
      {noDefault && (
        <label className="flex items-start gap-2">
          <input type="radio" name={group} checked={value === null} onChange={noDefault.onChoose} className="mt-1" />
          <span className="text-sm" style={{ color: 'var(--foreground)' }}>
            {noDefault.label}
          </span>
        </label>
      )}
      {SELF_ENTRY_OPTIONS.map((option) => (
        <div key={option.value} className="space-y-1.5">
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name={group}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="mt-1"
            />
            <span className="text-sm" style={{ color: 'var(--foreground)' }}>
              {option.label}
              <span className="block text-xs" style={{ color: 'var(--muted)' }}>
                {option.hint}
              </span>
            </span>
          </label>
          {/* Outside the radio's label, so clicking the box does not re-pick it. */}
          {option.value === 'on_date' && value === 'on_date' && <div className="ml-6">{children}</div>}
        </div>
      ))}
    </fieldset>
  );
}
