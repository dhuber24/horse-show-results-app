import { fetchShow } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';
import HorseRiderRulesClient, { type HorseRiderRules } from './HorseRiderRulesClient';

async function fetchRules(showId: string): Promise<HorseRiderRules | null> {
  const headers = await getAuthHeaders();
  if (!headers) return null;
  const res = await fetch(`${API_URL}/shows/${showId}/horse-rider-rules`, { headers, cache: 'no-store' });
  if (!res.ok) return null;
  return res.json();
}

/**
 * How this show handles horse and rider combinations (migration 210).
 *
 * Straight after the Class Builder: the rules are about the classes on the
 * schedule — which are worked one horse at a time, which are rail classes —
 * and the divisions they run in. The first rule is how many horses one
 * exhibitor may show in an individually worked class; the rail classes'
 * rules and Longe Line's come next.
 *
 * Above the rules, who a back number belongs to (`shows.back_number_per`),
 * which was asked on Step 1 until 2026-12-02. It is read off the show.
 */
export default async function SetupHorsesRidersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [show, rules, stepsInput] = await Promise.all([fetchShow(id), fetchRules(id), fetchStepCounts(id)]);

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="horses"
      title="Horses & Riders"
      subtitle="Who a back number belongs to, and how this show handles registration eligibility. GaitDesk will prevent exhibitors from entering classes they aren't eligible for. If you do NOT want GaitDesk to implement rules and enforcement, skip this section and the Show Office will enforce rules manually."
      stepsInput={stepsInput}
      width="form"
    >
      {rules ? (
        <HorseRiderRulesClient
          showId={id}
          initial={rules}
          backNumberPer={show.back_number_per ?? 'exhibitor'}
          showStatus={show.status}
        />
      ) : (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          The rules could not be loaded. Refresh the page to try again.
        </p>
      )}
    </StepLayout>
  );
}
