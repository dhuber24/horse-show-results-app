'use client';

import { useMemo, useRef, useState } from 'react';
import {
  ListsEditor,
  type DivisionRow,
  type EventRow,
  type ListStore,
} from '@/app/admin/shows/[id]/setup/divisions-events/DivisionsEventsClient';
import RulesTabs from '@/components/show-rules/RulesTabs';
import { errorMessage } from '@/lib/api-error';
import { OFFERED_ASSOCIATION } from '@/lib/association-names';
import { alsoDone, type ClassItem, type SaveNote, type Saved } from '@/lib/company-classes';
import { LIST_TABS, LIST_TAB_LABELS, type CompanyShowRules, type ListTab } from '@/lib/show-rules';
import CompanyClassesEditor, { type SaveClasses } from './CompanyClassesEditor';

/** A row with no `id` is new to its list; `association` is whose list it came off. */
type ListsBody = {
  divisions: {
    id?: string;
    name: string;
    age_min: number | null;
    age_max: number | null;
    association?: string;
  }[];
  disciplines: { id?: string; name: string; default_score_type?: string; association?: string }[];
};

type SaveBody = ListsBody | { classes: ClassItem[]; create_missing?: boolean };

/** Makes one save of the page as it stands, and resolves to the page after it. */
type SavePart = (
  saved: Saved,
  body: (page: CompanyShowRules) => SaveBody,
  fallback: string,
) => Promise<CompanyShowRules>;

/** Saves both lists, or the class list, whole (`PUT .../show-rules/{part}`);
 *  resolves to the page as saved. */
async function putPart(
  companyId: string,
  part: 'lists' | 'classes',
  body: SaveBody,
  fallback: string,
): Promise<CompanyShowRules> {
  let res: Response;
  try {
    res = await fetch(`/api/my-company/${companyId}/show-rules/${part}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Network error — please try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(json, fallback));
  return json as CompanyShowRules;
}

/**
 * Every save of the page, one at a time, each built from the page as the last
 * one left it. **The lists and the classes share the one line**: a save sends a
 * whole list, so two at once would each drop what the other added, and a
 * division's save creates classes that a class save after it has to keep.
 * `say` gets what each did besides, for the screen.
 */
export function companySaver(
  companyId: string,
  latest: { current: CompanyShowRules },
  say: (note: SaveNote | null) => void,
): SavePart {
  let line: Promise<unknown> = Promise.resolve();
  return (saved, body, fallback) => {
    const run = line.then(async () => {
      const before = latest.current;
      say(null);
      latest.current = await putPart(companyId, saved === 'lists' ? 'lists' : 'classes', body(before), fallback);
      say(alsoDone(saved, before, latest.current, OFFERED_ASSOCIATION));
      return latest.current;
    });
    line = run.catch(() => undefined);
    return run;
  };
}

const divisionRows = (page: CompanyShowRules): DivisionRow[] =>
  page.divisions.map((d) => ({
    id: d.id,
    name: d.name,
    // Removing one asks first when classes would go with it.
    class_count: page.classes.filter((c) => c.division_id === d.id).length,
    age_min: d.age_min,
    age_max: d.age_max,
  }));
const eventRows = (page: CompanyShowRules): EventRow[] =>
  page.disciplines.map((d) => ({
    id: d.id,
    name: d.name,
    class_count: page.classes.filter((c) => c.discipline_id === d.id).length,
  }));

/** The organization's two lists, saved whole on every change. A CSV file's rows,
 *  or the ones picked on an association's list, go in as one change (`addRows`). */
export function companyListStore(latest: { current: CompanyShowRules }, save: SavePart): ListStore {
  const change = async (to: (lists: ListsBody) => ListsBody): Promise<void> => {
    await save(
      'lists',
      (page) =>
        to({
          divisions: page.divisions.map((d) => ({
            id: d.id,
            name: d.name,
            age_min: d.age_min,
            age_max: d.age_max,
          })),
          disciplines: page.disciplines.map((d) => ({
            id: d.id,
            name: d.name,
            default_score_type: d.default_score_type,
          })),
        }),
      'Could not save your lists.',
    );
  };
  return {
    load: async (axis) => (axis === 'division' ? divisionRows(latest.current) : eventRows(latest.current)),
    add: (axis, names) =>
      change((lists) =>
        axis === 'division'
          ? {
              ...lists,
              divisions: [
                ...lists.divisions,
                ...names.map((name) => ({
                  name,
                  age_min: null,
                  age_max: null,
                })),
              ],
            }
          : {
              ...lists,
              disciplines: [...lists.disciplines, ...names.map((name) => ({ name }))],
            },
      ),
    addRows: (axis, rows) =>
      change((lists) =>
        axis === 'division'
          ? {
              ...lists,
              divisions: [
                ...lists.divisions,
                ...rows.map((r) => ({
                  name: r.name,
                  age_min: r.age_min,
                  age_max: r.age_max,
                  association: r.association,
                })),
              ],
            }
          : {
              ...lists,
              disciplines: [
                ...lists.disciplines,
                ...rows.map((r) => ({
                  name: r.name,
                  default_score_type: r.default_score_type,
                  association: r.association,
                })),
              ],
            },
      ),
    rename: (axis, row, name) =>
      change((lists) =>
        axis === 'division'
          ? {
              ...lists,
              divisions: lists.divisions.map((d) => (d.id === row.id ? { ...d, name } : d)),
            }
          : {
              ...lists,
              disciplines: lists.disciplines.map((d) => (d.id === row.id ? { ...d, name } : d)),
            },
      ),
    remove: (axis, row) =>
      change((lists) =>
        axis === 'division'
          ? {
              ...lists,
              divisions: lists.divisions.filter((d) => d.id !== row.id),
            }
          : {
              ...lists,
              disciplines: lists.disciplines.filter((d) => d.id !== row.id),
            },
      ),
    saveAges: (division, ages) =>
      change((lists) => ({
        ...lists,
        divisions: lists.divisions.map((d) => (d.id === division.id ? { ...d, ...ages } : d)),
      })),
  };
}

/**
 * An organization's own divisions and events (migration 225): typed in, or
 * uploaded from a CSV file per list, with a template for each, or added
 * from APHA's own list (*Add APHA divisions*, *Add APHA events*, 2026-12-27). Every
 * new show starts with these, and the organization's rules per division and per
 * event (Show Rules) point at them. The third tab, *Classes* (migration 248), is
 * the classes in them.
 *
 * **The three follow each other** (the owner, 2026-12-27): a division or an event
 * added creates its classes, and a class added brings its division and event.
 * The save does it, and a line on the tab says what it did.
 *
 * One list at a time, on a tab of its own (2026-12-15, the owner's request).
 * Leaving a tab saves what was left typed on it — ages, or an open rename — as
 * leaving a Show Rules tab does, and each tab opens on the page as last saved.
 */
export default function CompanyListsClient({
  companyId,
  initial,
  initialTab = 'divisions',
}: {
  companyId: string;
  initial: CompanyShowRules;
  initialTab?: ListTab;
}) {
  const latest = useRef(initial);
  // Each editor keeps its own rows, and starts from the page as last saved.
  const [start, setStart] = useState(initial);
  const [tab, setTab] = useState<ListTab>(initialTab);
  const [note, setNote] = useState<SaveNote | null>(null);
  const { store, saveClasses } = useMemo(() => {
    const save = companySaver(companyId, latest, setNote);
    const classes: SaveClasses = (change, createMissing = false) =>
      save(
        createMissing ? 'missing' : 'classes',
        (page) => ({ classes: change(page.classes), create_missing: createMissing }),
        'Could not save your classes.',
      );
    return { store: companyListStore(latest, save), saveClasses: classes };
  }, [companyId]);
  function pick(next: ListTab) {
    setStart(latest.current);
    setNote(null);
    setTab(next);
  }
  return (
    <RulesTabs
      tabs={LIST_TABS}
      labels={LIST_TAB_LABELS}
      current={tab}
      onPick={pick}
      idPrefix="company-lists"
      label="Divisions & Events"
    >
      {tab === 'classes' ? (
        <CompanyClassesEditor
          companyId={companyId}
          association={OFFERED_ASSOCIATION}
          initial={start}
          save={saveClasses}
          note={note}
        />
      ) : (
        <ListsEditor
          owner="organization"
          store={store}
          initialDivisions={divisionRows(start)}
          initialEvents={eventRows(start)}
          startOpen
          association={OFFERED_ASSOCIATION}
          note={note}
          only={tab === 'divisions' ? 'division' : 'event'}
        />
      )}
    </RulesTabs>
  );
}
