'use client';

import { useState } from 'react';
import FoldingSection from '@/components/FoldingSection';
import { classCount } from '@/lib/company-classes';
import { noneForShow } from '@/lib/company-lists';
import { showDays, type ShowRing } from '@/lib/show-schedule';
import type { OnShow } from '@/lib/whose';
import AddClasses from './AddClasses';
import ClassNumbering from './ClassNumbering';
import ClassSchedule from './ClassSchedule';
import ClassWarnings from './ClassWarnings';
import type { ShowLists } from './show-list-store';
import { useClassChanges, type SetClasses } from './useClassChanges';
import { useOfferedClasses } from './useOfferedClasses';

/** What of a show its classes are built with. */
export type ShowForClasses = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  /** The associations it runs under, breeds first, and in words: "AQHA and NSBA", "Open". */
  associations: OnShow[];
  runsUnder: string;
  rings: ShowRing[];
};

/**
 * The *Classes* tab of a show's Divisions, Events & Classes step. It works as the same tab
 * of its organization's settings does (`CompanyClassesEditor`; the owner, 2026-12-30: "I
 * want the merged section to behave like what was built in the global settings"): the ways
 * to add a class, folded, over the table of them. Three things are a show's own:
 *
 * 1. the days that classes are being added to (`AddClasses`);
 * 2. who numbers them, GaitDesk or the office (`ClassNumbering`);
 * 3. the order they run in, dragged into place (`ClassSchedule`).
 *
 * Every change saves as it is made. The rows, and a name being typed on one, are held out
 * here, over the section that folds.
 */
export default function ShowClassesEditor({
  show,
  lists,
  setClasses,
  manualNumbers,
  onNumbering,
  reload,
}: {
  show: ShowForClasses;
  lists: ShowLists;
  setClasses: SetClasses;
  /** The office numbers the classes, rather than GaitDesk. */
  manualNumbers: boolean;
  onNumbering: (manual: boolean) => void;
  /** Reads the divisions, events and classes again; null where they cannot be read. */
  reload: () => Promise<ShowLists | null>;
}) {
  const { divisions, events, classes } = lists;
  const dates = showDays(show.start_date, show.end_date);
  const { offered, failed, tryAgain } = useOfferedClasses(
    show.id,
    [...divisions, ...events].map((r) => `${r.id} ${r.name}`).join('\n'),
  );
  const givesCodes = new Set((offered?.lists ?? []).filter((l) => l.gives_codes).map((l) => l.association_code));
  const changes = useClassChanges({ showId: show.id, classes, setClasses, manualNumbers, reload });
  const [added, setAdded] = useState<string[]>([]);
  const none =
    offered && noneForShow('classes', show.runsUnder, offered.standard.classes.length, offered.standard.left_out);

  return (
    <FoldingSection
      title="Classes"
      hint="The classes this show runs, in the order it runs them. Adding one also adds its division and event to their tabs."
      summary={classes.length === 0 ? 'No classes yet' : classCount(classes.length)}
      defaultOpen
    >
      <div className="space-y-3">
        <ClassWarnings
          showId={show.id}
          associations={show.associations}
          dates={dates}
          classes={classes}
          givesCodes={givesCodes}
          reload={reload}
        />
        {failed && (
          <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
            The classes to add could not be loaded.{' '}
            <button type="button" onClick={tryAgain} className="underline">
              Try again
            </button>
          </p>
        )}
        {!offered && !failed && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Loading the classes to add…
          </p>
        )}
        <AddClasses
          showId={show.id}
          associations={show.associations}
          dates={dates}
          lists={lists}
          offered={offered}
          givesCodes={givesCodes}
          reload={reload}
          onAdded={setAdded}
        />
        <ClassNumbering
          showId={show.id}
          classes={classes}
          manual={manualNumbers}
          onChosen={async (manual) => {
            onNumbering(manual);
            if (!manual) await reload();
          }}
        />
        {classes.length === 0 ? (
          <div className="space-y-1 text-sm" style={{ color: 'var(--muted)' }}>
            <p>
              No classes yet. {none ? none.why : 'Add the ones this show runs with the lists above, or type your own.'}
            </p>
            {none && <p>{none.nextTime}</p>}
          </div>
        ) : (
          <ClassSchedule
            showId={show.id}
            showName={show.name}
            associations={show.associations}
            dates={dates}
            rings={show.rings}
            lists={lists}
            setClasses={setClasses}
            catalogs={offered?.lists ?? []}
            givesCodes={givesCodes}
            manualNumbers={manualNumbers}
            changes={changes}
            reload={reload}
            pointOut={added}
          />
        )}
      </div>
    </FoldingSection>
  );
}
