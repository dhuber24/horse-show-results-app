/**
 * An organization's own class list (migration 248, `backend/company_classes.py`):
 * the Classes tab of its Divisions & Events page. Each class is in one of the
 * organization's divisions and one of its events, built from the two or added
 * from an association's list with its code. A new show starts from the ones that
 * are for it (`lib/company-lists.ts`).
 *
 * **A class added brings its division and event, and nothing is brought the other
 * way** (the owner, 2026-12-28): a division or an event added creates no class.
 * The backend does it inside the save, and `alsoDone` says what it brought.
 */
import { nameKey } from '@/lib/class-catalogs';
import { toldApartBy, withWhose, type ListRow } from '@/lib/company-lists';
import type { RulesOwner } from '@/components/show-rules/parts';

export type CompanyClass = {
  id: string;
  name: string;
  division_id: string;
  discipline_id: string;
  /** Whose list it was added from, "APHA", and its code there; null for one of
   *  the organization's own. */
  association_code: string | null;
  class_code: string | null;
  /** False once the association's list has dropped the code: a new show then
   *  gets the class without it. */
  code_listed: boolean;
};

/** A class on an association's list, and the division and event the
 *  organization would run it in. */
export type OfferedClass = {
  id: string;
  code: string | null;
  name: string;
  notes: string | null;
  division: string;
  event: string;
  /** The organization's own, by id: null for one that is added with the class. */
  division_id: string | null;
  discipline_id: string | null;
};

/** `GET /api/my-company/{id}/show-rules/association-classes/{code}` */
export type OfferedClasses = {
  association_code: string;
  source_year: number | null;
  /** Every class on the association's list that has a division and an event. */
  classes: OfferedClass[];
};

/** A class typed, in a division and an event the organization has or, by name, new
 *  ones, all of them `association`'s, by its code, or the organization's own. */
export type OwnClass = {
  name: string;
  association?: string;
  division_id?: string;
  division_name?: string;
  discipline_id?: string;
  discipline_name?: string;
};

/** One class of a save, which sends the whole list: one it has, one off an
 *  association's list by its row there, or one of its own. */
export type ClassItem = { id: string; name?: string } | { catalog_id: string } | OwnClass;

/** The longest name the backend takes. */
export const MAX_CLASS_NAME = 200;

/** A class typed (`OwnClassForm`), before the page it is on saves it. */
export type TypedClass = {
  name: string;
  /** Whose it is, by code; null for one that is no association's. */
  association: string | null;
  event: NamePicked;
  division: NamePicked;
  /** Exhibitors must qualify for it: asked of a show's class alone. */
  mustQualify: boolean;
};

/** An event or a division, picked on the list or, with no id, new to it. */
export type NamePicked = { id: string | null; name: string };

/** What a class is named until somebody types a name. */
export const builtName = (event: string, division: string) => `${event} ${division}`;

/** What of an association's list is still to add: a class leaves it once it is on
 *  the organization's list, by its code or its name, and is back once removed. */
export function stillOffered(offered: OfferedClass[], held: CompanyClass[], association: string): OfferedClass[] {
  const added = held.filter((c) => c.association_code === association);
  const codes = new Set(added.map((c) => c.class_code));
  const names = new Set(added.map((c) => nameKey(c.name)));
  return offered.filter((c) => !(c.code && codes.has(c.code)) && !names.has(nameKey(c.name)));
}

/** A division or event box set to every name, to those on the organization's
 *  lists, or to the ones it has not added; otherwise it holds one, by its name on
 *  an association's list or by its id on the organization's, where two may have
 *  the same name. */
export const ALL = '';
export const YOURS = ':yours';
export const NOT_ADDED = ':not-added';

export type ClassFilter = { division: string; event: string; query: string };

/** The classes the boxes leave; each word of the search may be anywhere in the
 *  name or the code, or in what else a row has to be found by (`also`). */
export function filterClasses<
  T extends Pick<OfferedClass, 'code' | 'name' | 'division' | 'event' | 'division_id' | 'discipline_id'> & {
    also?: string;
  },
>(rows: T[], { division, event, query }: ClassFilter): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const passes = (box: string, name: string, id: string | null) => {
    if (box === YOURS) return id !== null;
    if (box === NOT_ADDED) return id === null;
    return box === ALL || box === name || box === id;
  };
  return rows.filter((row) => {
    if (!passes(division, row.division, row.division_id) || !passes(event, row.event, row.discipline_id)) return false;
    const hay = `${row.code ?? ''} ${row.name} ${row.also ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export const classCount = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;

/** More names than this are counted, not said. */
const SAID = 3;

/** Classes just added, by name, or how many where naming them would be a paragraph. */
export const addedInWords = (rows: { name: string }[]) =>
  rows.length > SAID ? classCount(rows.length) : rows.map((r) => r.name).join(', ');

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

type Lists = { divisions: ListRow[]; disciplines: ListRow[] };

/** The division and event that classes just added brought with them, from the page
 *  before the save and after it; null for none. Nothing else a save does is news:
 *  a division or an event added brings nothing. */
export function alsoDone(before: Lists, after: Lists, owner: RulesOwner = 'organization'): string | null {
  // Whose it is goes with a name the list now has twice: "Amateur (AQHA)".
  const added = (had: ListRow[], has: ListRow[]) => {
    const ids = new Set(had.map((r) => r.id));
    const whose = toldApartBy(has);
    return has.filter((r) => !ids.has(r.id)).map((r) => withWhose(r.name, whose(r)));
  };
  const say = (names: string[], noun: string) => (names.length > SAID ? count(names.length, noun) : names.join(', '));
  const whoseLists = owner === 'show' ? 'this show’s' : 'your';
  const divisions = added(before.divisions, after.divisions);
  const events = added(before.disciplines, after.disciplines);
  const brought = [
    divisions.length > 0 && `${say(divisions, 'division')} to ${whoseLists} divisions`,
    events.length > 0 && `${say(events, 'event')} to ${whoseLists} events`,
  ].filter(Boolean);
  return brought.length > 0 ? `Also added ${brought.join(' and ')}.` : null;
}
