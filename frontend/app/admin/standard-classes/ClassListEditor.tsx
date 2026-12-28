'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api-error';

export type ListedClass = {
  id: string;
  /** Null on a list whose classes have no codes. */
  code: string | null;
  name: string;
  division: string;
  notes: string | null;
  by_hand: boolean;
  edited_by_name: string | null;
  /** What the loaded file said, where a correction changed it. */
  was: { code: string | null; name: string; division: string } | null;
};

type Uses = {
  shows: { show_id: string; show_name: string; start_date: string | null; class_count: number }[];
  organization_count: number;
};

type Saved = {
  row: ListedClass;
  show_classes_updated: number;
  organization_classes_updated: number;
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
  link: 'var(--accent)',
} as const;

const PAGE = 50;
const FIELD = 'mt-1 block w-full rounded border px-2 py-1.5 text-sm';

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The rows a search and a division leave. */
export function filterListed(rows: ListedClass[], query: string, division: string): ListedClass[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (division && r.division !== division) return false;
    const text = `${r.code ?? ''} ${r.name}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** What the file said, for a corrected class: only the parts that differ. */
export function fileSaid(row: ListedClass): string | null {
  if (!row.was) return null;
  const parts: string[] = [];
  if (row.was.code !== row.code) parts.push(`code ${row.was.code ?? 'none'}`);
  if (row.was.name !== row.name) parts.push(`“${row.was.name}”`);
  if (row.was.division !== row.division) parts.push(`under ${row.was.division}`);
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * An association's class list, to correct by hand (migration 249, the owner's
 * request, 2026-12-27: a misread code could not be fixed). Find a class,
 * change its code, name or division, add one the reader missed, or take one
 * off.
 *
 * A changed code also goes to the shows' classes that carry it, when the box is
 * left ticked. Organizations' standard classes always follow.
 */
export default function ClassListEditor({
  associationId,
  association,
  onChanged,
}: {
  associationId: string;
  /** Its code, "APHA". */
  association: string;
  /** The list changed, so counts elsewhere on the page are out of date. */
  onChanged?: () => void;
}) {
  const [rows, setRows] = useState<ListedClass[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [division, setDivision] = useState('');
  const [limit, setLimit] = useState(PAGE);
  /** The class open to edit, or 'new'. */
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const base = `/api/admin/standard-classes/${associationId}/classes`;

  const load = useCallback(async () => {
    setLoadError(null);
    const failed = `${association}’s classes could not be loaded.`;
    try {
      const res = await fetch(base, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && Array.isArray(json)) setRows(json);
      else setLoadError(errorMessage(json, failed));
    } catch {
      setLoadError(failed);
    }
  }, [association, base]);

  useEffect(() => {
    void load();
  }, [load]);

  function start(id: string | null) {
    setOpen(id);
    setRemoving(null);
    setError(null);
    setDone(null);
  }

  /** Sends one change and reloads the list. Says why when it is refused. */
  async function send(url: string, method: string, body?: unknown): Promise<{ json: unknown } | null> {
    setBusy(true);
    setError(null);
    setDone(null);
    const failed = 'The class could not be saved. Try again.';
    try {
      const res = await fetch(url, {
        method,
        ...(body !== undefined && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(errorMessage(json, failed));
        return null;
      }
      await load();
      onChanged?.();
      return { json };
    } catch {
      setError(failed);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(row: ListedClass | null, values: Values) {
    const answer = row ? await send(`${base}/${row.id}`, 'PUT', values) : await send(base, 'POST', values);
    if (!answer) return;
    const saved = answer.json as Saved;
    const label = [saved.row.code, saved.row.name].filter(Boolean).join(' ');
    const also = [
      saved.show_classes_updated > 0 && count(saved.show_classes_updated, 'show class', 'show classes'),
      saved.organization_classes_updated > 0 &&
        count(saved.organization_classes_updated, 'standard class', 'standard classes'),
    ].filter(Boolean);
    setOpen(null);
    setDone(`${row ? 'Saved' : 'Added'} ${label}.${also.length ? ` Also corrected ${also.join(' and ')}.` : ''}`);
  }

  async function remove(row: ListedClass) {
    if (!(await send(`${base}/${row.id}`, 'DELETE'))) return;
    setRemoving(null);
    setDone(`Took ${[row.code, row.name].filter(Boolean).join(' ')} off the list.`);
  }

  const divisions = Array.from(new Set((rows ?? []).map((r) => r.division)));
  const coded = (rows ?? []).some((r) => r.code) || (rows ?? []).length === 0;
  const found = filterListed(rows ?? [], query, division);
  const shown = found.slice(0, limit);

  return (
    <section
      className="rounded border p-4 space-y-3"
      style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
      aria-labelledby="class-list-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="class-list-heading" className="text-lg font-semibold" style={{ color: COLORS.text }}>
            {association} classes
          </h2>
          <p className="text-sm mt-1" style={{ color: COLORS.muted }}>
            Correct anything that was read wrong. Loading the same file again keeps your corrections.
          </p>
        </div>
        {rows && open !== 'new' && (
          <button
            type="button"
            onClick={() => start('new')}
            disabled={busy}
            className="rounded border px-3 py-1.5 text-sm disabled:opacity-50"
            style={{ borderColor: COLORS.border, color: COLORS.text }}
          >
            + Add a class
          </button>
        )}
      </div>

      {loadError && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {loadError}{' '}
          <button type="button" onClick={() => void load()} className="underline">
            Try again
          </button>
        </p>
      )}
      {!rows && !loadError && (
        <p className="text-sm" style={{ color: COLORS.muted }}>
          Loading {association}&rsquo;s classes…
        </p>
      )}
      {done && (
        <p className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
          {done}
        </p>
      )}
      {error && !open && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}

      {rows && open === 'new' && (
        <ClassForm
          association={association}
          row={null}
          coded={coded}
          divisions={divisions}
          usesUrl={null}
          busy={busy}
          error={error}
          onSave={(values) => void save(null, values)}
          onCancel={() => start(null)}
        />
      )}

      {rows && rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
            <label className="grow min-w-[12rem]">
              <span className="font-medium">Search</span>
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE);
                }}
                placeholder={coded ? 'Code or name' : 'Name'}
                className={FIELD}
                style={{ borderColor: COLORS.border }}
              />
            </label>
            <label>
              <span className="font-medium">Show division</span>
              <select
                value={division}
                onChange={(e) => {
                  setDivision(e.target.value);
                  setLimit(PAGE);
                }}
                className={FIELD}
                style={{ borderColor: COLORS.border }}
              >
                <option value="">All divisions</option>
                {divisions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {found.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              No class matches.
            </p>
          ) : (
            <ul className="text-sm">
              {shown.map((row) => {
                const said = fileSaid(row);
                const label = [row.code, row.name].filter(Boolean).join(' ');
                return (
                  <li key={row.id} className="border-t py-2" style={{ borderColor: COLORS.border }}>
                    {open === row.id ? (
                      <ClassForm
                        association={association}
                        row={row}
                        coded={coded}
                        divisions={divisions}
                        usesUrl={row.code ? `${base}/${row.id}/uses` : null}
                        busy={busy}
                        error={error}
                        onSave={(values) => void save(row, values)}
                        onCancel={() => start(null)}
                      />
                    ) : (
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        {coded && (
                          <span className="font-mono w-20 shrink-0" style={{ color: COLORS.text }}>
                            {row.code ?? '—'}
                          </span>
                        )}
                        <span className="grow basis-48" style={{ color: COLORS.text }}>
                          {row.name}
                          <span className="block text-xs" style={{ color: COLORS.muted }}>
                            {row.division}
                            {row.by_hand &&
                              ` · ${said ? 'Corrected' : 'Entered'} by ${row.edited_by_name ?? 'hand'}`}
                            {said && `; the file said ${said}`}
                          </span>
                        </span>
                        {removing === row.id ? (
                          <span className="inline-flex flex-wrap items-center gap-2 text-xs">
                            <span style={{ color: COLORS.text }}>
                              Take it off the list? Shows that have it keep it.
                            </span>
                            <button
                              type="button"
                              onClick={() => void remove(row)}
                              disabled={busy}
                              className="underline disabled:opacity-50"
                              style={{ color: 'var(--error)' }}
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoving(null)}
                              disabled={busy}
                              className="underline disabled:opacity-50"
                              style={{ color: COLORS.muted }}
                            >
                              Keep
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex gap-3 text-xs">
                            <button
                              type="button"
                              onClick={() => start(row.id)}
                              disabled={busy}
                              aria-label={`Edit ${label}`}
                              className="underline disabled:opacity-50"
                              style={{ color: COLORS.link }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                start(null);
                                setRemoving(row.id);
                              }}
                              disabled={busy}
                              aria-label={`Remove ${label}`}
                              className="underline disabled:opacity-50"
                              style={{ color: COLORS.muted }}
                            >
                              Remove
                            </button>
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs" style={{ color: COLORS.muted }}>
            {found.length > shown.length
              ? `Showing ${shown.length} of ${count(found.length, 'class', 'classes')}. `
              : `${count(found.length, 'class', 'classes')}. `}
            {found.length > shown.length && (
              <button
                type="button"
                onClick={() => setLimit(limit + PAGE * 2)}
                className="underline"
                style={{ color: COLORS.link }}
              >
                Show more
              </button>
            )}
          </p>
        </>
      )}
      {rows && rows.length === 0 && (
        <p className="text-sm" style={{ color: COLORS.muted }}>
          GaitDesk has no {association} class list yet. Load its file below, or add classes one at a time.
        </p>
      )}
    </section>
  );
}

type Values = { code: string | null; name: string; division: string; update_shows?: boolean };

function ClassForm({
  association,
  row,
  coded,
  divisions,
  usesUrl,
  busy,
  error,
  onSave,
  onCancel,
}: {
  association: string;
  row: ListedClass | null;
  coded: boolean;
  divisions: string[];
  usesUrl: string | null;
  busy: boolean;
  error: string | null;
  onSave: (values: Values) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState(row?.code ?? '');
  const [name, setName] = useState(row?.name ?? '');
  const [division, setDivision] = useState(row?.division ?? '');
  const [uses, setUses] = useState<Uses | null>(null);
  const [usesFailed, setUsesFailed] = useState(false);
  const [updateShows, setUpdateShows] = useState(true);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
  }, []);

  useEffect(() => {
    if (!usesUrl) return;
    let current = true;
    fetch(usesUrl, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const json = (await res.json()) as Uses;
        if (current) setUses(json);
      })
      .catch(() => {
        if (current) setUsesFailed(true);
      });
    return () => {
      current = false;
    };
  }, [usesUrl]);

  const codeChanged = !!row?.code && code.replace(/\s+/g, '').toUpperCase() !== row.code;
  const waiting = codeChanged && !!usesUrl && !uses && !usesFailed;
  const classes = (uses?.shows ?? []).reduce((n, s) => n + s.class_count, 0);
  const listId = `divisions-${row?.id ?? 'new'}`;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          code: coded ? code.trim() || null : null,
          name: name.trim(),
          division: division.trim(),
          ...(row && { update_shows: codeChanged && classes > 0 && updateShows }),
        });
      }}
      className="rounded p-3 space-y-3 text-xs"
      style={{ backgroundColor: COLORS.soft, color: COLORS.text }}
      aria-label={row ? `Edit ${[row.code, row.name].filter(Boolean).join(' ')}` : 'Add a class'}
    >
      <div className="flex flex-wrap gap-3">
        {coded && (
          <label className="w-28">
            <span className="font-medium">Class code</span>
            <input
              ref={first}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={20}
              required={!!row || divisions.length > 0}
              className={`${FIELD} font-mono`}
              style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
            />
          </label>
        )}
        <label className="grow basis-56">
          <span className="font-medium">Class name</span>
          <input
            ref={coded ? undefined : first}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            required
            className={FIELD}
            style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
          />
        </label>
        <label className="basis-44">
          <span className="font-medium">Division</span>
          <input
            value={division}
            onChange={(e) => setDivision(e.target.value)}
            maxLength={100}
            required
            list={listId}
            className={FIELD}
            style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
          />
          <datalist id={listId}>
            {divisions.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </label>
      </div>

      {codeChanged && uses && classes > 0 && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={updateShows}
            onChange={(e) => setUpdateShows(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Also correct {row?.code} on {count(classes, 'class', 'classes')} at{' '}
            {uses.shows.length === 1 ? 'this show' : `these ${uses.shows.length} shows`}:{' '}
            {uses.shows.map((s) => s.show_name).join(', ')}
          </span>
        </label>
      )}
      {codeChanged && uses && uses.organization_count > 0 && (
        <p style={{ color: COLORS.muted }}>
          {count(uses.organization_count, 'organization has', 'organizations have')} this among its standard classes,
          which will take the new code.
        </p>
      )}
      {codeChanged && usesFailed && (
        <p role="alert" style={{ color: 'var(--error)' }}>
          GaitDesk could not check which shows use {row?.code}. Saving now leaves their classes on the old code.
        </p>
      )}
      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy || waiting}
          className="rounded px-3 py-1.5 text-sm font-medium disabled:opacity-50"
          style={{ backgroundColor: COLORS.link, color: 'var(--surface)' }}
        >
          {busy ? 'Saving…' : row ? 'Save' : `Add to ${association}’s list`}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="text-sm hover:underline disabled:opacity-50"
          style={{ color: COLORS.muted }}
        >
          Cancel
        </button>
        {waiting && <span style={{ color: COLORS.muted }}>Checking which shows use {row?.code}…</span>}
      </div>
    </form>
  );
}
