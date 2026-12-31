'use client';

import { formatClassDate } from '@/lib/results-filter';

/**
 * The show's days that classes are being added to, any number of them: one class can run
 * on Thursday and again on Saturday (the owner, 2026-12-30). Nothing at a show of one
 * day, which has nothing to choose.
 */
export default function DayBoxes({
  dates,
  days,
  onChange,
}: {
  /** The show's days, in order. */
  dates: string[];
  /** The ones ticked. */
  days: string[];
  onChange: (days: string[]) => void;
}) {
  if (dates.length < 2) return null;
  return (
    <fieldset>
      <legend className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
        Add classes to
      </legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        {dates.map((date) => (
          <label key={date} className="flex items-center gap-1.5" style={{ color: 'var(--foreground)' }}>
            <input
              type="checkbox"
              checked={days.includes(date)}
              // Kept in the show's order, which is the order they are said and added in.
              onChange={(e) => onChange(dates.filter((d) => (d === date ? e.target.checked : days.includes(d))))}
            />
            {formatClassDate(date)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
