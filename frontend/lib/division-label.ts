/**
 * A division with the riders' ages beside it, "Jr. (11-13)" (migration 212).
 *
 * Mirrors `backend/division_names.py`, which writes the `label` and
 * `division_label` fields the pages print; this is for a screen that edits the
 * ages and shows what they will read as before they are saved.
 */

/** A division's ages as a show bill prints them, or null where none are stated. */
export function ageText(ageMin: number | null | undefined, ageMax: number | null | undefined): string | null {
  const min = ageMin ?? null;
  const max = ageMax ?? null;
  if (min == null && max == null) return null;
  if (min == null) return `${max} & Under`;
  if (max == null) return `${min} & Over`;
  if (min === max) return String(min);
  return `${min}-${max}`;
}

/** The division as it reads on its own. The name alone where it states no
 *  ages, or already says them ("Jr. 17 & Under"). */
export function divisionLabel(
  name: string,
  ageMin: number | null | undefined,
  ageMax: number | null | undefined,
): string {
  const text = ageText(ageMin, ageMax);
  if (text == null) return name;
  const stated = new Set(name.match(/\d+/g) ?? []);
  const ages = [ageMin, ageMax].filter((n): n is number => n != null).map(String);
  if (ages.every((n) => stated.has(n))) return name;
  return `${name} (${text})`;
}

/**
 * When two division names are one division: periods, case and runs of spaces
 * folded away, so "Jr." and "Jr" match. Mirrors `division_key` in
 * `backend/division_names.py`, which `POST /shows/{id}/divisions/bulk` dedupes
 * on — a screen offering names to add uses it so it never offers one the
 * endpoint would quietly skip.
 */
export function divisionKey(name: string): string {
  return name.replace(/\./g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
