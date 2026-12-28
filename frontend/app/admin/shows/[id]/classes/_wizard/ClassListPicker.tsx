'use client';

import { useEffect, useMemo, useState } from 'react';
import { errorMessage } from '@/lib/api-error';
import {
  type ClassCatalog,
  catalogDivisions,
  catalogIntro,
  catalogLabel,
  filterCatalog,
  nameKey,
  namesOnDay,
} from '@/lib/class-catalogs';

/** Adding classes from the lists of the bodies a show runs under
 *  (2026-12-23, the owner's request): its breed association's, and any
 *  sanctioning club's that keeps one. A show offered no list sees nothing here
 *  and builds its classes as before, on the grid or by name.
 *
 *  One line until opened, as a secondary ask is ("+ Add classes from APHA's
 *  class list"), open from the start while the show has no classes and its
 *  organization no standard ones to start from (`StandardClassesPanel`). The office
 *  picks a day, narrows by division or a search, ticks classes and adds them in
 *  one press, from a footer that stays in view under a long list. A class whose
 *  name the show already runs that day cannot be ticked, the backend's rule for
 *  one class of a name a day. */
export default function ClassListPicker({
  showId,
  dates,
  defaultDate,
  startOpen,
  classes,
  onAdded,
}: {
  showId: string;
  dates: string[];
  defaultDate: string;
  startOpen: boolean;
  classes: { class_name: string; class_date: string }[];
  /** Classes were created: reload the schedule and the show's divisions and
   *  events, which the add may have grown. */
  onAdded: () => Promise<void>;
}) {
  const [lists, setLists] = useState<ClassCatalog[] | null>(null);
  const [open, setOpen] = useState(startOpen);
  const [listId, setListId] = useState('');
  const [day, setDay] = useState(defaultDate);
  const [division, setDivision] = useState('');
  const [query, setQuery] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/shows/${showId}/classes/catalog`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : []))
      .then((json: ClassCatalog[]) => {
        const got = Array.isArray(json) ? json : [];
        // No list, like a list not yet loaded, draws nothing: a show whose
        // bodies keep none (an Open show, a WSCA one) has nothing to set.
        if (!live || got.length === 0) return;
        setLists(got);
        setListId(got[0].association_id);
      })
      // A failed load leaves the panel off; the rest of the step works.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [showId]);

  const list = lists?.find((l) => l.association_id === listId) ?? lists?.[0] ?? null;
  const divisions = useMemo(() => (list ? catalogDivisions(list) : []), [list]);
  const shown = useMemo(
    () => (list ? filterCatalog(list.classes, { division, query }) : []),
    [list, division, query],
  );
  const taken = useMemo(() => namesOnDay(classes, day), [classes, day]);

  if (!lists || lists.length === 0 || !list) return null;

  const pickable = shown.filter((row) => !taken.has(nameKey(row.class_name)));
  const allShownTicked = pickable.length > 0 && pickable.every((row) => ticked.has(row.id));
  const dayLabel = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });

  function toggle(id: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleShown() {
    setTicked((prev) => {
      const next = new Set(prev);
      for (const row of pickable) {
        if (allShownTicked) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  }

  function switchList(id: string) {
    // A search typed against one list's wording rarely fits another's
    // (PtHA's "OP - Western Pleasure, Horse", NRHA's "Open Reining").
    setListId(id);
    setDivision('');
    setQuery('');
    setTicked(new Set());
  }

  async function add() {
    if (ticked.size === 0) return;
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(`/api/shows/${showId}/classes/from-catalog`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // In the list's order, which is the order they are added in.
        body: JSON.stringify({
          class_date: day,
          catalog_ids: list!.classes.filter((row) => ticked.has(row.id)).map((row) => row.id),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(errorMessage(json, 'The classes could not be added.'));
        return;
      }
      const n = Array.isArray(json) ? json.length : ticked.size;
      setTicked(new Set());
      await onAdded();
      setNote(`Added ${n} class${n === 1 ? '' : 'es'} on ${dayLabel(day)}, at the end of the day.`);
    } catch {
      setError('The classes could not be added. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm font-medium underline"
        style={{ color: 'var(--accent)' }}
      >
        + {catalogLabel(lists)}
      </button>
    );
  }

  return (
    <section
      className="rounded border"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      aria-label={catalogLabel(lists)}
    >
      <div className="p-3 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
              {catalogLabel(lists)}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              {catalogIntro(list)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-xs underline shrink-0"
            style={{ color: 'var(--muted)' }}
          >
            Close
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-3 text-sm">
          {lists.length > 1 && (
            <label className="flex flex-col gap-0.5">
              <span className="text-xs" style={{ color: 'var(--muted)' }}>List</span>
              <select
                value={list.association_id}
                onChange={(e) => switchList(e.target.value)}
                className="rounded border px-2 py-1"
                style={{ borderColor: 'var(--border)' }}
              >
                {lists.map((l) => (
                  <option key={l.association_id} value={l.association_id}>
                    {l.association_code} ({l.classes.length} classes)
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-0.5">
            <span className="text-xs" style={{ color: 'var(--muted)' }}>Day</span>
            <select
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="rounded border px-2 py-1"
              style={{ borderColor: 'var(--border)' }}
            >
              {dates.map((d) => (
                <option key={d} value={d}>{dayLabel(d)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-xs" style={{ color: 'var(--muted)' }}>Division</span>
            <select
              value={division}
              onChange={(e) => setDivision(e.target.value)}
              className="rounded border px-2 py-1"
              style={{ borderColor: 'var(--border)' }}
            >
              <option value="">All divisions</option>
              {divisions.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5 grow min-w-[12rem]">
            <span className="text-xs" style={{ color: 'var(--muted)' }}>Search</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={list.gives_codes ? 'Name or code, e.g. western pleasure' : 'Name, e.g. western pleasure'}
              className="rounded border px-2 py-1"
              style={{ borderColor: 'var(--border)' }}
            />
          </label>
        </div>
      </div>

      <div className="max-h-96 overflow-y-auto border-t" style={{ borderColor: 'var(--border)' }}>
        {shown.length === 0 ? (
          <p className="p-3 text-sm" style={{ color: 'var(--muted)' }}>
            No class on {list.association_code}&rsquo;s list matches.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0" style={{ backgroundColor: 'var(--surface)' }}>
              <tr className="text-left text-xs" style={{ color: 'var(--muted)' }}>
                <th className="py-1 pl-3 pr-2 w-8">
                  <input
                    type="checkbox"
                    checked={allShownTicked}
                    disabled={pickable.length === 0}
                    onChange={toggleShown}
                    aria-label={allShownTicked ? 'Untick every class shown' : 'Tick every class shown'}
                    title={pickable.length === 0 ? 'Every class shown is already on the schedule that day' : undefined}
                  />
                </th>
                {list.classes.some((row) => row.code) && <th className="py-1 pr-2">Code</th>}
                <th className="py-1 pr-2">Class</th>
                <th className="py-1 pr-3">Division</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const onSchedule = taken.has(nameKey(row.class_name));
                return (
                  <tr
                    key={row.id}
                    className="border-t"
                    style={{ borderColor: 'var(--bg-subtle)', opacity: onSchedule ? 0.55 : 1 }}
                    title={row.notes ?? undefined}
                  >
                    <td className="py-1 pl-3 pr-2 align-top">
                      <input
                        type="checkbox"
                        checked={ticked.has(row.id)}
                        disabled={onSchedule}
                        onChange={() => toggle(row.id)}
                        aria-label={`Add ${row.class_name}`}
                        title={onSchedule ? `Already on the schedule on ${dayLabel(day)}` : undefined}
                      />
                    </td>
                    {list.classes.some((r) => r.code) && (
                      <td className="py-1 pr-2 align-top font-mono text-xs" style={{ color: 'var(--muted)' }}>
                        {row.code ?? '—'}
                      </td>
                    )}
                    <td className="py-1 pr-2 align-top" style={{ color: 'var(--foreground)' }}>
                      {row.class_name}
                      {onSchedule && (
                        <span className="ml-2 text-xs" style={{ color: 'var(--muted)' }}>
                          On the schedule that day
                        </span>
                      )}
                    </td>
                    <td className="py-1 pr-3 align-top text-xs" style={{ color: 'var(--muted)' }}>
                      {row.division}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div
        className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t px-3 py-2 text-sm"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      >
        <button
          type="button"
          onClick={add}
          disabled={saving || ticked.size === 0}
          title={ticked.size === 0 ? 'Tick the classes to add first' : undefined}
          className="rounded px-3 py-1.5 font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
        >
          {saving
            ? 'Adding…'
            : ticked.size === 0
              ? `Add classes on ${dayLabel(day)}`
              : `Add ${ticked.size} class${ticked.size === 1 ? '' : 'es'} on ${dayLabel(day)}`}
        </button>
        {ticked.size > 0 && !saving && (
          <button type="button" onClick={() => setTicked(new Set())} className="text-xs underline" style={{ color: 'var(--muted)' }}>
            Clear {ticked.size} ticked
          </button>
        )}
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {shown.length} of {list.classes.length} shown
        </span>
        {error && (
          <span role="alert" className="text-sm" style={{ color: 'var(--error-strong)' }}>
            {error}
          </span>
        )}
        {note && !error && (
          <span role="status" className="text-sm" style={{ color: 'var(--success)' }}>
            {note}
          </span>
        )}
      </div>
    </section>
  );
}
