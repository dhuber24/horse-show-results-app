'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRegisterStepAutosave } from '@/app/admin/shows/[id]/setup/_lib/StepAutosave';
import FoldingSection from '@/components/FoldingSection';
import { DifferenceLine, NotOnList, OrganizationNote } from '@/components/OrganizationSetting';
import AddPanel from '@/components/show-rules/AddPanel';
import AssociationNamesPicker from '@/components/show-rules/AssociationNamesPicker';
import ExportButton from '@/components/show-rules/ExportButton';
import ListCsvUpload from '@/components/show-rules/ListCsvUpload';
import OrganizationNamesPicker from '@/components/show-rules/OrganizationNamesPicker';
import type { RulesOwner } from '@/components/show-rules/parts';
import { useAddQueue } from '@/components/show-rules/useAddQueue';
import { useRowTicks } from '@/components/show-rules/useRowTicks';
import { listSummary } from '@/lib/fold-summary';
import { UNASSIGNED_LABEL } from '@/lib/class-order';
import { listsOf } from '@/lib/company-associations';
import { byName, sameOwner, toldApartBy, withWhose, type ListRow, type NoneForShow } from '@/lib/company-lists';
import { divisionKey, divisionLabel } from '@/lib/division-label';
import type { ListCsvRow } from '@/lib/list-csv';
import { listDifferences, listsLine, type OrganizationSettings } from '@/lib/organization-settings';
import { OPEN_LABEL } from '@/lib/show-breed-association';
import { plainName, whoseOption, type Owned } from '@/lib/whose';

/**
 * A list of divisions and a list of events: an organization's (its Divisions & Events
 * page, `/admin/divisions-events`, migration 225) or one show's (the first two tabs of its
 * Divisions, Events & Classes step). Each page shows one list at a time, on a tab, and
 * both work alike (the owner, 2026-12-30). A `ListStore` says where a change goes: the
 * organization's two lists saved whole, or a show's rows one request at a time.
 *
 * **Over each list are the ways to add to it**, folded until they are opened:
 * * *Add your organization's divisions*, on a show: the ones on its organization's page
 *   that are for the show and that it has not got (`OrganizationNamesPicker`);
 * * *Add APHA divisions*, for each association in play: its own names and age splits
 *   (`AssociationNamesPicker`);
 * * *Add your own divisions*: a name typed, or a CSV file of them (`ListCsvUpload`).
 *
 * **Each is one association's, or nobody's** (the owner, 2026-12-29 and 2026-12-30: "no
 * events are shared"; `lib/company-lists.ts`, `lib/whose.ts`), said in the *Association*
 * column: an *Amateur* off APHA's list and one off AQHA's are two rows. A name typed is
 * whose the box beside it says. A show is offered no other association's
 * (`backend/company_list_sources.py`), so an Open show whose organization has only APHA's
 * and AQHA's starts empty, to be given its own. An empty list says so.
 *
 * **What is different from the organization's lists is marked on a show's**
 * (2026-12-30, `lib/organization-settings.ts`): a name that is on neither, off a show bill
 * or typed here, and ages that are not the organization's for that division.
 *
 * **A name saves on the click**: there is nothing to fill in about a name, so a Save button
 * would only be a second press. Clicks are queued and sent one request at a time, each
 * carrying every name queued so far, so a run of quick clicks cannot race the endpoint's
 * duplicate check and leaving the tab waits for the queue.
 *
 * **Every row can be renamed and removed.** A rename carries to the classes called just
 * its event and its division ("Halter Open"); one of any other name keeps its own.
 * Removing a row nothing uses is one click. Removing one with classes asks first and takes
 * those classes with it: on a show, unless anybody has entered one, which the endpoint
 * refuses by name (`grid_names.py`); on an organization's page, with the rules set for it.
 *
 * **Division ages** (migration 212) are typed beside each division and saved together,
 * the one thing here that is typed rather than clicked, by *Save ages* or on leaving the
 * tab. Wherever one is typed it is a requirement an entry's rider must meet
 * (`backend/division_ages.py`), counted as the division's Entry Requirements say.
 *
 * The rows can be ticked and saved as an Excel file (`ExportButton`, 2026-12-28).
 */

export type DivisionRow = ListRow & {
  class_count?: number | null;
  age_min?: number | null;
  age_max?: number | null;
};

export type EventRow = ListRow & {
  class_count?: number | null;
};

type Row = DivisionRow | EventRow;
export type Axis = 'division' | 'event';

/** A name to add, and whose it is to be: an association's, by its code, or nobody's. */
export type NewName = { name: string; association_code: string | null };

/**
 * Where the lists are kept. Each change resolves once saved, or throws an Error
 * whose message says why not.
 */
export type ListStore = {
  /** One list as saved now, or null when it could not be read. */
  load: (axis: Axis) => Promise<Row[] | null>;
  /** Adds names to a list, all one association's, by its code, or nobody's. A new
   *  division goes under every event in `eventIds` (a show's grid). */
  add: (axis: Axis, names: string[], association: string | null, eventIds: string[]) => Promise<void>;
  rename: (axis: Axis, row: Row, name: string) => Promise<void>;
  /** `withClasses`: take the row's classes too (a show's, once confirmed). */
  remove: (axis: Axis, row: Row, withClasses: boolean) => Promise<void>;
  saveAges: (division: DivisionRow, ages: { age_min: number | null; age_max: number | null }) => Promise<void>;
  /** Adds rows read off a CSV file or picked on an association's list, a
   *  division with its ages. `eventIdsOf` has what `add` is given, for each
   *  association. */
  addRows: (axis: Axis, rows: ListCsvRow[], eventIdsOf: (association: string | null) => string[]) => Promise<void>;
  /** After a list goes from empty to not or back: what the rest of the page shows is
   *  out of date. */
  refresh?: () => void;
  /** After names are added, or one changes: what the rows are compared with is. */
  changed?: () => void;
};

/** "this show" or "your list", where a sentence says where a name is. */
const whereOf = (owner: RulesOwner) => (owner === 'show' ? 'this show' : 'your list');

/** What a store's thrown Error says, or the fallback. */
const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

type Ages = { min: string; max: string };
type Renaming = { axis: Axis; id: string; draft: string };

const COPY: Record<
  Axis,
  {
    title: string;
    singular: string;
    plural: string;
    /** What the list is for, by whose it is. */
    blurb: Record<RulesOwner, string>;
    placeholder: string;
  }
> = {
  division: {
    title: 'Divisions',
    singular: 'division',
    plural: 'divisions',
    blurb: {
      show: 'Who this show’s classes are for — Open, Amateur, Youth 14-18, Walk-Trot. Every class is in one, and a class added on the Classes tab adds its division here.',
      organization:
        'Who your classes are for — Open, Amateur, Youth 14-18, Walk-Trot. A class added on the Classes tab adds its division here. The rules you set per division point at these.',
    },
    placeholder: 'e.g. Jr. 13 & Under',
  },
  event: {
    title: 'Events',
    singular: 'event',
    plural: 'events',
    blurb: {
      show: 'What this show runs — Halter, Showmanship, Western Pleasure, Trail. Every class is in one, and a class added on the Classes tab adds its event here.',
      organization:
        'What your shows run — Halter, Showmanship, Western Pleasure, Trail. A class added on the Classes tab adds its event here. The rules you set per event point at these.',
    },
    placeholder: 'e.g. Keyhole Race',
  },
};

const COLORS = {
  text: 'var(--foreground)',
  muted: 'var(--muted)',
  border: 'var(--border)',
  soft: 'var(--bg-subtle)',
  bg: 'var(--surface)',
  accent: 'var(--accent)',
} as const;

/** What a row and a name to add are matched on, as the backend does it: the name, "Jr."
 *  being "Jr" (`division_key`), and whose it is. At a show it is matched without what
 *  tells it apart: AQHA's "Trail (AQHA)" is its Trail. */
function keyFor(owner: RulesOwner, row: Owned): string {
  return `${row.association_code ?? ''}|${divisionKey(owner === 'show' ? plainName(row) : row.name)}`;
}

/** A name as typed, tidied: trimmed, inner runs of space made one. */
const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Why a name cannot be one of the list's rows, or null. `renamed` is the row
 *  being renamed, which may keep or respell its own name. Another association's row
 *  of the name is not in the way. */
function nameProblem(owner: RulesOwner, axis: Axis, wanted: Owned, rows: Row[], renamed?: Row): string | null {
  if (!wanted.name) return `${axis === 'event' ? 'An' : 'A'} ${COPY[axis].singular} needs a name.`;
  const held = rows.find((r) => r.id !== renamed?.id && keyFor(owner, r) === keyFor(owner, wanted));
  if (held) return `“${held.name}” is already on ${whereOf(owner)}.`;
  if (divisionKey(plainName(wanted)) === divisionKey(UNASSIGNED_LABEL)) {
    return `“${UNASSIGNED_LABEL}” is kept for classes a show bill gave no ${COPY[axis].singular} — pick another name.`;
  }
  return null;
}

const asText = (n: number | null | undefined) => (n == null ? '' : String(n));

const agesOf = (rows: DivisionRow[]): Record<string, Ages> =>
  Object.fromEntries(rows.map((d) => [d.id, { min: asText(d.age_min), max: asText(d.age_max) }]));

/** An age as typed: null for blank, NaN for something that is not 1-120. */
function age(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 1 && n <= 120 ? n : Number.NaN;
}

function agesProblem(name: string, ages: Ages): string | null {
  const min = age(ages.min);
  const max = age(ages.max);
  if (Number.isNaN(min) || Number.isNaN(max)) return `${name}: an age is a whole number from 1 to 120.`;
  if (min != null && max != null && min > max) return `${name}: the youngest age is older than the oldest.`;
  return null;
}

const EMPTY_AGES: Ages = { min: '', max: '' };
const sameAges = (a: Ages | undefined, b: Ages | undefined) =>
  (a ?? EMPTY_AGES).min === (b ?? EMPTY_AGES).min && (a ?? EMPTY_AGES).max === (b ?? EMPTY_AGES).max;

const classesText = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;
const countOf = (axis: Axis) => (n: number) => `${n} ${n === 1 ? COPY[axis].singular : COPY[axis].plural}`;

/** What is typed in an age box, for the exported file. */
const typedAge = (value = '') => (value.trim() === '' ? null : Number(value));

/** One of the two lists, for a page that tabs between them. Both are held, since a
 *  division goes under every event and a class is in one of each. */
export default function ListsEditor({
  owner,
  store,
  initialDivisions,
  initialEvents,
  whoseCanBe,
  takenToBe = null,
  offeredDivisions = [],
  offeredEvents = [],
  none,
  organization,
  associations,
  exportFor,
  axis,
  onSaved,
}: {
  owner: RulesOwner;
  store: ListStore;
  initialDivisions: DivisionRow[];
  initialEvents: EventRow[];
  /** The associations a name typed can be for, by code. With none there is nothing to
   *  ask: every one is an open one. */
  whoseCanBe: string[];
  /** Which of them it is until somebody says, or null for none. */
  takenToBe?: string | null;
  /** A show's: the names on its organization's lists that are for it, alphabetical. */
  offeredDivisions?: NewName[];
  offeredEvents?: NewName[];
  /** A show's: said on a list that is empty. */
  none?: Record<Axis, NoneForShow | null>;
  /** A show's: what its rows are compared with. */
  organization?: OrganizationSettings | null;
  /** The associations whose own names are offered, by code. */
  associations: string[];
  /** Whose lists they are, for the name of the file ticked rows are exported to. */
  exportFor: string;
  /** Which list is on screen. */
  axis: Axis;
  /** The two lists as saved, after each change to them. */
  onSaved?: (lists: { divisions: DivisionRow[]; events: EventRow[] }) => void;
}) {
  const [divisions, setDivisions] = useState<DivisionRow[]>(() => [...initialDivisions].sort(byName));
  const [events, setEvents] = useState<EventRow[]>(() => [...initialEvents].sort(byName));
  // Read after an await, where the render's own lists may be a click behind.
  const divisionsRef = useRef(divisions);
  divisionsRef.current = divisions;
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const rowsOf = (axis: Axis): Row[] => (axis === 'division' ? divisionsRef.current : eventsRef.current);
  const whose = { division: toldApartBy(divisions), event: toldApartBy(events) };
  /** A row in words: "Amateur (APHA)" where the list has an Amateur of AQHA's too. */
  const nameOf = (axis: Axis, row: Row) => withWhose(row.name, whose[axis](row));
  const divisionTicks = useRowTicks(divisions);
  const eventTicks = useRowTicks(events);
  const [errors, setErrors] = useState<Record<Axis, string | null>>({
    division: null,
    event: null,
  });
  const [removing, setRemoving] = useState<Set<string>>(new Set());
  /** A row with classes whose Remove was pressed: it asks before going. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [savingRename, setSavingRename] = useState(false);

  const [ages, setAges] = useState<Record<string, Ages>>(() => agesOf(initialDivisions));
  const [savedAges, setSavedAges] = useState<Record<string, Ages>>(() => agesOf(initialDivisions));
  // The one section on its tab, so it starts open, and a refused save opens it again.
  const [sectionOpen, setSectionOpen] = useState(true);
  const [savingAges, setSavingAges] = useState(false);
  const [agesNotice, setAgesNotice] = useState<string | null>(null);

  // Compared as they are typed; ages that cannot be saved are not compared.
  const {
    offList,
    ages: agesDiffer,
    count: different,
  } = listDifferences(organization, {
    divisions: divisions.map(({ id }) => {
      const [age_min, age_max] = [age((ages[id] ?? EMPTY_AGES).min), age((ages[id] ?? EMPTY_AGES).max)];
      return { id, ages: Number.isNaN(age_min) || Number.isNaN(age_max) ? null : { age_min, age_max } };
    }),
    events,
  });

  const saved = useRef(onSaved);
  saved.current = onSaved;
  useEffect(() => {
    saved.current?.({
      divisions: divisions.map((d) => {
        const { min, max } = savedAges[d.id] ?? EMPTY_AGES;
        return { ...d, age_min: age(min), age_max: age(max) };
      }),
      events,
    });
  }, [divisions, events, savedAges]);

  const setError = (axis: Axis, message: string | null) => setErrors((prev) => ({ ...prev, [axis]: message }));

  /** The step ticks on "one of each", so the tab bar and the sidebar are
   *  re-read only when a list goes from empty to not, or back. */
  function refreshIfCrossed(before: number, after: number) {
    if ((before === 0) !== (after === 0)) store.refresh?.();
  }

  /** Re-reads one list after a change: the ids, names and class counts are
   *  the server's, and a name another tab added meanwhile turns up too. */
  async function reload(axis: Axis) {
    const loaded = await store.load(axis);
    if (!loaded) return;
    const rows = [...loaded].sort(byName);
    store.changed?.();
    if (axis === 'division') {
      const fresh = agesOf(rows as DivisionRow[]);
      // A division already on screen keeps whatever is typed against it.
      setAges((prev) => ({ ...fresh, ...prev }));
      setSavedAges((prev) => ({ ...fresh, ...prev }));
      refreshIfCrossed(divisionsRef.current.length, rows.length);
      setDivisions(rows as DivisionRow[]);
    } else {
      refreshIfCrossed(eventsRef.current.length, rows.length);
      setEvents(rows as EventRow[]);
    }
  }

  /** A request for each association's names among them. */
  async function post(axis: Axis, added: NewName[]) {
    setError(axis, null);
    for (const code of new Set(added.map((n) => n.association_code))) {
      const names = added.filter((n) => n.association_code === code).map((n) => n.name);
      const itsEvents = eventsRef.current.filter((e) => sameOwner(e.association_code, code));
      try {
        await store.add(
          axis,
          names,
          code,
          itsEvents.map((e) => e.id),
        );
      } catch (e) {
        setError(axis, messageOf(e, `Could not add ${names.join(', ')}.`));
      }
    }
    await reload(axis);
  }

  const divisionQueue = useAddQueue<NewName>((names) => post('division', names));
  const eventQueue = useAddQueue<NewName>((names) => post('event', names));

  /** Rows read off a CSV file or picked on an association's list. A refusal is thrown
   *  back to be said beside them, and the list read again either way: a show takes each
   *  association's rows on their own. */
  const uploadTo = (axis: Axis) => async (rows: ListCsvRow[]) => {
    setError(axis, null);
    try {
      await store.addRows(axis, rows, (code) =>
        eventsRef.current.filter((e) => sameOwner(e.association_code, code)).map((e) => e.id),
      );
    } finally {
      await reload(axis);
    }
  };

  /** Takes a row off the show. One with classes goes only once confirmed, and
   *  takes its classes with it. */
  async function remove(axis: Axis, row: Row) {
    const withClasses = (row.class_count ?? 0) > 0;
    setError(axis, null);
    setConfirming(null);
    setRemoving((prev) => new Set(prev).add(row.id));
    try {
      await store.remove(axis, row, withClasses);
      if (axis === 'division') {
        refreshIfCrossed(divisionsRef.current.length, divisionsRef.current.length - 1);
        setDivisions((prev) => prev.filter((d) => d.id !== row.id));
        const drop = (prev: Record<string, Ages>) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        };
        setAges(drop);
        setSavedAges(drop);
      } else {
        refreshIfCrossed(eventsRef.current.length, eventsRef.current.length - 1);
        setEvents((prev) => prev.filter((e) => e.id !== row.id));
      }
      if (renaming?.id === row.id) setRenaming(null);
      if (withClasses) {
        // The classes went too: the other list's counts, and what the step says is
        // done, are out of date.
        await reload(axis === 'division' ? 'event' : 'division');
        store.refresh?.();
      }
    } catch (e) {
      setError(axis, messageOf(e, `Could not remove “${nameOf(axis, row)}”.`));
    } finally {
      setRemoving((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    }
  }

  // ── Renaming ───────────────────────────────────────────────────────────────

  /** Saves the open rename, if its name changed. False when something
   *  stopped it, with the reason on screen and the box still open. */
  async function saveRename(): Promise<boolean> {
    const open = renaming;
    if (!open) return true;
    const row = rowsOf(open.axis).find((r) => r.id === open.id);
    const name = tidy(open.draft);
    if (!row || name === row.name) {
      setRenaming(null);
      return true;
    }
    const problem = nameProblem(owner, open.axis, { ...row, name }, rowsOf(open.axis), row);
    if (problem) {
      setError(open.axis, problem);
      return false;
    }
    setSavingRename(true);
    setError(open.axis, null);
    try {
      await store.rename(open.axis, row, name);
    } catch (e) {
      setError(open.axis, messageOf(e, `Could not rename “${nameOf(open.axis, row)}”.`));
      return false;
    } finally {
      setSavingRename(false);
    }
    setRenaming(null);
    await reload(open.axis);
    return true;
  }

  /** Opens a row's name for editing — after saving one already open, so a
   *  second Rename never drops what was typed in the first. */
  async function startRename(axis: Axis, row: Row) {
    if (renaming && !(await saveRename())) return;
    setConfirming(null);
    setError(axis, null);
    setRenaming({ axis, id: row.id, draft: row.name });
  }

  function cancelRename() {
    if (renaming) setError(renaming.axis, null);
    setRenaming(null);
  }

  const renameDirty = () => {
    if (!renaming) return false;
    const row = rowsOf(renaming.axis).find((r) => r.id === renaming.id);
    return row != null && tidy(renaming.draft) !== row.name;
  };

  // Leaving the step saves a rename left open; a refusal stays on the step.
  useRegisterStepAutosave(async () => {
    if (!renameDirty()) return;
    if (!(await saveRename())) throw new Error('The new name was not saved.');
  }, renameDirty);

  // ── Division ages ──────────────────────────────────────────────────────────

  const changedAges = divisions.filter((d) => !sameAges(ages[d.id], savedAges[d.id]));

  function setAge(id: string, patch: Partial<Ages>) {
    setAges((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? EMPTY_AGES), ...patch },
    }));
    setAgesNotice(null);
    setError('division', null);
  }

  /** Saves every division whose ages changed. False when something stopped
   *  it, with the reason on screen. */
  async function saveAges(): Promise<boolean> {
    for (const d of changedAges) {
      const problem = agesProblem(nameOf('division', d), ages[d.id] ?? EMPTY_AGES);
      if (problem) {
        setError('division', problem);
        setSectionOpen(true);
        return false;
      }
    }
    setSavingAges(true);
    setError('division', null);
    const done: Record<string, Ages> = {};
    let ok = true;
    try {
      for (const d of changedAges) {
        const typed = ages[d.id] ?? EMPTY_AGES;
        try {
          await store.saveAges(d, {
            age_min: age(typed.min),
            age_max: age(typed.max),
          });
        } catch (e) {
          setError('division', messageOf(e, `Could not save the ages for ${nameOf('division', d)}.`));
          ok = false;
          break;
        }
        done[d.id] = typed;
      }
    } finally {
      setSavingAges(false);
    }
    const count = Object.keys(done).length;
    if (count > 0) {
      setSavedAges((prev) => ({ ...prev, ...done }));
      setAgesNotice(`Saved the ages for ${count} division${count === 1 ? '' : 's'}.`);
    }
    // Refused, it opens on the reason. Saved, it stays as it is: folded, its tab would
    // look empty.
    if (!ok) setSectionOpen(true);
    return ok;
  }

  // Leaving the step saves the ages typed; a refusal stays on the step with
  // its reason showing. Nothing typed is a no-op, as every step flush must be.
  useRegisterStepAutosave(
    async () => {
      if (changedAges.length === 0) return;
      if (!(await saveAges())) throw new Error('The division ages were not saved.');
    },
    () => changedAges.length > 0,
  );

  // ── Rows ───────────────────────────────────────────────────────────────────

  /** A row's name: as saved, or the box it is being renamed in. */
  function nameCell(axis: Axis, row: Row, label?: string) {
    if (renaming?.id === row.id) {
      const used = row.class_count ?? 0;
      return (
        <form
          className="flex items-center gap-2 flex-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            void saveRename();
          }}
        >
          <input
            type="text"
            value={renaming.draft}
            maxLength={100}
            autoFocus
            onChange={(e) => setRenaming({ ...renaming, draft: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                cancelRename();
              }
            }}
            aria-label={`New name for ${nameOf(axis, row)}`}
            className="w-56 max-w-full border rounded px-2 py-1 text-sm"
            style={{
              borderColor: COLORS.border,
              backgroundColor: COLORS.bg,
              color: COLORS.text,
            }}
          />
          <button
            type="submit"
            disabled={savingRename || !tidy(renaming.draft)}
            className="text-xs rounded px-2.5 py-1 font-medium disabled:opacity-50"
            style={{ backgroundColor: COLORS.text, color: COLORS.soft }}
          >
            {savingRename ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            onClick={cancelRename}
            disabled={savingRename}
            className="text-xs hover:underline disabled:opacity-50"
            style={{ color: COLORS.muted }}
          >
            Cancel
          </button>
          {used > 0 && (
            <span className="basis-full text-xs" style={{ color: COLORS.muted }}>
              Classes on {owner === 'show' ? 'the' : 'your'} Classes tab that are named after it are renamed to match.
            </span>
          )}
        </form>
      );
    }
    const used = row.class_count ?? 0;
    return (
      <>
        <span style={{ color: COLORS.text }}>{row.name}</span>
        {organization && offList.has(row.id) && <NotOnList />}
        {label && label !== row.name && (
          <span className="block text-xs" style={{ color: COLORS.muted }}>
            Shows as {label}
          </span>
        )}
        {agesDiffer[row.id] && <DifferenceLine difference={agesDiffer[row.id]!} />}
        {used > 0 && (
          <span className="block text-xs" style={{ color: COLORS.muted }}>
            In {classesText(used)}
          </span>
        )}
        {confirming === row.id && (
          <span
            className="mt-1 flex items-center gap-2 flex-wrap text-xs"
            role="group"
            aria-label={`Remove ${nameOf(axis, row)}?`}
          >
            <span style={{ color: COLORS.text }}>
              Remove {nameOf(axis, row)} and its {classesText(used)}?
            </span>
            <button
              type="button"
              onClick={() => void remove(axis, row)}
              className="rounded px-2.5 py-1 font-medium"
              style={{
                backgroundColor: 'var(--error)',
                color: 'var(--surface)',
              }}
            >
              Remove it and its {classesText(used)}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="hover:underline"
              style={{ color: COLORS.muted }}
            >
              Cancel
            </button>
          </span>
        )}
      </>
    );
  }

  /** Rename and Remove — hidden while the row's own name is being edited. */
  function actions(axis: Axis, row: Row) {
    if (renaming?.id === row.id) return null;
    const busy = removing.has(row.id);
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <button
          type="button"
          onClick={() => void startRename(axis, row)}
          disabled={busy || savingRename}
          aria-label={`Rename ${nameOf(axis, row)}`}
          className="text-xs rounded border px-2 py-0.5 disabled:opacity-50"
          style={{
            borderColor: COLORS.border,
            color: COLORS.text,
            backgroundColor: COLORS.bg,
          }}
        >
          Rename
        </button>
        <button
          type="button"
          onClick={() => {
            setError(axis, null);
            if ((row.class_count ?? 0) > 0) setConfirming(confirming === row.id ? null : row.id);
            else void remove(axis, row);
          }}
          disabled={busy}
          aria-label={`Remove ${nameOf(axis, row)}`}
          className="text-xs rounded border px-2 py-0.5 disabled:opacity-50"
          style={{
            borderColor: COLORS.border,
            color: 'var(--error)',
            backgroundColor: COLORS.bg,
          }}
        >
          {busy ? 'Removing…' : 'Remove'}
        </button>
      </span>
    );
  }

  /** A row's name for a file, where whose it is has a column of its own. */
  const plainly = (row: Row) => (owner === 'show' ? plainName(row) : row.name);

  // An Open show with no clubs has nothing but open ones.
  const saysWhose =
    owner === 'organization' || whoseCanBe.length > 0 || [...divisions, ...events].some((r) => r.association_code);
  const associationHeading = saysWhose && <th className="pr-4 pb-1 font-normal">Association</th>;
  const associationCell = (row: Row) =>
    saysWhose && (
      <td className="pr-4 py-1.5 whitespace-nowrap" style={{ color: COLORS.muted }}>
        {row.association_code ?? (owner === 'show' ? OPEN_LABEL : '—')}
        {/* Left from an association unchecked on Step 1 since: its classes are given to
            another on the Classes tab. */}
        {owner === 'show' && row.association_code && !whoseCanBe.includes(row.association_code) && (
          <span className="block text-xs" style={{ color: 'var(--warning)' }}>
            Not on this show now
          </span>
        )}
      </td>
    );

  return (
    <div className="space-y-5">
      {organization && rowsOf(axis).length > 0 && (
        <OrganizationNote
          organization={organization.organization}
          count={different[axis]}
          line={listsLine(organization.organization, axis, {
            off: rowsOf(axis).filter((row) => offList.has(row.id)).length,
            ages: axis === 'division' ? divisions.filter((d) => agesDiffer[d.id]).length : 0,
          })}
        />
      )}
      {axis === 'division' && (
        <AxisCard
          owner={owner}
          axis="division"
          rows={divisions}
          names={divisions.map((d) => {
            const saved = savedAges[d.id] ?? EMPTY_AGES;
            const [min, max] = [age(saved.min), age(saved.max)].map((n) => (Number.isNaN(n) ? null : n));
            return divisionLabel(d.name, min, max, whose.division(d));
          })}
          different={different.division}
          open={sectionOpen}
          onToggle={() => setSectionOpen((prev) => !prev)}
          whoseCanBe={whoseCanBe}
          takenToBe={takenToBe}
          library={offeredDivisions}
          none={none?.division}
          upload={uploadTo('division')}
          associations={associations}
          pending={divisionQueue.pending}
          onAdd={divisionQueue.enqueue}
          error={errors.division}
          setError={(m) => setError('division', m)}
        >
          {divisions.length > 0 && (
            <>
              <p className="text-xs" style={{ color: COLORS.muted }}>
                Rider ages typed here are a requirement: a rider outside them cannot enter the division&rsquo;s classes
                online, and the desk is stopped unless the office enters them anyway. Leave both blank for no age limit,
                such as Open. A name that shows ages, such as &ldquo;Youth 14-18&rdquo;, is not checked until they are
                typed here too. How each division counts a rider&rsquo;s age is set on Show Rules, under Entry
                Requirements. Typed ages also print beside the name — &ldquo;Jr. (11-13)&rdquo; — wherever the division
                shows on its own, and on the show bill.
              </p>
              {/* Headed as an upload reads it: saved as CSV, the file goes back in. */}
              <ExportButton
                organization={exportFor}
                list={COPY.division.title}
                count={countOf('division')}
                columns={[
                  ['Association', (d) => d.association_code ?? null],
                  ['Division', plainly],
                  ['Rider Age From', (d) => typedAge(ages[d.id]?.min)],
                  ['Rider Age To', (d) => typedAge(ages[d.id]?.max)],
                ]}
                rows={divisionTicks.picked}
              />
              <div className="relative overflow-x-auto">
                <table className="text-sm w-full">
                  <thead>
                    <tr className="text-xs text-left" style={{ color: COLORS.muted }}>
                      <th className="pr-2 pb-1 w-6">
                        <input
                          type="checkbox"
                          checked={divisionTicks.all}
                          onChange={divisionTicks.toggleAll}
                          aria-label="Select every division"
                        />
                      </th>
                      {associationHeading}
                      <th className="pr-4 pb-1 font-normal">Division</th>
                      <th className="pr-2 pb-1 font-normal whitespace-nowrap">Rider Age from:</th>
                      <th className="pr-4 pb-1 font-normal whitespace-nowrap">Rider Age to:</th>
                      <th className="pb-1 font-normal">
                        <span className="sr-only">Rename or remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {divisions.map((d) => {
                      const typed = ages[d.id] ?? EMPTY_AGES;
                      const min = age(typed.min);
                      const max = age(typed.max);
                      const valid =
                        !Number.isNaN(min) && !Number.isNaN(max) && !(min != null && max != null && min > max);
                      const label = valid ? divisionLabel(d.name, min, max) : d.name;
                      return (
                        <tr
                          key={d.id}
                          className="border-t align-top"
                          style={{
                            borderColor: COLORS.soft,
                            backgroundColor: agesDiffer[d.id] ? 'var(--warning-bg)' : undefined,
                          }}
                        >
                          <td className="pr-2 py-1.5">
                            <input
                              type="checkbox"
                              checked={divisionTicks.has(d.id)}
                              onChange={() => divisionTicks.toggle(d.id)}
                              aria-label={`Select ${nameOf('division', d)}`}
                            />
                          </td>
                          {associationCell(d)}
                          <td className="pr-4 py-1.5">{nameCell('division', d, label)}</td>
                          <td className="pr-2 py-1.5">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={120}
                              value={typed.min}
                              onChange={(e) => setAge(d.id, { min: e.target.value })}
                              aria-label={`Rider age from, ${nameOf('division', d)}`}
                              className="w-16 border rounded px-2 py-1 text-sm"
                              style={{
                                borderColor: valid ? COLORS.border : 'var(--error)',
                              }}
                            />
                          </td>
                          <td className="pr-4 py-1.5">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={120}
                              value={typed.max}
                              onChange={(e) => setAge(d.id, { max: e.target.value })}
                              aria-label={`Rider age to, ${nameOf('division', d)}`}
                              className="w-16 border rounded px-2 py-1 text-sm"
                              style={{
                                borderColor: valid ? COLORS.border : 'var(--error)',
                              }}
                            />
                          </td>
                          <td className="py-1.5 text-right">{actions('division', d)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(changedAges.length > 0 || agesNotice) && (
                <div className="flex items-center gap-3 flex-wrap">
                  {changedAges.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void saveAges()}
                      disabled={savingAges}
                      className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: COLORS.text,
                        color: COLORS.soft,
                      }}
                    >
                      {savingAges ? 'Saving…' : 'Save ages'}
                    </button>
                  )}
                  {agesNotice && changedAges.length === 0 && (
                    <span className="text-sm" role="status" style={{ color: 'var(--success-strong)' }}>
                      {agesNotice}
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </AxisCard>
      )}

      {axis === 'event' && (
        <AxisCard
          owner={owner}
          axis="event"
          rows={events}
          names={events.map((e) => nameOf('event', e))}
          different={different.event}
          open={sectionOpen}
          onToggle={() => setSectionOpen((prev) => !prev)}
          whoseCanBe={whoseCanBe}
          takenToBe={takenToBe}
          library={offeredEvents}
          none={none?.event}
          upload={uploadTo('event')}
          associations={associations}
          pending={eventQueue.pending}
          onAdd={eventQueue.enqueue}
          error={errors.event}
          setError={(m) => setError('event', m)}
        >
          {events.length > 0 && (
            <>
              <ExportButton
                organization={exportFor}
                list={COPY.event.title}
                count={countOf('event')}
                columns={[
                  ['Association', (e) => e.association_code ?? null],
                  ['Event', plainly],
                ]}
                rows={eventTicks.picked}
              />
              <div className="relative overflow-x-auto">
                <table className="text-sm w-full">
                  <thead>
                    <tr className="text-xs text-left" style={{ color: COLORS.muted }}>
                      <th className="pr-2 pb-1 w-6">
                        <input
                          type="checkbox"
                          checked={eventTicks.all}
                          onChange={eventTicks.toggleAll}
                          aria-label="Select every event"
                        />
                      </th>
                      {associationHeading}
                      <th className="pr-4 pb-1 font-normal">Event</th>
                      <th className="pb-1 font-normal">
                        <span className="sr-only">Rename or remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((e) => (
                      <tr key={e.id} className="border-t align-top" style={{ borderColor: COLORS.soft }}>
                        <td className="pr-2 py-1.5">
                          <input
                            type="checkbox"
                            checked={eventTicks.has(e.id)}
                            onChange={() => eventTicks.toggle(e.id)}
                            aria-label={`Select ${nameOf('event', e)}`}
                          />
                        </td>
                        {associationCell(e)}
                        <td className="pr-4 py-1.5">{nameCell('event', e)}</td>
                        <td className="py-1.5 text-right">{actions('event', e)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </AxisCard>
      )}
    </div>
  );
}

/** One list, folding to its names (`FoldingSection`): the ways to add to it, then what it
 *  has. */
function AxisCard({
  owner,
  axis,
  rows,
  names,
  different,
  open: sectionOpen,
  onToggle,
  whoseCanBe,
  takenToBe,
  library,
  none,
  upload,
  associations,
  pending,
  onAdd,
  error,
  setError,
  children,
}: {
  owner: RulesOwner;
  axis: Axis;
  rows: Row[];
  /** The rows as the folded line names them. */
  names: string[];
  /** How many of them are different from the organization's list. */
  different: number;
  open: boolean;
  onToggle: () => void;
  /** Whose a name typed can be, and is until somebody says (`ListsEditor`). */
  whoseCanBe: string[];
  takenToBe: string | null;
  library: NewName[];
  none?: NoneForShow | null;
  /** Adds rows picked on an association's list or read off a CSV file. */
  upload: (rows: ListCsvRow[]) => Promise<void>;
  /** The associations whose names are offered, by code. */
  associations: string[];
  pending: NewName[];
  onAdd: (name: NewName) => void;
  error: string | null;
  setError: (message: string | null) => void;
  children: ReactNode;
}) {
  const copy = COPY[axis];
  const [draft, setDraft] = useState('');
  const [whose, setWhose] = useState(takenToBe);
  // Folded until it is opened, on an empty list too (the owner, 2026-12-28).
  const [open, setOpen] = useState(false);
  const key = (row: Owned) => keyFor(owner, row);
  const have = new Set(rows.map(key));
  const queued = new Set(pending.map(key));
  /** The rows by the names a list or a file has for them. */
  const plain = rows.map((r) => (owner === 'show' ? { ...r, name: plainName(r) } : r));

  function addTyped() {
    const typed: NewName = { name: tidy(draft), association_code: whose };
    if (!typed.name) return;
    const problem = nameProblem(owner, axis, typed, rows);
    if (problem) {
      setError(problem);
      return;
    }
    if (queued.has(key(typed))) {
      setDraft('');
      return;
    }
    setError(null);
    // A name the organization's list carries is added in the list's spelling.
    onAdd(library.find((name) => key(name) === key(typed)) ?? typed);
    setDraft('');
  }

  const panelTitle = `Add your own ${copy.plural}`;
  const runs = owner === 'show' ? 'this show runs' : 'your shows run';
  // What an empty list says to do. The panels are folded, so they are named.
  const from = [
    ...(library.length > 0 ? [`your organization’s ${copy.plural}`] : []),
    ...(associations.length > 0 ? [listsOf(associations)] : []),
  ].join(' or from ');
  const howToAdd = from
    ? `pick the ones ${runs} from ${from} above, or open ${panelTitle} to type them or upload a CSV file.`
    : `open ${panelTitle} above to type the ones ${runs}, or to upload them from a CSV file.`;
  const empty = `No ${copy.plural} yet`;
  // Shown folded or not: a refusal from leaving the step names a problem in
  // here, and a folded section must still say so.
  const errorLine = error && (
    <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
      {error}
    </p>
  );
  return (
    <FoldingSection
      title={copy.title}
      hint={copy.blurb[owner]}
      // Folded, the list by name — or the refusal, since one from leaving the
      // step names a problem in here and a folded section must still say so.
      summary={
        errorLine ||
        (rows.length === 0 && none ? `${empty}. ${none.why}` : listSummary(names, copy.singular, copy.plural))
      }
      different={different}
      open={sectionOpen}
      onToggle={onToggle}
    >
      <div className="space-y-3">
        <OrganizationNamesPicker
          axis={axis}
          names={library}
          left={library.filter((name) => !have.has(key(name)))}
          whose={whoseCanBe}
          isAdding={(name) => queued.has(key(name))}
          onAdd={(name) => {
            setError(null);
            onAdd({ name: name.name, association_code: name.association_code ?? null });
          }}
        />
        {associations.map((association) => (
          <AssociationNamesPicker
            key={association}
            association={association}
            axis={axis}
            owner={owner}
            names={plain.filter((r) => r.association_code === association).map((r) => r.name)}
            onAdd={upload}
          />
        ))}
        <AddPanel
          title={panelTitle}
          aside={pending.length > 0 ? `adding ${pending.length}…` : null}
          open={open}
          onToggle={() => setOpen(!open)}
        >
          <form
            className="flex items-end gap-2 flex-wrap"
            onSubmit={(e) => {
              e.preventDefault();
              addTyped();
            }}
          >
            {whoseCanBe.length > 0 && (
              <label className="block text-xs" style={{ color: COLORS.text }}>
                <span className="font-medium">Association</span>
                <select
                  value={whose ?? ''}
                  onChange={(e) => setWhose(e.target.value || null)}
                  className="mt-1 block rounded border px-2 py-1.5 text-sm"
                  style={{ borderColor: COLORS.border }}
                >
                  {whoseCanBe.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                  <option value="">{owner === 'show' ? whoseOption() : 'None, your own'}</option>
                </select>
              </label>
            )}
            <label className="block text-xs" style={{ color: COLORS.text }}>
              <span className="font-medium">
                Add {axis === 'event' ? 'an' : 'a'} {copy.singular}
              </span>
              <input
                type="text"
                value={draft}
                maxLength={100}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={copy.placeholder}
                className="mt-1 block w-64 max-w-full border rounded px-2 py-1.5 text-sm"
                style={{
                  borderColor: COLORS.border,
                  backgroundColor: COLORS.bg,
                  color: COLORS.text,
                }}
              />
            </label>
            <button
              type="submit"
              disabled={!draft.trim()}
              className="text-sm rounded px-3 py-1.5 border disabled:opacity-50"
              style={{
                borderColor: COLORS.border,
                color: COLORS.text,
                backgroundColor: COLORS.bg,
              }}
            >
              Add
            </button>
          </form>

          {whoseCanBe.length > 0 && (
            <p className="text-xs" style={{ color: COLORS.muted }}>
              {owner === 'show' ? 'Open is' : 'Your own are'} for classes that are no association&rsquo;s, such as a
              costume class or an all breed one.
            </p>
          )}

          <ListCsvUpload axis={axis} held={plain} associations={whoseCanBe} onAdd={upload} />
        </AddPanel>

        {errorLine}

        {rows.length > 0 ? (
          children
        ) : none ? (
          <div className="text-sm space-y-1" style={{ color: COLORS.muted }}>
            <p>
              {empty}. {none.why}
            </p>
            <p>
              {howToAdd.charAt(0).toUpperCase()}
              {howToAdd.slice(1)} {none.nextTime}
            </p>
          </div>
        ) : (
          <p className="text-sm" style={{ color: COLORS.muted }}>
            {empty} — {howToAdd}
          </p>
        )}
      </div>
    </FoldingSection>
  );
}
