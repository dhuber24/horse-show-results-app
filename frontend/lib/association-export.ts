/**
 * The bodies a show runs under, for the association export (migration 225):
 * the breed body its show type names, unless it is an Open show, and every club
 * sanctioning it. Mirrors `backend/show_associations.py`, which the export
 * itself answers from -- one file per body, each with that body's class codes
 * and that body's registration and membership numbers.
 */
export type ShowBodies = {
  show_type_code?: string | null;
  sanctioning?: { code?: string | null }[] | null;
};

export function exportBodies(show: ShowBodies): string[] {
  const codes: string[] = [];
  const add = (code: string | null | undefined) => {
    const value = (code ?? '').trim();
    if (value && !codes.some((c) => c.toUpperCase() === value.toUpperCase())) codes.push(value);
  };
  if ((show.show_type_code ?? '').trim().toUpperCase() !== 'OPEN') add(show.show_type_code);
  for (const club of show.sanctioning ?? []) add(club.code);
  return codes;
}
