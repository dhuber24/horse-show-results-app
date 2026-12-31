'use client';

import { useRef, useState } from 'react';
import ClassesPicker from '@/components/show-rules/ClassesPicker';
import OwnClassForm from '@/components/show-rules/OwnClassForm';
import { SavedNote } from '@/components/show-rules/parts';
import { catalogIntro } from '@/lib/class-catalogs';
import { hashLabel } from '@/lib/class-number';
import { classIs, lacksCode } from '@/lib/class-whose';
import { inWords } from '@/lib/company-associations';
import { addedInWords, alsoDone, type NamePicked, type TypedClass } from '@/lib/company-classes';
import { chosenAxisRows } from '@/lib/class-order';
import { byName, type ListRow } from '@/lib/company-lists';
import { formatClassDate } from '@/lib/results-filter';
import { messageOf, saveJson } from '@/lib/save-json';
import { catalogOffered, daysScheduled, standardOffered, type Offered } from '@/lib/show-classes-offered';
import { byDay, daysRunning, type ShowClass } from '@/lib/show-schedule';
import { plainName, suggestedClassName, type OnShow } from '@/lib/whose';
import DayBoxes from './DayBoxes';
import type { ShowLists } from './show-list-store';
import type { OfferedToShow } from './useOfferedClasses';

/** The ones somebody chose, by their own names: AQHA's *Trail (AQHA)* is its *Trail*. */
const plain = (rows: ListRow[]): ListRow[] =>
  chosenAxisRows(rows)
    .map((r) => ({ ...r, name: plainName(r) }))
    .sort(byName);
const asLists = ({ divisions, events }: ShowLists) => ({
  divisions: chosenAxisRows(divisions),
  disciplines: chosenAxisRows(events),
});

/**
 * The ways to add a class to a show, over its schedule: the ones its organization's own
 * Classes tab has (*Add APHA classes*, *Add your own class*), under *Add your
 * organization's classes*, which a show starts from. The owner, 2026-12-30: "combine that
 * step with classes, like we did ... in the Division and Events global settings".
 *
 * **What a show has besides is days.** The ones ticked at the top are the ones a **+**
 * puts a class on, whichever way it is added. A class leaves its list once it is on the
 * schedule, and is back when it is removed; one on another day already can be listed
 * again, for a show that runs it twice.
 */
export default function AddClasses({
  showId,
  associations,
  dates,
  lists,
  offered,
  givesCodes,
  reload,
  onAdded,
}: {
  showId: string;
  /** The associations the show runs under, breeds first. */
  associations: OnShow[];
  /** The show's days, in order. */
  dates: string[];
  /** Its divisions, events and classes as they stand. */
  lists: ShowLists;
  /** What it can be given; null until that is read. */
  offered: OfferedToShow | null;
  /** The associations whose lists give their classes a code, by theirs. */
  givesCodes: ReadonlySet<string>;
  /** Reads the three again. Null where they cannot be read. */
  reload: () => Promise<ShowLists | null>;
  /** Classes were added by hand, by id, for the schedule to point out. */
  onAdded: (ids: string[]) => void;
}) {
  const { divisions, events, classes } = lists;
  const several = dates.length > 1;
  const [days, setDays] = useState(dates.slice(0, 1));
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // The lists as last read, which a run of presses may be ahead of the page on.
  const now = useRef(lists);
  now.current = lists;

  const daysOf = daysScheduled(classes);
  const listAgain = several && classes.length > 0 && again;
  const isLeft = (row: Offered) =>
    listAgain ? days.some((day) => !daysOf(row).includes(day)) : daysOf(row).length === 0;
  const noteOf = (row: Offered) => {
    const on = daysOf(row).map(formatClassDate);
    return [row.code, on.length > 0 && `also on ${inWords(on)}`].filter(Boolean).join(', ') || null;
  };
  const waitingFor = days.length === 0 ? 'Tick at least one of the show’s days above to add classes to.' : null;
  const onDay = (day: string) => (several ? ` on ${formatClassDate(day)}` : '');

  async function readAgain(): Promise<ShowLists> {
    now.current = (await reload()) ?? now.current;
    return now.current;
  }

  /** Puts classes off a list on each of these days that does not run them, a day at a
   *  time, and says what that did. Throws where any was refused, saying the rest too. */
  async function addOffered(from: 'standard' | 'from-catalog', rows: Offered[], on: string[]): Promise<string> {
    setSaid(null);
    const before = now.current;
    const running = daysScheduled(before.classes);
    const added: string[] = [];
    const refused: string[] = [];
    for (const day of on) {
      const some = rows.filter((row) => !running(row).includes(day));
      if (some.length === 0) continue;
      const ids = some.map((row) => row.id);
      try {
        await saveJson(
          `/api/shows/${showId}/classes/${from}`,
          'POST',
          { class_date: day, ...(from === 'standard' ? { class_ids: ids } : { catalog_ids: ids }) },
          'The classes could not be added.',
        );
        added.push(`${addedInWords(some)}${onDay(day)}`);
      } catch (e) {
        refused.push(messageOf(e, 'The classes could not be added.'));
      }
    }
    // After a refusal too: it is usually a class somebody else has just added.
    const after = await readAgain();
    const did = added.length > 0 ? `Added ${added.join('; ')}.` : '';
    if (refused.length > 0) throw new Error([...refused, did].filter(Boolean).join(' '));
    return [did || 'They were on the schedule already.', alsoDone(asLists(before), asLists(after), 'show')]
      .filter(Boolean)
      .join(' ');
  }

  async function addOwn({ name, association, event, division, mustQualify }: TypedClass) {
    setSaid(null);
    const clash = daysRunning(classes, name, days);
    if (clash.length > 0) {
      setError(
        several
          ? `“${name}” already runs on ${inWords(clash.map(formatClassDate))}. Change the name, or untick that day.`
          : `“${name}” is on the schedule already. Change the name.`,
      );
      return null;
    }
    const failedToAdd = `“${name}” could not be added.`;
    setError(null);
    setBusy(true);
    try {
      const made = await saveJson<{ id: string }[]>(
        `/api/shows/${showId}/classes/custom`,
        'POST',
        {
          division: division.name,
          event: event.name,
          class_name: name,
          class_dates: days,
          association_id: associations.find((a) => a.code === association)?.id ?? null,
          entered_by_qualification: mustQualify,
        },
        failedToAdd,
      );
      const before = now.current;
      const after = await readAgain();
      const ids = made.map((c) => c.id);
      onAdded(ids);
      setSaid(
        [added(name, ids, after.classes), alsoDone(asLists(before), asLists(after), 'show')].filter(Boolean).join(' '),
      );
      const { divisions: its, disciplines } = asLists(after);
      return { divisions: plain(its), disciplines: plain(disciplines) };
    } catch (e) {
      setError(messageOf(e, failedToAdd));
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** "Added “Costume” on Thu, Feb 11, after #12 Trail Amateur." and its code, or that it
   *  is short of one. */
  function added(name: string, ids: string[], schedule: ShowClass[]): string {
    const mine = schedule.filter((c) => ids.includes(c.id));
    let where = '';
    if (mine.length === 1) {
      const [, day = []] = byDay(schedule).find(([date]) => date === mine[0].class_date) ?? [];
      const at = day.indexOf(mine[0]);
      where = at > 0 && at < day.length - 1 ? `, after ${hashLabel(day[at - 1])}` : ', at the end of the day';
    }
    const its = classIs(mine[0] ?? {});
    const code = its.code
      ? ` It has its ${its.association_code} code, ${its.code}.`
      : lacksCode(its, givesCodes)
        ? ` ${its.association_code}’s list has no one class that says the same, so press No code on its row to give it one.`
        : '';
    return `Added “${name}”${several ? ` on ${inWords(days.map(formatClassDate))}` : ''}${where}.${code}`;
  }

  /** The show's own name for one picked, which says whose it is where another has it. */
  const suggest = (event: NamePicked, division: NamePicked) => {
    const called = (rows: ListRow[], { id, name }: NamePicked) => rows.find((r) => r.id === id) ?? { name };
    return suggestedClassName(called(events, event), called(divisions, division));
  };

  const standard = offered ? standardOffered(offered.standard) : [];
  // On an empty schedule the first way to add to it is open: it is the only thing to do.
  const nothingYet = classes.length === 0;
  const startsOnYours = { division: chosenAxisRows(divisions).length > 0, event: chosenAxisRows(events).length > 0 };
  return (
    <div className="space-y-3">
      <DayBoxes dates={dates} days={days} onChange={setDays} />
      {several && classes.length > 0 && (
        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--foreground)' }}>
          <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />
          Also list the classes already on another day, to run them again
        </label>
      )}
      {standard.length > 0 && (
        <ClassesPicker
          owner="show"
          title="Add your organization’s classes"
          intro={`The classes your organization starts its shows from. Press + to put one on the schedule. If this show doesn’t have its division or event yet, that is added too. Remove the class below and it comes back here.`}
          rows={standard}
          isLeft={isLeft}
          noteOf={noteOf}
          noneLeft="Every class your organization has for this show is on the schedule."
          startsOnYours={startsOnYours}
          startOpen={nothingYet}
          addAll="always"
          days={days}
          waitingFor={waitingFor}
          onAdd={(rows, on) => addOffered('standard', rows, on)}
        />
      )}
      {offered?.lists.map((list, i) => (
        <ClassesPicker
          key={list.association_id}
          owner="show"
          association={list.association_code}
          title={`Add ${list.association_code} classes`}
          intro={catalogIntro(list)}
          rows={catalogOffered(list)}
          isLeft={isLeft}
          noteOf={noteOf}
          noneLeft={`Every ${list.association_code} class is on the schedule.`}
          startsOnYours={startsOnYours}
          startOpen={nothingYet && i === 0 && standard.length === 0}
          days={days}
          waitingFor={waitingFor}
          onAdd={(rows, on) => addOffered('from-catalog', rows, on)}
        />
      ))}
      <OwnClassForm
        owner="show"
        whoseCanBe={associations.map((a) => a.code)}
        coded={[...givesCodes]}
        divisions={plain(divisions)}
        events={plain(events)}
        suggest={suggest}
        busy={busy}
        waitingFor={waitingFor}
        onAdd={addOwn}
      />
      {error && (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          {error}
        </p>
      )}
      {said && !error && <SavedNote said={said} />}
    </div>
  );
}
