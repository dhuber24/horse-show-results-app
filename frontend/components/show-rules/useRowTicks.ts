'use client';

import { useState } from 'react';

/**
 * The rows ticked in a list on screen, to act on together.
 *
 * **Only the rows on screen count.** One ticked and then narrowed away is not in
 * `picked`, nor is one since removed, and ticking all of them reaches only those
 * shown.
 */
export function useRowTicks<T extends { id: string }>(shown: T[]) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const picked = shown.filter((row) => ticked.has(row.id));
  const all = shown.length > 0 && picked.length === shown.length;

  function toggle(id: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** Ticks every one of these rows, or once they all are, unticks them. */
  function toggleRows(rows: T[]) {
    const every = rows.every(({ id }) => ticked.has(id));
    const next = new Set(ticked);
    for (const { id } of rows) {
      if (every) next.delete(id);
      else next.add(id);
    }
    setTicked(next);
  }

  return {
    picked,
    all,
    has: (id: string) => ticked.has(id),
    toggle,
    toggleRows,
    toggleAll: () => toggleRows(shown),
    clear: () => setTicked(new Set()),
  };
}
