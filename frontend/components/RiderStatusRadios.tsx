'use client';

import { RIDER_STATUSES, RIDER_STATUS_LABELS, type RiderStatus } from '@/lib/rider-status';

/**
 * A rider's status (migration 229), picked as one of three radio buttons —
 * one, never two. Used where the rider answers it themselves: the profile and
 * a show's registration details step.
 *
 * The first button carries `id` so a form can focus the group, the way it
 * focuses an empty box.
 */
export default function RiderStatusRadios({
  id,
  name,
  value,
  onChange,
  required = false,
  invalid = false,
  describedBy,
}: {
  id: string;
  name: string;
  value: RiderStatus | '';
  onChange: (value: RiderStatus) => void;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Rider status"
      aria-required={required || undefined}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className="flex flex-wrap gap-2"
    >
      {RIDER_STATUSES.map((status, i) => {
        const on = value === status;
        return (
          <label
            key={status}
            className="flex items-center gap-2 rounded border px-3 py-2 text-sm cursor-pointer"
            style={{
              borderColor: invalid ? 'var(--error)' : on ? 'var(--accent)' : 'var(--border)',
              borderWidth: invalid ? 2 : 1,
              backgroundColor: on ? 'var(--accent-bg)' : invalid ? 'var(--error-bg)' : 'var(--surface)',
              color: 'var(--foreground)',
            }}
          >
            <input
              id={i === 0 ? id : undefined}
              type="radio"
              name={name}
              value={status}
              checked={on}
              onChange={() => onChange(status)}
            />
            {RIDER_STATUS_LABELS[status]}
          </label>
        );
      })}
    </div>
  );
}
