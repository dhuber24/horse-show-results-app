import { fetchShow } from '@/lib/api';
import { API_URL, getAuthHeaders } from '@/lib/backend-fetch';
import {
  classPriceJudges,
  isClassFeeEditorUnit,
  isClassFeeUnit,
  judgesOfClasses,
  type PanelJudge,
} from '@/lib/fee-units';
import { showBreeds } from '@/lib/show-breed-association';
import type { ScopeClass, ShowCharge } from '@/components/ShowChargesEditor';
import FeesClient, { type FeeRow } from './FeesClient';
import ClassFees, { type ClassPriceRow } from './ClassFees';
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
// lives in the Futurities step now. Shows set up before migration 107 may still carry the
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
  const [allFees, judges, classes, clubs, futurities, stepsInput] = await Promise.all([
    fetchAuthed<FeeRow[]>(`${API_URL}/shows/${id}/fees/`, []),
    fetchAuthed<PanelJudge[]>(`${API_URL}/shows/${id}/judges/`, []),
    // What Class Fees prices. The classes come first, so a show set up in order
    // has its schedule by now.
    fetchAuthed<(ScopeClass & ClassPriceRow)[]>(`${API_URL}/shows/${id}/classes/`, []),
    // What the clubs' and futurities' steps already charge, quoted below the show's own fees so
    // this step shows the whole bill rather than the show's third of it.
    fetchAuthed<ClubFee[]>(`${API_URL}/shows/${id}/classes/sanctioning`, []),
    loadFuturities(id),
    fetchStepCounts(id),
  ]);
  // The show's own fees, picked out by unit rather than by a list of
  // codes: the whole point is that a manager names their own, so there is no
  // code here to match on. A row still carrying the withdrawn
  // `per_class_per_horse` rides along too, so it can be switched. See
  // CLASS_FEE_EDITOR_UNITS. Those about the classes are in Class Fees, and the
  // rest in Other Fees.
  const charges = allFees.filter((f) => isClassFeeEditorUnit(f.unit)) as ShowCharge[];
  const classCharges = charges.filter((c) => isClassFeeUnit(c.unit));
  // Whose classes a fee can be for: an "AQHA fee" beside an "APHA fee".
  const associations = showBreeds(show).map(({ association_id: id, code }) => ({ id, code }));
  // Whose judges each class counts, as `billing.judges_counted` bills.
  const feeJudges = judgesOfClasses(judges, show, classes);
  // A class with a price is a class fee too, set on the class itself (by the
  // show bill reader, or Class Fees), so it counts towards the step.
  const pricedClasses = classes.some((c) => c.entry_fee_cents > 0);
  const legacyFuturityFee =
    allFees.find((f) => f.code === LEGACY_FUTURITY_CODE) ?? null;

  return (
    <StepLayout
      showId={id}
      showName={show.name}
      current="fees"
      title="Show Fees"
      subtitle="What each class costs to enter, and the show's other fees, such as an office fee or an association's."
      stepsInput={{ ...stepsInput, feesCount: charges.length > 0 || pricedClasses ? 1 : 0 }}
      skip={
        charges.length === 0 && !pricedClasses
          ? {
              label: 'Skip — no show fees',
              note: 'This step is for the show’s own fees: what its classes cost, an office fee, an association’s fee. A show that charges none of those can skip it.',
            }
          : undefined
      }
    >
      <div className="space-y-6">
        {/* First: a bill's entry fee table is mostly class fees ("Single
            class $20", "Jackpot $50"), and the reader writes them onto the
            classes. Shown grouped by price so the table is recognisable here. */}
        <ClassFees
          showId={id}
          initialClasses={classes}
          judges={classPriceJudges(judges, show, classes)}
          charges={classCharges}
          associations={associations}
          feeJudges={feeJudges}
          judgesHref={`/admin/shows/${id}/setup/judges`}
        />
        <FeesClient
          showId={id}
          initialCharges={charges.filter((c) => !isClassFeeUnit(c.unit))}
          associations={associations}
          judges={feeJudges}
          classes={classes}
          legacyFuturityFee={legacyFuturityFee}
          futurityCount={stepsInput.futurityCount}
        />
        {/* Below the show's own fees, not above them. This step is for setting
            the show's own fees; the clubs' and the futurity's are reference,
            and opening on them put a screen of read-only figures between the
            manager and the one box they came here to fill in. */}
        <EarlierFees showId={id} clubs={clubs} futurities={futurities} />
      </div>
    </StepLayout>
  );
}
