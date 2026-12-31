import { cache } from 'react';
import { fetchShow } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import { isClassFeeEditorUnit } from '@/lib/fee-units';
import { registrationAnswered } from '@/lib/registration-window';
import { EARLY_MOVE_IN_CODES } from '@/lib/stalls-open';
import { isPermit } from '@/lib/permits';
import { isCampingOption } from '@/lib/camping';
import { chosenAxisRows } from '@/lib/class-order';
import type { ShowClub } from '@/lib/show-clubs';
import type { SkipKey, WizardStepsInput } from '../../../_wizard/steps';

/** The rows the Lodging step manages, found by `code` — also what that step
 *  hands its client. `hookup` is the pre-108 code for the camping line, and the
 *  Early Move-In Pass answers to two codes (`EARLY_MOVE_IN_CODES`); both still
 *  count as lodging that is configured. */
export const LODGING_CODES: ReadonlySet<string> = new Set([
  'stall',
  'shavings',
  'camping',
  'hookup',
  ...EARLY_MOVE_IN_CODES,
]);

/** Whether the Lodging step manages this fee: one of its coded rows, any
 *  line priced per stall, which is the Stalls card's whatever its code
 *  (migration 194) — a tack stall imported off a show bill included — a
 *  camping option (`lib/camping.ts`) or a parking or other permit
 *  (`lib/permits.ts`). */
export function isLodgingStepFee(fee: { code: string; unit: string }): boolean {
  return LODGING_CODES.has(fee.code) || fee.unit === 'per_stall' || isPermit(fee) || isCampingOption(fee);
}

type FeeRow = {
  id: string;
  code: string;
  amount_cents: number;
  unit: string;
};

/** Only what the Judge Cards step turns on. A rail class is placed rather than
 *  scored, so it has no card and does not count towards that step either way. */
type ClassRow = {
  id: string;
  score_type?: string | null;
  judging_system_id?: string | null;
  /** What the class costs to enter; a priced class is one of the Fees step's. */
  entry_fee_cents?: number;
  /** What somebody chose on the Scoring step (migration 155), or null. */
  card_type?: string | null;
  /** How the class is actually placed, derived where nobody chose. */
  effective_card_type?: 'placing' | 'scored' | 'equitation' | 'timed' | null;
};

/** Only the resolved half of `ShowbillOut` is needed here — whether the step is
 *  done turns on what a reader would actually get, not on what the show asked
 *  for. */
type ShowbillState = { effective_source: 'generated' | 'uploaded' };

async function getJson<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) return fallback;
  return res.json();
}

/**
 * Twelve reads, so memoised for the request: a setup step's page and the desktop
 * sidebar beside it (`@sidebar/`) both need these counts, render in the same
 * request, and would otherwise make all twelve twice.
 */
export const fetchStepCounts = cache(async function fetchStepCounts(
  showId: string,
): Promise<WizardStepsInput> {
  const [
    show,
    judges,
    clubs,
    fees,
    classes,
    futurities,
    showbill,
    sidePots,
    skips,
    highPoint,
    divisions,
    disciplines,
  ] = await Promise.all([
    fetchShow(showId),
    getJson<{ id: string }[]>(`${API_URL}/shows/${showId}/judges/`, []),
    getJson<Pick<ShowClub, 'class_ids'>[]>(`${API_URL}/shows/${showId}/classes/sanctioning`, []),
    getJson<FeeRow[]>(`${API_URL}/shows/${showId}/fees/`, []),
    getJson<ClassRow[]>(`${API_URL}/shows/${showId}/classes/`, []),
    getJson<{ id: string }[]>(`${API_URL}/shows/${showId}/futurities/`, []),
    getJson<ShowbillState>(`${API_URL}/shows/${showId}/showbill-document`, {
      effective_source: 'generated',
    }),
    getJson<{ id: string }[]>(`${API_URL}/shows/${showId}/side-pots/`, []),
    // What the office said does not apply (migration 154). A failed read is no
    // skips, which only means nothing is folded away -- never a lost step.
    getJson<{ steps: SkipKey[] }>(`${API_URL}/shows/${showId}/setup-skips`, { steps: [] }),
    getJson<{ point_system: unknown | null }>(`${API_URL}/shows/${showId}/high-point`, { point_system: null }),
    getJson<{ name: string }[]>(`${API_URL}/shows/${showId}/divisions/`, []),
    getJson<{ name: string }[]>(`${API_URL}/shows/${showId}/disciplines/`, []),
  ]);

  const lodgingFeeCount = fees.filter(isLodgingStepFee).length;
  const scoredClasses = classes.filter(
    (c) => c.score_type === 'pattern' || c.score_type === 'time',
  );
  // A show whose only fees-step money is a class fee — an office fee, a drug fee
  // per horse, a jackpot line, whatever a manager named — has done the step.
  // Matched by unit rather than by code, because a manager names these
  // themselves and there is no fixed code to look for any more (see
  // CLASS_FEE_EDITOR_UNITS). The office charge is one of these rows since
  // migration 132, so it needs no separate term here.
  // A class priced on the class itself (the show bill reader writes the bill's
  // rates there) is a class fee too, and the Fees step shows and edits it.
  const feesDone =
    fees.some((f) => isClassFeeEditorUnit(f.unit)) || classes.some((c) => (c.entry_fee_cents ?? 0) > 0);

  return {
    showId,
    registrationAnswered: registrationAnswered(show),
    judgeCount: judges.length,
    clubCount: clubs.length,
    approvingClubCount: clubs.filter((club) => club.class_ids.length > 0).length,
    lodgingFeeCount,
    hasStallPeriod: show.stalls_open_date != null,
    feesCount: feesDone ? 1 : 0,
    divisionCount: chosenAxisRows(divisions).length,
    eventCount: chosenAxisRows(disciplines).length,
    classCount: classes.length,
    // Answered once the show saves its Horses & Riders rules (migration 210);
    // "no rules" counts.
    horseRiderRules: show.horse_rider_rules ?? null,
    judging: { places_required: show.places_required ?? null, ties_must_be_broken: Boolean(show.ties_must_be_broken) },
    futurityCount: futurities.length,
    sidePotCount: sidePots.length,
    highPointChosen: highPoint.point_system != null,
    skippedSteps: skips.steps,
    scoredClassCount: scoredClasses.length,
    cardedClassCount: scoredClasses.filter((c) => c.judging_system_id).length,
    scoringChosenCount: classes.filter((c) => c.card_type).length,
    cardTypeCounts: classes.reduce(
      (acc, c) => {
        const key = c.effective_card_type ?? 'placing';
        acc[key] += 1;
        return acc;
      },
      { placing: 0, scored: 0, equitation: 0, timed: 0 },
    ),
    // Coggins is on unless the show turns it off; a CVI and vaccination records
    // are off unless it turns them on. Counted rather than listed because the
    // hub prints one line per step.
    healthPaperCount: [
      show.requires_coggins ?? true,
      show.requires_health_certificate ?? false,
      show.requires_vaccination ?? false,
    ].filter(Boolean).length,
    // An uploaded bill is a bill on its own; a generated one is only a bill once
    // there is a schedule on it. Every show defaults to the generated option, so
    // marking the step done on arrival would make the tick mean nothing.
    showbillReady:
      showbill.effective_source === 'uploaded' || classes.length > 0,
  };
});
