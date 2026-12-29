'use client';

import Link from 'next/link';
import type { AssociationOption, AssociationType } from '@/components/AssociationSelect';
import { SHOWS_QUESTION } from '@/lib/company-associations';

const GROUPS: [AssociationType, string][] = [
  ['breed', 'Breed Associations'],
  ['club', 'Clubs'],
];

/**
 * *What type of Breed/Club shows does your organization put on?* (migration 251,
 * the owner's request, 2026-12-28), on the Details tab: as many breed
 * associations and clubs as apply, from the ones GaitDesk knows.
 *
 * The answers decide whose divisions, events and classes the organization's
 * Divisions & Events page offers (`lib/company-associations.ts`). They add
 * nothing to its lists, and taking one back removes nothing from them.
 */
export default function ShowsQuestion({
  companyId,
  options,
  picked,
  onChange,
}: {
  companyId: string;
  /** Every one it may pick, in the order to list them. */
  options: AssociationOption[];
  /** The ones picked, by id. */
  picked: string[];
  /** The new answers, in the order of `options`. */
  onChange: (picked: string[]) => void;
}) {
  const toggle = (id: string) =>
    onChange(options.map((a) => a.id).filter((other) => picked.includes(other) !== (other === id)));
  return (
    <fieldset className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
      <legend className="text-sm font-semibold mb-1 pt-4" style={{ color: 'var(--foreground)' }}>
        {SHOWS_QUESTION}
      </legend>
      <p className="text-xs" style={{ color: 'var(--muted)' }}>
        Check all that apply. Your{' '}
        <Link
          href={`/admin/divisions-events?company=${companyId}`}
          className="underline"
          style={{ color: 'var(--accent)' }}
        >
          Divisions &amp; Events
        </Link>{' '}
        page offers the divisions, events and classes GaitDesk has for the ones you check, and no others. Unchecking one
        takes nothing off your lists.
      </p>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
        {GROUPS.map(([type, heading]) => {
          const rows = options.filter((a) => a.association_type === type);
          if (rows.length === 0) return null;
          return (
            <div key={type} role="group" aria-label={heading} className="space-y-1.5">
              <p className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
                {heading}
              </p>
              {rows.map((a) => (
                <label key={a.id} className="flex items-start gap-2 text-sm" style={{ color: 'var(--text-deep)' }}>
                  <input
                    type="checkbox"
                    checked={picked.includes(a.id)}
                    onChange={() => toggle(a.id)}
                    className="mt-1 shrink-0"
                  />
                  <span>
                    <span className="font-medium">{a.code}</span> — {a.name}
                  </span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
