'use client';

import { useEffect, useState } from 'react';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import ExportButton from '@/components/show-rules/ExportButton';
import { useRowTicks } from '@/components/show-rules/useRowTicks';
import type { ClassCatalog } from '@/lib/class-catalogs';
import { hashLabel } from '@/lib/class-number';
import { chosenAxisRows } from '@/lib/class-order';
import { classIs, givenTo, lacksCode, whoseGroups } from '@/lib/class-whose';
import { ALL, classCount, filterClasses } from '@/lib/company-classes';
import { byName } from '@/lib/company-lists';
import { formatClassDate } from '@/lib/results-filter';
import { messageOf, saveJson } from '@/lib/save-json';
import {
  byDay,
  goesWith,
  moved,
  repeatedInWords,
  ringSplit,
  runningNumbers,
  sharedNumbers,
  type Repeated,
  type ShowClass,
  type ShowRing,
} from '@/lib/show-schedule';
import { TEAM_SIZE_CHOICES, teamSizeLabel } from '@/lib/teams';
import { OPEN_LABEL } from '@/lib/show-breed-association';
import { OPEN, plainName, whoseOption, type OnShow, type Owned, type Whose } from '@/lib/whose';
import ClassRow, { ROW_LAYOUT, classColumns } from './ClassRow';
import ConfirmLine from './ConfirmLine';
import type { ShowLists } from './show-list-store';
import type { ClassChanges, SetClasses } from './useClassChanges';

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  bg: 'var(--surface)',
} as const;

/** More classes than this, and the schedule gets boxes to narrow it with. */
const NARROW_FROM = 10;

/** A class with what its row, its search and its file say of it. */
type Row = ShowClass & {
  name: string;
  code: string | null;
  division: string;
  event: string;
  also: string;
};

/** A change to the ticked classes, asked about before it is made. */
type Asking = { question: string; yes: string; doing: string; danger?: boolean; run: () => Promise<void> };

/** What a change did. `short` where some were left out, which is for the office to see to. */
export type Said = { text: string; short?: boolean };

/** A box that ticks several rows: half ticked where only some of them are. */
function TickBox({
  rows,
  has,
  onToggle,
  label,
}: {
  rows: Row[];
  has: (id: string) => boolean;
  onToggle: () => void;
  label: string;
}) {
  const n = rows.filter((c) => has(c.id)).length;
  return (
    <input
      type="checkbox"
      checked={rows.length > 0 && n === rows.length}
      ref={(box) => {
        if (box) box.indeterminate = n > 0 && n < rows.length;
      }}
      onChange={onToggle}
      aria-label={label}
    />
  );
}

/** A box that does something to the ticked classes as one of its choices is picked. */
function PickTo({
  label,
  first,
  options,
  disabled,
  onPick,
}: {
  label: string;
  first: string;
  options: [value: string, text: string][];
  disabled: boolean;
  onPick: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs" style={{ color: COLORS.text }}>
      {label}
      <select
        value=""
        disabled={disabled}
        onChange={(e) => e.target.value && onPick(e.target.value)}
        className="rounded border px-1 py-1 text-xs disabled:opacity-50"
        style={{ borderColor: COLORS.border, backgroundColor: COLORS.bg, color: COLORS.text }}
      >
        <option value="">{first}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A show's classes in the order it runs them, a day at a time. It is the table of its
 * organization's own Classes tab (`CompanyClassesEditor`): narrowed by division, event or a
 * search, ticked to export or remove, each class renamed or removed on its row. What a
 * show's has besides is its days, its numbers and its running order (the owner,
 * 2026-12-30).
 *
 * * **Classes are dragged into order**, within a day. Not while the list is narrowed: a
 *   place among some of the classes is not a place among all of them.
 * * **The ticked ones can be run again on another day**, moved to one, or to a ring, or
 *   given to an association, all at once, and are asked about first.
 */
export default function ClassSchedule({
  showId,
  showName,
  associations,
  dates,
  rings,
  lists,
  setClasses,
  catalogs,
  givesCodes,
  manualNumbers,
  changes,
  reload,
  pointOut,
}: {
  showId: string;
  /** For the file its classes are exported to. */
  showName: string;
  associations: OnShow[];
  /** The show's days, in order. */
  dates: string[];
  rings: ShowRing[];
  lists: ShowLists;
  setClasses: SetClasses;
  /** Its associations' class lists, for their codes. */
  catalogs: ClassCatalog[];
  givesCodes: ReadonlySet<string>;
  manualNumbers: boolean;
  changes: ClassChanges;
  reload: () => Promise<ShowLists | null>;
  /** Classes just added by hand, by id: they are scrolled to and marked. */
  pointOut: string[];
}) {
  const { classes } = lists;
  const [division, setDivision] = useState(ALL);
  const [event, setEvent] = useState(ALL);
  const [groupKey, setGroupKey] = useState(ALL);
  const [query, setQuery] = useState('');
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);

  const choices: Whose[] = [...associations, OPEN];
  const several = dates.length > 1;
  const nameIn = (all: (Owned & { id: string })[]) => {
    const names = new Map(all.map((r) => [r.id, plainName(r)]));
    return (id: string) => names.get(id) ?? '';
  };
  const [divisionName, eventName] = [nameIn(lists.divisions), nameIn(lists.events)];
  const ringName = new Map(rings.map((r) => [r.id, r.name]));
  // An Open show with no clubs has only open classes, which goes without saying.
  const saysWhose = associations.length > 0 || classes.some((c) => c.association_id);

  const rows: Row[] = byDay(classes).flatMap(([, its]) =>
    its.map((c) => ({
      ...c,
      name: c.class_name,
      code: classIs(c).code,
      division: divisionName(c.division_id),
      event: eventName(c.discipline_id),
      also: `#${c.class_number} ${formatClassDate(c.class_date)} ${c.class_date.slice(5)} ${ringName.get(c.ring_id ?? '') ?? ''}`,
    })),
  );
  const codes = givesCodes.size > 0 || rows.some((r) => r.code);
  const columns = classColumns(saysWhose, codes);
  const groups = saysWhose
    ? whoseGroups(
        classes.map(classIs),
        associations.map((a) => a.code),
        givesCodes,
      )
    : [];
  // Gone once its last class is another's: the list is every class again.
  const group = groups.find((g) => g.key === groupKey);
  const narrowed = division !== ALL || event !== ALL || query.trim() !== '' || group !== undefined;
  const shown = filterClasses(rows, { division, event, query }).filter((c) => !group || group.has(classIs(c)));
  const ticks = useRowTicks(shown);
  const { picked } = ticks;
  const shared = manualNumbers ? sharedNumbers(classes) : null;
  // Kept while one is in use, however short the list gets.
  const filters = classes.length > NARROW_FROM || narrowed;

  // A class just added by hand is one somebody wants to see: nothing hides it, and the
  // page goes to it.
  const first = pointOut[0];
  useEffect(() => {
    if (!first) return;
    setDivision(ALL);
    setEvent(ALL);
    setGroupKey(ALL);
    setQuery('');
    document.getElementById(`class-row-${first}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [first]);

  /** Every other thing pressed puts away what was asked and what was said. */
  function fresh() {
    setAsking(null);
    setSaid(null);
    setError(null);
  }
  const narrow = (set: (value: string) => void) => (value: string) => {
    fresh();
    set(value);
  };

  /** One change to many classes: saved, read again, and said. */
  async function sweep<T>(path: string, body: object, fallback: string, did: (answer: T, now: ShowClass[]) => Said) {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      const answer = await saveJson<T>(`/api/shows/${showId}/classes/${path}`, 'POST', body, fallback);
      ticks.clear();
      setSaid(did(answer, (await reload())?.classes ?? classes));
    } catch (e) {
      setError(messageOf(e, fallback));
      await reload();
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  const ids = picked.map((c) => c.id);
  const n = picked.length;
  const them = n === 1 ? 'the selected class' : `the ${n} selected classes`;

  const askRepeat = (day: string) =>
    setAsking({
      question: `Run ${them} again on ${formatClassDate(day)}? ${n === 1 ? 'It stays on the day it is' : 'They stay on the days they are'} on too.`,
      yes: `Yes, repeat ${n}`,
      doing: 'Adding…',
      run: () =>
        sweep<Repeated>(
          'repeat',
          { class_ids: ids, class_date: day },
          'Could not add the selected classes to that day.',
          repeatedInWords,
        ),
    });
  const askDay = (day: string) =>
    setAsking({
      question: `Move ${them} to ${formatClassDate(day)}, at the end of the day?`,
      yes: `Yes, move ${n}`,
      doing: 'Moving…',
      run: () =>
        sweep('day', { class_ids: ids, class_date: day }, 'Could not move the selected classes.', () => ({
          text: `Moved ${classCount(n)} to ${formatClassDate(day)}.`,
        })),
    });
  const askRing = (ring_id: string) =>
    setAsking({
      question: `Move ${them} to ${ringName.get(ring_id)}?`,
      yes: `Yes, move ${n}`,
      doing: 'Moving…',
      run: () =>
        sweep('ring', { class_ids: ids, ring_id }, 'Could not move the selected classes.', () => ({
          text: `Moved ${classCount(n)} to ${ringName.get(ring_id)}.`,
        })),
    });
  const askRiders = (value: string) => {
    const size = value === '1' ? null : Number(value);
    const riders = size ? teamSizeLabel(size) : '1';
    setAsking({
      question: `Set Riders to ${riders} on ${them}?`,
      yes: `Yes, change ${n}`,
      doing: 'Changing…',
      run: () =>
        sweep(
          'team-size',
          { class_ids: ids, team_size: size },
          'Could not change the riders on the selected classes.',
          () => ({ text: `Riders is ${riders} on ${classCount(n)}.` }),
        ),
    });
  };
  const askWhose = (value: string) => {
    const to = choices.find((c) => (c.id ?? 'open') === value)!;
    const [They, their] = n === 1 ? ['It', 'its code'] : ['They', 'their codes'];
    setAsking({
      question: to.code
        ? `Make ${them} ${to.code}’s? ${They} move${n === 1 ? 's' : ''} to ${to.code}’s divisions and events of the same names${givesCodes.has(to.code) ? `, with ${their} off ${to.code}’s list` : ''}.`
        : `Make ${them} open? ${They} will have no association code, and will be in no association’s results file.`,
      yes: `Yes, change ${n}`,
      doing: 'Changing…',
      run: () =>
        sweep(
          'association',
          { class_ids: ids, association_id: to.id },
          'Could not change whose the selected classes are.',
          (_, now) => givenTo(to.code, now.filter((c) => ids.includes(c.id)).map(classIs), givesCodes),
        ),
    });
  };

  // The ones a sweep leaves alone: it would take their entries too, which is for a
  // class's own Remove to ask about.
  const entered = picked.filter((c) => c.entry_count).length;
  const losing = picked.filter((c) => goesWith(c).length > 0).length;
  function removePicked() {
    const run = () =>
      sweep('bulk-delete', { class_ids: ids }, 'Could not remove the selected classes.', () => ({
        text: `Removed ${classCount(n)}.`,
      }));
    fresh();
    if (losing === 0) return void run();
    setAsking({
      question: `Remove ${classCount(n)}? ${losing === n ? (n === 1 ? 'It has' : 'They have') : `${losing} of them ${losing === 1 ? 'has' : 'have'}`} a fee, a judging card or a pattern set, which ${n === 1 ? 'goes too' : 'go with them'}.`,
      yes: `Yes, remove ${n}`,
      doing: 'Removing…',
      danger: true,
      run,
    });
  }

  async function remove(cls: Row) {
    fresh();
    const failed = `Could not remove ${cls.name}.`;
    setBusy(true);
    changes.setProblem(null);
    try {
      await saveJson(`/api/shows/${showId}/classes/${cls.id}`, 'DELETE', undefined, failed);
      setSaid({ text: `Removed ${hashLabel(cls)}.` });
    } catch (e) {
      changes.setProblem({ id: cls.id, message: messageOf(e, failed) });
    }
    await reload();
    setBusy(false);
  }

  /** One class's association or its code, from its own row. */
  async function give(cls: Row, to: Whose, code?: string | null) {
    fresh();
    const failed = `Could not change whose class ${cls.name} is.`;
    setBusy(true);
    changes.setProblem(null);
    try {
      await saveJson(
        `/api/shows/${showId}/classes/association`,
        'POST',
        { class_ids: [cls.id], association_id: to.id, ...(code !== undefined && { association_class_code: code }) },
        failed,
      );
    } catch (e) {
      changes.setProblem({ id: cls.id, message: messageOf(e, failed) });
    }
    await reload();
    setBusy(false);
  }

  async function drop({ source, destination }: DropResult) {
    // A class is dragged within its day; another day's is a move, asked about.
    if (!destination || destination.droppableId !== source.droppableId || destination.index === source.index) return;
    fresh();
    const order = moved(classes, source.droppableId, source.index, destination.index);
    const numbers = runningNumbers(order);
    const failed = 'Could not save the new order.';
    // Shown in its new place at once, with the numbers that gives.
    setClasses(() =>
      order.map((c, i) => ({ ...c, sort_order: i + 1, class_number: manualNumbers ? c.class_number : numbers[i] })),
    );
    try {
      await saveJson(`/api/shows/${showId}/classes/reorder`, 'POST', { class_ids: order.map((c) => c.id) }, failed);
    } catch (e) {
      setError(messageOf(e, failed));
      await reload();
    }
  }

  const listOf = new Map(catalogs.filter((l) => l.gives_codes).map((l) => [l.association_id, l]));
  const days: [string, string][] = dates.map((d) => [d, formatClassDate(d)]);
  const short = rows.filter((c) => lacksCode(classIs(c), givesCodes)).length;

  return (
    <div className="space-y-3">
      {filters && (
        <div className="flex flex-wrap items-end gap-3 text-xs" style={{ color: COLORS.text }}>
          {(
            [
              ['Filter by division', 'All divisions', lists.divisions, division, setDivision],
              ['Filter by event', 'All events', lists.events, event, setEvent],
            ] as const
          ).map(([label, all, list, value, set]) => (
            <label key={label}>
              <span className="font-medium">{label}</span>
              <select
                value={value}
                onChange={(e) => narrow(set)(e.target.value)}
                className="mt-1 block max-w-[14rem] rounded border px-2 py-1.5 text-sm"
                style={{ borderColor: COLORS.border }}
              >
                <option value={ALL}>{all}</option>
                {[...chosenAxisRows([...list]).sort(byName), ...list.filter((r) => !chosenAxisRows([r]).length)].map(
                  (r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ),
                )}
              </select>
            </label>
          ))}
          {groups.length > 1 && (
            <label>
              <span className="font-medium">Filter by association</span>
              <select
                value={group?.key ?? ALL}
                onChange={(e) => narrow(setGroupKey)(e.target.value)}
                className="mt-1 block rounded border px-2 py-1.5 text-sm"
                style={{ borderColor: COLORS.border }}
              >
                <option value={ALL}>All classes</option>
                {groups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.label} ({g.count})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="grow min-w-[10rem]">
            <span className="font-medium">Find on the schedule</span>
            <input
              type="search"
              value={query}
              onChange={(e) => narrow(setQuery)(e.target.value)}
              placeholder={codes ? 'Name, number, code or day' : 'Name, number or day'}
              className="mt-1 block w-full rounded border px-2 py-1.5 text-sm"
              style={{ borderColor: COLORS.border }}
            />
          </label>
          <span className="pb-2" style={{ color: COLORS.muted }}>
            {shown.length === classes.length
              ? classCount(classes.length)
              : `${shown.length} of ${classCount(classes.length)}`}
          </span>
        </div>
      )}

      {short > 0 && (
        <p className="text-xs" style={{ color: COLORS.muted }}>
          {classCount(short)} {short === 1 ? 'has' : 'have'} no code. Press <strong>No code</strong> on{' '}
          {short === 1 ? 'its' : 'a'} row to pick it off the association&rsquo;s list.
        </p>
      )}

      {n > 0 && (
        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded border px-3 py-2 text-sm"
          role="group"
          aria-label="The selected classes"
          style={{ borderColor: 'var(--warning-border)', backgroundColor: 'var(--warning-bg)', color: COLORS.text }}
        >
          <span>
            <strong>{n}</strong> selected
          </span>
          {asking ? (
            <ConfirmLine
              label="Confirm the change to the selected classes"
              question={asking.question}
              yes={busy ? asking.doing : asking.yes}
              danger={asking.danger}
              busy={busy}
              onYes={() => void asking.run()}
              onCancel={() => setAsking(null)}
            />
          ) : (
            <>
              {several && (
                <>
                  <PickTo label="Repeat on" first="Pick a day…" options={days} disabled={busy} onPick={askRepeat} />
                  <PickTo label="Move to" first="Pick a day…" options={days} disabled={busy} onPick={askDay} />
                </>
              )}
              {rings.length > 1 && (
                <PickTo
                  label="Ring"
                  first="Pick a ring…"
                  options={rings.map((r) => [r.id, r.name])}
                  disabled={busy}
                  onPick={askRing}
                />
              )}
              <PickTo
                label="Riders"
                first="Pick…"
                options={[['1', '1'], ...TEAM_SIZE_CHOICES.map((s): [string, string] => [String(s), teamSizeLabel(s)])]}
                disabled={busy}
                onPick={askRiders}
              />
              {associations.length > 0 && (
                <PickTo
                  label="Association"
                  first="Pick…"
                  options={choices.map((c) => [c.id ?? 'open', whoseOption(c.code)])}
                  disabled={busy}
                  onPick={askWhose}
                />
              )}
              {/* Kept apart, at the end: Remove takes the ticked classes off at once. */}
              <span className="flex grow flex-wrap justify-between gap-2">
                <ExportButton
                  organization={showName}
                  list="Classes"
                  count={classCount}
                  columns={[
                    ['Day', (c) => c.class_date],
                    ['Number', (c) => c.class_number || null],
                    ['Association', (c) => c.association_code ?? null],
                    ['Code', (c) => c.code],
                    ['Class', (c) => c.name],
                    ['Division', (c) => c.division],
                    ['Event', (c) => c.event],
                  ]}
                  rows={picked}
                />
                <button
                  type="button"
                  onClick={removePicked}
                  disabled={busy || entered > 0}
                  className="rounded border px-3 py-1.5 text-sm disabled:opacity-50"
                  style={{ borderColor: 'var(--error)', color: 'var(--error)', backgroundColor: COLORS.bg }}
                >
                  Remove {classCount(n)}
                </button>
              </span>
              {entered > 0 && (
                <span className="basis-full text-xs" style={{ color: COLORS.muted }}>
                  {entered === n
                    ? n === 1
                      ? 'It has'
                      : 'They have'
                    : `${entered} of them ${entered === 1 ? 'has' : 'have'}`}{' '}
                  entries, so untick {entered === 1 ? 'it' : 'them'} to remove the rest, or remove a class on its own
                  row.
                </span>
              )}
            </>
          )}
        </div>
      )}

      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      {said && !error && (
        <p
          className="text-sm"
          role="status"
          style={{ color: said.short ? 'var(--text-deep)' : 'var(--success-strong)' }}
        >
          {said.text}
        </p>
      )}
      {shown.length === 0 && (
        <p className="text-sm" style={{ color: COLORS.muted }}>
          No class on the schedule matches.
        </p>
      )}

      {shown.length > 0 && (
        <div>
          <div className="@container">
            <div
              className={`${ROW_LAYOUT} px-1 pb-1 text-xs`}
              style={{ '--class-columns': columns, color: COLORS.muted } as React.CSSProperties}
            >
              <label className="flex items-center gap-2">
                <TickBox
                  rows={shown}
                  has={ticks.has}
                  onToggle={() => {
                    fresh();
                    ticks.toggleAll();
                  }}
                  label={narrowed ? `Select the ${shown.length} shown` : 'Select every class'}
                />
                <span aria-hidden="true" className="@4xl:hidden">
                  Select {narrowed ? `the ${shown.length} shown` : 'every class'}
                </span>
              </label>
              {['Number', saysWhose && 'Association', codes && 'Code', 'Class', 'Division', 'Event', ''].map(
                (heading, i) =>
                  heading !== false && (
                    <span key={i} aria-hidden="true" className="hidden @4xl:block">
                      {heading}
                    </span>
                  ),
              )}
            </div>
          </div>
          <DragDropContext onDragEnd={(result) => void drop(result)}>
            {byDay(shown).map(([day, its]) => (
              <section key={day} aria-label={formatClassDate(day)}>
                <h3
                  className="flex flex-wrap items-center gap-2 border-t px-1 py-1.5 text-xs font-semibold"
                  style={{ borderColor: COLORS.border, backgroundColor: 'var(--bg-subtle)', color: COLORS.text }}
                >
                  <TickBox
                    rows={its}
                    has={ticks.has}
                    onToggle={() => {
                      fresh();
                      ticks.toggleRows(its);
                    }}
                    label={`Select every class on ${formatClassDate(day)}`}
                  />
                  {formatClassDate(day)}
                  <span className="font-normal" style={{ color: COLORS.muted }}>
                    {narrowed ? `${its.length} shown` : classCount(its.length)}
                    {rings.length > 1 && ` · ${ringSplit(its, rings)}`}
                    {!narrowed && its.length > 1 && ' · drag to reorder'}
                  </span>
                </h3>
                <Droppable droppableId={day} isDropDisabled={narrowed}>
                  {(list) => (
                    <ul ref={list.innerRef} {...list.droppableProps}>
                      {its.map((c, index) => (
                        <Draggable key={c.id} draggableId={c.id} index={index} isDragDisabled={narrowed}>
                          {(provided, { isDragging }) => (
                            <ClassRow
                              cls={c}
                              division={c.division}
                              event={c.event}
                              columns={columns}
                              whose={saysWhose}
                              codes={codes}
                              choices={choices}
                              givesCodes={givesCodes}
                              list={listOf.get(c.association_id ?? '')}
                              rings={rings}
                              ticked={ticks.has(c.id)}
                              onTick={() => {
                                fresh();
                                ticks.toggle(c.id);
                              }}
                              manualNumbers={manualNumbers}
                              numberShared={shared?.has(c.class_number) ?? false}
                              changes={changes}
                              busy={busy}
                              onWhose={(to) => void give(c, to)}
                              onCode={(code) =>
                                void give(c, { id: c.association_id ?? null, code: c.association_code ?? null }, code)
                              }
                              onRemove={() => void remove(c)}
                              highlighted={pointOut.includes(c.id)}
                              provided={provided}
                              draggable={!narrowed}
                              isDragging={isDragging}
                            />
                          )}
                        </Draggable>
                      ))}
                      {list.placeholder}
                    </ul>
                  )}
                </Droppable>
              </section>
            ))}
          </DragDropContext>
          {(narrowed || manualNumbers) && (
            <p className="mt-2 text-xs" style={{ color: COLORS.muted }}>
              {narrowed
                ? 'Show every class to drag them into a new running order.'
                : 'Dragging a class changes its place in the running order, not its number.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
