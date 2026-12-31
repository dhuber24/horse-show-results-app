/**
 * An association's own divisions and events, offered to the lists of an
 * organization that puts on its shows (the owner's request, 2026-12-27;
 * `GET /api/class-catalogs/by-code/{code}/names`, `backend/association_names.py`,
 * `lib/company-associations.ts`). They are read off the association's class
 * list, so what is offered follows the list an admin last uploaded.
 *
 * A name added from it is not offered again: it leaves the association's list as it
 * is added, and is back once it is removed or renamed. One of another association's,
 * or of the organization's own, still is (`lib/company-lists.ts`).
 */
import { listNameKey, type ListAxis, type ListCsvRow } from '@/lib/list-csv';

/** `age_as_of` is given where the association does not count an age on January 1:
 *  AQHA's Select is from the 50th birthday on. */
export type NameWithAges = Pick<ListCsvRow, 'name' | 'age_min' | 'age_max' | 'age_as_of'>;

/** A division whole, and the age splits it can be added as instead: none, or
 *  two and more. `ways` has their names for each way the association splits it,
 *  where there is more than one: AQHA's Youth, in two or in three. */
export type DivisionChoice = NameWithAges & { splits: NameWithAges[]; ways?: string[][] };

export type EventChoice = { name: string; default_score_type: string; note: string | null };

export type AssociationNames = {
  association_code: string;
  source_year: number | null;
  divisions: DivisionChoice[];
  events: EventChoice[];
};

/** Names as the list's save tells them apart. */
export const nameSet = (names: string[]) => new Set(names.map(listNameKey));

export const hasName = (names: Set<string>, name: string) => names.has(listNameKey(name));

/** Whether a division's splits stand beside it rather than in its place: the
 *  all-ages Amateur is itself one of Amateur's splits, and Masters the other. */
export const splitsStandBeside = (choice: DivisionChoice) => choice.splits.some((s) => s.name === choice.name);

/** The splits on offer, in a group for each way the association splits the division. */
export function splitsByWay(choice: DivisionChoice, splits: NameWithAges[]): NameWithAges[][] {
  const ways = choice.ways ?? [];
  if (ways.length < 2) return splits.length > 0 ? [splits] : [];
  // A split in more than one way is shown once, with the first.
  const wayOf = (split: NameWithAges) => ways.findIndex((way) => way.includes(split.name));
  return [...ways.keys(), -1].map((way) => splits.filter((s) => wayOf(s) === way)).filter((group) => group.length > 0);
}

/**
 * What of a division the association's list still shows: the division whole, and
 * its age splits. `held` is what the organization has added of it; `adding` is what
 * is being saved to it, shown until it is there.
 *
 * **APHA's Youth is added whole or split, never both.** Its splits cover the
 * same riders, so the first press settles which: whole takes the splits off the
 * association's list, and a split takes the whole off. Amateur Masters stands
 * beside Amateur instead, so each stays until it is added. So does every split of
 * AQHA's, which has a youth *TRAIL* beside a *TRAIL 13 AND UNDER*.
 */
export function divisionOffer(
  choice: DivisionChoice,
  held: Set<string>,
  adding: Set<string>,
): { whole: boolean; splits: NameWithAges[] } {
  const toAdd = (row: NameWithAges) => !hasName(held, row.name);
  const chosen = (row: NameWithAges) => hasName(held, row.name) || hasName(adding, row.name);
  const splits = choice.splits.filter((s) => s.name !== choice.name);
  if (splitsStandBeside(choice)) return { whole: toAdd(choice), splits: splits.filter(toAdd) };
  if (chosen(choice)) return { whole: toAdd(choice), splits: [] };
  return { whole: !splits.some(chosen), splits: splits.filter(toAdd) };
}

export const eventRow = (event: EventChoice): ListCsvRow => ({
  name: event.name,
  age_min: null,
  age_max: null,
  default_score_type: event.default_score_type,
});

export const AXIS_WORDS: Record<ListAxis, { singular: string; plural: string }> = {
  division: { singular: 'division', plural: 'divisions' },
  event: { singular: 'event', plural: 'events' },
};
