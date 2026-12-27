/**
 * Whose a registration number already is. The server decides what counts as
 * the same number: capitals, spaces, dashes and leading zeros do not
 * (`backend/horse_numbers.py`).
 */
export type HorseOnFile = { horse_id: string; horse_name: string; owner_name: string | null };

/** The horse on file under a number, or null for none. Throws when the check
 *  never ran, so that is not taken for a number that is free. */
export async function horseOnFile(associationId: string, number: string): Promise<HorseOnFile | null> {
  const qs = new URLSearchParams({ association_id: associationId, registration_number: number });
  const res = await fetch(`/api/horses/registrations/lookup?${qs}`);
  if (res.ok) return res.json();
  if (res.status === 404) return null;
  throw new Error(`Looking up a registration number answered ${res.status}`);
}
