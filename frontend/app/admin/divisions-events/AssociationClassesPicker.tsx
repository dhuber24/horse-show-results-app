'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AddChip, SavedNote } from '@/components/show-rules/parts';
import { useAddQueue } from '@/components/show-rules/useAddQueue';
import { errorMessage } from '@/lib/api-error';
import {
  ALL,
  YOURS,
  classCount,
  filterClasses,
  stillOffered,
  type CompanyClass,
  type OfferedClass,
  type OfferedClasses,
  type SaveNote,
} from '@/lib/company-classes';

type Named = { id: string; name: string };

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
} as const;

const SELECT = 'mt-1 block rounded border px-2 py-1.5 text-sm';

/** More classes than this, and each division folds to its name and count. */
const FOLD_OVER = 60;

const byName = (a: string, b: string) => a.localeCompare(b);

/** One of the two boxes: your own names, the association's every one, or one by
 *  name, those on your list first. */
function NameBox({
  label,
  plural,
  association,
  value,
  onChange,
  names,
  yours,
}: {
  label: string;
  plural: string;
  association: string;
  value: string;
  onChange: (value: string) => void;
  /** Every name the association's classes go under. */
  names: string[];
  /** Whether a name is on the organization's list. */
  yours: (name: string) => boolean;
}) {
  const have = names.filter(yours);
  const others = names.filter((name) => !yours(name));
  const options = (rows: string[]) =>
    rows.map((name) => (
      <option key={name} value={name}>
        {name}
      </option>
    ));
  return (
    <label>
      <span className="font-medium">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={SELECT}
        style={{ borderColor: COLORS.border }}
      >
        {have.length > 0 && <option value={YOURS}>Your {plural}</option>}
        <option value={ALL}>
          All {association} {plural}
        </option>
        {have.length > 0 && <optgroup label="On your list">{options(have)}</optgroup>}
        {others.length > 0 && <optgroup label="Not on your list yet">{options(others)}</optgroup>}
      </select>
    </label>
  );
}

/**
 * An association's classes, to add to an organization's list (the owner's
 * request, 2026-12-27): *Add APHA classes*, as *Add APHA divisions* does beside
 * it. Pressing a class's **+** adds it with the association's code; it leaves
 * this list as it is added, and is back once it is removed.
 *
 * **It opens on the classes in the organization's own divisions and events**,
 * which are the ones the automatic list left out (Junior and Senior, Green), and
 * a line says how many more there are. A class in any other brings its division
 * and event with it. They are grouped by division, which fold when there are
 * many. *Add all* takes what the boxes leave, once they leave some out.
 */
export default function AssociationClassesPicker({
  companyId,
  association,
  divisions,
  events,
  classes,
  note,
  onAdd,
}: {
  companyId: string;
  /** Its code, "APHA". */
  association: string;
  /** The organization's own lists as they stand. */
  divisions: Named[];
  events: Named[];
  /** Its class list as it stands. */
  classes: CompanyClass[];
  /** What adding the last ones did besides: the division and event they brought. */
  note: SaveNote | null;
  /** Adds the classes; throws an Error saying why not. */
  onAdd: (rows: OfferedClass[]) => Promise<void>;
}) {
  const [open, setOpen] = useState(classes.length === 0);
  const [list, setList] = useState<OfferedClasses | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [division, setDivision] = useState<string>(divisions.length > 0 ? YOURS : ALL);
  const [event, setEvent] = useState<string>(events.length > 0 ? YOURS : ALL);
  const [query, setQuery] = useState('');
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const mounted = useRef(true);
  const loads = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    const failed = `${association}’s classes could not be loaded.`;
    const turn = ++loads.current;
    let problem = failed;
    try {
      const res = await fetch(
        `/api/my-company/${companyId}/show-rules/association-classes/${encodeURIComponent(association)}`,
        { cache: 'no-store' },
      );
      const json = await res.json().catch(() => null);
      if (!mounted.current || turn !== loads.current) return;
      if (res.ok && json) {
        setList(json as OfferedClasses);
        return;
      }
      problem = errorMessage(json, failed);
    } catch {
      if (!mounted.current || turn !== loads.current) return;
    }
    setLoadError(problem);
  }, [association, companyId]);

  // Read when the panel is first opened, which on an empty list is at once, and
  // again when a class has brought a division or event: where the rest go
  // depends on those.
  const lists = [...divisions, ...events].map((r) => r.name).join('\n');
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open || readFor.current === lists) return;
    readFor.current = lists;
    void load();
  }, [open, lists, load]);

  // One press is one batch, so *Add all* is one save.
  const { pending, enqueue } = useAddQueue<OfferedClass[]>(async (batches) => {
    const rows = batches.flat();
    setError(null);
    setAdded(null);
    try {
      await onAdd(rows);
      setAdded(rows.length > 3 ? classCount(rows.length) : rows.map((r) => r.name).join(', '));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not add the classes.');
    }
  });

  const every = list?.classes ?? [];
  const yourDivisions = new Set(every.filter((c) => c.division_id !== null).map((c) => c.division));
  const yourEvents = new Set(every.filter((c) => c.discipline_id !== null).map((c) => c.event));
  const namesOf = (key: 'division' | 'event') => [...new Set(every.map((c) => c[key]))].sort(byName);
  const [divisionNames, eventNames] = [namesOf('division'), namesOf('event')];
  /** What a box is set to, or all where that is not a choice: none of your own
   *  names is the association's, or the list no longer has the one picked. */
  const boxed = (value: string, names: string[], yours: Set<string>) =>
    (value === YOURS ? yours.size > 0 : names.includes(value)) ? value : ALL;
  const box = {
    division: boxed(division, divisionNames, yourDivisions),
    event: boxed(event, eventNames, yourEvents),
    query,
  };

  const adding = new Set(pending.flat().map((r) => r.id));
  const left = stillOffered(every, classes, association);
  const shown = filterClasses(left, box);
  const toAdd = shown.filter((row) => !adding.has(row.id));
  // What the two *Your* boxes hold back, which a search must not hide.
  const all = (value: string) => (value === YOURS ? ALL : value);
  const widened = { division: all(box.division), event: all(box.event), query };
  const outside = filterClasses(left, widened).length - shown.length;
  const narrowed = box.division !== ALL || box.event !== ALL || query.trim() !== '';

  // Your own divisions first, then the ones a class would bring.
  const groups = [...divisionNames]
    .sort((a, b) => Number(yourDivisions.has(b)) - Number(yourDivisions.has(a)))
    .map((name) => ({ name, rows: shown.filter((c) => c.division === name) }))
    .filter((g) => g.rows.length > 0);
  const folds = shown.length > FOLD_OVER && groups.length > 1;

  const panelId = 'class-association-panel';
  return (
    <div className="rounded border" style={{ borderColor: COLORS.border, backgroundColor: COLORS.soft }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left"
        style={{ color: COLORS.text }}
      >
        <span aria-hidden="true" className="inline-block w-3">
          {open ? '▾' : '▸'}
        </span>
        Add {association} classes
      </button>
      {open && (
        <div id={panelId} className="px-3 pb-3 space-y-3">
          {loadError && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {loadError}{' '}
              <button type="button" onClick={() => void load()} className="underline">
                Try again
              </button>
            </p>
          )}
          {!list ? (
            !loadError && (
              <p className="text-sm" style={{ color: COLORS.muted }}>
                Loading {association}&rsquo;s classes…
              </p>
            )
          ) : every.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              GaitDesk has no {association} class list yet, so there are no classes to offer.
            </p>
          ) : left.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              Every {association} class is on your list.
            </p>
          ) : (
            <>
              <p className="text-xs" style={{ color: COLORS.muted }}>
                From {association}&rsquo;s {list.source_year ? `${list.source_year} ` : ''}class list. Press + to add a
                class to your list below, with its {association} code. If its division or event is not on your lists
                yet, that is added too. Remove a class there and it comes back here.
              </p>
              <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
                <NameBox
                  label="Show division"
                  plural="divisions"
                  association={association}
                  value={box.division}
                  onChange={setDivision}
                  names={divisionNames}
                  yours={(name) => yourDivisions.has(name)}
                />
                <NameBox
                  label="Show event"
                  plural="events"
                  association={association}
                  value={box.event}
                  onChange={setEvent}
                  names={eventNames}
                  yours={(name) => yourEvents.has(name)}
                />
                <label className="grow min-w-[10rem]">
                  <span className="font-medium">Search</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Name or code"
                    className={`${SELECT} w-full`}
                    style={{ borderColor: COLORS.border }}
                  />
                </label>
                {narrowed && toAdd.length > 1 && (
                  <button
                    type="button"
                    onClick={() => enqueue(toAdd)}
                    className="rounded border px-3 py-1.5 text-sm"
                    style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: 'var(--surface)' }}
                  >
                    + Add all {toAdd.length}
                  </button>
                )}
              </div>
              {shown.length === 0 ? (
                <p className="text-sm" style={{ color: COLORS.muted }}>
                  No class left to add matches.
                </p>
              ) : (
                <ul>
                  {groups.map(({ name, rows }) => {
                    const isOpen = !folds || unfolded.has(name);
                    const isNew = !yourDivisions.has(name) && (
                      <span className="font-normal" style={{ color: COLORS.muted }}>
                        {' '}
                        not on your list yet
                      </span>
                    );
                    return (
                      <li key={name} className="border-t py-2 space-y-1.5" style={{ borderColor: COLORS.border }}>
                        {folds ? (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setUnfolded((prev) => {
                                const next = new Set(prev);
                                if (!next.delete(name)) next.add(name);
                                return next;
                              })
                            }
                            className="text-xs font-medium text-left"
                            style={{ color: COLORS.text }}
                          >
                            <span aria-hidden="true" className="inline-block w-3">
                              {isOpen ? '▾' : '▸'}
                            </span>{' '}
                            {name} ({rows.length}){isNew}
                          </button>
                        ) : (
                          <p className="text-xs font-medium" style={{ color: COLORS.text }}>
                            {name}
                            {isNew}
                          </p>
                        )}
                        {isOpen && (
                          <div className="flex flex-wrap gap-1.5">
                            {rows.map((row) => (
                              <AddChip
                                key={row.id}
                                name={row.name}
                                note={row.code}
                                adding={adding.has(row.id)}
                                onAdd={() => enqueue([row])}
                              />
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {outside > 0 && (
                <p className="text-xs" style={{ color: COLORS.muted }}>
                  {outside} more {query.trim() ? 'match' : 'class'}
                  {outside === 1 ? '' : 'es'} in divisions or events not on your lists yet.{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setDivision(widened.division);
                      setEvent(widened.event);
                    }}
                    className="underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Show {outside === 1 ? 'it' : 'them'}
                  </button>
                </p>
              )}
            </>
          )}
          {error && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {error}
            </p>
          )}
          {added && !error && <SavedNote said={`Added ${added} to your list.`} note={note} />}
        </div>
      )}
    </div>
  );
}
