import { fetchShow, fetchClasses } from '@/lib/api';
import type { PanelJudge } from '@/lib/fee-units';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import type { ShowClub } from '@/lib/show-clubs';
import SanctioningClient, { type SanctionedClass } from './SanctioningClient';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';

async function fetchAuthed<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) return fallback;
  return res.json();
}

/**
 * Club Fees & Classes: what each club Step 1 picked charges, and which classes it
 * approves. After the classes' step, because neither can be answered without a
 * schedule. A show no club sanctions has nothing here, and the step folds away
 * (`buildSteps`); this page then says where the clubs are picked.
 *
 * The step was *Sanctioning*, and picked the clubs too, until 2026-12-29. Its
 * address is still that.
 */
export default async function SetupSanctioningPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const show = await fetchShow(id);
  const [clubs, classes, judges, stepsInput] = await Promise.all([
    fetchAuthed<ShowClub[] | null>(`${API_URL}/shows/${id}/classes/sanctioning`, null),
    fetchClasses(id),
    // A club may charge per judge (migration 133), which multiplies by the panel —
    // so the screen can say what that comes to, and say when a panel with nobody
    // on it means the fee charges nothing.
    fetchAuthed<PanelJudge[]>(`${API_URL}/shows/${id}/judges/`, []),
    fetchStepCounts(id),
  ]);

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="sanctioning"
      title="Club Fees & Classes"
      subtitle="What each club that sanctions the show charges, and the classes it approves — a club sanctions a list of classes, not the whole schedule."
      stepsInput={stepsInput}
    >
      {clubs ? (
        <SanctioningClient showId={id} clubs={clubs} classes={classes as SanctionedClass[]} judges={judges} />
      ) : (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          The show&apos;s clubs could not be loaded. Reload the page to try again.
        </p>
      )}
    </StepLayout>
  );
}
