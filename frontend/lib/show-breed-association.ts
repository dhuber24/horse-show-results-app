/**
 * The breed association a show runs under, or Open, which is none (migration
 * 236, in place of the show types). Every new show starts Open.
 */

/** How a show that runs under no breed association is named. */
export const OPEN_LABEL = 'Open';

/** The code the backend takes for an Open show where it asks for one
 *  (`GET /judging-systems/?association=OPEN`). */
export const OPEN_CODE = 'OPEN';

/** A breed association a show may run under: `GET /associations/?type=breed`. */
export type BreedAssociationOption = { id: string; code: string; name: string };

/** The three fields the show payload carries; all null at an Open show. */
export type ShowBreedFields = {
  breed_association_id?: string | null;
  breed_association_code?: string | null;
  breed_association_name?: string | null;
};

/** "APHA", or "Open". */
export function breedCode(show: ShowBreedFields): string {
  return show.breed_association_code || OPEN_LABEL;
}

/** "American Paint Horse Association (APHA)", or "Open". */
export function breedLabel(show: ShowBreedFields): string {
  if (!show.breed_association_code) return OPEN_LABEL;
  return show.breed_association_name
    ? `${show.breed_association_name} (${show.breed_association_code})`
    : show.breed_association_code;
}
