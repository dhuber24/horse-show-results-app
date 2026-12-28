/**
 * An association's own divisions and events, offered to an organization's lists
 * (the owner's request, 2026-12-27; `GET /api/class-catalogs/by-code/{code}/names`,
 * `backend/association_names.py`). They are read off the association's class
 * list, so what is offered follows the list an admin last uploaded.
 *
 * A name on the organization's list is not offered: it leaves the association's
 * list as it is added, and is back once it is removed or renamed.
 */
import { listNameKey, type ListAxis, type ListCsvRow } from '@/lib/list-csv';

/** The association the Divisions & Events page offers. */
export const OFFERED_ASSOCIATION = 'APHA';

export type NameWithAges = { name: string; age_min: number | null; age_max: number | null };

/** A division whole, and the age splits it can be added as instead: none, or
 *  two and more. */
export type DivisionChoice = NameWithAges & { splits: NameWithAges[] };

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

/**
 * What of a division the association's list still shows: the division whole, and
 * its age splits. `held` is what the organization's list has; `adding` is what
 * is being saved to it, shown until it is there.
 *
 * **Youth is added whole or split, never both.** Its splits cover the same
 * riders, so the first press settles which: whole takes the splits off the
 * association's list, and a split takes the whole off. Amateur Masters stands
 * beside Amateur instead, so each stays until it is added.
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
