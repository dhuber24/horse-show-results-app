import { fetchShow, fetchClasses, fetchDisciplines, fetchDivisions, fetchRings } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import type { StandardClasses } from '@/lib/show-standard-classes';
import StepLayout from '../setup/_lib/StepLayout';
import { fetchStepCounts } from '../setup/_lib/fetchStepCounts';
import ClassWizardClient, {
  type DisciplineItem,
  type DivisionItem,
  type ClassItem,
  type RingItem,
} from './_wizard/ClassWizardClient';

/** The organization's standard classes this show can run; null where they could
 *  not be read, which the panel says. */
async function fetchStandardClasses(showId: string): Promise<StandardClasses | null> {
  const headers = await getAuthHeaders();
  if (!headers) return null;
  const res = await fetch(`${API_URL}/shows/${showId}/classes/standard`, { headers, cache: 'no-store' }).catch(
    () => null,
  );
  return res?.ok ? res.json() : null;
}

/** Setup: the Class Builder. Building the schedule is the longest job in
 *  setting a show up, so it sits in the wizard with the rest of it rather than
 *  behind its own dashboard tile. The route is unchanged — deep links into class
 *  setup and the per-class screens still work.
 *
 *  Straight after Divisions & Events, whose two lists are this step's grid: the
 *  show's own events are its columns and its own divisions its rows, and
 *  nothing else is drawn (2026-12-02). The grid used to merge in the show
 *  type's whole standard library; the division ages that sat in a folded panel
 *  below it moved to that step too, where a division is made.
 *
 *  Ahead of Sanctioning, Futurities and Fees, because all three pick from the
 *  class list: which classes a club approves, which belong to a futurity, and
 *  which classes a fee is narrowed to.
 *
 *  It carried two yellow notices at the top, one linking to Sanctioned Classes
 *  and one to Judging Cards. Both are steps of their own now, which the stepper
 *  above already shows and the Next link already walks into. A banner pointing
 *  at the next step is a second door, and it sat above the wizard somebody came
 *  here to use. */
export default async function ShowClassesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [show, stepsInput, disciplines, divisions, classes, rings, standardClasses] = await Promise.all([
    fetchShow(id),
    fetchStepCounts(id),
    fetchDisciplines(id),
    fetchDivisions(id),
    fetchClasses(id),
    fetchRings(id),
    fetchStandardClasses(id),
  ]);

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="classes"
      title="Class Builder"
      subtitle="Everything the steps after this one ask about — which classes a club approves, which belong to a futurity, which classes a fee applies to, which card each scored class is marked on — is picked from the classes you build here."
      stepsInput={stepsInput}
    >
      <ClassWizardClient
        showId={id}
        showStartDate={show.start_date}
        showEndDate={show.end_date}
        initialDisciplines={disciplines as DisciplineItem[]}
        initialDivisions={divisions as DivisionItem[]}
        initialClasses={classes as ClassItem[]}
        divisionsHref={`/admin/shows/${id}/setup/divisions-events`}
        numbersAsPrinted={Boolean(show.class_numbers_as_printed)}
        rings={rings as RingItem[]}
        standardClasses={standardClasses}
      />
    </StepLayout>
  );
}
