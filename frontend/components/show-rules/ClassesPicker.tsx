'use client';

import { Fragment, useState } from 'react';
import { ALL, NOT_ADDED, YOURS, filterClasses, type OfferedClass } from '@/lib/company-classes';
import AddPanel from './AddPanel';
import { AddChip, SavedNote, type RulesOwner } from './parts';
import { useAddQueue } from './useAddQueue';

/** A class to add, in the division and the event it goes in: each is on the list the
 *  class is added to, by id, or comes with it. */
export type PickedClass = Omit<OfferedClass, 'notes'>;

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

const NO_DAYS: string[] = [];

/**
 * One of the two boxes. Its three choices are in the owner's words and order
 * (2026-12-28): *All APHA Divisions*, *Your APHA Divisions* (*This Show's APHA
 * Divisions* in a show's setup), *APHA Divisions Not Added*. The last two each show all
 * of theirs, and have the names under them to show one alone. An `<optgroup>` cannot be
 * picked, so when it headed the names the organization's own were there twice, under
 * *Your divisions* and *On your list*, and read as two things.
 */
function NameBox({
  label,
  plural,
  owner,
  value,
  onChange,
  names,
  yours,
}: {
  label: string;
  /** "APHA Divisions". */
  plural: string;
  owner: RulesOwner;
  value: string;
  onChange: (value: string) => void;
  /** Every name the classes go under. */
  names: string[];
  /** Whether a name is on the list the classes are added to. */
  yours: (name: string) => boolean;
}) {
  const groups = [
    {
      group: YOURS,
      title: `${owner === 'show' ? 'This Show’s' : 'Your'} ${plural}`,
      rows: names.filter(yours),
    },
    { group: NOT_ADDED, title: `${plural} Not Added`, rows: names.filter((name) => !yours(name)) },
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
          All {plural}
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
 * Classes to add with one press each (the owner's request, 2026-12-27): *Add APHA
 * classes*, one panel for each association, on an organization's Classes tab and, since
 * 2026-12-30, on a show's, which also has *Add your organization's classes*. Pressing a
 * class's **+** adds it; it leaves this list as it is added, and is back once it is
 * removed.
 *
 * **It opens on the classes in the divisions and events there already.** The boxes reach
 * the others, and a class in one brings its division and event with it. A search covers
 * what the boxes are set to. They are grouped by division, which fold when there are
 * many. *Add all* takes what the boxes leave.
 *
 * The page it is on says what there is and what is left of it, and does the adding.
 */
export default function ClassesPicker<T extends PickedClass>({
  owner,
  association = null,
  title,
  intro,
  rows,
  isLeft,
  noteOf = (row) => row.code,
  noneLeft,
  startsOnYours,
  startOpen = false,
  onOpen,
  loadError = null,
  onRetry,
  addAll = 'narrowed',
  days = NO_DAYS,
  waitingFor = null,
  onAdd,
  note = null,
}: {
  /** Whose list the classes are added to. */
  owner: RulesOwner;
  /** The association whose classes these are, by code; none for a list of several's. */
  association?: string | null;
  /** "Add APHA classes". */
  title: string;
  /** What a press does, said over them. */
  intro: string;
  /** All of them, added or not; null until they are read. */
  rows: T[] | null;
  /** Whether one is still to add. */
  isLeft: (row: T) => boolean;
  /** Said quietly after a class's name: its code. */
  noteOf?: (row: T) => string | null;
  /** Said once none is. */
  noneLeft: string;
  /** Whether there are any divisions and events there already, for the boxes to start on
   *  them. Left on every name otherwise, so that the first class added does not narrow
   *  the list to its own. */
  startsOnYours: { division: boolean; event: boolean };
  startOpen?: boolean;
  /** It was opened, for a page that reads the classes only then. */
  onOpen?: () => void;
  /** Why they could not be read. */
  loadError?: string | null;
  onRetry?: () => void;
  /** When *Add all* is offered: once the boxes leave some out, so that a whole
   *  association's list is not one press away, or always. */
  addAll?: 'narrowed' | 'always';
  /** The show's days the classes go on. A press keeps the days it was made on. */
  days?: string[];
  /** What has to be done before a class can be added; null when nothing is. */
  waitingFor?: string | null;
  /** Adds the classes and says what that did; throws an Error saying why not. */
  onAdd: (rows: T[], days: string[]) => Promise<string>;
  /** What came with the last ones: the division and event they brought. */
  note?: string | null;
}) {
  const [open, setOpen] = useState(startOpen);
  const every = rows ?? [];
  const [division, setDivision] = useState<string>(startsOnYours.division ? YOURS : ALL);
  const [event, setEvent] = useState<string>(startsOnYours.event ? YOURS : ALL);
  const [query, setQuery] = useState('');
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  // One press is one batch, so *Add all* is one save.
  const { pending, enqueue } = useAddQueue<{ rows: T[]; days: string[] }>(async (presses) => {
    setError(null);
    setAdded(null);
    const sameDays = new Map<string, { rows: T[]; days: string[] }>();
    for (const press of presses) {
      const key = press.days.join();
      sameDays.set(key, { days: press.days, rows: [...(sameDays.get(key)?.rows ?? []), ...press.rows] });
    }
    const did: string[] = [];
    for (const batch of sameDays.values()) {
      try {
        did.push(await onAdd(batch.rows, batch.days));
      } catch (e) {
        setError(e instanceof Error && e.message ? e.message : 'Could not add the classes.');
      }
    }
    if (did.length > 0) setAdded(did.join(' '));
  });

  const yourDivisions = new Set(every.filter((c) => c.division_id !== null).map((c) => c.division));
  const yourEvents = new Set(every.filter((c) => c.discipline_id !== null).map((c) => c.event));
  const namesOf = (key: 'division' | 'event') => [...new Set(every.map((c) => c[key]))].sort(byName);
  const [divisionNames, eventNames] = [namesOf('division'), namesOf('event')];
  /** What a box is set to, or all where that is not a choice: none of the names there
   *  is on this list, every one of its names is there, or it no longer has the one
   *  picked. */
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

  const adding = new Set(pending.flatMap((press) => press.rows.map((r) => r.id)));
  const left = every.filter(isLeft);
  const shown = filterClasses(left, box);
  const toAdd = shown.filter((row) => !adding.has(row.id));
  /** Whether a box leaves any out. *Not Added* is all of them while none is yours. */
  const narrows = (value: string, yours: Set<string>) => value !== ALL && !(value === NOT_ADDED && yours.size === 0);
  const narrowed = narrows(box.division, yourDivisions) || narrows(box.event, yourEvents) || query.trim() !== '';

  // The divisions there already first, then the ones a class would bring.
  const groups = [...divisionNames]
    .sort((a, b) => Number(yourDivisions.has(b)) - Number(yourDivisions.has(a)))
    .map((name) => ({ name, rows: shown.filter((c) => c.division === name) }))
    .filter((g) => g.rows.length > 0);
  const folds = shown.length > FOLD_OVER && groups.length > 1;
  const add = (some: T[]) => enqueue({ rows: some, days });
  const its = association ? `${association} ` : '';

  return (
    <AddPanel
      title={title}
      open={open}
      onToggle={() => {
        if (!open) onOpen?.();
        setOpen(!open);
      }}
    >
      {open && (
        <>
          {loadError && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {loadError}{' '}
              {onRetry && (
                <button type="button" onClick={onRetry} className="underline">
                  Try again
                </button>
              )}
            </p>
          )}
          {!rows ? (
            !loadError && (
              <p className="text-sm" style={{ color: COLORS.muted }}>
                Loading {association ? `${association}’s` : 'the'} classes…
              </p>
            )
          ) : left.length === 0 ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              {noneLeft}
            </p>
          ) : (
            <>
              <p className="text-xs" style={{ color: COLORS.muted }}>
                {intro}
              </p>
              <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
                <NameBox
                  label="Show division"
                  plural={`${its}Divisions`}
                  owner={owner}
                  value={box.division}
                  onChange={setDivision}
                  names={divisionNames}
                  yours={(name) => yourDivisions.has(name)}
                />
                <NameBox
                  label="Show event"
                  plural={`${its}Events`}
                  owner={owner}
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
                    placeholder={every.some((row) => row.code) ? 'Name or code' : 'Name'}
                    className={`${SELECT} w-full`}
                    style={{ borderColor: COLORS.border }}
                  />
                </label>
                {(narrowed || addAll === 'always') && toAdd.length > 1 && (
                  <button
                    type="button"
                    onClick={() => add(toAdd)}
                    disabled={waitingFor !== null}
                    className="rounded border px-3 py-1.5 text-sm disabled:opacity-50"
                    style={{ borderColor: COLORS.border, color: COLORS.text, backgroundColor: 'var(--surface)' }}
                  >
                    + Add all {toAdd.length}
                  </button>
                )}
              </div>
              {waitingFor && (
                <p className="text-sm" style={{ color: 'var(--warning)' }}>
                  {waitingFor}
                </p>
              )}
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
                        not on {owner === 'show' ? 'this show' : 'your list'} yet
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
                                note={noteOf(row)}
                                adding={adding.has(row.id)}
                                disabled={waitingFor !== null}
                                onAdd={() => add([row])}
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
          {added && <SavedNote said={added} note={note} />}
        </>
      )}
    </AddPanel>
  );
}
