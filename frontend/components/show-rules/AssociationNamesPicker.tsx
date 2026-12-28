'use client';

import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import {
  AXIS_WORDS,
  divisionOffer,
  eventRow,
  hasName,
  nameSet,
  splitsStandBeside,
  type AssociationNames,
  type NameWithAges,
} from '@/lib/association-names';
import { ageText, divisionLabel } from '@/lib/division-label';
import type { SaveNote } from '@/lib/company-classes';
import type { ListAxis, ListCsvRow } from '@/lib/list-csv';
import { AddChip, SavedNote } from './parts';
import { useAddQueue } from './useAddQueue';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
} as const;

/** A division's ages, where its name does not say them already. */
const agesNote = (row: NameWithAges) =>
  divisionLabel(row.name, row.age_min, row.age_max) === row.name ? null : ageText(row.age_min, row.age_max);

/**
 * An association's own divisions, or events, to add to an organization's list
 * (the owner's request, 2026-12-27): *Add APHA divisions* opens the
 * association's list, and pressing a name's **+** adds it.
 *
 * **A name on the organization's list is not on this one** (the owner, the same
 * day): it goes as it is added, and is back once it is removed or renamed there.
 *
 * **A division is added whole or as its age splits**, each with a + of its own,
 * so the organizer says which are split, division by division (`divisionOffer`).
 * Its ages come with it, and are changed in the list's own boxes like any other's.
 *
 * Presses save through the queue a show's own chips use, and a refusal is said
 * here, beside the names. The association's list is read when the panel is first
 * opened.
 */
export default function AssociationNamesPicker({
  association,
  axis,
  names,
  note,
  onAdd,
}: {
  /** Its code, "APHA". */
  association: string;
  axis: ListAxis;
  /** The organization's list as it stands. */
  names: string[];
  /** What adding the last ones did besides: the classes it created. */
  note?: SaveNote | null;
  /** Adds the rows; throws an Error saying why not. */
  onAdd: (rows: ListCsvRow[]) => Promise<void>;
}) {
  const { singular, plural } = AXIS_WORDS[axis];
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<AssociationNames | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The names last added, said under the list. */
  const [added, setAdded] = useState<string[]>([]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function load() {
    setLoadError(null);
    const failed = `${association}’s ${plural} could not be loaded.`;
    try {
      const res = await fetch(`/api/class-catalogs/by-code/${encodeURIComponent(association)}/names`, {
        cache: 'no-store',
      });
      const json = await res.json().catch(() => null);
      if (!mounted.current) return;
      if (res.ok && json) setList(json as AssociationNames);
      else setLoadError(errorMessage(json, failed));
    } catch {
      if (mounted.current) setLoadError(failed);
    }
  }

  function toggle() {
    if (!open && !list) void load();
    setOpen(!open);
  }

  const { pending, enqueue } = useAddQueue<ListCsvRow>(async (rows) => {
    const rowNames = rows.map((r) => r.name);
    setError(null);
    try {
      await onAdd(rows);
      setAdded(rowNames);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : `Could not add ${rowNames.join(', ')}.`);
    }
  });

  const held = nameSet(names);
  const adding = nameSet(pending.map((r) => r.name));
  const justAdded = added.filter((name) => hasName(held, name));
  const offered = (list?.divisions ?? [])
    .map((choice) => ({ choice, ...divisionOffer(choice, held, adding) }))
    .filter(({ whole, splits }) => whole || splits.length > 0);
  const events = (list?.events ?? []).filter((e) => !hasName(held, e.name));
  const nothingListed = list !== null && (axis === 'division' ? list.divisions : list.events).length === 0;
  const nothingLeft = (axis === 'division' ? offered : events).length === 0;

  const chip = (row: ListCsvRow, note: string | null) => (
    <AddChip
      key={row.name}
      name={row.name}
      note={note}
      adding={hasName(adding, row.name)}
      // Whose name it is goes with it: the classes created for it are theirs.
      onAdd={() => enqueue({ ...row, association })}
    />
  );

  const panelId = `${axis}-association-panel`;
  return (
    <div className="rounded border" style={{ borderColor: COLORS.border, backgroundColor: COLORS.soft }}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left"
        style={{ color: COLORS.text }}
      >
        <span aria-hidden="true" className="inline-block w-3">
          {open ? '▾' : '▸'}
        </span>
        Add {association} {plural}
      </button>
      {open && (
        <div id={panelId} className="px-3 pb-3 space-y-3">
          {loadError ? (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {loadError}{' '}
              <button type="button" onClick={() => void load()} className="underline">
                Try again
              </button>
            </p>
          ) : !list ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              Loading {association}&rsquo;s {plural}…
            </p>
          ) : nothingListed ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              GaitDesk has no {association} class list yet, so there are no {plural} to offer.
            </p>
          ) : nothingLeft ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              Every {association} {singular} is on your list.
            </p>
          ) : (
            <>
              <p className="text-xs" style={{ color: COLORS.muted }}>
                From {association}&rsquo;s {list.source_year ? `${list.source_year} ` : ''}class list. Press + to add{' '}
                {axis === 'event' ? 'an' : 'a'} {singular} to your list below, which every new show starts with. Remove
                it there and it comes back here.
                {axis === 'division' &&
                  ` Where ${association} splits a division by age, add it whole or add its splits. The ages shown are required of riders, and can be changed below.`}
              </p>
              {axis === 'division' ? (
                <ul data-rows>
                  {offered.map(({ choice, whole, splits }) => {
                    const beside = splitsStandBeside(choice);
                    const unsplit = choice.splits.length > 0 && !beside ? 'no age split' : null;
                    return (
                      <li
                        key={choice.name}
                        className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t py-1.5"
                        style={{ borderColor: COLORS.border }}
                      >
                        {whole && chip(choice, [agesNote(choice), unsplit].filter(Boolean).join(', ') || null)}
                        {whole && splits.length > 0 && (
                          <span className="text-xs" style={{ color: COLORS.muted }}>
                            {beside ? 'age split:' : 'or split by age:'}
                          </span>
                        )}
                        {splits.map((s) => chip(s, agesNote(s)))}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="flex flex-wrap gap-1.5">{events.map((e) => chip(eventRow(e), e.note))}</div>
              )}
            </>
          )}
          {error && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {error}
            </p>
          )}
          {justAdded.length > 0 && !error && (
            <SavedNote said={`Added ${justAdded.join(', ')} to your list.`} note={note} />
          )}
        </div>
      )}
    </div>
  );
}
