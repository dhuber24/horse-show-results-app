'use client';

import { useMemo, useState } from 'react';
import { AutosaveNavLink } from '../../setup/_lib/StepAutosave';
import { AddChip } from '@/components/show-rules/parts';
import { useAddQueue } from '@/components/show-rules/useAddQueue';
import { errorMessage } from '@/lib/api-error';
import { formatClassDate } from '@/lib/results-filter';
import {
  byEvent,
  daysScheduled,
  filterStandard,
  type Scheduled,
  type StandardClass,
  type StandardClasses,
} from '@/lib/show-standard-classes';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
} as const;

const FIELD = 'mt-1 block w-full rounded border px-2 py-1.5 text-sm';
/** More classes than this, and there are boxes to narrow the list with. */
const NARROW_OVER = 12;
/** More than this, and each event folds to its name and count, as the divisions
 *  do on the organization's own Classes tab. */
const FOLD_OVER = 60;

const classCount = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;
const inOrder = (names: string[]) => [...new Set(names)].sort((a, b) => a.localeCompare(b));

/** Narrows the list to one division, or one event. */
function NameBox({
  label,
  every,
  names,
  value,
  onChange,
}: {
  label: string;
  /** The first choice: "All events". */
  every: string;
  names: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      <span className="font-medium">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={FIELD}
        style={{ borderColor: COLORS.border }}
      >
        <option value="">{every}</option>
        {inOrder(names).map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The organization's standard classes, which every show of its starts from (the
 * owner, 2026-12-27: "agnostic to any days/dates ... just a list of classes that
 * the show organizer will always start with").
 *
 * **The list has no days.** On a show of several, the office picks one here and
 * presses **+** on each class to run that day, or takes an event's at once. A
 * class leaves the list as it goes on the schedule, whichever way it gets there,
 * and is back if it is deleted. One already on another day can be listed again,
 * for a show that runs the same classes each day.
 *
 * Only classes in the show's divisions and events are listed. Those left out are
 * counted, with the step that would bring them.
 *
 * A show of one day starts with them on its schedule, so there this lists only
 * what was taken off, or added to the organization's list since.
 */
export default function StandardClassesPanel({
  showId,
  dates,
  standard,
  startOpen,
  classes,
  divisionsHref,
  onAdded,
}: {
  showId: string;
  /** The show's days, in order. */
  dates: string[];
  /** Null where they could not be read. */
  standard: StandardClasses | null;
  startOpen: boolean;
  /** The show's schedule as it stands. */
  classes: Scheduled[];
  /** The show's Divisions & Events step. */
  divisionsHref: string;
  /** Classes were created: read the schedule again. */
  onAdded: () => Promise<void>;
}) {
  const [open, setOpen] = useState(startOpen);
  const [day, setDay] = useState(dates[0] ?? '');
  const [repeat, setRepeat] = useState(false);
  const [division, setDivision] = useState('');
  const [event, setEvent] = useState('');
  const [query, setQuery] = useState('');
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const daysOf = useMemo(() => daysScheduled(classes), [classes]);
  const severalDays = dates.length > 1;

  /** Why they were not added, or null. */
  async function send(on: string, picked: StandardClass[]): Promise<string | null> {
    const failed = 'The classes could not be added. Check your connection and try again.';
    try {
      const res = await fetch(`/api/shows/${showId}/classes/standard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_date: on, class_ids: picked.map((row) => row.id) }),
      });
      return res.ok ? null : errorMessage(await res.json().catch(() => null), failed);
    } catch {
      return failed;
    }
  }

  // A press keeps the day it was made on, so changing the day while one saves
  // moves nothing.
  const { pending, enqueue } = useAddQueue<{ day: string; rows: StandardClass[] }>(async (presses) => {
    setError(null);
    setAdded(null);
    const byDay = new Map<string, StandardClass[]>();
    for (const press of presses) byDay.set(press.day, [...(byDay.get(press.day) ?? []), ...press.rows]);
    const refused: string[] = [];
    const landed: string[] = [];
    for (const [on, picked] of byDay) {
      const why = await send(on, picked);
      const what = picked.length > 3 ? classCount(picked.length) : picked.map((row) => row.name).join(', ');
      if (why) refused.push(why);
      else landed.push(severalDays ? `${what} on ${formatClassDate(on)}` : what);
    }
    // After a refusal too: it is usually a class somebody else has just added.
    await onAdded().catch(() => undefined);
    if (refused.length > 0) setError(refused.join(' '));
    if (landed.length > 0) setAdded(`Added ${landed.join('; ')}.`);
  });

  if (standard === null) {
    return (
      <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
        Your standard classes could not be loaded. Refresh the page to try again.
      </p>
    );
  }
  const rows = standard.classes;
  const leftOut = standard.not_on_show;
  const left = rows.filter((row) => daysOf(row).length === 0);
  // Nothing to say: no list, or a show of one day with every one it can run. What
  // was just added is still said.
  if (rows.length === 0 ? leftOut === 0 : left.length === 0 && !severalDays && !added && !error) return null;

  const notThatDay = rows.filter((row) => !daysOf(row).includes(day));
  const canRepeat = severalDays && notThatDay.length > left.length;
  const offered = canRepeat && repeat ? notThatDay : left;
  const shown = filterStandard(offered, { division, event, query });
  const adding = new Set(pending.filter((p) => p.day === day).flatMap((p) => p.rows.map((row) => row.id)));
  const waiting = (some: StandardClass[]) => some.filter((row) => !adding.has(row.id));
  const toAdd = waiting(shown);
  // By the whole list, not what is left of it: a box in use never goes away.
  const narrows = rows.length > NARROW_OVER && offered.length > 0;
  const groups = byEvent(shown);
  const folds = shown.length > FOLD_OVER && groups.length > 1;
  const onDay = severalDays ? ` on ${formatClassDate(day)}` : '';
  const add = (picked: StandardClass[]) => enqueue({ day, rows: picked });

  function note(row: StandardClass): string | null {
    const also = daysOf(row).map(formatClassDate).join(' and ');
    return [row.class_code, also && `also on ${also}`].filter(Boolean).join(', ') || null;
  }

  return (
    <section
      className="rounded border"
      style={{ borderColor: COLORS.border, backgroundColor: 'var(--surface)' }}
      aria-label="Your standard classes"
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="standard-classes"
        className="w-full flex flex-wrap items-baseline gap-x-2 px-3 py-2 text-sm text-left"
        style={{ color: COLORS.text }}
      >
        <span aria-hidden="true" className="inline-block w-3">
          {open ? '▾' : '▸'}
        </span>
        <span className="font-semibold">Your standard classes</span>{' '}
        <span className="text-xs" style={{ color: COLORS.muted }}>
          {rows.length === 0
            ? 'none in this show’s divisions and events'
            : left.length === 0
              ? 'all on the schedule'
              : `${left.length} not on the schedule`}
        </span>
      </button>

      {open && (
        <div id="standard-classes" className="px-3 pb-3 space-y-3">
          {left.length > 0 && (
            <p className="text-xs" style={{ color: COLORS.muted }}>
              {severalDays
                ? 'The classes every show of yours starts from. Choose a day, then press + to put a class on it.'
                : 'The classes every show of yours starts from. Press + to put one on the schedule.'}
            </p>
          )}

          {((severalDays && rows.length > 0) || narrows || toAdd.length > 1) && (
            <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
              {severalDays && (
                <label>
                  <span className="font-medium">Day</span>
                  <select
                    value={day}
                    onChange={(e) => setDay(e.target.value)}
                    className={FIELD}
                    style={{ borderColor: COLORS.border }}
                  >
                    {dates.map((d) => (
                      <option key={d} value={d}>
                        {formatClassDate(d)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {narrows && (
                <>
                  <NameBox
                    label="Show event"
                    every="All events"
                    names={rows.map((row) => row.event)}
                    value={event}
                    onChange={setEvent}
                  />
                  <NameBox
                    label="Show division"
                    every="All divisions"
                    names={rows.map((row) => row.division)}
                    value={division}
                    onChange={setDivision}
                  />
                  <label className="grow min-w-[10rem]">
                    <span className="font-medium">Search</span>
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={rows.some((row) => row.class_code) ? 'Name or code' : 'Name'}
                      className={FIELD}
                      style={{ borderColor: COLORS.border }}
                    />
                  </label>
                </>
              )}
              {toAdd.length > 1 && (
                <button
                  type="button"
                  onClick={() => add(toAdd)}
                  className="rounded px-3 py-1.5 text-sm font-medium"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' }}
                >
                  + Add all {toAdd.length}
                  {onDay}
                </button>
              )}
            </div>
          )}

          {canRepeat && (
            <label className="flex items-center gap-2 text-xs" style={{ color: COLORS.text }}>
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
              Also list the classes already on another day, to run them again
            </label>
          )}

          {shown.length === 0 ? (
            rows.length > 0 && (
              <p className="text-sm" style={{ color: COLORS.muted }}>
                {offered.length === 0 ? 'All of them are on the schedule.' : 'No class left to add matches.'}
              </p>
            )
          ) : (
            // Scrolls in itself, so the day stays in view above a long list.
            <ul className="overflow-y-auto" style={{ maxHeight: '70vh' }}>
              {groups.map((group) => {
                const isOpen = !folds || unfolded.has(group.event);
                const some = waiting(group.classes);
                return (
                  <li key={group.event} className="border-t py-2 space-y-1.5" style={{ borderColor: COLORS.border }}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      {folds ? (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setUnfolded((prev) => {
                              const next = new Set(prev);
                              if (!next.delete(group.event)) next.add(group.event);
                              return next;
                            })
                          }
                          className="font-medium text-left"
                          style={{ color: COLORS.text }}
                        >
                          <span aria-hidden="true" className="inline-block w-3">
                            {isOpen ? '▾' : '▸'}
                          </span>{' '}
                          {group.event} ({group.classes.length})
                        </button>
                      ) : (
                        <span className="font-medium" style={{ color: COLORS.text }}>
                          {group.event}
                        </span>
                      )}
                      {some.length > (isOpen ? 1 : 0) && (
                        <button
                          type="button"
                          onClick={() => add(some)}
                          aria-label={`Add all ${some.length} ${group.event}${onDay}`}
                          className="underline"
                          style={{ color: 'var(--accent)' }}
                        >
                          + Add {some.length > 1 ? `all ${some.length}` : 'it'}
                        </button>
                      )}
                    </div>
                    {isOpen && (
                      <div className="flex flex-wrap gap-1.5">
                        {group.classes.map((row) => (
                          <AddChip
                            key={row.id}
                            name={row.name}
                            note={note(row)}
                            adding={adding.has(row.id)}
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

          {leftOut > 0 && (
            <p className="text-xs" style={{ color: COLORS.muted }}>
              {leftOut}
              {rows.length > 0 && ' more'}{' '}
              {leftOut === 1 ? 'is in a division or event' : 'are in divisions or events'} this show doesn&rsquo;t have.
              Add {leftOut === 1 ? 'that' : 'those'} on{' '}
              <AutosaveNavLink href={divisionsHref} className="underline" style={{ color: 'var(--accent)' }}>
                Divisions &amp; Events
              </AutosaveNavLink>
              , and the class{leftOut === 1 ? ' appears' : 'es appear'} here.
            </p>
          )}
          {error && (
            <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
              {error}
            </p>
          )}
          {added && (
            <p className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
              {added}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
