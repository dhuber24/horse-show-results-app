/** An organization's standard classes, as one of its shows is offered them in
 *  the Class Builder (2026-12-27, `backend/company_classes_on_show.py`). They
 *  have no day of their own: the office gives each one as it adds it. */
import { nameKey } from '@/lib/class-catalogs';

export type StandardClass = {
  /** Its row on the organization's list. */
  id: string;
  name: string;
  /** The show's own division and event. */
  division: string;
  event: string;
  /** Its association's code, where the show runs under that association. */
  class_code: string | null;
};

/** `GET /shows/{id}/classes/standard` */
export type StandardClasses = {
  classes: StandardClass[];
  /** How many more are in a division or an event this show does not have. */
  not_on_show: number;
};

/** What is read of a class on the show's schedule. */
export type Scheduled = {
  class_name: string;
  class_date: string;
  associations?: { association_class_code?: string | null }[];
};

/** The days each standard class already runs on, in order. It is found by its
 *  name, or by its code where the show has renamed it: an organization's list has
 *  a code once, and no two associations' codes are alike. */
export function daysScheduled(scheduled: Scheduled[]): (row: StandardClass) => string[] {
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
    const byCode = (row.class_code && codes.get(row.class_code)) || [];
    return [...new Set([...byName, ...byCode])].sort();
  };
}

/** The rows a division, an event and a search leave; each word of the search
 *  may be anywhere in the name or the code. */
export function filterStandard(
  rows: StandardClass[],
  { division, event, query }: { division: string; event: string; query: string },
): StandardClass[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (division && row.division !== division) return false;
    if (event && row.event !== event) return false;
    const text = `${row.class_code ?? ''} ${row.name}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** One group per event, in the order the list first names each. */
export function byEvent(rows: StandardClass[]): { event: string; classes: StandardClass[] }[] {
  const groups = new Map<string, StandardClass[]>();
  for (const row of rows) {
    const same = groups.get(row.event);
    if (same) same.push(row);
    else groups.set(row.event, [row]);
  }
  return [...groups].map(([event, classes]) => ({ event, classes }));
}
