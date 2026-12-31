'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ListsEditor, { type Axis, type NewName } from '@/components/show-rules/ListsEditor';
import RulesTabs from '@/components/show-rules/RulesTabs';
import { chosenAxisRows } from '@/lib/class-order';
import { noneForShow } from '@/lib/company-lists';
import { listDifferences, type OrganizationSettings } from '@/lib/organization-settings';
import { LIST_TABS, LIST_TAB_LABELS, type ListTab } from '@/lib/show-rules';
import ShowClassesEditor, { type ShowForClasses } from './ShowClassesEditor';
import { readShowLists, showListStore, type ShowLists } from './show-list-store';

/** The organization's names that are for the show, each with whose it is there, and whose
 *  others there are, by code. */
export type OrganizationLists = {
  divisions: NewName[];
  disciplines: NewName[];
  left_out: { divisions: string[]; disciplines: string[] };
  /** The show's associations whose own lists there are to pick from too, by code. */
  picked_from?: string[];
};

/** Which of the three have anything in them: what the step's tick and the steps after it
 *  go by. */
const begun = ({ divisions, events, classes }: ShowLists) =>
  [chosenAxisRows(divisions), chosenAxisRows(events), classes].map((rows) => rows.length > 0).join();

/**
 * A show's divisions, events and classes, one list to a tab (the owner, 2026-12-30:
 * "combine that step with classes, like we did with the Divisions, Events, and Classes in
 * the Division and Events global settings"). The first two tabs are the organization's own
 * (`ListsEditor`), and the third is that one's with days, numbers and a running order
 * (`ShowClassesEditor`).
 *
 * The three are held here, since each changes the others: a class brings its division and
 * event, a division renamed renames classes, and one removed takes them with it. The
 * Classes tab opens on all three read again.
 */
export default function ShowListsClient({
  show,
  takenToBe,
  initial,
  initialTab,
  offered,
  initialOrganization,
  initialManualNumbers,
}: {
  show: ShowForClasses;
  /** Whose a name typed is until somebody says, by code. */
  takenToBe: string | null;
  initial: ShowLists;
  initialTab: ListTab;
  offered: OrganizationLists;
  /** What the lists are compared with; null for a show with no organization. */
  initialOrganization: OrganizationSettings | null;
  /** The office numbers the classes (`shows.class_numbers_as_printed`). */
  initialManualNumbers: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<ListTab>(initialTab);
  const [lists, setLists] = useState(initial);
  const held = useRef(lists);
  held.current = lists;
  const [organization, setOrganization] = useState(initialOrganization);
  const [manualNumbers, setManualNumbers] = useState(initialManualNumbers);
  const [error, setError] = useState<string | null>(null);
  const { id: showId, associations } = show;
  const compares = initialOrganization !== null;

  const store = useMemo(
    () => ({
      ...showListStore(showId, associations),
      refresh: () => router.refresh(),
      changed: () => {
        if (!compares) return;
        void fetch(`/api/shows/${showId}/organization-settings`, { cache: 'no-store' })
          .then(async (res) => res.ok && setOrganization(await res.json()))
          .catch(() => {});
      },
    }),
    [showId, associations, router, compares],
  );

  async function reload(): Promise<ShowLists | null> {
    const now = await readShowLists(showId);
    if (!now) return null;
    const before = held.current;
    held.current = now;
    setLists(now);
    if (begun(now) !== begun(before)) router.refresh();
    if (now.divisions.length !== before.divisions.length || now.events.length !== before.events.length) store.changed();
    return now;
  }

  async function open(next: ListTab) {
    setError(null);
    if (next === 'classes' && !(await reload())) {
      setError('The show’s classes could not be loaded. Check your connection and try again.');
      throw new Error();
    }
    setTab(next);
  }

  const divisions = chosenAxisRows(lists.divisions);
  const events = chosenAxisRows(lists.events);
  const { count } = listDifferences(organization, {
    divisions: divisions.map(({ id, age_min = null, age_max = null }) => ({ id, ages: { age_min, age_max } })),
    events,
  });
  const none: Record<Axis, ReturnType<typeof noneForShow>> = {
    division: noneForShow('divisions', show.runsUnder, offered.divisions.length, offered.left_out.divisions),
    event: noneForShow('events', show.runsUnder, offered.disciplines.length, offered.left_out.disciplines),
  };

  return (
    <RulesTabs
      tabs={LIST_TABS}
      labels={LIST_TAB_LABELS}
      different={{ divisions: count.division, events: count.event }}
      current={tab}
      onPick={open}
      idPrefix="show-lists"
      label="Divisions, Events & Classes"
    >
      {error && (
        <p className="mb-4 text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      {tab === 'classes' ? (
        <ShowClassesEditor
          show={show}
          lists={lists}
          setClasses={(change) => setLists((prev) => ({ ...prev, classes: change(prev.classes) }))}
          manualNumbers={manualNumbers}
          onNumbering={setManualNumbers}
          reload={reload}
        />
      ) : (
        <ListsEditor
          owner="show"
          store={store}
          initialDivisions={divisions}
          initialEvents={events}
          whoseCanBe={associations.map((a) => a.code)}
          takenToBe={takenToBe}
          offeredDivisions={offered.divisions}
          offeredEvents={offered.disciplines}
          none={none}
          organization={organization}
          associations={offered.picked_from ?? []}
          exportFor={show.name}
          axis={tab === 'divisions' ? 'division' : 'event'}
          onSaved={(saved) => setLists((prev) => ({ ...prev, ...saved }))}
        />
      )}
    </RulesTabs>
  );
}
