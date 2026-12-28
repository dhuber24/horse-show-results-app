'use client';

import { useState } from 'react';
import { AddChip, SavedNote } from '@/components/show-rules/parts';
import { useAddQueue } from '@/components/show-rules/useAddQueue';
import { builtName, type OwnClass } from '@/lib/company-classes';

type Named = { id: string; name: string };

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
} as const;

/** More than this, and the panel starts folded: its title says what it is. */
const FOLD_OVER = 6;

const keyOf = (own: OwnClass) => `${own.division_id} ${own.discipline_id}`;

/**
 * The divisions and events on the organization's lists that an association has no
 * class for (2026-12-27): APHA has no Walk-Trot Western Riding. The owner added
 * the two, looked on this tab for the class, and found nothing said about it.
 *
 * A **+** adds one of the organization's own, named after the two, and it leaves
 * this list. Several pressed one after another save together.
 */
export default function NoClassPanel({
  association,
  divisions,
  events,
  lacks,
  onAdd,
}: {
  /** Its code, "APHA". */
  association: string;
  /** The organization's own lists, in the order to show them. */
  divisions: Named[];
  events: Named[];
  /** Whether the association has no class for the two. */
  lacks: (division: Named, event: Named) => boolean;
  /** Adds the classes; throws an Error saying why not. */
  onAdd: (classes: OwnClass[]) => Promise<void>;
}) {
  /** Null until it is pressed: open while there are few. */
  const [pressed, setPressed] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const { pending, enqueue } = useAddQueue<OwnClass>(async (classes) => {
    setError(null);
    setAdded([]);
    try {
      await onAdd(classes);
      setAdded(classes.map((c) => c.name));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not add the class.');
    }
  });
  const adding = new Set(pending.map(keyOf));

  const rows = divisions
    .map((division) => ({ division, missing: events.filter((event) => lacks(division, event)) }))
    .filter((row) => row.missing.length > 0);
  const total = rows.reduce((n, row) => n + row.missing.length, 0);
  const said = added.length > 0 && !error && <SavedNote said={`Added ${added.join(', ')} to your list.`} />;
  if (total === 0) return said || null;

  const open = pressed ?? total <= FOLD_OVER;
  const panelId = 'no-class-panel';
  return (
    <div className="rounded border" style={{ borderColor: COLORS.border, backgroundColor: COLORS.soft }}>
      <button
        type="button"
        onClick={() => setPressed(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left"
        style={{ color: COLORS.text }}
      >
        <span aria-hidden="true" className="inline-block w-3">
          {open ? '▾' : '▸'}
        </span>
        Divisions and events {association} has no class for ({total})
      </button>
      {open && (
        <div id={panelId} className="px-3 pb-3 space-y-3">
          <p className="text-xs" style={{ color: COLORS.muted }}>
            {association}&rsquo;s class list has none for these, so none was created. To run one anyway, press + for a
            class of your own. It has no {association} code.
          </p>
          <ul>
            {rows.map(({ division, missing }) => (
              <li
                key={division.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t py-1.5"
                style={{ borderColor: COLORS.border }}
              >
                <span className="text-xs font-medium basis-full sm:basis-40" style={{ color: COLORS.text }}>
                  {division.name}
                </span>
                {missing.map((event) => {
                  const own: OwnClass = {
                    name: builtName(event.name, division.name),
                    division_id: division.id,
                    discipline_id: event.id,
                  };
                  return (
                    <AddChip
                      key={event.id}
                      name={event.name}
                      label={own.name}
                      adding={adding.has(keyOf(own))}
                      onAdd={() => enqueue(own)}
                    />
                  );
                })}
              </li>
            ))}
          </ul>
          {error && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {error}
            </p>
          )}
          {said}
        </div>
      )}
    </div>
  );
}
