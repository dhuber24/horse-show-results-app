import type { PrintedClass } from '@/lib/class-whose';
import { breedCodes, type ShowBreedFields } from '@/lib/show-breed-association';

/**
 * The bodies a show runs under, for the association export (migration 225):
 * every breed association it runs under, if any (an Open show runs under none),
 * and every club sanctioning it. Mirrors `backend/show_associations.py`, which the export
 * itself answers from -- one file per body, each with that body's class codes
 * and that body's registration and membership numbers.
 */
export type ShowBodies = ShowBreedFields & {
  sanctioning?: { code?: string | null }[] | null;
};

export function exportBodies(show: ShowBodies): string[] {
  const codes: string[] = [];
  const add = (code: string | null | undefined) => {
    const value = (code ?? '').trim();
    if (value && !codes.some((c) => c.toUpperCase() === value.toUpperCase())) codes.push(value);
  };
  breedCodes(show).forEach(add);
  for (const club of show.sanctioning ?? []) add(club.code);
  return codes;
}

/** How many of a show's classes are in none of those files: its open classes, less any
 *  a club approves, which are in that club's. A club with no class of its own and none
 *  approved is sent the whole show, so then there are none. */
export function classesInNoFile(show: ShowBodies, classes: PrintedClass[]): number {
  const inClubs = (cls: PrintedClass, code?: string | null) =>
    cls.association_code === code || (cls.sanctioning_codes ?? []).some((its) => its === code);
  const clubs = show.sanctioning ?? [];
  if (clubs.some((club) => !classes.some((cls) => inClubs(cls, club.code)))) return 0;
  return classes.filter((cls) => !cls.association_code && !cls.sanctioning_codes?.length).length;
}
