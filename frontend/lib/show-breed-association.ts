/**
 * The breed associations a show runs under, or Open, which is none (migration
 * 236, in place of the show types; several from migration 256). A new show
 * starts with its organization's (`ShowAssociations`).
 */
import type { AssociationOption } from '@/components/AssociationSelect';
import { inWords } from '@/lib/company-associations';

/** How a show that runs under no breed association is named. */
export const OPEN_LABEL = 'Open';

/** The code the backend takes for an Open show where it asks for one
 *  (`GET /judging-systems/?association=OPEN`). */
export const OPEN_CODE = 'OPEN';

/** One breed association a show runs under, with the show's own number and
 *  region or zone with it. */
export type ShowBreed = {
  association_id: string;
  code: string;
  name: string | null;
  show_number: string | null;
  region: string | null;
};

/** What the show payload carries. `breed_associations` is every one of them, in
 *  the show's order; the single fields are the first one's, and are all an API
 *  from before migration 256 sends. The number and region are an Open show's own. */
export type ShowBreedFields = {
  breed_associations?: ShowBreed[] | null;
  breed_association_id?: string | null;
  breed_association_code?: string | null;
  breed_association_name?: string | null;
  show_number?: string | null;
  region?: string | null;
};

/** Every breed association a show runs under; none at an Open show. */
export function showBreeds(show: ShowBreedFields): ShowBreed[] {
  if (show.breed_associations) return show.breed_associations;
  if (!show.breed_association_code) return [];
  return [
    {
      association_id: show.breed_association_id ?? '',
      code: show.breed_association_code,
      name: show.breed_association_name ?? null,
      show_number: show.show_number ?? null,
      region: show.region ?? null,
    },
  ];
}

/** ["APHA", "AQHA"]; none at an Open show. */
export function breedCodes(show: ShowBreedFields): string[] {
  return showBreeds(show).map((breed) => breed.code);
}

/** "APHA", "APHA and AQHA", or "Open". */
export function breedCode(show: ShowBreedFields): string {
  return inWords(breedCodes(show)) || OPEN_LABEL;
}

/** "American Paint Horse Association (APHA)", with every one it runs under, or "Open". */
export function breedLabel(show: ShowBreedFields): string {
  return inWords(showBreeds(show).map(({ code, name }) => (name ? `${name} (${code})` : code))) || OPEN_LABEL;
}

/** The show's number, or each association's own at a show under several: "APHA 1234
 *  and AQHA 5678". Empty while it has none. */
export function showNumbers(show: ShowBreedFields): string {
  const breeds = showBreeds(show);
  if (breeds.length < 2) return (breeds[0] ?? show).show_number ?? '';
  return inWords(breeds.flatMap(({ code, show_number }) => (show_number ? [`${code} ${show_number}`] : [])));
}

/** What is checked on a show's Step 1 (`ShowAssociationsQuestion`): the breed
 *  associations it runs under, and the clubs that sanction it. */
export type PickedAssociations = { breeds: AssociationOption[]; clubs: AssociationOption[] };

/** The checked ones by kind, in the order they are listed. */
export function pickedAssociations(options: AssociationOption[], picked: string[]): PickedAssociations {
  const checked = options.filter((a) => picked.includes(a.id));
  return {
    breeds: checked.filter((a) => a.association_type === 'breed'),
    clubs: checked.filter((a) => a.association_type === 'club'),
  };
}

/** The checked ones in a line: "APHA and AQHA · NSBA", or "Open". */
export function pickedLine({ breeds, clubs }: PickedAssociations): string {
  return [inWords(breeds.map((a) => a.code)) || OPEN_LABEL, inWords(clubs.map((a) => a.code))]
    .filter(Boolean)
    .join(' · ');
}
