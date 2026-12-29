'use client';

import { CLASS_ELIGIBILITY_CHECK } from '@/lib/class-eligibility';
import { STATUS_PILL } from './CheckRow';
import { rowFrame, ToDo } from './NeedsAction';
import type { ClassEligibility } from './types';

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const classWord = (n: number) => (n === 1 ? 'class' : 'classes');

/**
 * Whether an exhibitor and one horse of theirs are eligible for the classes
 * they entered (migration 252), at a show that asks its office to check.
 *
 * The office decides. GaitDesk works nothing out, so the row lists the classes
 * and says whose eligibility to look at, and one press covers them all. A class
 * entered since brings the row back with that class marked. A scratched one
 * does not (`backend/class_eligibility.py`).
 */
export default function ClassEligibilityRow({
  check,
  exhibitorName,
  horseName,
  busy,
  onVerify,
  onUndo,
}: {
  check: ClassEligibility;
  exhibitorName: string;
  horseName: string;
  busy: boolean;
  onVerify: () => void;
  onUndo: () => void;
}) {
  const pill = STATUS_PILL[check.status];
  const frame = rowFrame(check.status !== 'verified');
  const count = check.classes.length;
  const added = check.classes.filter((c) => c.added).length;
  const toCheck = added > 0 ? `the added ${classWord(added)}` : `${count === 1 ? 'this' : 'these'} ${classWord(count)}`;

  return (
    // On a phone the status and button go under the classes, not beside them.
    <div
      className={`flex flex-wrap items-start justify-between gap-x-3 gap-y-2 ${frame.className}`}
      style={frame.style}
    >
      <div className="min-w-0 flex-1 basis-60">
        <div className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
          {CLASS_ELIGIBILITY_CHECK}
        </div>
        <ul className="mt-0.5 text-xs" aria-label="Classes entered" style={{ color: 'var(--text-deep)' }}>
          {check.classes.map((c) => (
            <li key={c.class_id}>
              {c.class_number} {c.class_name}
              {c.added && (
                <span className="font-medium" style={{ color: 'var(--warning)' }}>
                  {' '}
                  (added)
                </span>
              )}
            </li>
          ))}
        </ul>

        {check.status === 'stale' && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--warning)' }}>
            {check.verified_by_name ?? 'Staff'} checked this before the added {classWord(added)}{' '}
            {added === 1 ? 'was' : 'were'} entered.
          </p>
        )}
        {check.status === 'verified' ? (
          <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }} suppressHydrationWarning>
            {check.verified_by_name ?? 'Staff'}
            {check.verified_at ? ` · ${formatWhen(check.verified_at)}` : ''}
            {check.note ? ` · ${check.note}` : ''}
          </p>
        ) : (
          <ToDo>
            Check that {exhibitorName} and {horseName} are both eligible for {toCheck}, then press I checked it.
          </ToDo>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span
          className="text-xs font-medium px-2 py-1 rounded-full whitespace-nowrap"
          style={{ backgroundColor: pill.bg, color: pill.text }}
        >
          {pill.label}
        </span>
        {check.status === 'verified' ? (
          <button
            type="button"
            onClick={onUndo}
            disabled={busy}
            title="Remove this sign-off"
            className="text-xs hover:underline disabled:opacity-50"
            style={{ color: 'var(--muted)' }}
          >
            Undo
          </button>
        ) : (
          <button
            type="button"
            onClick={onVerify}
            disabled={busy}
            title="Records that you checked them both for the classes listed"
            className="text-xs font-medium px-2.5 py-1 rounded text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            I checked it
          </button>
        )}
      </div>
    </div>
  );
}
