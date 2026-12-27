/** What a horse's record still lacks, for the line on its own page. A pattern
 *  is left out: most horses have none, and a certificate says so. */
export function stillToAdd(
  horse: {
    sex: string | null;
    foaling_date: string | null;
    sire_name: string | null;
    dam_name: string | null;
    color_id: string | null;
  },
  registrations: { association_id: string }[],
  documents: { association_id?: string | null }[],
  associations: { id: string; code: string }[],
): string[] {
  const filed = new Set(registrations.map((r) => r.association_id));
  const papers = new Set(documents.map((d) => d.association_id));
  return [
    !horse.sex && 'sex',
    !horse.foaling_date && 'foaling date',
    !horse.sire_name && 'sire',
    !horse.dam_name && 'dam',
    !horse.color_id && 'color',
    // A certificate saved without its number, which was skipped.
    ...associations.filter((a) => papers.has(a.id) && !filed.has(a.id)).map((a) => `${a.code} number`),
  ].filter((label): label is string => Boolean(label));
}
