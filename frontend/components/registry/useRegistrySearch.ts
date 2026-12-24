'use client';

import { useEffect, useState } from 'react';

const PAGE_SIZE = 50;
/** The most an endpoint gives at once: `limit` in the routers. */
const MOST = 1000;

interface Options<Row, Filters> {
  /** A route handler that answers `{ total, [rowsKey]: Row[] }`: the top of the
   *  whole list when no filter is set. */
  url: string;
  rowsKey: string;
  /** Every filter, empty, named as the endpoint takes it. `q` is the box. */
  noFilters: Filters;
  /** A record with a form open stays on screen while the search changes. */
  stays?: (row: Row) => boolean;
}

/**
 * A registry page's records: the first 50 on file, narrowed as something is typed
 * or a filter is chosen, and more on request. Never the whole list, so the page
 * opens as fast on a long one as on a short one.
 */
export function useRegistrySearch<Row extends { id: string }, Filters extends { q: string }>({
  url,
  rowsKey,
  noFilters,
  stays = () => false,
}: Options<Row, Filters>) {
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [limit, setLimit] = useState(PAGE_SIZE);
  /** Null until a search has answered. */
  const [found, setFound] = useState<{ total: number; rows: Row[] } | null>(null);
  /** Records on screen whether or not the search finds them: one just added,
   *  and one whose form is open. */
  const [held, setHeld] = useState<Row[]>([]);
  const [searching, setSearching] = useState(true);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);

  const isFiltered = (Object.values(filters) as string[]).some((value) => value.trim());

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(limit) });
    for (const [key, value] of Object.entries(filters) as [string, string][]) {
      if (value.trim()) params.set(key, value.trim());
    }
    const controller = new AbortController();
    // Debounced: this runs on every keystroke in the search box. With nothing
    // asked for, on opening or once cleared, there is no more typing to wait for.
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${url}?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error();
        const answer = await res.json();
        if (controller.signal.aborted) return;
        // An older API answers in another shape: a failed search, not a broken page.
        if (!Array.isArray(answer?.[rowsKey])) throw new Error();
        setFound({ total: answer.total, rows: answer[rowsKey] });
        setFailed(false);
      } catch {
        if (controller.signal.aborted) return;
        // Never the last search's records under this one's filters.
        setFound(null);
        setFailed(true);
      }
      setSearching(false);
    }, isFiltered ? 250 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, rowsKey, filters, limit, isFiltered, asked]);

  const matches = found?.rows ?? [];

  return {
    filters,
    isFiltered,
    searching,
    failed,
    total: found?.total ?? null,
    shown: matches.length,
    /** As many as can be shown are. */
    atMost: limit >= MOST,
    rows: [...held.filter((h) => !matches.some((row) => row.id === h.id)), ...matches],

    change(next: Filters) {
      // A copy, so that the filters already set are still asked for again.
      setFilters({ ...next });
      setLimit(PAGE_SIZE);
      setSearching(true);
      setFailed(false);
      setHeld((prev) => prev.filter(stays));
    },
    more() {
      setSearching(true);
      setLimit((prev) => prev + PAGE_SIZE);
    },
    /** The same search again, once it has failed. */
    retry() {
      setSearching(true);
      setAsked((n) => n + 1);
    },
    /** The same search again, for a change that reaches more than one record. */
    again() {
      setHeld([]);
      setSearching(true);
      setAsked((n) => n + 1);
    },
    hold(row: Row) {
      setHeld((prev) => (prev.some((h) => h.id === row.id) ? prev : [...prev, row]));
    },
    replace(updated: Row) {
      const swap = (rows: Row[]) => rows.map((row) => (row.id === updated.id ? updated : row));
      setHeld(swap);
      setFound((prev) => prev && { ...prev, rows: swap(prev.rows) });
    },
    remove(id: string) {
      const drop = (rows: Row[]) => rows.filter((row) => row.id !== id);
      setHeld(drop);
      setFound((prev) => {
        if (!prev) return prev;
        const rows = drop(prev.rows);
        return { total: prev.total - (prev.rows.length - rows.length), rows };
      });
    },
  };
}

export type RegistrySearch<Row extends { id: string }, Filters extends { q: string }> = ReturnType<
  typeof useRegistrySearch<Row, Filters>
>;
