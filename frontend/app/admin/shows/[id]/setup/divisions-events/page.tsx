import { fetchClasses, fetchDisciplines, fetchDivisions, fetchRings, fetchShow } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import { byName } from '@/lib/company-lists';
import type { DivisionRow, EventRow } from '@/components/show-rules/ListsEditor';
import type { OrganizationSettings } from '@/lib/organization-settings';
import { LIST_TABS, pickTab } from '@/lib/show-rules';
import type { ShowClass, ShowRing } from '@/lib/show-schedule';
import { associationsOn, runsUnder, takenToBe } from '@/lib/whose';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';
import ShowListsClient, { type OrganizationLists } from './ShowListsClient';

async function fetchAuthed<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return fallback;
  return res.json();
}

const NONE_OFFERED: OrganizationLists = {
  divisions: [],
  disciplines: [],
  left_out: { divisions: [], disciplines: [] },
};

/**
 * Setup: Divisions, Events & Classes. What this show runs, a tab for each, as on its
 * organization's own Divisions & Events page (the owner, 2026-12-30). It was two steps:
 * Divisions & Events, and the Class Builder, whose address (`/classes`) comes here.
 *
 * The divisions and events are started from the organization's that are for this show
 * (`GET /shows/{id}/organization-lists`), and every one on the lists of the associations
 * it runs under is there to add. Each division, event and class is one association's or an
 * open one (`lib/whose.ts`). A division has its riders' ages (migration 212).
 *
 * Ahead of Club Fees & Classes, Futurities and Fees, which all pick from the classes.
 */
export default async function SetupDivisionsEventsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const url = `${API_URL}/shows/${encodeURIComponent(id)}`;
  const [show, stepsInput, disciplines, divisions, classes, rings, lists, organization] = await Promise.all([
    fetchShow(id),
    fetchStepCounts(id),
    fetchDisciplines(id),
    fetchDivisions(id),
    fetchClasses(id),
    fetchRings(id),
    fetchAuthed(`${url}/organization-lists`, NONE_OFFERED),
    fetchAuthed<OrganizationSettings | null>(`${url}/organization-settings`, null),
  ]);
  // An API a deploy has not reached yet says nothing of whose its names are.
  const offered = lists.left_out ? lists : NONE_OFFERED;

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="divisions"
      title="Divisions, Events & Classes"
      subtitle="The divisions, events and classes this show runs. A class you add brings its division and event with it."
      stepsInput={stepsInput}
      width="form"
    >
      <ShowListsClient
        show={{
          id,
          name: show.name,
          start_date: show.start_date,
          end_date: show.end_date,
          associations: associationsOn(show),
          runsUnder: runsUnder(show),
          rings: rings as ShowRing[],
        }}
        takenToBe={takenToBe(show)}
        initial={{
          divisions: divisions as DivisionRow[],
          events: disciplines as EventRow[],
          classes: classes as ShowClass[],
        }}
        initialTab={pickTab(LIST_TABS, typeof tab === 'string' ? tab : undefined)}
        offered={{
          ...offered,
          divisions: offered.divisions.sort(byName),
          disciplines: offered.disciplines.sort(byName),
        }}
        initialOrganization={organization}
        initialManualNumbers={Boolean(show.class_numbers_as_printed)}
      />
    </StepLayout>
  );
}
