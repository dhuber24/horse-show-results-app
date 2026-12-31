'use client';

import { useMemo, useRef, useState } from 'react';
import ListsEditor, { type DivisionRow, type EventRow, type ListStore } from '@/components/show-rules/ListsEditor';
import RulesTabs from '@/components/show-rules/RulesTabs';
import { errorMessage } from '@/lib/api-error';
import { offeredAssociations } from '@/lib/company-associations';
import { alsoDone, type ClassItem } from '@/lib/company-classes';
import { LIST_TABS, LIST_TAB_LABELS, type AgeBasis, type CompanyShowRules, type ListTab } from '@/lib/show-rules';
import CompanyClassesEditor, { type SaveClasses } from './CompanyClassesEditor';

/** A row with no `id` is new to its list; `association` is whose it is, left out for one
 *  of the organization's own, and `age_as_of` how that one counts its ages. */
type ListsBody = {
  divisions: {
    id?: string;
    name: string;
    age_min: number | null;
    age_max: number | null;
    age_as_of?: AgeBasis | null;
    association?: string;
  }[];
  disciplines: { id?: string; name: string; default_score_type?: string; association?: string }[];
};

type SaveBody = ListsBody | { classes: ClassItem[] };

/** What one save sends whole (`PUT .../show-rules/{part}`): both lists, or the
 *  class list. */
type Part = 'lists' | 'classes';

/** Makes one save of the page as it stands, and resolves to the page after it. */
type SavePart = (part: Part, body: (page: CompanyShowRules) => SaveBody, fallback: string) => Promise<CompanyShowRules>;

/** Sends one part, and resolves to the page as saved. */
async function putPart(companyId: string, part: Part, body: SaveBody, fallback: string): Promise<CompanyShowRules> {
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
 * whole list, so two at once would each drop what the other added, and a class's
 * save adds a division that a save of the divisions after it has to keep.
 * `say` gets what a class brought with it, for the screen.
 */
export function companySaver(
  companyId: string,
  latest: { current: CompanyShowRules },
  say: (note: string | null) => void,
): SavePart {
  let line: Promise<unknown> = Promise.resolve();
  return (part, body, fallback) => {
    const run = line.then(async () => {
      const before = latest.current;
      say(null);
      latest.current = await putPart(companyId, part, body(before), fallback);
      if (part === 'classes') say(alsoDone(before, latest.current));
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
    association_code: d.association_code,
    // Removing one asks first when classes would go with it.
    class_count: page.classes.filter((c) => c.division_id === d.id).length,
    age_min: d.age_min,
    age_max: d.age_max,
  }));
const eventRows = (page: CompanyShowRules): EventRow[] =>
  page.disciplines.map((d) => ({
    id: d.id,
    name: d.name,
    association_code: d.association_code,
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
    add: (axis, names, association) =>
      change((lists) => {
        const added = names.map((name) => ({ name, ...(association && { association }) }));
        return axis === 'division'
          ? {
              ...lists,
              divisions: [...lists.divisions, ...added.map((d) => ({ ...d, age_min: null, age_max: null }))],
            }
          : { ...lists, disciplines: [...lists.disciplines, ...added] };
      }),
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
                  age_as_of: r.age_as_of,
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
 * An organization's divisions and events (migration 225): its own, typed in or
 * uploaded from a CSV file per list, with a template for each, and those added from
 * the lists of the associations whose shows it puts on (*Add APHA divisions*, *Add
 * APHA events*, 2026-12-27; `lib/company-associations.ts`). The organization's rules
 * per division and per event (Show Rules) point at them. The third tab, *Classes*
 * (migration 248), is the classes in them.
 *
 * **Each association's is a row of its own**, with the association in a column
 * beside it (the owner, 2026-12-29): an *Amateur* of APHA's and one of AQHA's. A new
 * show starts with those of the associations it runs under and the organization's own,
 * so an Open show starts with no breed association's (`lib/company-lists.ts`). One
 * typed is whose the box beside it says, of those whose shows the organization puts on.
 *
 * **A class added brings its division and event, and a division or an event added
 * creates no class** (the owner, 2026-12-28). The save does it, and a line on the
 * *Classes* tab says what came with the class.
 *
 * Each list can be ticked and saved as an Excel file (`ExportButton`, 2026-12-28).
 *
 * One list at a time, on a tab of its own (2026-12-15, the owner's request).
 * Leaving a tab saves what was left typed on it — ages, or an open rename — as
 * leaving a Show Rules tab does, and each tab opens on the page as last saved.
 */
export default function CompanyListsClient({
  companyId,
  companyName,
  initial,
  initialTab = 'divisions',
}: {
  companyId: string;
  companyName: string;
  initial: CompanyShowRules;
  initialTab?: ListTab;
}) {
  const latest = useRef(initial);
  // Each editor keeps its own rows, and starts from the page as last saved.
  const [start, setStart] = useState(initial);
  const [tab, setTab] = useState<ListTab>(initialTab);
  const [note, setNote] = useState<string | null>(null);
  const { store, saveClasses } = useMemo(() => {
    const save = companySaver(companyId, latest, setNote);
    const classes: SaveClasses = (change) =>
      save('classes', (page) => ({ classes: change(page.classes) }), 'Could not save your classes.');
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
          companyName={companyName}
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
          whoseCanBe={(start.associations ?? []).map((a) => a.code)}
          associations={offeredAssociations(start).map((a) => a.code)}
          exportFor={companyName}
          axis={tab === 'divisions' ? 'division' : 'event'}
        />
      )}
    </RulesTabs>
  );
}
