'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useRegisterStepAutosave } from '../_lib/StepAutosave';
import FoldingSection from '@/components/FoldingSection';
import AssociationNamesPicker from '@/components/show-rules/AssociationNamesPicker';
import ExportButton from '@/components/show-rules/ExportButton';
import ListCsvUpload from '@/components/show-rules/ListCsvUpload';
import { AddChip, type RulesOwner } from '@/components/show-rules/parts';
import { useAddQueue } from '@/components/show-rules/useAddQueue';
import { useRowTicks } from '@/components/show-rules/useRowTicks';
import { listSummary } from '@/lib/fold-summary';
import { errorMessage } from '@/lib/api-error';
import { UNASSIGNED_LABEL, chosenAxisRows } from '@/lib/class-order';
import { listsOf } from '@/lib/company-associations';
import { divisionKey, divisionLabel } from '@/lib/division-label';
import type { ListCsvRow } from '@/lib/list-csv';

/**
 * The divisions and events this show runs (setup step, 2026-12-02).
 *
 * Two lists, each built the same way: open its *Add* panel at the top and
 * click a name on the organization's own list, or type one of the show's own.
 * Both are the show's own rows — `divisions` and `disciplines` ("events" on
 * screen) — and the Class Builder's grid draws exactly these, an event per
 * column and a division per row.
 *
 * **The step offers the organization's names only** (2026-12-15, the owner's
 * call): the chips are the organization's own divisions and events, from its
 * Divisions & Events page, that the show does not have yet. They were the show
 * type's standard list until then. A show made on Step 1 starts with all of them, so
 * the chips matter for a show read off its bill, or one older than its
 * organization's lists.
 *
 * **The Add panel folds away** once a list has rows, so a show that is set up
 * reads as its two lists rather than as two catalogues. It starts open on a
 * list that is still empty. **Each whole section folds too**, down to its
 * heading and count.
 *
 * **A name saves on the click**, the same as a square of the Class Builder's
 * grid: there is nothing to fill in about a name, so a Save button would only
 * be a second press. Clicks are queued and sent one request at a time, each
 * carrying every name queued so far, so a run of quick clicks cannot race the
 * endpoint's duplicate check and leaving the step waits for the queue.
 *
 * **Every row can be renamed and removed.** A rename carries to the classes
 * the grid named after the old name ("Halter Open"); a class named by hand
 * keeps its own. Removing a row nothing uses is one click. Removing one with
 * classes asks first and takes those classes with it — unless anybody has
 * entered one, which the endpoint refuses by name (`grid_names.py`).
 *
 * **Division ages** (migration 212) are typed beside each division and saved
 * together — the one thing on the step that is typed rather than clicked — by
 * *Save ages* or on the way out of the step. Wherever one is typed it is a
 * requirement an entry's rider must meet (`backend/division_ages.py`), counted
 * as the division's Entry Requirements say.
 *
 * **The same editor keeps an organization's own lists** (`ListsEditor`, the
 * Divisions & Events page, `/admin/divisions-events`, migration 225), which
 * every new show starts with and its per-division and per-event rules point at.
 * A `ListStore` says where a change goes: a show's rows one endpoint at a time,
 * or the organization's two lists saved whole. Removing one of an organization's
 * rows takes the rules set for it too, and the classes in it on its Classes tab,
 * asked about first as a show's are. A store that can add rows with their ages
 * (`addRows`) also takes a CSV file per list (`ListCsvUpload`), and offers the
 * own names of each of its `associations` (`AssociationNamesPicker`,
 * 2026-12-27): the organization's does both. With `exportFor` its rows can be
 * ticked and saved as an Excel file (`ExportButton`, 2026-12-28).
 */

export type DivisionRow = {
  id: string;
  name: string;
  class_count?: number | null;
  age_min?: number | null;
  age_max?: number | null;
};

export type EventRow = {
  id: string;
  name: string;
  class_count?: number | null;
};

type Row = DivisionRow | EventRow;
export type Axis = 'division' | 'event';

/**
 * Where the lists are kept. Each change resolves once saved, or throws an Error
 * whose message says why not.
 */
export type ListStore = {
  /** One list as saved now, or null when it could not be read. */
  load: (axis: Axis) => Promise<Row[] | null>;
  /** Adds names to a list. A new division goes under every event in `eventIds`
   *  (a show's grid). */
  add: (axis: Axis, names: string[], eventIds: string[]) => Promise<void>;
  rename: (axis: Axis, row: Row, name: string) => Promise<void>;
  /** `withClasses`: take the row's classes too (a show's, once confirmed). */
  remove: (axis: Axis, row: Row, withClasses: boolean) => Promise<void>;
  saveAges: (division: DivisionRow, ages: { age_min: number | null; age_max: number | null }) => Promise<void>;
  /** Adds rows read off a CSV file or picked on an association's list, a
   *  division with its ages, in one save. Left out, the page offers neither. */
  addRows?: (axis: Axis, rows: ListCsvRow[]) => Promise<void>;
  /** After a list goes from empty to not or back, or classes went with a row:
   *  what the rest of the page shows is out of date. */
  refresh?: () => void;
};

/** "this show" or "your list", where a sentence says where a name is. */
const whereOf = (owner: RulesOwner) => (owner === 'show' ? 'this show' : 'your list');

const NETWORK = 'Network error — please try again.';

/** What a store's thrown Error says, or the fallback. */
const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** A show's lists, one endpoint call per change. */
function showListStore(showId: string, refresh: () => void): ListStore {
  const call = async (url: string, init: RequestInit, fallback: string): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch {
      throw new Error(NETWORK);
    }
    if (!res.ok && res.status !== 204) {
      throw new Error(errorMessage(await res.json().catch(() => null), fallback));
    }
    return res;
  };
  return {
    load: async (axis) => {
      try {
        const res = await fetch(`/api/shows/${showId}/${COPY[axis].path}`, {
          cache: 'no-store',
        });
        if (!res.ok) return null;
        return chosenAxisRows((await res.json()) as Row[]);
      } catch {
        return null;
      }
    },
    add: async (axis, names, eventIds) => {
      // A new division is offered under every event the show has, as the Class
      // Builder always did; a class's own create registers its pair anyway.
      const body = axis === 'division' ? { names, discipline_ids: eventIds } : { names };
      await call(
        `/api/shows/${showId}/${COPY[axis].path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        `Could not add ${names.join(', ')}.`,
      );
    },
    rename: async (axis, row, name) => {
      await call(
        `/api/shows/${showId}/${COPY[axis].path}/${row.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        },
        `Could not rename “${row.name}”.`,
      );
    },
    remove: async (axis, row, withClasses) => {
      const query = withClasses ? '?with_classes=true' : '';
      await call(
        `/api/shows/${showId}/${COPY[axis].path}/${row.id}${query}`,
        { method: 'DELETE' },
        `Could not remove “${row.name}”.`,
      );
    },
    saveAges: async (division, ages) => {
      await call(
        `/api/shows/${showId}/divisions/${division.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ages),
        },
        `Could not save the ages for ${division.name}.`,
      );
    },
    refresh,
  };
}
type Ages = { min: string; max: string };
type Renaming = { axis: Axis; id: string; draft: string };

const COPY: Record<
  Axis,
  {
    title: string;
    singular: string;
    plural: string;
    path: string;
    blurb: string;
    /** An organization's list: what it is for. */
    companyBlurb: string;
    placeholder: string;
    /** Above the chips: the organization's own names (a show's step). */
    libraryHeading: string;
  }
> = {
  division: {
    title: 'Divisions',
    singular: 'division',
    plural: 'divisions',
    path: 'divisions',
    blurb:
      'Who a class is for — Open, Amateur, Youth 14-18, Walk-Trot, Lead Line. Each is a row of the Class Builder’s grid.',
    companyBlurb:
      'Who your classes are for — Open, Amateur, Youth 14-18, Walk-Trot. A class added on the Classes tab adds its division here. Every new show starts with these, and the rules you set per division point at them.',
    placeholder: 'e.g. Jr. 13 & Under',
    libraryHeading: 'Select from your organization’s divisions',
  },
  event: {
    title: 'Events',
    singular: 'event',
    plural: 'events',
    path: 'disciplines',
    blurb:
      'What is shown — Halter, Showmanship, Western Pleasure, Trail, Barrel Racing. Each is a column of the Class Builder’s grid.',
    companyBlurb:
      'What your shows run — Halter, Showmanship, Western Pleasure, Trail. A class added on the Classes tab adds its event here. Every new show starts with these, and the rules you set per event point at them.',
    placeholder: 'e.g. Keyhole Race',
    libraryHeading: 'Select from your organization’s events',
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

/** How a name is matched against the show's rows — what each bulk endpoint
 *  dedupes on, or stricter: "Jr." is "Jr" (`division_key`), and an event is
 *  matched on case and surrounding space, as the Class Builder always has. */
function keyFor(axis: Axis, name: string): string {
  return axis === 'division' ? divisionKey(name) : name.trim().toLowerCase();
}

/** A name as typed, tidied: trimmed, inner runs of space made one. */
const tidy = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Why a name cannot be one of the list's rows, or null. `except` is the row
 *  being renamed, which may keep or respell its own name. */
function nameProblem(owner: RulesOwner, axis: Axis, name: string, rows: Row[], except?: string): string | null {
  if (!name) return `${axis === 'event' ? 'An' : 'A'} ${COPY[axis].singular} needs a name.`;
  const key = keyFor(axis, name);
  const held = rows.find((r) => r.id !== except && keyFor(axis, r.name) === key);
  if (held) return `“${held.name}” is already on ${whereOf(owner)}.`;
  if (key === keyFor(axis, UNASSIGNED_LABEL)) {
    return `“${UNASSIGNED_LABEL}” is kept for classes a show bill gave no ${COPY[axis].singular} — pick another name.`;
  }
  return null;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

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

/** A show's Divisions & Events step. */
export default function DivisionsEventsClient({
  showId,
  initialDivisions,
  initialEvents,
  offeredDivisions,
  offeredEvents,
}: {
  showId: string;
  /** The show's own rows, the importer's "Unassigned" placeholder left out. */
  initialDivisions: DivisionRow[];
  initialEvents: EventRow[];
  /** The organization's own names, alphabetical: offered as chips. */
  offeredDivisions: string[];
  offeredEvents: string[];
}) {
  const router = useRouter();
  const store = useMemo(() => showListStore(showId, () => router.refresh()), [showId, router]);
  return (
    <ListsEditor
      owner="show"
      store={store}
      initialDivisions={initialDivisions}
      initialEvents={initialEvents}
      offeredDivisions={offeredDivisions}
      offeredEvents={offeredEvents}
    />
  );
}

/** A division list and an event list: a show's (`DivisionsEventsClient`) or an
 *  organization's, by its `store`. */
export function ListsEditor({
  owner,
  store,
  initialDivisions,
  initialEvents,
  offeredDivisions = [],
  offeredEvents = [],
  startOpen = false,
  associations = [],
  exportFor,
  only,
}: {
  owner: RulesOwner;
  store: ListStore;
  initialDivisions: DivisionRow[];
  initialEvents: EventRow[];
  /** Names to offer as chips, alphabetical: none on the organization's page. */
  offeredDivisions?: string[];
  offeredEvents?: string[];
  /** Both lists open at first: a page of their own. A setup step starts
   *  them folded. */
  startOpen?: boolean;
  /** The associations whose own names are offered, by code; needs `addRows`. */
  associations?: string[];
  /** An organization whose lists can be ticked and exported, by the name its file
   *  goes under. Left out on a show's step, which has no boxes to tick. */
  exportFor?: string;
  /** One list alone, for a page that tabs between them; left out, both. The
   *  editor stays mounted across tabs, so what is typed in one survives. */
  only?: Axis;
}) {
  const [divisions, setDivisions] = useState<DivisionRow[]>(() => [...initialDivisions].sort(byName));
  const [events, setEvents] = useState<EventRow[]>(() => [...initialEvents].sort(byName));
  // Read after an await, where the render's own lists may be a click behind.
  const divisionsRef = useRef(divisions);
  divisionsRef.current = divisions;
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const rowsOf = (axis: Axis): Row[] => (axis === 'division' ? divisionsRef.current : eventsRef.current);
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
  // Both lists save as each change is made, so on a setup step they start
  // folded (`FoldingSection`). Divisions is held here because *Save ages*
  // folds it.
  const [divisionsOpen, setDivisionsOpen] = useState(startOpen);
  const [savingAges, setSavingAges] = useState(false);
  const [agesNotice, setAgesNotice] = useState<string | null>(null);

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

  async function post(axis: Axis, names: string[]) {
    setError(axis, null);
    try {
      await store.add(
        axis,
        names,
        eventsRef.current.map((e) => e.id),
      );
    } catch (e) {
      setError(axis, messageOf(e, `Could not add ${names.join(', ')}.`));
      return;
    }
    await reload(axis);
  }

  const divisionQueue = useAddQueue<string>((names) => post('division', names));
  const eventQueue = useAddQueue<string>((names) => post('event', names));

  /** Rows read off a CSV file or picked on an association's list, in one save.
   *  A refusal is thrown back to be said beside them. */
  const uploadTo = (axis: Axis) =>
    store.addRows
      ? async (rows: ListCsvRow[]) => {
          setError(axis, null);
          await store.addRows!(axis, rows);
          await reload(axis);
        }
      : undefined;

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
        // The classes went too: the other list's counts and the Class
        // Builder's tick are out of date.
        await reload(axis === 'division' ? 'event' : 'division');
        store.refresh?.();
      }
    } catch (e) {
      setError(axis, messageOf(e, `Could not remove “${row.name}”.`));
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
    const problem = nameProblem(owner, open.axis, name, rowsOf(open.axis), row.id);
    if (problem) {
      setError(open.axis, problem);
      return false;
    }
    setSavingRename(true);
    setError(open.axis, null);
    try {
      await store.rename(open.axis, row, name);
    } catch (e) {
      setError(open.axis, messageOf(e, `Could not rename “${row.name}”.`));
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
      const problem = agesProblem(d.name, ages[d.id] ?? EMPTY_AGES);
      if (problem) {
        setError('division', problem);
        setDivisionsOpen(true);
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
          setError('division', messageOf(e, `Could not save the ages for ${d.name}.`));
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
    // Saved, the section folds to its line, which shows the ages now; refused,
    // it opens on the reason. Alone on a tab it stays open: folded, the tab
    // would look empty.
    setDivisionsOpen(only ? true : !ok);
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
            aria-label={`New name for ${row.name}`}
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
              {owner === 'show'
                ? `Its ${classesText(used)} named after it in the Class Builder are renamed to match.`
                : 'Classes on your Classes tab that are named after it are renamed to match.'}
            </span>
          )}
        </form>
      );
    }
    const used = row.class_count ?? 0;
    return (
      <>
        <span style={{ color: COLORS.text }}>{row.name}</span>
        {label && label !== row.name && (
          <span className="block text-xs" style={{ color: COLORS.muted }}>
            Shows as {label}
          </span>
        )}
        {used > 0 && (
          <span className="block text-xs" style={{ color: COLORS.muted }}>
            In {classesText(used)}
          </span>
        )}
        {confirming === row.id && (
          <span
            className="mt-1 flex items-center gap-2 flex-wrap text-xs"
            role="group"
            aria-label={`Remove ${row.name}?`}
          >
            <span style={{ color: COLORS.text }}>
              Remove {row.name} and its {classesText(used)}?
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
          aria-label={`Rename ${row.name}`}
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
          aria-label={`Remove ${row.name}`}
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

  return (
    <div className="space-y-5">
      {only !== 'event' && (
        <AxisCard
          owner={owner}
          axis="division"
          rows={divisions}
          names={divisions.map((d) => {
            const saved = savedAges[d.id] ?? EMPTY_AGES;
            const [min, max] = [age(saved.min), age(saved.max)].map((n) => (Number.isNaN(n) ? null : n));
            return divisionLabel(d.name, min, max);
          })}
          open={divisionsOpen}
          onToggle={() => setDivisionsOpen((prev) => !prev)}
          library={offeredDivisions}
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
              {exportFor && (
                // Headed as the upload's template is: saved as CSV, the file goes back in.
                <ExportButton
                  organization={exportFor}
                  list={COPY.division.title}
                  count={countOf('division')}
                  columns={[
                    ['Division', (d) => d.name],
                    ['Rider Age From', (d) => typedAge(ages[d.id]?.min)],
                    ['Rider Age To', (d) => typedAge(ages[d.id]?.max)],
                  ]}
                  rows={divisionTicks.picked}
                />
              )}
              <div className="relative overflow-x-auto">
                <table className="text-sm w-full">
                  <thead>
                    <tr className="text-xs text-left" style={{ color: COLORS.muted }}>
                      {exportFor && (
                        <th className="pr-2 pb-1 w-6">
                          <input
                            type="checkbox"
                            checked={divisionTicks.all}
                            onChange={divisionTicks.toggleAll}
                            aria-label="Select every division"
                          />
                        </th>
                      )}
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
                        <tr key={d.id} className="border-t align-top" style={{ borderColor: COLORS.soft }}>
                          {exportFor && (
                            <td className="pr-2 py-1.5">
                              <input
                                type="checkbox"
                                checked={divisionTicks.has(d.id)}
                                onChange={() => divisionTicks.toggle(d.id)}
                                aria-label={`Select ${d.name}`}
                              />
                            </td>
                          )}
                          <td className="pr-4 py-1.5">{nameCell('division', d, label)}</td>
                          <td className="pr-2 py-1.5">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={120}
                              value={typed.min}
                              onChange={(e) => setAge(d.id, { min: e.target.value })}
                              aria-label={`Rider age from, ${d.name}`}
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
                              aria-label={`Rider age to, ${d.name}`}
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

      {only !== 'division' && (
        <AxisCard
          owner={owner}
          axis="event"
          rows={events}
          names={events.map((e) => e.name)}
          defaultOpen={startOpen}
          library={offeredEvents}
          upload={uploadTo('event')}
          associations={associations}
          pending={eventQueue.pending}
          onAdd={eventQueue.enqueue}
          error={errors.event}
          setError={(m) => setError('event', m)}
        >
          {events.length > 0 && (
            <>
              {exportFor && (
                <ExportButton
                  organization={exportFor}
                  list={COPY.event.title}
                  count={countOf('event')}
                  columns={[['Event', (e) => e.name]]}
                  rows={eventTicks.picked}
                />
              )}
              <div>
                {exportFor && (
                  <div className="flex items-center gap-3 pb-1 text-xs" style={{ color: COLORS.muted }}>
                    <input
                      type="checkbox"
                      checked={eventTicks.all}
                      onChange={eventTicks.toggleAll}
                      aria-label="Select every event"
                    />
                    Event
                  </div>
                )}
                {/* `data-rows`: lit under the pointer on the desktop layout, like
                    the Divisions table above it (see `globals.css`). */}
                <ul data-rows>
                  {events.map((e) => (
                    <li
                      key={e.id}
                      className="flex items-start gap-3 py-1.5 border-t text-sm"
                      style={{ borderColor: COLORS.soft }}
                    >
                      {exportFor && (
                        <input
                          type="checkbox"
                          checked={eventTicks.has(e.id)}
                          onChange={() => eventTicks.toggle(e.id)}
                          aria-label={`Select ${e.name}`}
                          className="mt-1"
                        />
                      )}
                      <div className="min-w-0 grow">{nameCell('event', e)}</div>
                      {actions('event', e)}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </AxisCard>
      )}
    </div>
  );
}

/**
 * One list, folding to its names (`FoldingSection`): a folding panel to add to
 * it at the top — the organization's names the show does not have yet, a box
 * for a name of its own and, where the store takes them, a CSV file — then
 * what the list has.
 */
function AxisCard({
  owner,
  axis,
  rows,
  names,
  open: sectionOpen,
  onToggle,
  defaultOpen,
  library,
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
  /** Controlled, for a list a save of its own folds; left out, it starts folded. */
  open?: boolean;
  onToggle?: () => void;
  /** Uncontrolled: start open. */
  defaultOpen?: boolean;
  library: string[];
  /** Adds rows read off a CSV file; left out, no upload is offered. */
  upload?: (rows: ListCsvRow[]) => Promise<void>;
  /** The associations whose names are offered above the *Add* panel, by code. */
  associations: string[];
  pending: string[];
  onAdd: (name: string) => void;
  error: string | null;
  setError: (message: string | null) => void;
  children: ReactNode;
}) {
  const copy = COPY[axis];
  const [draft, setDraft] = useState('');
  // Folded until it is opened, on an empty list too (the owner, 2026-12-28).
  const [open, setOpen] = useState(false);
  const have = new Set(rows.map((r) => keyFor(axis, r.name)));
  const queued = new Set(pending.map((n) => keyFor(axis, n)));
  const offered = library.filter((name) => !have.has(keyFor(axis, name)));

  function addTyped() {
    const typed = tidy(draft);
    if (!typed) return;
    const key = keyFor(axis, typed);
    const problem = nameProblem(owner, axis, typed, rows);
    if (problem) {
      setError(problem);
      return;
    }
    if (queued.has(key)) {
      setDraft('');
      return;
    }
    setError(null);
    // A name the organization's list carries is added in the list's spelling.
    onAdd(library.find((name) => keyFor(axis, name) === key) ?? typed);
    setDraft('');
  }

  const panelId = `${axis}-add-panel`;
  const panelTitle = `Add ${copy.plural}`;
  const runs = owner === 'show' ? 'this show runs' : 'your shows run';
  // What an empty list says to do. The panel is folded, so it is named.
  const howToAdd =
    library.length > 0
      ? `open ${panelTitle} above to pick the ones ${runs} from your organization’s list, or to type your own.`
      : !upload
        ? `open ${panelTitle} above to type the ones ${runs}.`
        : associations.length > 0
          ? `pick the ones ${runs} from ${listsOf(associations)} above, or open ${panelTitle} to type your own or upload a CSV file.`
          : `open ${panelTitle} above to type the ones ${runs}, or to upload them from a CSV file.`;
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
      hint={owner === 'show' ? copy.blurb : copy.companyBlurb}
      // Folded, the list by name — or the refusal, since one from leaving the
      // step names a problem in here and a folded section must still say so.
      summary={errorLine || listSummary(names, copy.singular, copy.plural)}
      open={sectionOpen}
      onToggle={onToggle}
      defaultOpen={defaultOpen}
    >
      <div className="space-y-3">
        {upload &&
          associations.map((association) => (
            <AssociationNamesPicker
              key={association}
              association={association}
              axis={axis}
              names={rows.map((r) => r.name)}
              onAdd={upload}
            />
          ))}
        <div className="rounded border" style={{ borderColor: COLORS.border, backgroundColor: COLORS.soft }}>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={panelId}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left"
            style={{ color: COLORS.text }}
          >
            <span aria-hidden="true" className="inline-block w-3">
              {open ? '▾' : '▸'}
            </span>
            {panelTitle}
            {!open && pending.length > 0 && (
              <span className="text-xs font-normal" style={{ color: COLORS.muted }}>
                — adding {pending.length}…
              </span>
            )}
          </button>
          {open && (
            <div id={panelId} className="px-3 pb-3 space-y-3">
              {library.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium" style={{ color: COLORS.text }}>
                    {copy.libraryHeading}
                  </p>
                  {offered.length === 0 ? (
                    <p className="text-xs" style={{ color: COLORS.muted }}>
                      Every {copy.singular} on your organization&rsquo;s list is already on {whereOf(owner)}.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {offered.map((name) => (
                        <AddChip
                          key={name}
                          name={name}
                          adding={queued.has(keyFor(axis, name))}
                          onAdd={() => {
                            setError(null);
                            onAdd(name);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              <form
                className="flex items-end gap-2 flex-wrap"
                onSubmit={(e) => {
                  e.preventDefault();
                  addTyped();
                }}
              >
                <label className="block text-xs" style={{ color: COLORS.text }}>
                  <span className="font-medium">
                    {library.length > 0
                      ? `Add your own ${copy.singular}`
                      : `Add ${axis === 'event' ? 'an' : 'a'} ${copy.singular}`}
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

              {upload && <ListCsvUpload axis={axis} names={rows.map((r) => r.name)} onAdd={upload} />}
            </div>
          )}
        </div>

        {errorLine}

        {rows.length === 0 ? (
          <p className="text-sm" style={{ color: COLORS.muted }}>
            No {copy.plural} yet — {howToAdd}
          </p>
        ) : (
          children
        )}
      </div>
    </FoldingSection>
  );
}
