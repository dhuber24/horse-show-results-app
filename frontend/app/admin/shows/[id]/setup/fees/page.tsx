import { fetchShow } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import { breedJudgeCount, isClassFeeEditorUnit, type PanelJudge } from '@/lib/fee-units';
import type { ScopeClass, ShowCharge } from '@/components/ShowChargesEditor';
import FeesClient, { type FeeRow } from './FeesClient';
import ClassPrices, { type ClassPriceRow } from './ClassPrices';
import OnlinePaymentsCard, { type ShowOnlinePayments } from './OnlinePaymentsCard';
import EarlierFees, { type ClubFee } from './EarlierFees';
import StepLayout from '../_lib/StepLayout';
import { fetchStepCounts } from '../_lib/fetchStepCounts';
import { loadFuturities } from '../../futurities/loadFuturity';

async function fetchAuthed<T>(url: string, fallback: T): Promise<T> {
  const headers = await getAuthHeaders();
  if (!headers) return fallback;
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) return fallback;
  return res.json();
}

// No `futurity` fee code here. It was a single per-class amount sitting beside
// the jackpot fee, and a futurity cannot be described by one number: the same
// class is priced three ways depending on how the horse got there, entries
// close on a stated date after which every class carries a late fee, and
// there is an office fee per horse that depends on club membership. That
// lives in Step 6 now. Shows set up before migration 107 may still carry the
// old row; the futurity step links to it rather than this screen silently
// repricing anything.
const LEGACY_FUTURITY_CODE = 'futurity';

export default async function SetupFeesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const show = await fetchShow(id);
  const [allFees, judges, classes, clubs, futurities, onlinePayments, stepsInput] = await Promise.all([
    fetchAuthed<FeeRow[]>(`${API_URL}/shows/${id}/fees/`, []),
    fetchAuthed<PanelJudge[]>(`${API_URL}/shows/${id}/judges/`, []),
    // For the class-scope picker on an automatic charge. The Class Builder
    // is Step 4, so a show set up in order has its schedule by now.
    fetchAuthed<(ScopeClass & ClassPriceRow)[]>(`${API_URL}/shows/${id}/classes/`, []),
    // What Steps 5 and 6 already charge, quoted below the Class Fees box so
    // this step shows the whole bill rather than the show's third of it.
    fetchAuthed<ClubFee[]>(`${API_URL}/shows/${id}/classes/sanctioning`, []),
    loadFuturities(id),
    fetchAuthed<ShowOnlinePayments | null>(`${API_URL}/shows/${id}/online-payments`, null),
    fetchStepCounts(id),
  ]);
  // The show's own class fees, picked out by unit rather than by a list of
  // codes: the whole point is that a manager names their own, so there is no
  // code here to match on. A row still carrying the withdrawn
  // `per_class_per_horse` rides along too, so it can be switched. See
  // CLASS_FEE_EDITOR_UNITS.
  const charges = allFees.filter((f) => isClassFeeEditorUnit(f.unit)) as ShowCharge[];
  // A class with a price is a class fee too, set on the class itself (by the
  // show bill reader, or the Class Builder), so it counts towards the step.
  const pricedClasses = classes.some((c) => c.entry_fee_cents > 0);
  const legacyFuturityFee =
    allFees.find((f) => f.code === LEGACY_FUTURITY_CODE) ?? null;

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="fees"
      title="Show Fees"
      subtitle="What each class costs to enter, and the show's own fees on top — an office fee, an assessment — charged per class, exhibitor, horse or judge — and whether exhibitors can pay online."
      stepsInput={{ ...stepsInput, feesCount: charges.length > 0 || pricedClasses ? 1 : 0 }}
      skip={
        charges.length === 0 && !pricedClasses
          ? {
              label: 'Skip — no show fees',
              note: 'This step is for the show’s own fees — a price per class entered, an office fee, an association assessment. A show that charges none of those can skip it.',
            }
          : undefined
      }
    >
      <div className="space-y-6">
        {/* First: a bill's entry fee table is mostly class prices ("Single
            class $20", "Jackpot $50"), and the reader writes them onto the
            classes. Shown grouped by price so the table is recognisable here. */}
        <ClassPrices showId={id} initialClasses={classes} />
        <FeesClient
          showId={id}
          initialCharges={charges}
          // The breed body's judges, as `billing.breed_judge_count` bills.
          judgeCount={breedJudgeCount(judges, show.show_type_code)}
          classes={classes}
          legacyFuturityFee={legacyFuturityFee}
          futurityCount={stepsInput.futurityCount}
        />
        {onlinePayments && <OnlinePaymentsCard showId={id} initial={onlinePayments} />}
        {/* Below the Class Fees box, not above it. This step is for setting
            the show's own fees; the clubs' and the futurity's are reference,
            and opening on them put a screen of read-only figures between the
            manager and the one box they came here to fill in. */}
        <EarlierFees showId={id} clubs={clubs} futurities={futurities} />
      </div>
    </StepLayout>
  );
}
