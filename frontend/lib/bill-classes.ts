/**
 * The classes on a show bill, between the read and the show: whose each is, and its code
 * there (the owner, 2026-12-30: "all classes either have the association code or none (for
 * open classes)").
 *
 * The backend works each out from what the bill says of it, for the breed associations and
 * clubs checked on the confirm page (`backend/showbill_classes.py`), and says why. The
 * office changes any of them there, and Create is sent only those.
 */
import type { ClassIs } from '@/lib/class-whose';
import type { OnShow } from '@/lib/whose';

/** Whose a class to be made is, null for an open one, and its code there. */
export type BillClassIs = { association_id: string | null; code: string | null };

/** What a class printed on the bill makes, nearly always one class, and what on the bill
 *  says so. Run for two associations, it is a class for each. */
export type BillLine = { classes: BillClassIs[]; why: string };

/** What the office has said of some of them, by the class's place on the bill. */
export type ChosenLines = Record<number, BillClassIs[]>;

export const CHOSEN_HERE = 'Chosen on this page';
const OPEN_CLASS: BillClassIs = { association_id: null, code: null };

/** What the office said, but for a class given to an association it has unchecked since:
 *  the bill's word stands for that one again. */
export function chosenFor(chosen: ChosenLines, onShow: OnShow[]): ChosenLines {
  const known = (its: BillClassIs) => its.association_id === null || onShow.some((a) => a.id === its.association_id);
  return Object.fromEntries(Object.entries(chosen).filter(([, classes]) => classes.every(known)));
}

/** Each class as the show will have it. */
export function linesNow(lines: BillLine[], chosen: ChosenLines, onShow: OnShow[]): BillLine[] {
  const said = chosenFor(chosen, onShow);
  return lines.map((line, i) => (said[i] ? { classes: said[i], why: CHOSEN_HERE } : line));
}

/** A line's classes with an association checked or unchecked, in the show's order. With
 *  none left it is an open class. `code` is the one its list has for the class. */
export function withAssociation(
  classes: BillClassIs[],
  association: OnShow,
  checked: boolean,
  onShow: OnShow[],
  code: string | null,
): BillClassIs[] {
  const others = classes.filter((its) => its.association_id !== null && its.association_id !== association.id);
  const now = checked ? [...others, { association_id: association.id, code }] : others;
  const place = (its: BillClassIs) => onShow.findIndex((a) => a.id === its.association_id);
  return now.length > 0 ? now.sort((a, b) => place(a) - place(b)) : [OPEN_CLASS];
}

/** Whose a class is, by its association's code, to say or to count. */
export const isOf = (its: BillClassIs, onShow: OnShow[]): ClassIs => ({
  association_code: onShow.find((a) => a.id === its.association_id)?.code ?? null,
  code: its.code,
});
