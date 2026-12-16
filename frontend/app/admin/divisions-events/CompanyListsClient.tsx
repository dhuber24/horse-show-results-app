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
import { LIST_TABS, LIST_TAB_LABELS, type CompanyShowRules, type ListTab } from '@/lib/show-rules';

type ListsBody = {
  divisions: {
    id?: string;
    name: string;
    age_min: number | null;
    age_max: number | null;
  }[];
  disciplines: { id?: string; name: string; default_score_type?: string }[];
};

/** Saves both lists whole (`PUT .../show-rules/lists`); resolves to the page as saved. */
async function putLists(companyId: string, body: ListsBody): Promise<CompanyShowRules> {
  let res: Response;
  try {
    res = await fetch(`/api/my-company/${companyId}/show-rules/lists`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Network error — please try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(json, 'Could not save your lists.'));
  return json as CompanyShowRules;
}

const divisionRows = (page: CompanyShowRules): DivisionRow[] =>
  page.divisions.map((d) => ({
    id: d.id,
    name: d.name,
    age_min: d.age_min,
    age_max: d.age_max,
  }));
const eventRows = (page: CompanyShowRules): EventRow[] => page.disciplines.map((d) => ({ id: d.id, name: d.name }));

/**
 * The organization's two lists, saved whole on every change (`PUT .../lists`).
 * Changes run one at a time, each built from the lists as last saved: the
 * division and event lists add in queues of their own, and two saves of both
 * lists at once would each drop what the other added. A CSV file's rows go in
 * as one change (`addRows`).
 */
export function companyListStore(companyId: string, latest: { current: CompanyShowRules }): ListStore {
  let chain: Promise<unknown> = Promise.resolve();
  const serial = (change: (lists: ListsBody) => ListsBody): Promise<void> => {
    const run = chain.then(async () => {
      const page = latest.current;
      const lists: ListsBody = {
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
      };
      latest.current = await putLists(companyId, change(lists));
    });
    chain = run.catch(() => undefined);
    return run;
  };
  return {
    load: async (axis) => (axis === 'division' ? divisionRows(latest.current) : eventRows(latest.current)),
    add: (axis, names) =>
      serial((lists) =>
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
      serial((lists) =>
        axis === 'division'
          ? {
              ...lists,
              divisions: [
                ...lists.divisions,
                ...rows.map((r) => ({
                  name: r.name,
                  age_min: r.age_min,
                  age_max: r.age_max,
                })),
              ],
            }
          : {
              ...lists,
              disciplines: [...lists.disciplines, ...rows.map((r) => ({ name: r.name }))],
            },
      ),
    rename: (axis, row, name) =>
      serial((lists) =>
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
      serial((lists) =>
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
      serial((lists) => ({
        ...lists,
        divisions: lists.divisions.map((d) => (d.id === division.id ? { ...d, ...ages } : d)),
      })),
  };
}

/**
 * An organization's own divisions and events (migration 225): typed in, or
 * uploaded from a CSV file per list, with a template for each. GaitDesk offers
 * no ready-made names (2026-12-15). Every new show starts with these, and the
 * organization's rules per division and per event (Show Rules) point at them.
 *
 * One list at a time, on a tab of its own (2026-12-15, the owner's request).
 * The editor stays mounted across tabs, and leaving a tab saves what was left
 * typed on it — ages, or an open rename — as leaving a Show Rules tab does.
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
  // The editor keeps its own rows; nothing else on the page reads the lists.
  const [start] = useState(initial);
  const [tab, setTab] = useState<ListTab>(initialTab);
  const store = useMemo(() => companyListStore(companyId, latest), [companyId]);
  return (
    <RulesTabs
      tabs={LIST_TABS}
      labels={LIST_TAB_LABELS}
      current={tab}
      onPick={setTab}
      idPrefix="company-lists"
      label="Divisions & Events"
    >
      <ListsEditor
        owner="organization"
        store={store}
        initialDivisions={divisionRows(start)}
        initialEvents={eventRows(start)}
        startOpen
        only={tab === 'divisions' ? 'division' : 'event'}
      />
    </RulesTabs>
  );
}
