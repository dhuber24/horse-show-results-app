import type { CardPhoto } from './card-photos';
import type { ShowPattern } from './patterns';
import { NO_MAPS, type ShowMaps } from './show-maps';
import type { StallPeriod } from './stall-periods';
import type {
  Circuit,
  CircuitLeaderboard,
  HighPointClass,
  PointSystem,
  PointSystemOwner,
  ShowLeaderboard,
} from './high-point';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://backend:8000';

/**
 * The public list of shows: every show but DRAFTs. Pass the signed-in viewer's
 * headers (`getAuthHeaders()`) so a GaitDesk admin or a tester also gets the
 * testing-only shows (migration 221); `scope=public` keeps a show manager on
 * the whole list rather than only the shows they work.
 */
export async function fetchShows(headers?: Record<string, string> | null) {
  const res = await fetch(`${API_URL}/shows/?scope=public`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch shows');
  return res.json();
}

export async function fetchClasses(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/classes/`);
  if (!res.ok) throw new Error('Failed to fetch classes');
  return res.json();
}

export async function fetchEntries(showId: string, classId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/classes/${classId}/entries/`);
  if (!res.ok) throw new Error('Failed to fetch entries');
  return res.json();
}

/**
 * Placings for a class.
 *
 * Pass `headers` (from `getAuthHeaders()`) when the caller is show staff — the
 * backend returns an empty list for a class whose results have not been posted
 * yet, so the scribe's own entry form must identify itself or it will render a
 * blank card over a draft it is halfway through typing.
 */
export async function fetchResults(showId: string, classId: string, headers?: HeadersInit) {
  const res = await fetch(
    `${API_URL}/shows/${showId}/classes/${classId}/results/`,
    headers ? { headers, cache: 'no-store' } : {},
  );
  if (!res.ok) throw new Error('Failed to fetch results');
  return res.json();
}

/**
 * The show's judging panel, names only — no auth required.
 *
 * Placings are recorded per judge, so both the scribe screen and the public
 * class page need the panel to label the cards. Contact details stay behind
 * the staff endpoint; this returns what the show bill already prints.
 */
export async function fetchShowJudgesPublic(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/judges/public`, { cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/**
 * The show's fee schedule — stalls, shavings, camping, late fees — no auth.
 *
 * What the show bill prints. Returns [] rather than throwing: a showbill with
 * no price list is still a usable showbill, and a fee lookup should not be able
 * to take the class schedule down with it.
 */
export async function fetchShowFeesPublic(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/fees/public`, { cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/**
 * The show's stall periods (migration 194) — the windows its stalls are sold
 * for, each with its own move-in and move-out — no auth, printed beside the
 * stall lines. Returns [] on any failure, as the price list does.
 */
export async function fetchShowStallPeriodsPublic(showId: string): Promise<StallPeriod[]> {
  const res = await fetch(`${API_URL}/shows/${showId}/stall-periods/public`, { cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/** What the Show Bill button opens: the document the app generates from this
 *  show's own records, or a file the show uploaded (migration 127).
 *
 *  Falls back to the generated bill on any failure rather than throwing. Every
 *  show has a generated bill, none has ever been without one, and a lookup about
 *  *which* document to draw must not be able to take the document down with it.
 *  Read `effective_source`, never `source` — see `ShowbillOut` in schemas.py. */
export async function fetchShowbill(showId: string): Promise<{
  source: 'generated' | 'uploaded';
  effective_source: 'generated' | 'uploaded';
  document: {
    id: string;
    document_type: string;
    original_filename: string;
    mime_type: string;
    file_size: number;
    created_at: string;
  } | null;
}> {
  const fallback = {
    source: 'generated' as const,
    effective_source: 'generated' as const,
    document: null,
  };
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/showbill-document`, {
      cache: 'no-store',
    });
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

/** The show's patterns and the classes each one runs (migration 146), in the
 *  order their first class runs. Public, like the schedule they hang off.
 *
 *  Returns [] rather than throwing: a show with no patterns on file is the
 *  ordinary case, and a failed lookup must not take down the page around it. */
export async function fetchShowPatterns(showId: string): Promise<ShowPattern[]> {
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/patterns`, { cache: 'no-store' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

/** The photos of a class's judge's cards (migration 177), in the panel's
 *  running order. Public once the class is posted; pass staff headers to see
 *  them before, as `fetchResults` takes them.
 *
 *  Returns [] rather than throwing: most classes have no photo, and a failed
 *  lookup must not take the class's results down with it. */
export async function fetchCardPhotos(
  showId: string,
  classId: string,
  headers?: HeadersInit,
): Promise<CardPhoto[]> {
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/classes/${classId}/card-photos`, {
      headers,
      cache: 'no-store',
    });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

/** The show's futurities as published programme — classes, entry categories,
 *  deadline and Hi-Point divisions. No entries: this is the programme, not the
 *  roster. 404s on a DRAFT show, which reads here as "no futurities". */
export async function fetchShowFuturitiesPublic(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/futurities/public`, {
    cache: 'no-store',
  });
  if (!res.ok) return [];
  return res.json();
}

export async function fetchResultsIndex(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/results-index`);
  if (!res.ok) return {} as Record<string, unknown[]>;
  return res.json();
}

export type MarqueeMode = 'results' | 'message' | 'both' | 'high_point';

export interface Marquee {
  mode: MarqueeMode;
  /** What the board actually runs — `results` whenever a message mode has
   *  nothing to say, or the high point has no points chart behind it, so a
   *  board never scrolls a blank band. */
  effective_mode: MarqueeMode;
  message: string | null;
  updated_at: string | null;
  /** Whether the show keeps high point, so the page can offer that mode. */
  high_point_available?: boolean;
}

/** What the live screens' marquee carries. Falls back to the results on any
 *  failure, which is exactly what the marquee did before it could carry
 *  anything else — a board must keep running whether or not this answers. */
export async function fetchMarquee(showId: string): Promise<Marquee> {
  const fallback: Marquee = {
    mode: 'results',
    effective_mode: 'results',
    message: null,
    updated_at: null,
    high_point_available: false,
  };
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/marquee`, { cache: 'no-store' });
    if (!res.ok) return fallback;
    return ((await res.json()) as Marquee) ?? fallback;
  } catch {
    return fallback;
  }
}

export async function fetchProgramIndex(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/program-index`);
  if (!res.ok) return {} as Record<string, unknown[]>;
  return res.json();
}

export async function fetchHorse(horseId: string, headers?: HeadersInit) {
  const res = await fetch(`${API_URL}/horses/${horseId}`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch horse');
  return res.json();
}

export async function fetchExhibitor(exhibitorId: string, headers?: HeadersInit) {
  const res = await fetch(`${API_URL}/exhibitors/${exhibitorId}`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch exhibitor');
  return res.json();
}

export async function fetchShow(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}`);
  if (!res.ok) throw new Error('Failed to fetch show');
  return res.json();
}

/** Which stall and RV maps the show has on file (migration 182). Public; a
 *  failure reads as "no maps" rather than taking the page down over a link. */
export async function fetchShowMaps(showId: string): Promise<ShowMaps> {
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/maps`, { cache: 'no-store' });
    if (!res.ok) return NO_MAPS;
    const json = (await res.json()) as Partial<ShowMaps>;
    return { stall: json.stall ?? null, rv: json.rv ?? null };
  } catch {
    return NO_MAPS;
  }
}

export async function fetchHorses(headers?: HeadersInit) {
  const res = await fetch(`${API_URL}/horses/`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch horses');
  return res.json();
}

/** Every exhibitor's whole record: an admin's. A picker reads `/exhibitors/names`. */
export async function fetchExhibitors(
  headers?: HeadersInit,
  opts?: { withUser?: boolean },
) {
  const qs = opts?.withUser ? '?with_user=true' : '';
  const res = await fetch(`${API_URL}/exhibitors/${qs}`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch exhibitors');
  return res.json();
}

// fetchShowBackNumbers() was removed: it called the staff-only
// /shows/{id}/back-numbers/ endpoint with no auth headers from public pages,
// so it always 422'd and silently returned []. Back numbers now come resolved
// off the entries and program-index endpoints — see backend/backnumbers.py.

export async function fetchExhibitorHorses(exhibitorId: string) {
  const res = await fetch(`${API_URL}/exhibitors/${exhibitorId}/horses`);
  if (!res.ok) throw new Error('Failed to fetch exhibitor horses');
  return res.json();
}

export async function fetchVenues() {
  const res = await fetch(`${API_URL}/venues/`);
  if (!res.ok) throw new Error('Failed to fetch venues');
  return res.json();
}

export async function fetchVenue(venueId: string) {
  const res = await fetch(`${API_URL}/venues/${venueId}`);
  if (!res.ok) throw new Error('Failed to fetch venue');
  return res.json();
}

export async function fetchShowTypes() {
  const res = await fetch(`${API_URL}/show-types/`);
  if (!res.ok) throw new Error('Failed to fetch show types');
  return res.json();
}

/**
 * What kinds of show each show type recognises — APHA's Single-Judge, Two-Judge,
 * Paint-O-Rama and Zone Show (SC-100, SC-105), plus any generic rows.
 *
 * Returns [] rather than throwing: the category picker is one field on the show
 * details form, and losing the whole form because a lookup was unavailable is a
 * worse failure than an empty select. Fetched whole because the form's show-type
 * picker sits beside it and has to re-filter the moment the type changes.
 */
export async function fetchShowCategories() {
  const res = await fetch(`${API_URL}/show-types/categories`, { cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

/**
 * The registry of bodies a horse or person can be affiliated with (breed
 * registries and club bodies). Distinct from show types, which are show
 * configuration. Pass `type` to fetch only 'breed' or only 'club'.
 */
export async function fetchAssociations(
  headers?: HeadersInit,
  type?: 'breed' | 'club',
) {
  const qs = type ? `?type=${type}` : '';
  const res = await fetch(`${API_URL}/associations/${qs}`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch associations');
  return res.json();
}

export async function fetchShowType(id: string) {
  const res = await fetch(`${API_URL}/show-types/${id}`);
  if (!res.ok) throw new Error('Failed to fetch show type');
  return res.json();
}

export async function fetchUsers(headers?: HeadersInit) {
  const res = await fetch(`${API_URL}/users/`, headers ? { headers } : {});
  if (!res.ok) throw new Error('Failed to fetch users');
  return res.json();
}

export async function fetchBreeds() {
  const res = await fetch(`${API_URL}/breeds/`);
  if (!res.ok) throw new Error('Failed to fetch breeds');
  return res.json();
}

/** Every trainer's whole record: an admin's. Anybody else is refused, and gets an empty list. */
export async function fetchTrainers(headers?: HeadersInit) {
  const res = await fetch(`${API_URL}/trainers/`, headers ? { headers } : {});
  if (!res.ok) return [];
  return res.json();
}

/**
 * The trainers a horse form may pick: those with their own GaitDesk account, by
 * id and name (`GET /trainers/names`). Not `fetchTrainers`, the admin's whole
 * list, which still carries rows typed in from a horse form before a trainer had
 * to sign up to be named.
 */
export async function fetchTrainerNames(headers?: HeadersInit) {
  const res = await fetch(`${API_URL}/trainers/names`, headers ? { headers, cache: 'no-store' } : { cache: 'no-store' });
  if (!res.ok) return [];
  return res.json();
}

export async function fetchBreed(id: string) {
  const res = await fetch(`${API_URL}/breeds/${id}`);
  if (!res.ok) throw new Error('Failed to fetch breed');
  return res.json();
}

export async function fetchHorseColors() {
  const res = await fetch(`${API_URL}/horse-colors/`);
  if (!res.ok) throw new Error('Failed to fetch horse colors');
  return res.json();
}

export async function fetchHorseColor(id: string) {
  const res = await fetch(`${API_URL}/horse-colors/${id}`);
  if (!res.ok) throw new Error('Failed to fetch horse color');
  return res.json();
}

// Coat patterns are the second axis of a coat and lived in the colour list until
// migration 116 — a Paint is a colour AND a pattern, and one list could only
// hold one of them.
export async function fetchHorsePatterns() {
  const res = await fetch(`${API_URL}/horse-patterns/`);
  if (!res.ok) throw new Error('Failed to fetch horse patterns');
  return res.json();
}

export async function fetchHorsePattern(id: string) {
  const res = await fetch(`${API_URL}/horse-patterns/${id}`);
  if (!res.ok) throw new Error('Failed to fetch horse pattern');
  return res.json();
}

export async function fetchExhibitorByUser(userId: string) {
  const res = await fetch(`${API_URL}/exhibitors/by-user/${userId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Failed to fetch exhibitor');
  return res.json();
}

export async function fetchHorseRegistrations(horseId: string) {
  const res = await fetch(`${API_URL}/horses/${horseId}/registrations`);
  if (!res.ok) throw new Error('Failed to fetch horse registrations');
  return res.json();
}

export async function fetchRings(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/rings/`);
  if (!res.ok) return [];
  return res.json();
}

export async function fetchDisciplines(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/disciplines/`);
  if (!res.ok) return [];
  return res.json();
}

export async function fetchDivisions(showId: string) {
  const res = await fetch(`${API_URL}/shows/${showId}/divisions/`);
  if (!res.ok) return [];
  return res.json();
}

/**
 * Where the signed-in caller stands at one show — signed up, back number,
 * classes entered.
 *
 * Falls back to "no standing" rather than throwing. This decorates the show
 * page; a hiccup here should change the banner, never blank the page the
 * classes are on.
 */
export async function fetchMyShowStanding(showId: string, headers?: HeadersInit) {
  try {
    // Explicitly uncached. The entire point of this call is that the banner
    // changes the moment someone signs up — serving it from the data cache
    // would put "Registration is open, sign up" back in front of a person who
    // just did, which is the bug it exists to fix.
    const res = await fetch(`${API_URL}/my-shows/${showId}`, {
      cache: 'no-store',
      ...(headers ? { headers } : {}),
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchStandardDisciplines(showTypeId?: string) {
  const url = showTypeId
    ? `${API_URL}/standard-setup/disciplines?show_type_id=${encodeURIComponent(showTypeId)}`
    : `${API_URL}/standard-setup/disciplines`;
  const res = await fetch(url);
  if (!res.ok) return [];
  return res.json();
}

export async function fetchStandardDivisions(showTypeId?: string) {
  const url = showTypeId
    ? `${API_URL}/standard-setup/divisions?show_type_id=${encodeURIComponent(showTypeId)}`
    : `${API_URL}/standard-setup/divisions`;
  const res = await fetch(url);
  if (!res.ok) return [];
  return res.json();
}

/** The show's high-point standings (migration 147). Public. Null when the
 *  backend cannot answer, so the page can say so rather than render nothing. */
export async function fetchShowLeaderboard(showId: string): Promise<ShowLeaderboard | null> {
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/leaderboard`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** A season circuit and its standings. Public; null on 404 or failure. */
export async function fetchCircuitLeaderboard(
  circuitId: string,
  headers?: Record<string, string> | null,
): Promise<CircuitLeaderboard | null> {
  try {
    // The viewer's headers count a testing-only show for an admin or a tester
    // (migration 221); without them it is left out.
    const res = await fetch(`${API_URL}/circuits/${circuitId}/leaderboard`, {
      cache: 'no-store',
      ...(headers ? { headers } : {}),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** The points systems the caller may use — their show companies', or every
 *  one for a GaitDesk admin (migration 148). Needs the caller's headers. */
export async function fetchPointSystems(headers: HeadersInit | null): Promise<PointSystem[]> {
  if (!headers) return [];
  try {
    const res = await fetch(`${API_URL}/point-systems`, { headers, cache: 'no-store' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

/** Every class of a show with its entries, whether it counts toward high point,
 *  and what it puts up for grabs (migration 167), with whether the show's team
 *  classes also count toward the division standings (migration 208). Show
 *  office only; empty on a failure, so the chart beside it still loads. */
export async function fetchHighPointClasses(
  showId: string,
  headers: HeadersInit | null,
): Promise<{ classes: HighPointClass[]; teamPointsInDivisions: boolean }> {
  const none = { classes: [], teamPointsInDivisions: false };
  if (!headers) return none;
  try {
    const res = await fetch(`${API_URL}/shows/${showId}/high-point/classes`, { headers, cache: 'no-store' });
    if (!res.ok) return none;
    const body = (await res.json().catch(() => null)) as
      | { classes?: HighPointClass[]; team_points_in_divisions?: boolean }
      | null;
    return { classes: body?.classes ?? [], teamPointsInDivisions: Boolean(body?.team_points_in_divisions) };
  } catch {
    return none;
  }
}

/** The companies the caller may keep a points system under. */
export async function fetchPointSystemOwners(headers: HeadersInit | null): Promise<PointSystemOwner[]> {
  if (!headers) return [];
  try {
    const res = await fetch(`${API_URL}/point-systems/companies`, { headers, cache: 'no-store' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

/** Every circuit. Pass staff headers to include DRAFT shows in each list. */
export async function fetchCircuits(headers?: HeadersInit): Promise<Circuit[]> {
  try {
    const res = await fetch(`${API_URL}/circuits`, { cache: 'no-store', ...(headers ? { headers } : {}) });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}
