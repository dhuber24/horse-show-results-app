/** A body's class list, as a show is offered it (2026-12-23).
 *
 *  A show under a breed association with a list (AQHA, APHA, PtHA, ApHC, FQHR)
 *  is offered that list in the Class Builder, and so is the list of any club
 *  that sanctions it and keeps one (NRHA, NSBA). A picked class is created under the
 *  show's own division and event, and carries its code only where the list is
 *  the breed association's and gives one (`gives_codes`). A show whose bodies
 *  keep no list is offered nothing, and builds its classes as before. The rules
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

/** The list's divisions in the order it gives them. */
export function catalogDivisions(list: ClassCatalog): string[] {
  const seen: string[] = [];
  for (const row of list.classes) if (!seen.includes(row.division)) seen.push(row.division);
  return seen;
}

/** The rows a division and a search leave: the search matches the code, the
 *  list's name or the name the class takes on the schedule, each word anywhere. */
export function filterCatalog(
  rows: ClassCatalogRow[],
  { division, query }: { division: string; query: string },
): ClassCatalogRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (division && row.division !== division) return false;
    if (words.length === 0) return true;
    const hay = `${row.code ?? ''} ${row.name} ${row.class_name}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The names the show already runs on a day, which a pick would refuse. */
export function namesOnDay(classes: { class_name: string; class_date: string }[], day: string): Set<string> {
  return new Set(classes.filter((c) => c.class_date === day).map((c) => nameKey(c.class_name)));
}

/** The line under the list's heading: what a picked class gets. */
export function catalogIntro(list: ClassCatalog): string {
  const code = list.association_code;
  if (list.gives_codes) {
    return `Each class you tick is created with its ${code} code, under its division and event. A division or event the show doesn't have yet is added to Divisions & Events.`;
  }
  if (list.association_type === 'club') {
    return `${code} sanctions this show. A class picked from its list is created under its division and event, without a code.`;
  }
  if (list.classes.some((row) => row.code)) {
    return `This show doesn't run under ${code}, so a class picked from its list carries no code.`;
  }
  return `${code}'s rule book gives its classes no codes, so each class you tick is created under its division and event, without one.`;
}

/** The one-line label of the folded panel. */
export function catalogLabel(lists: ClassCatalog[]): string {
  if (lists.length === 1) return `Add classes from ${lists[0].association_code}'s class list`;
  return `Add classes from a class list (${lists.map((l) => l.association_code).join(', ')})`;
}
