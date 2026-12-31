/**
 * A show's classes, as its Divisions, Events & Classes step works on them: in days, each
 * in its place in the running order, with its number.
 */
import { nameKey } from '@/lib/class-catalogs';
import { inWords } from '@/lib/company-associations';
import { formatClassDate } from '@/lib/results-filter';

/** One of the show's rings (Basics adds them). */
export type ShowRing = { id: string; name: string };

/** A class as `GET /shows/{id}/classes/` returns it: what the step reads of it. */
export type ShowClass = {
  id: string;
  ring_id: string | null;
  discipline_id: string;
  division_id: string;
  class_number: string;
  class_name: string;
  class_date: string;
  sort_order: number | null;
  /** Whose it is (`lib/whose.ts`): an association's, or nobody's, an open one. */
  association_id?: string | null;
  association_code?: string | null;
  /** Its code on that one's list, where it has one. */
  associations?: { breed_association_code?: string | null; association_class_code?: string | null }[];
  /** Entered by placing in a qualifying class rather than by signing up (migration 129).
   *  Taken from the name as the class is made, and corrected on the step. */
  entered_by_qualification: boolean;
  /** Ridden by a team of this many riders (migration 192); null for one. Taken from the
   *  name too ("Tandem Bareback" is 2). */
  team_size?: number | null;
  // What removing it would take with it (`goesWith`).
  entry_count?: number;
  placed_count?: number;
  entry_fee_cents?: number;
  is_free?: boolean | null;
  judging_system_id?: string | null;
  pattern_id?: string | null;
};

/** The show's days, in order. */
export function showDays(start: string, end: string): string[] {
  const days: string[] = [];
  const day = new Date(`${start}T00:00:00Z`);
  for (const last = new Date(`${end}T00:00:00Z`); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

/** The classes in the order the show runs them: by day, then by their place in it. */
export const inRunningOrder = <T extends Pick<ShowClass, 'class_date' | 'sort_order'>>(classes: T[]): T[] =>
  [...classes].sort((a, b) => a.class_date.localeCompare(b.class_date) || (a.sort_order ?? 0) - (b.sort_order ?? 0));

/** The same, a day at a time. */
export function byDay<T extends Pick<ShowClass, 'class_date' | 'sort_order'>>(classes: T[]): [day: string, T[]][] {
  const days = new Map<string, T[]>();
  for (const c of inRunningOrder(classes)) days.set(c.class_date, [...(days.get(c.class_date) ?? []), c]);
  return [...days];
}

/** The whole show's classes with one of a day's moved to another place in that day. */
export function moved<T extends Pick<ShowClass, 'class_date' | 'sort_order'>>(
  classes: T[],
  day: string,
  from: number,
  to: number,
): T[] {
  return byDay(classes).flatMap(([date, its]) => {
    if (date !== day) return its;
    const order = [...its];
    order.splice(to, 0, ...order.splice(from, 1));
    return order;
  });
}

// ── Numbers ──────────────────────────────────────────────────────────────────

/** A class number as two are compared (`number_key`, `backend/class_numbers.py`): "5n"
 *  is "5N", " 39" is "39". */
const numberKey = (number: string | null | undefined) => (number ?? '').trim().toLowerCase();

/** The numbers GaitDesk gives classes in running order: 1..N, and none for one entered by
 *  qualifying (`number_in_order`). */
export function runningNumbers(ordered: Pick<ShowClass, 'entered_by_qualification'>[]): string[] {
  let n = 0;
  return ordered.map((c) => (c.entered_by_qualification ? '' : String(++n)));
}

/** How many classes would get another number if GaitDesk numbered them. */
export function renumbered(classes: ShowClass[]): number {
  const ordered = inRunningOrder(classes);
  const numbers = runningNumbers(ordered);
  return ordered.filter((c, i) => c.class_number !== numbers[i]).length;
}

/** The numbers more than one class has, as the first of them spells it, by what two are
 *  compared on. None can be typed in now, but a bill can print one twice. */
export function sharedNumbers(classes: ShowClass[]): { spelled: string[]; has: (number: string) => boolean } {
  const spelled = new Map<string, string>();
  const shared = new Set<string>();
  for (const { class_number } of inRunningOrder(classes)) {
    const key = numberKey(class_number);
    if (!key) continue;
    if (spelled.has(key)) shared.add(key);
    else spelled.set(key, class_number.trim());
  }
  return { spelled: [...shared].map((key) => spelled.get(key)!), has: (number) => shared.has(numberKey(number)) };
}

/** Why a typed number cannot be a class's, in the server's words (`taken_message`), or
 *  null. The day is in it because a show runs one class name on several. */
export function numberProblem(classes: ShowClass[], cls: ShowClass, typed: string): string | null {
  const holder = typed.trim()
    ? classes.find((c) => c.id !== cls.id && numberKey(c.class_number) === numberKey(typed))
    : undefined;
  if (!holder) return null;
  const day = new Date(`${holder.class_date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `#${typed.trim()} is already ${holder.class_name} (${day}). Pick another number, or leave it blank.`;
}

// ── One class of a name runs a day ───────────────────────────────────────────

/** The days, of those given, that run a class of this name already. */
export function daysRunning(classes: Pick<ShowClass, 'class_name' | 'class_date'>[], name: string, days: string[]) {
  const on = new Set(classes.filter((c) => nameKey(c.class_name) === nameKey(name)).map((c) => c.class_date));
  return days.filter((day) => on.has(day));
}

// ── What is said of them ─────────────────────────────────────────────────────

/** "Main Arena: 12, Covered Arena: 8": how a day's classes split across the show's rings,
 *  in ring order, leaving out a ring with none that day. */
export function ringSplit(classes: ShowClass[], rings: ShowRing[]): string {
  return rings
    .map((ring) => ({ ring, n: classes.filter((c) => c.ring_id === ring.id).length }))
    .filter(({ n }) => n > 0)
    .map(({ ring, n }) => `${ring.name}: ${n}`)
    .join(', ');
}

/** What removing a class would take with it, in words: nothing for one just added. */
export function goesWith(c: ShowClass): string[] {
  const entries = c.entry_count ?? 0;
  return [
    entries > 0 && `${entries} entr${entries === 1 ? 'y' : 'ies'}`,
    (c.placed_count ?? 0) > 0 && 'placings',
    ((c.entry_fee_cents ?? 0) > 0 || c.is_free) && 'fee',
    c.judging_system_id && 'judging card',
    c.pattern_id && 'pattern',
  ].filter((part): part is string => Boolean(part));
}

/** "Its 3 entries and fee go with it.", or null for a class that takes nothing. */
export function lostWith(c: ShowClass): string | null {
  const parts = goesWith(c);
  if (parts.length === 0) return null;
  const one = parts.length === 1 && parts[0] !== 'placings' && (c.entry_count ?? 0) < 2;
  return `Its ${inWords(parts)} ${one ? 'goes' : 'go'} with it.`;
}

/** What `POST /shows/{id}/classes/repeat` answers. */
export type Repeated = { class_date: string; class_ids: string[]; already: string[] };

/** What running classes again on a day did, naming any that day had already. `short`
 *  where some were left out, which is for the office to see to. */
export function repeatedInWords({ class_date, class_ids, already }: Repeated): { text: string; short: boolean } {
  const n = class_ids.length;
  const day = formatClassDate(class_date);
  const had =
    already.length === 0
      ? ''
      : already.length > 3
        ? `${already.length} classes of the same names run that day already.`
        : `${already.join(', ')} ${already.length === 1 ? 'runs' : 'run'} that day already.`;
  if (n === 0) return { text: `Nothing was added on ${day}. ${had}`, short: true };
  const done = `Added ${n} class${n === 1 ? '' : 'es'} on ${day}, at the end of the day.`;
  return { text: had ? `${done} ${had}` : done, short: had !== '' };
}
