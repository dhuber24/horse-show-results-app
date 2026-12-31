/**
 * Whose each class is, where a list of classes says so: a show's schedule, and the
 * classes read off a show bill (the owner, 2026-12-30: "all classes either have the
 * association code or none (for open classes)").
 *
 * An association gives its classes a code or it does not: AQHA's and APHA's lists do, and
 * NSBA's does not, so only a class of the first kind can be short of one.
 */
import { OPEN_LABEL } from '@/lib/show-breed-association';
import { plainName } from '@/lib/whose';

/** Whose one class is, by code, and its code on that association's list. */
export type ClassIs = { association_code: string | null; code: string | null };

/** A class of a show's, as its schedule has it. */
export type ScheduledClass = {
  association_code?: string | null;
  associations?: { association_class_code?: string | null }[];
};

export const classIs = ({ association_code, associations }: ScheduledClass): ClassIs => ({
  association_code: association_code ?? null,
  code: associations?.find((a) => a.association_class_code)?.association_class_code ?? null,
});

/** A class as a page that prints the show's classes is sent it. */
export type PrintedClass = {
  association_code?: string | null;
  /** The clubs that sanction it: the one whose it is, or any that approve an open class. */
  sanctioning_codes?: string[] | null;
};

/** Whose each class in a list is, for a mark beside its name: a code, and nothing for an
 *  open class. Nothing for any where they are all the same one's. `list` is the whole
 *  show's, so that a class is marked the same on every day. */
export function ownerIn(list: PrintedClass[]): (cls: PrintedClass) => string | null {
  const apart = new Set(list.map((c) => c.association_code ?? null)).size > 1;
  return (cls) => (apart && cls.association_code) || null;
}

/** What a show bill and an entry form mark a class with: whose it is (`ownerIn`), and the
 *  clubs that sanction it. */
export function marksIn(list: PrintedClass[]): (cls: PrintedClass) => string[] {
  const owner = ownerIn(list);
  return (cls) => [...new Set([owner(cls), ...(cls.sanctioning_codes ?? [])])].filter((code) => code !== null);
}

/** A class's division with its riders' ages, "Jr. (11-13)", without what tells it apart
 *  from another association's: that is the row's mark. */
export function printedDivision(cls: {
  division_name?: string | null;
  division_label?: string | null;
  association_code?: string | null;
}): string | null {
  const { division_name: name, association_code } = cls;
  return name ? (cls.division_label ?? name).replace(name, plainName({ name, association_code })) : null;
}

/** Whether it is one its association's list would have a code for, and has none. */
export const lacksCode = ({ association_code, code }: ClassIs, givesCodes: ReadonlySet<string>) =>
  association_code !== null && !code && givesCodes.has(association_code);

/** "AQHA 437000", "AQHA, no code", "NSBA", or "Open class". `givesCodes` has the
 *  associations whose lists give one. */
export function whoseText(its: ClassIs, givesCodes: ReadonlySet<string>): string {
  if (!its.association_code) return `${OPEN_LABEL} class`;
  if (its.code) return `${its.association_code} ${its.code}`;
  return lacksCode(its, givesCodes) ? `${its.association_code}, no code` : its.association_code;
}

/** What giving classes to an association did, or to nobody (null): `changed` as they are
 *  now. `short` where its list had no code for some, which is left for the office to give
 *  them: a class takes one only where exactly one on the list says the same. */
export function givenTo(
  code: string | null,
  changed: ClassIs[],
  givesCodes: ReadonlySet<string>,
): { text: string; short: boolean } {
  const n = changed.length;
  const are = n === 1 ? '1 class is' : `${n} classes are`;
  if (!code) return { text: `${are} open now, with no association code.`, short: false };
  const without = changed.filter((c) => lacksCode(c, givesCodes)).length;
  if (!without) return { text: `${are} ${code}’s now${givesCodes.has(code) ? ', with a code' : ''}.`, short: false };
  const which = without < n ? `${without} of them` : n === 1 ? 'it' : 'any of them';
  return {
    text: `${are} ${code}’s now. ${code}’s list has no one class that says the same as ${which}, so press No code on a row to give it one.`,
    short: true,
  };
}

/** Some of a list's classes: one association's, those of its with no code, or the open
 *  ones. */
export type WhoseGroup = { key: string; label: string; count: number; has: (its: ClassIs) => boolean };

/** The groups a list has classes in: each association's in `order`, then any other's,
 *  then the open ones. */
export function whoseGroups(list: ClassIs[], order: string[], givesCodes: ReadonlySet<string>): WhoseGroup[] {
  const others = list.flatMap((c) => (c.association_code ? [c.association_code] : [])).sort();
  const groups = [...new Set([...order, ...others])].flatMap((code) => [
    { key: code, label: code, has: (c: ClassIs) => c.association_code === code },
    {
      key: `${code}:none`,
      label: `${code} with no code`,
      has: (c: ClassIs) => c.association_code === code && lacksCode(c, givesCodes),
    },
  ]);
  return [...groups, { key: 'open', label: 'Open classes', has: (c: ClassIs) => c.association_code === null }]
    .map((group) => ({ ...group, count: list.filter(group.has).length }))
    .filter((group) => group.count > 0);
}

/** "AQHA 71 (3 with no code), NSBA 56, open 14". */
export function whoseSummary(list: ClassIs[], order: string[], givesCodes: ReadonlySet<string>): string {
  const groups = whoseGroups(list, order, givesCodes);
  const without = new Map(groups.flatMap((g) => (g.key.endsWith(':none') ? [[g.key.slice(0, -5), g.count]] : [])));
  return groups
    .filter((g) => !g.key.endsWith(':none'))
    .map((g) => {
      const short = without.get(g.key);
      return `${g.key} ${g.count}${short ? ` (${short} with no code)` : ''}`;
    })
    .join(', ');
}
