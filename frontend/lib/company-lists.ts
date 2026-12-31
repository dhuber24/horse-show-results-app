/**
 * Whose each record on an organization's division, event and class lists is (the
 * owner, 2026-12-29; `backend/company_list_sources.py`). An *Amateur* off APHA's
 * list, one off AQHA's and one the organization made itself are three rows, each
 * with its association in a column beside it, and its own ages, rules and classes.
 *
 * A list has a name once for each association, and once as the organization's own.
 * A show takes the ones of its breed associations and its clubs, and the
 * organization's own, and never another association's, so an Open show has none of
 * APHA's or AQHA's. On a show each is still that association's, and one of the
 * organization's own is an open one (`lib/whose.ts`).
 */
import { inWords } from '@/lib/company-associations';
import { divisionKey } from '@/lib/division-label';
import { OPEN_LABEL } from '@/lib/show-breed-association';
import type { Owned } from '@/lib/whose';

/** A row of either list, or of a show's. The organization's own have no association,
 *  nor does a show's open one. */
export type ListRow = {
  id: string;
  name: string;
  association_code?: string | null;
};

/** What is said of a row with no association, where the column is not there to. */
const YOUR_OWN = 'your own';

/** By name, and those of one name by association, the organization's own first. */
export const byName = (a: Owned, b: Owned) =>
  a.name.localeCompare(b.name) || (a.association_code ?? '').localeCompare(b.association_code ?? '');

/** Whether two rows are the same association's, or both nobody's: only then may they not
 *  have the same name, and only then is one's division ever in the other's event. */
export const sameOwner = (one?: string | null, other?: string | null) => (one ?? null) === (other ?? null);

/** Says whose a row is, for wherever its name shows without the column beside it:
 *  only for a name the list has more than once. */
export function toldApartBy(rows: ListRow[]): (row: ListRow) => string | null {
  const times = new Map<string, number>();
  for (const { name } of rows) times.set(divisionKey(name), (times.get(divisionKey(name)) ?? 0) + 1);
  return ({ name, association_code }) => (times.get(divisionKey(name))! > 1 ? association_code || YOUR_OWN : null);
}

/** "Amateur (APHA)", or the name alone. */
export const withWhose = (name: string, whose: string | null) => (whose ? `${name} (${whose})` : name);

/** Every division in every event of the same association's, to set a rule for one in the
 *  other: a class is in APHA's *Amateur* and APHA's *Trail*, never in AQHA's or an open
 *  one. */
export function pairsOf(divisions: ListRow[], events: ListRow[]): { division_id: string; discipline_id: string }[] {
  return events.flatMap((event) =>
    divisions
      .filter((division) => sameOwner(division.association_code, event.association_code))
      .map((division) => ({ division_id: division.id, discipline_id: event.id })),
  );
}

/** Why a show has none of its organization's to start from, and how the next one would. */
export type NoneForShow = { why: string; nextTime: string };

/** Set where the organization has `offered` none for a show, and only other
 *  associations' of these ("divisions", "classes"), whose codes are `leftOut`. Null
 *  where it has some for the show, or none of anybody's. `association` is what the
 *  show runs under, "APHA", "AQHA and NSBA" or "Open" (`runsUnder`). */
export function noneForShow(
  plural: string,
  association: string,
  offered: number,
  leftOut: string[],
): NoneForShow | null {
  if (offered > 0 || leftOut.length === 0) return null;
  const [isOpen, others] = [association === OPEN_LABEL, inWords(leftOut.map((code) => `${code}’s`))];
  return {
    why: `This ${isOpen ? 'is an Open show' : `show runs under ${association}`}, and your organization’s list has only ${others} ${plural}.`,
    nextTime: `To have every new ${association} show start with some, add ${isOpen ? 'your own' : 'them'} on your organization’s Divisions & Events page.`,
  };
}
