'use client';

import type { AssociationOption, AssociationType } from '@/components/AssociationSelect';

const GROUPS: [AssociationType, string][] = [
  ['breed', 'Breed Associations'],
  ['club', 'Clubs'],
];

/**
 * As many breed associations and clubs as apply, a column for each. Asked about
 * an organization's shows on My Organizations (`ShowsQuestion`), and about one
 * show on its Step 1 (`ShowAssociationsQuestion`), which starts with the
 * organization's answers.
 */
export default function AssociationChecklist({
  options,
  picked,
  onChange,
}: {
  /** Every one that may be picked, in the order to list them. */
  options: AssociationOption[];
  /** The ones picked, by id. */
  picked: string[];
  /** The new answers, in the order of `options`. */
  onChange: (picked: string[]) => void;
}) {
  const toggle = (id: string) =>
    onChange(options.map((a) => a.id).filter((other) => picked.includes(other) !== (other === id)));
  return (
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
  );
}
