'use client';

import { useState } from 'react';
import { AXIS_WORDS } from '@/lib/association-names';
import { sameOwner } from '@/lib/company-lists';
import type { ListAxis } from '@/lib/list-csv';
import { OPEN_LABEL } from '@/lib/show-breed-association';
import type { Owned } from '@/lib/whose';
import AddPanel from './AddPanel';
import { AddChip } from './parts';

const COLORS = { text: 'var(--foreground)', muted: 'var(--muted)' } as const;

/**
 * *Add your organization's divisions*, or events, on a show's Divisions, Events &
 * Classes step: the ones on its organization's Divisions & Events page that are for this
 * show and that it has not got. A show made on Step 1 starts with all of them, so this is
 * for one read off its bill, one older than the organization's lists, and one with some
 * taken off.
 */
export default function OrganizationNamesPicker({
  axis,
  names,
  left,
  whose,
  isAdding,
  onAdd,
}: {
  axis: ListAxis;
  /** The organization's that are for this show. */
  names: Owned[];
  /** The ones the show has not got. */
  left: Owned[];
  /** The associations the show runs under, by code: with none, every name is an open one. */
  whose: string[];
  isAdding: (name: Owned) => boolean;
  onAdd: (name: Owned) => void;
}) {
  const [open, setOpen] = useState(false);
  if (names.length === 0) return null;
  const { singular, plural } = AXIS_WORDS[axis];
  const groups = [...whose, null]
    .map((code) => ({ code, names: left.filter((n) => sameOwner(n.association_code, code)) }))
    .filter((group) => group.names.length > 0);
  return (
    <AddPanel title={`Add your organization’s ${plural}`} open={open} onToggle={() => setOpen(!open)}>
      <p className="text-xs" style={{ color: COLORS.muted }}>
        {left.length === 0
          ? `Every ${singular} your organization has for this show is on it.`
          : `From your organization’s Divisions & Events page. Press + to add ${axis === 'event' ? 'an' : 'a'} ${singular} to this show’s list below. Remove it there and it comes back here.`}
      </p>
      {groups.map(({ code, names: its }) => (
        <div
          key={code}
          role="group"
          aria-label={`${code ?? OPEN_LABEL} ${plural}`}
          className="flex flex-wrap items-center gap-1.5"
        >
          {whose.length > 0 && (
            <span className="text-xs" style={{ color: COLORS.muted }}>
              {code ?? OPEN_LABEL}:
            </span>
          )}
          {its.map((name) => (
            <AddChip key={name.name} name={name.name} adding={isAdding(name)} onAdd={() => onAdd(name)} />
          ))}
        </div>
      ))}
    </AddPanel>
  );
}
