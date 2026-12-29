'use client';

import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { AddChip, SavedNote } from '@/components/show-rules/parts';
import { useAddQueue } from '@/components/show-rules/useAddQueue';
import { errorMessage } from '@/lib/api-error';
import {
  ALL,
  NOT_ADDED,
  YOURS,
  classCount,
  filterClasses,
  stillOffered,
  type CompanyClass,
  type OfferedClass,
  type OfferedClasses,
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

/**
 * One of the two boxes. Its three choices are in the owner's words and order
 * (2026-12-28): *All APHA Divisions*, *Your APHA Divisions*, *APHA Divisions Not
 * Added*. The last two each show all of theirs, and have the names under them to
 * show one alone. An `<optgroup>` cannot be picked, so when it headed the names
 * the organization's own were there twice, under *Your divisions* and *On your
 * list*, and read as two things.
 */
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
  /** "Divisions". */
  plural: string;
  association: string;
  value: string;
  onChange: (value: string) => void;
  /** Every name the association's classes go under. */
  names: string[];
  /** Whether a name is on the organization's list. */
  yours: (name: string) => boolean;
}) {
  const groups = [
    { group: YOURS, title: `Your ${association} ${plural}`, rows: names.filter(yours) },
    { group: NOT_ADDED, title: `${association} ${plural} Not Added`, rows: names.filter((name) => !yours(name)) },
  ];
  return (
    <label>
      <span className="font-medium">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={SELECT}
        style={{ borderColor: COLORS.border }}
      >
        <option value={ALL} className="font-semibold">
          All {association} {plural}
        </option>
        {groups.map(
          ({ group, title, rows }) =>
            rows.length > 0 && (
              <Fragment key={group}>
                <option value={group} className="font-semibold">
                  {title}
                </option>
                {rows.map((name) => (
                  // Set in by an em space, as Chrome draws no padding on an option.
                  // Chrome and Safari leave it off the closed box.
                  <option key={name} value={name}>
                    {`\u2003${name}`}
                  </option>
                ))}
              </Fragment>
            ),
        )}
      </select>
    </label>
  );
}

/**
 * An association's classes, to add to an organization's list (the owner's
 * request, 2026-12-27): *Add APHA classes*, as *Add APHA divisions* does beside
 * it, one for each association whose shows the organization puts on. Pressing a
 * class's **+** adds it, with its code where the list has them; it leaves this
 * list as it is added, and is back once it is removed.
 *
 * **It opens on the classes in the organization's own divisions and events.** The
 * boxes reach the others, and a class in one brings its division and event with
 * it. A search covers what the boxes are set to. They are grouped by division,
 * which fold when there are many. *Add all* takes what the boxes leave, once
 * they leave some out.
 */
export default function AssociationClassesPicker({
  companyId,
  association,
  givesCodes,
  startOpen,
  divisions,
  events,
  classes,
  note,
  onAdd,
}: {
  companyId: string;
  /** Its code, "APHA". */
  association: string;
  /** Whether its classes have codes: APHA's do, and NSBA's do not. */
  givesCodes: boolean;
  startOpen: boolean;
  /** The organization's own lists as they stand. */
  divisions: Named[];
  events: Named[];
  /** Its class list as it stands. */
  classes: CompanyClass[];
  /** What adding the last ones did besides: the division and event they brought. */
  note: string | null;
  /** Adds the classes; throws an Error saying why not. */
  onAdd: (rows: OfferedClass[]) => Promise<void>;
}) {
  const [open, setOpen] = useState(startOpen);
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

  // Read when the panel is first opened, and again when a class has brought a
  // division or event: where the rest go depends on those.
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
   *  names is the association's, every one of its names is on your list, or the
   *  list no longer has the one picked. */
  const boxed = (value: string, names: string[], yours: Set<string>) => {
    if (value === YOURS) return yours.size > 0 ? YOURS : ALL;
    if (value === NOT_ADDED) return yours.size < names.length ? NOT_ADDED : ALL;
    return names.includes(value) ? value : ALL;
  };
  const box = {
    division: boxed(division, divisionNames, yourDivisions),
    event: boxed(event, eventNames, yourEvents),
    query,
  };

  const adding = new Set(pending.flat().map((r) => r.id));
  const left = stillOffered(every, classes, association);
  const shown = filterClasses(left, box);
  const toAdd = shown.filter((row) => !adding.has(row.id));
  /** Whether a box leaves any out. *Not Added* is all of them while none is yours. */
  const narrows = (value: string, yours: Set<string>) => value !== ALL && !(value === NOT_ADDED && yours.size === 0);
  const narrowed = narrows(box.division, yourDivisions) || narrows(box.event, yourEvents) || query.trim() !== '';

  // Your own divisions first, then the ones a class would bring.
  const groups = [...divisionNames]
    .sort((a, b) => Number(yourDivisions.has(b)) - Number(yourDivisions.has(a)))
    .map((name) => ({ name, rows: shown.filter((c) => c.division === name) }))
    .filter((g) => g.rows.length > 0);
  const folds = shown.length > FOLD_OVER && groups.length > 1;

  const panelId = useId();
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
          ) : left.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              Every {association} class is on your list.
            </p>
          ) : (
            <>
              <p className="text-xs" style={{ color: COLORS.muted }}>
                From {association}&rsquo;s {list.source_year ? `${list.source_year} ` : ''}class list. Press + to add a
                class to your list below{givesCodes && `, with its ${association} code`}. If its division or event is
                not on your lists yet, that is added too. Remove a class there and it comes back here.
              </p>
              <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
                <NameBox
                  label="Show division"
                  plural="Divisions"
                  association={association}
                  value={box.division}
                  onChange={setDivision}
                  names={divisionNames}
                  yours={(name) => yourDivisions.has(name)}
                />
                <NameBox
                  label="Show event"
                  plural="Events"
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
                    placeholder={givesCodes ? 'Name or code' : 'Name'}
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
                  No class left to add matches these filters.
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
