import { fetchShow } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import type { OrganizationSettings } from '@/lib/organization-settings';
import { RULE_TABS, pickTab, type EntryRequirements } from '@/lib/show-rules';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';
import type { HorseRiderRules } from './HorseRiderRulesClient';
import ShowRulesStepClient from './ShowRulesStepClient';

async function fetchAuthed<T>(path: string): Promise<T | null> {
  const headers = await getAuthHeaders();
  if (!headers) return null;
  const res = await fetch(`${API_URL}${path}`, { headers, cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return null;
  return res.json();
}

/**
 * Setup: Show Rules — the rules GaitDesk applies at this show (migration 225;
 * the Horses & Riders step until then, which is now its first tab).
 *
 * A show starts with a copy of its organization's Show Rules
 * (`backend/company_show_rules.py`), and this step changes the show's own:
 *
 * - **Horses & Riders** (migration 210): who a back number belongs to, one
 *   horse per class unless the show ticks classes, and how many horses a rider
 *   and riders a horse may show.
 * - **Entry Requirements**: what an entry in each division needs, and whether
 *   the desk checks membership cards and registration papers.
 * - **Judging & Results**: places required before a class is posted, and
 *   whether ties must be broken.
 *
 * Straight after Divisions, Events & Classes: the rules are about the classes on the
 * schedule and the divisions and events they run in. A rule left off is
 * managed outside GaitDesk, by the show office.
 */
export default async function SetupShowRulesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const [show, rules, entry, organization, stepsInput] = await Promise.all([
    fetchShow(id),
    fetchAuthed<HorseRiderRules>(`/shows/${id}/horse-rider-rules`),
    fetchAuthed<EntryRequirements>(`/shows/${id}/entry-requirements`),
    fetchAuthed<OrganizationSettings>(`/shows/${id}/organization-settings`),
    fetchStepCounts(id),
  ]);

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="horses"
      title="Show Rules"
      subtitle="The rules GaitDesk applies at this show. They start as a copy of your organization's Show Rules, and changes here apply to this show only. If you do NOT want GaitDesk to apply a rule, leave it off and the Show Office will enforce it manually."
      stepsInput={stepsInput}
      width="form"
    >
      {rules && entry ? (
        <ShowRulesStepClient
          showId={id}
          initialTab={pickTab(RULE_TABS, tab)}
          rules={rules}
          backNumberPer={show.back_number_per ?? 'exhibitor'}
          showStatus={show.status}
          entry={entry}
          judging={{
            places_required: show.places_required ?? null,
            ties_must_be_broken: Boolean(show.ties_must_be_broken),
          }}
          organization={organization}
        />
      ) : (
        <p className="text-sm" role="alert" style={{ color: 'var(--error)' }}>
          The rules could not be loaded. Refresh the page to try again.
        </p>
      )}
    </StepLayout>
  );
}
