/**
 * An organization's own class list (migration 248, `backend/company_classes.py`):
 * the Classes tab of its Divisions & Events page. Each class is in one of the
 * organization's divisions and one of its events, built from the two or added
 * from an association's list with its code. Every new show starts from them.
 *
 * **The three lists follow each other** (the owner, 2026-12-27): a division or an
 * event added creates its classes, and a class added brings its division and
 * event. The backend does both inside the save; `alsoDone` says what it did, and
 * which divisions and events the association has no class for.
 */
import { nameKey } from '@/lib/class-catalogs';
import type { CompanyShowRules } from '@/lib/show-rules';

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
  /** Every class on the association's list: none where no list is loaded. */
  classes: OfferedClass[];
};

/** A class of the organization's own, in a division and an event it has or, by
 *  name, new ones. */
export type OwnClass = {
  name: string;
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
/** The most classes a list holds (`MAX_CLASSES` in `backend/company_classes.py`). */
export const MAX_CLASSES = 1000;

/** A division and an event on the lists that get no class, though both names are
 *  the association's. */
export type NoClass = {
  division_id: string;
  discipline_id: string;
  /** It has classes for the two, but allows them only in some zones. False: it
   *  has none. */
  some_zones: boolean;
};

/** What a class is named until somebody types a name: the Class Builder's
 *  grid names one the same way. */
export const builtName = (event: string, division: string) => `${event} ${division}`;

/** What of an association's list is still to add: a class leaves it once the
 *  organization's list has its code or its name, and is back once it is removed. */
export function stillOffered(offered: OfferedClass[], held: CompanyClass[], association: string): OfferedClass[] {
  const codes = new Set(held.filter((c) => c.association_code === association).map((c) => c.class_code));
  const names = new Set(held.map((c) => nameKey(c.name)));
  return offered.filter((c) => !(c.code && codes.has(c.code)) && !names.has(nameKey(c.name)));
}

/** A division or event box set to those on the organization's lists, or to all
 *  of them; otherwise it holds one by name. */
export const YOURS = ':yours';
export const ALL = '';

export type ClassFilter = { division: string; event: string; query: string };

/** The classes the boxes leave; each word of the search may be anywhere in the
 *  name or the code. */
export function filterClasses<
  T extends Pick<OfferedClass, 'code' | 'name' | 'division' | 'event' | 'division_id' | 'discipline_id'>,
>(rows: T[], { division, event, query }: ClassFilter): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const passes = (box: string, name: string, id: string | null) =>
    box === ALL || (box === YOURS ? id !== null : box === name);
  return rows.filter((row) => {
    if (!passes(division, row.division, row.division_id) || !passes(event, row.event, row.discipline_id)) return false;
    const hay = `${row.code ?? ''} ${row.name}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export const classCount = (n: number) => `${n} class${n === 1 ? '' : 'es'}`;

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** More names than this are counted, not said. */
const SAID = 3;

const inWords = (names: string[], word: 'and' | 'or') =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names[names.length - 1]}`;

type Lists = Pick<CompanyShowRules, 'divisions' | 'disciplines'>;

/** "Western Riding class for Amateur Walk-Trot": the divisions and events with
 *  no class, said together. */
function classFor(pairs: NoClass[], { divisions, disciplines }: Lists, noun: string, word: 'and' | 'or'): string {
  const named = (rows: { id: string; name: string }[], ids: string[]) =>
    rows.filter((r) => ids.includes(r.id)).map((r) => r.name);
  const [d, e] = [
    named(
      divisions,
      pairs.map((p) => p.division_id),
    ),
    named(
      disciplines,
      pairs.map((p) => p.discipline_id),
    ),
  ];
  if (e.length === 1)
    return `${e[0]} ${noun} for ${d.length > SAID ? `${d.length} of your divisions` : inWords(d, word)}`;
  if (d.length === 1) {
    return e.length > SAID
      ? `${noun} for ${d[0]} in ${e.length} of your events`
      : `${inWords(e, word)} ${noun} for ${d[0]}`;
  }
  return `${noun} for ${pairs.length} combinations of division and event`;
}

/** Which of them the association keeps to some zones: "APHA allows its In-Hand
 *  Trail classes for Youth only in some zones". Null for none. */
export function onlyInSomeZones(pairs: NoClass[], lists: Lists, association: string): string | null {
  const some = pairs.filter((p) => p.some_zones);
  if (some.length === 0) return null;
  return `${association} allows its ${classFor(some, lists, 'classes', 'and')} only in some zones, so those were not created.`;
}

/** What was saved: the divisions and events, the classes, or *Create missing
 *  classes*. */
export type Saved = 'lists' | 'classes' | 'missing';

/** What a save did besides what was pressed, to say on screen. */
export type SaveNote = {
  /** The classes a division or an event created, or the division and event a
   *  class brought. */
  did: string | null;
  /** The divisions and events that got no class, and why. */
  none: string | null;
};

type Page = Lists & Pick<CompanyShowRules, 'classes' | 'no_class' | 'no_room_for_classes'>;

/** What a save did, from the page before it and after. Null for nothing but what
 *  was pressed. */
export function alsoDone(saved: Saved, before: Page, after: Page, association: string): SaveNote | null {
  const added = (had: { id: string }[], has: { id: string; name: string }[]) => {
    const ids = new Set(had.map((r) => r.id));
    return has.filter((r) => !ids.has(r.id));
  };
  const say = (rows: { name: string }[], noun: string) =>
    rows.length > SAID ? count(rows.length, noun) : rows.map((r) => r.name).join(', ');
  const divisions = added(before.divisions, after.divisions);
  const events = added(before.disciplines, after.disciplines);
  if (saved === 'classes') {
    if (divisions.length + events.length === 0) return null;
    const brought = [
      divisions.length > 0 && `${say(divisions, 'division')} to your divisions`,
      events.length > 0 && `${say(events, 'event')} to your events`,
    ];
    return { did: `Also added ${brought.filter(Boolean).join(' and ')}.`, none: null };
  }
  if (after.no_room_for_classes) {
    return {
      did: null,
      none: `No classes were created, because your list would pass the ${MAX_CLASSES.toLocaleString('en-US')} it can hold. Add the ones you want on the Classes tab.`,
    };
  }
  const created = added(before.classes, after.classes);
  // "; " between names: some of APHA's have commas in them.
  const names = created.length > SAID ? '' : `: ${created.map((c) => c.name).join('; ')}`;
  const where = saved === 'lists' ? ' on your Classes tab' : '';
  const did = created.length > 0 ? `Created ${classCount(created.length)}${where}${names}.` : null;
  if (saved === 'missing') return { did, none: did ? null : 'There was nothing left to create.' };

  const fresh = new Set([...divisions, ...events].map((r) => r.id));
  const pairs = after.divisions.length * after.disciplines.length;
  if (fresh.size === 0 || pairs === 0) return null;
  const left = after.no_class.filter((p) => fresh.has(p.division_id) || fresh.has(p.discipline_id));
  const lacking = left.filter((p) => !p.some_zones);
  const why = [
    lacking.length > 0 &&
      `${association} has no ${classFor(lacking, after, 'class', 'or')}${did ? '' : ', so none was created'}.`,
    onlyInSomeZones(left, after, association),
    // Nothing came of the name, which must not look like a fault.
    !did &&
      (left.length > 0
        ? 'You can still add one on the Classes tab.'
        : 'No classes were created: your list has them already.'),
  ];
  return { did, none: why.filter(Boolean).join(' ') || null };
}
