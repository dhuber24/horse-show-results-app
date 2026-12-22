/**
 * The bodies a show runs under, for the association export (migration 225):
 * the breed association it runs under, if any (an Open show runs under none,
 * migration 236), and every club sanctioning it. Mirrors `backend/show_associations.py`, which the export
 * itself answers from -- one file per body, each with that body's class codes
 * and that body's registration and membership numbers.
 */
export type ShowBodies = {
  breed_association_code?: string | null;
  sanctioning?: { code?: string | null }[] | null;
};

export function exportBodies(show: ShowBodies): string[] {
  const codes: string[] = [];
  const add = (code: string | null | undefined) => {
    const value = (code ?? '').trim();
    if (value && !codes.some((c) => c.toUpperCase() === value.toUpperCase())) codes.push(value);
  };
  add(show.breed_association_code);
  for (const club of show.sanctioning ?? []) add(club.code);
  return codes;
}
