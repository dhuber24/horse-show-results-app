import { fetchShow, fetchDisciplines, fetchDivisions } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';
import { chosenAxisRows } from '@/lib/class-order';
import DivisionsEventsClient, { type DivisionRow, type EventRow } from './DivisionsEventsClient';

async function fetchAuthed<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return fallback;
  return res.json();
}

/** One name each, alphabetical: the chips the step offers. */
function chips(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (name && !seen.has(key)) seen.set(key, name);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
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
 * events and divisions here instead, from its organization's own lists or in
 * its own words, and the grid draws only those. GaitDesk offers no ready-made
 * names (2026-12-15): the chips are the organization's, from its Divisions &
 * Events page (`GET /shows/{id}/organization-lists`).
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
  const [show, stepsInput, disciplines, divisions, organization] = await Promise.all([
    fetchShow(id),
    fetchStepCounts(id),
    fetchDisciplines(id),
    fetchDivisions(id),
    fetchAuthed<{ divisions: string[]; disciplines: string[] }>(
      `${API_URL}/shows/${encodeURIComponent(id)}/organization-lists`,
      { divisions: [], disciplines: [] },
    ),
  ]);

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
        offeredDivisions={chips(organization.divisions)}
        offeredEvents={chips(organization.disciplines)}
      />
    </StepLayout>
  );
}
