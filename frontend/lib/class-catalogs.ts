/** A body's class list, as a show is offered it (2026-12-23).
 *
 *  A show under a breed association with a list (AQHA, APHA, PtHA, ApHC, FQHR) is offered
 *  that list on the Classes tab of its Divisions, Events & Classes step, and so is the
 *  list of any club that sanctions it and keeps one (NRHA, NSBA). A class added goes in
 *  that association's division and event on the show, and carries its code where the list
 *  gives one (`gives_codes`). A show whose bodies keep no list is offered none. The rules
 *  are `backend/standard_classes.py`'s. */

export type ClassCatalogRow = {
  id: string;
  /** Null where the list gives its classes no code (ApHC, NRHA, FQHR). */
  code: string | null;
  name: string;
  division: string;
  sort_order: number;
  notes: string | null;
  /** What the class is called on the schedule when picked: the list's name,
   *  with its division in front where the list prints that name in two. */
  class_name: string;
  /** The division and the event it goes in on this show, by their own names, and the
   *  show's record of each: null for one it would be given with the class. A few of
   *  PtHA's name no event. */
  goes_in: string;
  event: string | null;
  division_id: string | null;
  discipline_id: string | null;
};

export type ClassCatalog = {
  association_id: string;
  association_code: string;
  association_name: string;
  association_type: 'breed' | 'club' | string;
  gives_codes: boolean;
  source_year: number | null;
  classes: ClassCatalogRow[];
};

/** A class name as the backend compares it for "one class of a name a day":
 *  case and spacing folded. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The line over a list's classes: where they are from and what one gets. */
export function catalogIntro({ association_code: code, source_year, gives_codes }: ClassCatalog): string {
  return `From ${code}’s ${source_year ? `${source_year} ` : ''}class list. Press + to put a class on the schedule${gives_codes ? `, with its ${code} code` : ''}. If this show doesn’t have its division or event yet, that is added too. Remove the class below and it comes back here.`;
}
