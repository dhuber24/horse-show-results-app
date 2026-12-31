/**
 * The classes a show can be given with one press each, on the Classes tab of its
 * Divisions, Events & Classes step: its organization's standard ones
 * (`backend/company_classes_on_show.py`), and every one on the lists of the associations
 * it runs under (`lib/class-catalogs.ts`). None has a day: the office picks the days as
 * it adds them.
 */
import { nameKey, type ClassCatalog } from '@/lib/class-catalogs';
import type { ShowClass } from '@/lib/show-schedule';

/** One of the organization's, by its row on the organization's list. */
export type StandardClass = {
  id: string;
  /** What the show calls it. */
  name: string;
  /** The division and the event it goes in on this show, and the show's record of each:
   *  null for one it would be given with the class. */
  division: string;
  event: string;
  division_id: string | null;
  discipline_id: string | null;
  /** Whose it is on this show; null for an open one. */
  association_code: string | null;
  /** Its association's code, where the show runs under that association. */
  class_code: string | null;
};

/** `GET /shows/{id}/classes/standard` */
export type StandardClasses = {
  classes: StandardClass[];
  /** Whose classes, by code, are on the organization's list and not for this show. */
  left_out: string[];
};

/** One to add, wherever it is from (`ClassesPicker`). */
export type Offered = {
  id: string;
  code: string | null;
  name: string;
  division: string;
  event: string;
  division_id: string | null;
  discipline_id: string | null;
};

/** Said for the event of a class whose name reads as none: some of PtHA's. */
const NO_EVENT = 'No event named';

export const standardOffered = ({ classes }: StandardClasses): Offered[] =>
  classes.map(({ class_code, ...row }) => ({ ...row, code: class_code }));

export const catalogOffered = ({ classes }: ClassCatalog): Offered[] =>
  classes.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.class_name,
    division: row.goes_in,
    event: row.event ?? NO_EVENT,
    division_id: row.division_id,
    discipline_id: row.discipline_id,
  }));

/** The days each one runs on already, in order. It is found by its name, or by its code
 *  where the show has renamed it: a list has a code once, and no two associations' codes
 *  are alike. */
export function daysScheduled(
  scheduled: Pick<ShowClass, 'class_name' | 'class_date' | 'associations'>[],
): (row: Pick<Offered, 'name' | 'code'>) => string[] {
  const names = new Map<string, Set<string>>();
  const codes = new Map<string, Set<string>>();
  const put = (days: Map<string, Set<string>>, key: string, day: string) =>
    days.set(key, (days.get(key) ?? new Set<string>()).add(day));
  for (const c of scheduled) {
    put(names, nameKey(c.class_name), c.class_date);
    for (const { association_class_code: code } of c.associations ?? []) if (code) put(codes, code, c.class_date);
  }
  return (row) => {
    const byName = names.get(nameKey(row.name)) ?? [];
    const byCode = (row.code && codes.get(row.code)) || [];
    return [...new Set([...byName, ...byCode])].sort();
  };
}
