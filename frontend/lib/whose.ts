/**
 * Whose each division, event and class on a show is (the owner, 2026-12-30: "no events
 * are shared, all classes either have the association code or none (for open classes)").
 *
 * Each is one association's, a breed association the show runs under or a club that
 * sanctions it, or an open one, which has none. A class is whose its division and its
 * event are, and those are never two different ones'. Where two have the same name the
 * show tells them apart: *Trail (AQHA)*, *Trail (NSBA)*, and *Trail* for the open one.
 *
 * Mirrors `backend/whose.py`, which names and checks them. This is for a page that lists
 * them, offers names to add, or names a class before it is saved.
 */
import { inWords } from '@/lib/company-associations';
import { OPEN_LABEL, showBreeds, type ShowBreedFields } from '@/lib/show-breed-association';

/** One that a show's divisions, events and classes can be. */
export type OnShow = { id: string; code: string };

/** Whose a division, an event or a class is: an association's, or nobody's. */
export type Whose = { id: string | null; code: string | null };

/** Nobody's: an open one. */
export const OPEN: Whose = { id: null, code: null };

/** What it is called where one is chosen: "AQHA", or "Open (no association)". */
export const whoseOption = (code?: string | null): string => code || `${OPEN_LABEL} (no association)`;

/** A division or an event of a show's. One with no code is an open one. */
export type Owned = { name: string; association_code?: string | null };

/** What the show payload says of them. */
export type ShowWithAssociations = ShowBreedFields & {
  sanctioning?: { association_id: string; code: string }[] | null;
};

/** Every one a show runs under: its breed associations in their order, then its clubs. */
export function associationsOn(show: ShowWithAssociations): OnShow[] {
  const clubs = [...(show.sanctioning ?? [])].sort((a, b) => a.code.localeCompare(b.code));
  const byId = new Map([...showBreeds(show), ...clubs].map((a) => [a.association_id, a.code]));
  return [...byId].map(([id, code]) => ({ id, code }));
}

/** "AQHA and NSBA", or "Open" for a show under none. */
export const runsUnder = (show: ShowWithAssociations): string =>
  inWords(associationsOn(show).map((a) => a.code)) || OPEN_LABEL;

/** Whose a name typed for a show is until somebody says: the breed association's at a
 *  show under one, and nobody's at any other. */
export function takenToBe(show: ShowWithAssociations): string | null {
  const breeds = showBreeds(show);
  return breeds.length === 1 ? breeds[0].code : null;
}

/** What one is told apart by where another has its name: " (AQHA)", " (Open)". */
const ending = (code?: string | null) => ` (${code || OPEN_LABEL})`;

/** A name without what told it apart: AQHA's *Trail (AQHA)* is *Trail*. */
export function plainName({ name, association_code }: Owned): string {
  const told = ending(association_code);
  return name.endsWith(told) && name.length > told.length ? name.slice(0, -told.length) : name;
}

/** What a class in this event and division is called until somebody types a name: "Trail
 *  Amateur", or "Trail Amateur (AQHA)" where either is told apart. */
export function suggestedClassName(event: Owned, division: Owned): string {
  const plain = `${plainName(event)} ${plainName(division)}`;
  return plain === `${event.name} ${division.name}` ? plain : `${plain}${ending(event.association_code)}`;
}

/** The one of these associations a text names by its code: *AQHA fee* is AQHA's. None
 *  where it names none of them, or more than one. */
export function namedIn(text: string, associations: OnShow[]): OnShow | null {
  const said = new Set(text.toUpperCase().split(/[^\p{L}\p{N}]+/u));
  const named = associations.filter(({ code }) => said.has(code.toUpperCase()));
  return named.length === 1 ? named[0] : null;
}
