import { fetchShow, fetchShowTypes, fetchDisciplines, fetchDivisions } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';
import { chosenAxisRows } from '@/lib/class-order';
import DivisionsEventsClient, { type DivisionRow, type EventRow } from './DivisionsEventsClient';

type StandardItem = { name: string; show_type_id?: string | null };

async function fetchAuthed<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) return fallback;
  return res.json();
}

/**
 * The names this show type's standard library offers, one list per axis.
 *
 * A breed show picks from its own association's list. OPEN has no association
 * of its own, so it is offered the AQHA and APHA lists together — the events
 * and divisions both associations run are a good start for an unaffiliated
 * show. Either way the endpoint adds the generic (show_type_id NULL) rows, and
 * the office can still type a name of its own.
 */
async function fetchStandardNames(
  showTypes: { id: string; code: string }[],
  showTypeId: string,
  showTypeCode: string | null,
): Promise<{ events: string[]; divisions: string[] }> {
  const isOpen = showTypeCode === 'OPEN';
  const sources = isOpen
    ? showTypes.filter((t) => t.code === 'AQHA' || t.code === 'APHA')
    : showTypes.filter((t) => t.id === showTypeId);
  const ids = sources.length > 0 ? sources.map((t) => t.id) : [showTypeId];

  const [eventLists, divisionLists] = await Promise.all([
    Promise.all(
      ids.map((id) =>
        fetchAuthed<StandardItem[]>(`${API_URL}/standard-setup/disciplines?show_type_id=${encodeURIComponent(id)}`, []),
      ),
    ),
    Promise.all(
      ids.map((id) =>
        fetchAuthed<StandardItem[]>(`${API_URL}/standard-setup/divisions?show_type_id=${encodeURIComponent(id)}`, []),
      ),
    ),
  ]);

  // The association's row and the generic one often share a name; one chip each.
  const names = (lists: StandardItem[][]) => {
    const seen = new Map<string, string>();
    for (const item of lists.flat()) {
      const name = item.name.trim();
      const key = name.toLowerCase();
      if (name && !seen.has(key)) seen.set(key, name);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  };

  return { events: names(eventLists), divisions: names(divisionLists) };
}

/**
 * Setup: Divisions & Events — the divisions and events this show runs, and
 * nothing else (2026-12-02).
 *
 * Straight before the Class Builder, whose grid is these two lists crossed: an
 * event is a column, a division a row, and a square is the class. The grid used
 * to draw the show type's whole standard library merged with the show's own
 * rows, creating a row on the click that first needed it, so a show running
 * eight events picked its classes out of thirty columns. The office names its
 * events and divisions here instead, from the standard list or in its own
 * words, and the grid draws only those.
 *
 * Divisions carry the riders' ages too (migration 212) — set here because this
 * is where a division is made. They were a folded panel under the Class Builder.
 */
export default async function SetupDivisionsEventsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [show, stepsInput, showTypes, disciplines, divisions] = await Promise.all([
    fetchShow(id),
    fetchStepCounts(id),
    fetchShowTypes(),
    fetchDisciplines(id),
    fetchDivisions(id),
  ]);
  const library = await fetchStandardNames(showTypes, show.show_type_id, show.show_type_code ?? null);

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="divisions"
      title="Divisions & Events"
      subtitle="Create the Divisions and Events this show will run. You will configure and build the Classes in the next step, which will use the Divisions and Events you create on this step"
      stepsInput={stepsInput}
      width="form"
    >
      <DivisionsEventsClient
        showId={id}
        initialDivisions={chosenAxisRows(divisions as DivisionRow[])}
        initialEvents={chosenAxisRows(disciplines as EventRow[])}
        standardDivisions={library.divisions}
        standardEvents={library.events}
      />
    </StepLayout>
  );
}
