'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { CancellationWindow, ProfileStatus } from '../register/types';
import type { RegistrationWindow } from '@/lib/registration-window';
import {
  EARLY_MOVE_IN_CODES,
  formatStallsOpen,
  formatWallClock,
  isEarlyMoveInPass,
  passAllowance,
} from '@/lib/stalls-open';
import { arrivalNote, departureNote, passLineText } from '@/lib/move-in';
import { isPermit, permitNoun } from '@/lib/permits';
import {
  isHorseStallKind,
  isStallType,
  periodWindow,
  STALL_TYPE_LABEL,
  STALL_TYPES,
  stallCheckText,
  type StallCheck,
  type StallKind,
  type StallPeriod,
} from '@/lib/stall-periods';
import { stallsLocked, type StallGroup } from '@/lib/stall-groups';
import StallGroupBox from './StallGroupBox';

/**
 * Stalls, shavings, camping, arrival dates and a note to the office — the whole
 * of show sign-up apart from the page it sits on.
 *
 * Extracted when the registration screen absorbed it. An exhibitor signing up
 * for a show is doing one thing, not two: reserving what they need on the
 * grounds and entering the classes they came for. Those were two screens with a
 * redirect between them, and the redirect is what made it feel like two jobs.
 * Now `/shows/[id]/register` renders this inside a collapsible section and
 * `/shows/[id]/signup` renders it as its own page, both from this component, so
 * the two cannot drift into disagreeing about a price or a quantity.
 *
 * Every rate comes from `rate_cents`, never `amount_cents`: it is what *this*
 * exhibitor is charged — their locked-in early rate if they already booked the
 * line, today's rate otherwise. Quoting the standard rate while the backend
 * bills the early one is exactly the disagreement `billing.py` exists to
 * prevent (see Claude.md).
 */

export type FeeOption = {
  id: string;
  code: string;
  label: string;
  unit: string;
  /** The standard (post-deadline) rate. */
  amount_cents: number;
  /** What *this* exhibitor is charged per unit: their locked-in rate if they
   *  already booked this line, today's rate otherwise. The only number to
   *  multiply by a quantity. */
  rate_cents: number;
  early_amount_cents: number | null;
  early_deadline: string | null;
  /** The hour on that day (migration 190), local to the venue; printed only. */
  early_deadline_time?: string | null;
  /** Whether a booking made today would still get the early rate. */
  early_rate_open: boolean;
  /** The fewest of this line the show will take once you book any of it
   *  (migration 128) — a show that needs four bags a stall sets it here.
   *  0 means no floor *of its own*: a show that bans outside shavings still
   *  requires bedding from anybody who books a stall, derived by
   *  `requiredQuantities` below and enforced by `backend/reservations.py`.
   *  The picker starts at whichever floor applies and will not go under it;
   *  `PUT /signup` refuses the same way, so the control is a courtesy rather
   *  than the rule. */
  min_quantity: number;
  notes: string | null;
  /** On a stall line (migration 194): what it sells, the period it is sold
   *  for (null is the whole show), and a tack stall's minimum horse stalls. */
  stall_kind?: StallKind | null;
  stall_period_id?: string | null;
  horses_per_tack_stall?: number | null;
  /** When holders may move in (migration 195) — the Early Move-In Pass's own
   *  day and hour, venue wall-clock. */
  move_in_date?: string | null;
  move_in_time?: string | null;
  /** When that window closes (migration 203). */
  move_in_end_date?: string | null;
  move_in_end_time?: string | null;
  /** Booked once and priced per exhibitor (migration 196): a tick box, not a
   *  count. */
  one_per_exhibitor?: boolean;
};

export type SignupData = {
  show: {
    id: string;
    name: string;
    status: string;
    start_date: string;
    end_date: string;
    shavings_ban_outside: boolean;
    /** When stalls open (migration 181): venue wall-clock, printed as set. */
    stalls_open_date?: string | null;
    stalls_open_time?: string | null;
    /** Every horse entered needs its own stall (migration 194). */
    stall_per_horse_required?: boolean;
    /** The stall rules every period shares (migration 207), above the stalls. */
    stalling_notes?: string | null;
  };
  exhibitor: { id: string; full_name: string };
  fee_options: FeeOption[];
  /** The windows stall lines are sold for (migration 194); empty when every
   *  stall is for the whole show. */
  stall_periods?: StallPeriod[];
  /** What the show would want to know about the saved booking — horses
   *  without a stall, a tack stall short of horses. Flags, never refusals. */
  stall_checks?: StallCheck[];
  signup: {
    show_entry_id: string;
    registered_at: string;
    back_number: number | null;
    arrival_date: string | null;
    departure_date: string | null;
    notes: string | null;
    /** Stabling requests — kept apart from `notes` because the office reads
     *  every one of these at once while drawing the stall chart, and reads
     *  "arriving late Friday" at the gate. */
    stall_request: string | null;
    reservations: { show_fee_id: string; quantity: number }[];
  } | null;
  /** Step one of registration. `PUT /signup` refuses while this is incomplete,
   *  so any screen rendering these fields has to check it first rather than
   *  offering a form the save will turn away. */
  profile?: ProfileStatus;
  cancellation?: CancellationWindow;
  /** The show's two registration cut-offs (migration 159). */
  registration?: RegistrationWindow;
};

/** Grouping for the picker. Units are what the secretary configured on the fee,
 *  so a show that adds its own per-stall or per-night item lands in the right
 *  section without a change here. */
const UNIT_GROUPS: { key: string; heading: string; blurb: string; units: string[] }[] = [
  {
    key: 'stalls',
    heading: 'Stalls',
    blurb: 'For the whole show.',
    units: ['per_stall'],
  },
  {
    key: 'bedding',
    heading: 'Shavings',
    blurb: 'Delivered to your stalls.',
    units: ['per_bag'],
  },
  {
    // per_night, per_day and per_show under one heading because they are the
    // three ways a venue prices the same camping spot, and the show picks one
    // (migrations 108, 111). Splitting them put "Camping" and "For the whole
    // show" side by side and left a whole-show camping spot filed under
    // neither name the exhibitor was looking for.
    //
    // What that split was guarding against — booking two *nights* of a
    // $60-for-the-weekend hook-up and being charged $120 — is now handled where
    // it actually bites: the noun sits against the number being typed, not
    // just in a heading above it. That matters more with per_day in the mix,
    // where the wrong count is off by one rather than obviously doubled.
    key: 'camping',
    heading: 'Camping & hook-ups',
    blurb: 'Space on the grounds.',
    units: ['per_night', 'per_day', 'per_show'],
  },
  {
    // A parking or other permit (`lib/permits.ts`) is priced per show or per
    // day like a camping spot, and found by its code rather than its unit, so
    // it is taken out of Camping and listed under its own heading.
    key: 'permits',
    heading: 'Parking & permits',
    blurb: 'Permits for vehicles and other things on the grounds.',
    units: ['per_show', 'per_day'],
  },
];

/** Which group a line is listed under: a permit under *Parking & permits*,
 *  everything else by its unit. */
function inGroup(groupKey: string, fee: { code: string; unit: string }, units: string[]): boolean {
  if (groupKey === 'permits') return isPermit(fee) && units.includes(fee.unit);
  return !isPermit(fee) && units.includes(fee.unit);
}

const UNIT_NOUN: Record<string, string> = {
  per_stall: 'stall',
  per_bag: 'bag',
  per_night: 'night',
  per_day: 'day',
  per_show: 'spot',
};

/** What one of a line counts: a permit is a permit (or a day of one), not a
 *  camping spot. */
function nounOf(fee: { code: string; unit: string }): string {
  if (isPermit(fee)) return permitNoun(fee.unit);
  return UNIT_NOUN[fee.unit] ?? 'item';
}

/** What the number in the box counts, said next to the box. A per_night, a
 *  per_day and a per_show line look identical until you read the rate, and
 *  they are the one set in this form where getting the count wrong changes
 *  what you pay — by a whole extra spot for per_show, and by a day for the
 *  night/day pair, which is the easier of the two to miss. */
function unitBlurb(units: string[]): string {
  const camping = ['per_night', 'per_day', 'per_show'].filter((u) => units.includes(u));
  if (camping.length > 1) {
    return 'Check what each line is priced by — nights, days or the whole show.';
  }
  if (camping[0] === 'per_show') {
    return 'One price per spot, however long you stay.';
  }
  if (camping[0] === 'per_day') {
    return 'Count days — Friday to Sunday is three.';
  }
  if (camping[0] === 'per_night') {
    return 'Count nights — Friday to Sunday is two.';
  }
  return '';
}

/**
 * The units bedding is sold in, and the units a stall is sold in. Mirrors
 * `backend/reservations.py`, which is where the rule is actually enforced.
 */
const BEDDING_UNITS = ['per_bag'];
const STALL_UNITS = ['per_stall'];

/** A stall a horse stands in — a box or a tie stall: not a tack stall, and not
 *  an add-on priced per stall such as the Early Move-In Pass (migrations 194 and
 *  198). `stall_kind` comes from the backend already read off the line; the
 *  code check covers a payload from before it did. Mirrors
 *  `stabling.is_horse_stall`. */
function isHorseStall(fee: FeeOption): boolean {
  if (!STALL_UNITS.includes(fee.unit)) return false;
  if (fee.stall_kind) return isHorseStallKind(fee.stall_kind);
  return !EARLY_MOVE_IN_CODES.includes(fee.code);
}

/** Where a line sits in its period: box, tie, tack, then anything else (the
 *  period's Early Move-In Pass last). */
function stallTypeOrder(fee: FeeOption): number {
  const at = (STALL_TYPES as readonly string[]).indexOf(fee.stall_kind ?? '');
  return at === -1 ? STALL_TYPES.length : at;
}

/**
 * The fewest of each line this show will take, given what is currently in the
 * boxes.
 *
 * Two facts, not one. `min_quantity` is a number the secretary typed. A show
 * that bans outside shavings has already said bedding must be bought here, and
 * almost every show that means it records *that* rather than a number — so a
 * bedding line at a ban show has a floor of one bag whether or not anybody set
 * a minimum, and the boxes have to know it or the form offers a booking the
 * save is going to refuse.
 *
 * Conditional on a horse stall, because a day-haul entry that ships in on the
 * Saturday and goes home has nothing to bed. That is why this is computed from
 * the live quantities rather than seeded once: dropping to no stalls drops the
 * bedding requirement in the same breath.
 */
function requiredQuantities(
  fees: FeeOption[],
  quantities: Record<string, number>,
  banOutsideShavings: boolean,
): Record<string, number> {
  const stalls = fees
    .filter(isHorseStall)
    .reduce((sum, f) => sum + (quantities[f.id] ?? 0), 0);
  const floors: Record<string, number> = {};
  for (const fee of fees) {
    let floor = fee.min_quantity || 0;
    if (BEDDING_UNITS.includes(fee.unit) && banOutsideShavings && stalls > 0) {
      floor = Math.max(floor, 1);
    }
    floors[fee.id] = floor;
  }
  return floors;
}

function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function formatDeadline(dateStr: string, time?: string | null): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
  });
  return time ? `${date} at ${formatWallClock(time)}` : date;
}

/**
 * The early-bird line under a fee.
 *
 * Three states, and they are genuinely different to the exhibitor: the
 * discount is still open, the deadline has passed but they already hold the
 * rate from an earlier booking, or the deadline has passed and the standard
 * rate is what they'll pay. The open case is checked first because while the
 * deadline stands, booked and unbooked pay the same thing.
 */
function EarlyRateNote({ fee, noun }: { fee: FeeOption; noun: string }) {
  if (fee.early_amount_cents == null || fee.early_deadline == null) return null;

  if (fee.early_rate_open) {
    return (
      <div className="text-xs mt-0.5 font-medium" style={{ color: 'var(--success)' }}>
        {formatMoney(fee.early_amount_cents)} per {noun} until{' '}
        {formatDeadline(fee.early_deadline, fee.early_deadline_time)}.
      </div>
    );
  }
  if (fee.rate_cents === fee.early_amount_cents) {
    return (
      <div className="text-xs mt-0.5" style={{ color: 'var(--success)' }}>
        ✓ Early rate held — you booked before the deadline.
      </div>
    );
  }
  return (
    <div className="text-xs mt-0.5" style={{ color: 'var(--text-dimmed)' }}>
      Early rate ended {formatDeadline(fee.early_deadline, fee.early_deadline_time)}.
    </div>
  );
}

/**
 * The stall checks, said to the exhibitor (migration 194). A warning, not an
 * error: the save still goes through, because the stall may be on somebody
 * else's booking — a parent's, a trainer's, a group's — and only the office
 * can see that. The one exception is an Early Move-In Pass without its stall,
 * which the save refuses (`stabling.pass_refusal`), so the notice does not
 * promise that one will save.
 */
export function StallChecksNotice({ checks }: { checks: StallCheck[] }) {
  const onlyPasses = checks.every((check) => check.code === 'PASS_WITHOUT_STALL');
  const grouped = checks.some((check) => check.group);
  return (
    <div
      className="mt-3 rounded border p-3 text-sm"
      style={{ backgroundColor: 'var(--warning-bg)', borderColor: 'var(--warning-border)', color: 'var(--warning)' }}
      role="status"
    >
      <ul className="space-y-1">
        {checks.map((check, i) => (
          <li key={i}>{stallCheckText(check, 'you')}</li>
        ))}
      </ul>
      <p className="text-xs mt-2">
        {grouped
          ? 'You can still save. These count everyone in your stalling group together — whoever books the group’s stalls can add what is short.'
          : onlyPasses
            ? 'Book the stall before the early move-in pass — a pass needs a stall of yours to move in.'
            : 'You can still save. If somebody else is paying for the stall, say whose it is under Stabling requests.'}
      </p>
    </div>
  );
}

/**
 * What the picker adds up to, for a caller that wants it in a collapsed
 * section header. Exported so the summary and the form cannot disagree.
 */
export function reservationSummary(data: SignupData): { total_cents: number; parts: string[] } {
  const byId = new Map(data.fee_options.map((f) => [f.id, f]));
  let total = 0;
  const parts: string[] = [];
  for (const r of data.signup?.reservations ?? []) {
    const fee = byId.get(r.show_fee_id);
    if (!fee || r.quantity <= 0) continue;
    total += fee.rate_cents * r.quantity;
    if (isEarlyMoveInPass(fee)) {
      // A pass is not a stall, however it is priced.
      parts.push(`${r.quantity} early move-in pass${r.quantity === 1 ? '' : 'es'}`);
      continue;
    }
    const noun = nounOf(fee);
    parts.push(`${r.quantity} ${noun}${r.quantity === 1 ? '' : 's'}`);
  }
  return { total_cents: total, parts };
}

export default function ReservationFields({
  showId,
  data,
  submitLabel,
  totalHint,
  onSaved,
  children,
}: {
  showId: string;
  data: SignupData;
  submitLabel: string;
  /** The line under the total. The sign-up page says class fees come later;
   *  the registration screen has the class picker on it, so it doesn't. */
  totalHint: string;
  /** Run after a successful save. `/signup` forwards to the class picker;
   *  the registration screen is already there and only refreshes. */
  onSaved: () => void;
  /** Anything to sit under the save button — the sign-up page's link onward. */
  children?: React.ReactNode;
}) {
  const { show, fee_options, signup } = data;
  // Nothing to book: the show's Lodging step was skipped or left empty. The
  // registration wizard has no stalls step at all then; this form is only
  // reached from `/signup`, the door releases are signed at, and there it is a
  // sign-up with a note to the office and nothing about stalls or shavings.
  const hasLodging = fee_options.length > 0;
  const sellsBedding = fee_options.some((f) => BEDDING_UNITS.includes(f.unit));

  const [rawQuantities, setRawQuantities] = useState<Record<string, number>>(() => {
    const seed: Record<string, number> = {};
    // A line the show requires starts at the number it requires. Starting at
    // zero and refusing three is the same information delivered after the
    // exhibitor has already decided — and at a show that bans outside
    // shavings, "some bedding" with no number is a stall bedded with two bags
    // where the show wanted four.
    for (const fee of fee_options) seed[fee.id] = fee.min_quantity || 0;
    // What they actually booked wins over the floor — but never falls under it.
    // A show can set a minimum after people have signed up, and somebody who
    // booked two bags in April would otherwise open a form that refuses to save
    // and says nothing about why. Raised here, in the box, where they can see
    // the number change.
    for (const r of signup?.reservations ?? []) {
      const fee = fee_options.find((f) => f.id === r.show_fee_id);
      seed[r.show_fee_id] = Math.max(fee?.min_quantity || 0, r.quantity);
    }
    return seed;
  });
  const [arrival, setArrival] = useState(signup?.arrival_date ?? '');
  const stallsOpen = formatStallsOpen(show.stalls_open_date, show.stalls_open_time);
  const [departure, setDeparture] = useState(signup?.departure_date ?? '');
  const [notes, setNotes] = useState(signup?.notes ?? '');
  const [stallRequest, setStallRequest] = useState(signup?.stall_request ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(
    () =>
      UNIT_GROUPS.map((group) => ({
        ...group,
        fees: fee_options.filter((f) => inGroup(group.key, f, group.units)),
      })).filter((group) => group.fees.length > 0),
    [fee_options],
  );
  // Recomputed as the boxes change, because the bedding floor at a show that
  // bans outside shavings depends on whether a stall has been booked. Somebody
  // adding a stall picks up the requirement in the same moment; somebody
  // dropping to none loses it.
  const floors = useMemo(
    () => requiredQuantities(fee_options, rawQuantities, show.shavings_ban_outside),
    [fee_options, rawQuantities, show.shavings_ban_outside],
  );

  // What is actually in the boxes: never below the floor that applies right now.
  //
  // Derived rather than written back into state. Raising the number with an
  // effect meant the state that feeds the floors is the same state the floors
  // then change — which is a render loop the moment anything about it is not
  // perfectly idempotent, and it was not. Deriving it makes the invariant
  // structural: there is no stored value that can disagree with the floor.
  const quantities = useMemo(() => {
    const out: Record<string, number> = { ...rawQuantities };
    for (const [feeId, floor] of Object.entries(floors)) {
      if (floor > 0 && (out[feeId] ?? 0) < floor) out[feeId] = floor;
    }
    return out;
  }, [rawQuantities, floors]);

  // Stall lines under the period each is sold for (migration 194). Null where
  // the show sells every stall for the whole show, which keeps the one list.
  // Whole-show stalls first, then each period in the office's order, then any
  // whole-show add-on (the move-in pass) last, so it does not sit alone under
  // a "Whole show" heading.
  const stallPeriods = useMemo(() => data.stall_periods ?? [], [data.stall_periods]);
  const stallGroups = useMemo(() => {
    if (stallPeriods.length === 0) return null;
    const known = new Set(stallPeriods.map((p) => p.id));
    const stallFees = fee_options.filter((f) => STALL_UNITS.includes(f.unit));
    const wholeShow = stallFees.filter((f) => !f.stall_period_id || !known.has(f.stall_period_id));
    const groups: {
      key: string;
      name: string;
      window: string | null;
      fees: FeeOption[];
      /** A stall type's own name, by fee id, where the period is the heading. */
      names: Record<string, string>;
      /** The period's move-in notes (migration 199), printed under its heading. */
      notes?: string | null;
    }[] = [];
    const stallsWhole = wholeShow.filter((f) => f.stall_kind !== 'add_on');
    if (stallsWhole.length) {
      groups.push({
        key: 'whole',
        name: 'Whole show',
        window: stallsOpen ? `In ${stallsOpen}` : null,
        fees: stallsWhole,
        names: {},
      });
    }
    for (const period of stallPeriods) {
      // Each period's box, tie and tack stalls (migration 198), in that order,
      // each by its type's name — "Box stall", with the period as the heading
      // — unless two lines in the period sell the same type.
      const fees = stallFees
        .filter((f) => f.stall_period_id === period.id)
        .sort((a, b) => stallTypeOrder(a) - stallTypeOrder(b));
      if (fees.length) {
        const names: Record<string, string> = {};
        for (const f of fees) {
          const kind = f.stall_kind;
          if (isStallType(kind) && fees.filter((g) => g.stall_kind === kind).length === 1) {
            names[f.id] = STALL_TYPE_LABEL[kind];
          }
        }
        groups.push({
          key: period.id,
          name: period.name,
          window: periodWindow(period) || null,
          fees,
          names,
          notes: period.move_in_notes?.trim() || null,
        });
      }
    }
    const extras = wholeShow.filter((f) => f.stall_kind === 'add_on');
    if (extras.length) groups.push({ key: 'extras', name: 'Extras', window: null, fees: extras, names: {} });
    return groups;
  }, [fee_options, stallPeriods, stallsOpen]);

  // What the show would want to know about these stalls (migration 194): a
  // horse showing on a day none of the horse stalls covers, a tack stall short
  // of horses. Starts from the saved booking and is asked again as the stall
  // numbers change, from the backend's rule rather than a copy of it here.
  // Shown, never enforced — the save goes through either way.
  const hasStallLines = fee_options.some((f) => STALL_UNITS.includes(f.unit));
  const [stallChecks, setStallChecks] = useState<StallCheck[]>(data.stall_checks ?? []);
  // The exhibitor's stalling group (migration 216), from `StallGroupBox`. A
  // member whose leader pays books no stall of their own, and the group's
  // stalls count when a pass is capped. Each change to the group asks for the
  // stall checks again: they count the group's stalls, not just these.
  const [stallGroup, setStallGroup] = useState<StallGroup | null>(null);
  const [groupVersion, setGroupVersion] = useState(0);
  const checkedGroupVersion = useRef(0);
  const [groupRefresh, setGroupRefresh] = useState(0);
  const locked = stallsLocked(stallGroup);
  const stallBooking = JSON.stringify(
    fee_options
      .filter((f) => STALL_UNITS.includes(f.unit) && (quantities[f.id] ?? 0) > 0)
      .map((f) => ({ show_fee_id: f.id, quantity: quantities[f.id] })),
  );
  const bookingOnFile = useRef(stallBooking);
  useEffect(() => {
    if (
      !hasStallLines ||
      (stallBooking === bookingOnFile.current && groupVersion === checkedGroupVersion.current)
    ) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/shows/${showId}/register/signup/stall-checks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reservations: JSON.parse(stallBooking) }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (Array.isArray(json)) {
          bookingOnFile.current = stallBooking;
          checkedGroupVersion.current = groupVersion;
          setStallChecks(json as StallCheck[]);
        }
      } catch {
        // Cancelled by the next keystroke, or offline: keep what is shown.
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hasStallLines, showId, stallBooking, groupVersion]);

  // What to say beside the arrival and departure days, from the stalls and
  // passes booked so far (`lib/move-in.ts`): a games-only exhibitor is held to
  // the games move-in, a pass moves the earliest day to its own, and the last
  // booked period says when the stalls must be out. Flags, never refusals.
  const moveInContext = {
    lines: fee_options,
    quantities,
    periods: stallPeriods,
    stallsOpenDate: show.stalls_open_date,
    stallsOpenTime: show.stalls_open_time,
  };
  const arrivalInfo = arrivalNote(arrival, moveInContext);
  const departureInfo = departureNote(departure, moveInContext);

  const stallsBlurb =
    (stallGroups ? 'Each stall is for the period it’s listed under.' : 'For the whole show.') +
    (show.stall_per_horse_required ? ' Every horse you enter needs its own stall.' : '');

  const reservationTotal = fee_options.reduce(
    (sum, fee) => sum + fee.rate_cents * (quantities[fee.id] ?? 0),
    0,
  );

  /**
   * `floor` is the show's minimum, and zero is not below it — it *is* below it.
   *
   * There is no "none" for a line the show requires. A show sets a minimum
   * because it will not have horses bedded on less, and an exhibitor who could
   * answer nought has been handed the same escape the minimum exists to close.
   * `PUT /signup` checks the whole booking against every floor, so a line left
   * out entirely is refused the same way a line set to two is.
   */
  const setQuantity = (feeId: string, value: number, floor = 0) => {
    const clamped = Math.max(0, Math.min(999, value));
    setRawQuantities((prev) => ({ ...prev, [feeId]: Math.max(floor, clamped) }));
  };

  /** How many of a pass this booking allows (`passAllowance`): one per
   *  stall in its period, never below what is on file. In a stalling group
   *  the group's stalls count, less the passes the others already hold for
   *  them — the backend's refusal counts the group the same way. */
  const passAllowanceOf = (fee: FeeOption) => {
    const saved = signup?.reservations?.find((r) => r.show_fee_id === fee.id)?.quantity ?? 0;
    const others = stallGroup?.others_booked;
    if (!others || Object.keys(others).length === 0) {
      return passAllowance(fee, fee_options, quantities, saved);
    }
    const pooled: Record<string, number> = { ...quantities };
    for (const [id, n] of Object.entries(others)) pooled[id] = (pooled[id] ?? 0) + n;
    const allowance = passAllowance(fee, fee_options, pooled, saved);
    if (!allowance || fee.one_per_exhibitor) return allowance;
    return { ...allowance, cap: Math.max(allowance.cap - (others[fee.id] ?? 0), saved) };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (arrival && departure && departure < arrival) {
      setError('Departure date cannot be before the arrival date.');
      return;
    }
    // Checked here as well as on the server, and against the whole booking
    // rather than the lines being sent: leaving a line out entirely is the
    // easiest way to book none of something, which is exactly what
    // `PUT /signup` refuses. Saying it here saves a round trip and puts the
    // sentence next to the box it is about.
    const short = fee_options.find((f) => (quantities[f.id] ?? 0) < (floors[f.id] ?? 0));
    if (short) {
      const noun = nounOf(short);
      const floor = floors[short.id] ?? 0;
      setError(
        `This show requires at least ${floor} ${noun}${floor === 1 ? '' : 's'} of ` +
          `${short.label}.` +
          (!short.min_quantity && BEDDING_UNITS.includes(short.unit)
            ? ' Outside shavings are not allowed here, so bedding has to be bought from the show.'
            : ''),
      );
      return;
    }
    const overPass = fee_options.find((f) => {
      const allowance = passAllowanceOf(f);
      return allowance !== null && (quantities[f.id] ?? 0) > allowance.cap;
    });
    if (overPass) {
      setError(
        `${overPass.label} needs a stall of yours to move in early — one pass per stall. ` +
          'Book the stall first, or take the pass off.',
      );
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/shows/${showId}/register/signup`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reservations: fee_options
            .filter((f) => (quantities[f.id] ?? 0) > 0)
            .map((f) => ({ show_fee_id: f.id, quantity: quantities[f.id] })),
          arrival_date: arrival || null,
          departure_date: departure || null,
          notes: notes.trim() || null,
          stall_request: stallRequest.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const detail =
          typeof json?.detail === 'string'
            ? json.detail
            : json?.detail?.message || json?.error || 'Could not save your sign-up.';
        setError(detail);
        setSaving(false);
        return;
      }
      setSaving(false);
      setGroupRefresh((n) => n + 1);
      onSaved();
    } catch {
      setError('Network error — please try again.');
      setSaving(false);
    }
  };

  /** One line of the picker: its name, price, notes and the stepper. `name`
   *  is what to call it where a heading already says the rest. */
  const renderFee = (fee: FeeOption, name?: string) => {
    const qty = quantities[fee.id] ?? 0;
    // A member of a group whose leader pays (migration 216): the leader books
    // their stalls. A stall booked before joining can still come off.
    const lockedUp = locked && STALL_UNITS.includes(fee.unit);
    const lockedTitle = lockedUp
      ? `${stallGroup?.leader?.name ?? 'Your group’s leader'} books the stalls for ${stallGroup?.name}`
      : undefined;
    const noun = nounOf(fee);
    const floor = floors[fee.id] ?? 0;
    const atFloor = floor > 0 && qty <= floor;
    const allowance = passAllowanceOf(fee);
    const atCap = allowance !== null && qty >= allowance.cap;
    const capTitle =
      allowance === null
        ? undefined
        : allowance.stalls === 0
          ? `Book a stall${fee.stall_period_id ? ' in this period' : ''} first — the pass moves it in early`
          : 'One pass per stall';
    return (
      // Stacked on a phone, side by side from `sm` up. The
      // stepper is a fixed ~200px, so on a 390px screen the label
      // and the show's own notes were being wrung out in a column
      // barely wider than a word — a two-line note rendering as
      // fifteen one-word lines. Nothing shortened in this file
      // fixes that, because the longest text in the row is the
      // secretary's `notes` and this screen does not write it.
      <li
        key={fee.id}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 rounded border px-3 py-2"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface)' }}
      >
        <div className="min-w-0">
          <div className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>
            {name ?? fee.label}
          </div>
          <div className="text-xs" style={{ color: 'var(--muted)' }}>
            {fee.rate_cents > 0
              ? `${formatMoney(fee.rate_cents)} per ${fee.one_per_exhibitor ? 'exhibitor' : noun}`
              : 'No charge'}
            {fee.rate_cents !== fee.amount_cents && (
              <>
                {' '}
                <s>{formatMoney(fee.amount_cents)}</s>
              </>
            )}
            {fee.notes && <> · {fee.notes}</>}
          </div>
          {/* An Early Move-In Pass says when it moves you in, and which
              move-in it beats: its period's, or stalls opening. */}
          {isEarlyMoveInPass(fee) && (
            <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              {passLineText(fee, stallPeriods, show.stalls_open_date, show.stalls_open_time)}
            </div>
          )}
          {allowance !== null && allowance.stalls === 0 && qty === 0 && (
            <div className="text-xs mt-0.5 font-medium" style={{ color: 'var(--warning)' }}>
              Book a stall{fee.stall_period_id ? ' in this period' : ''} first.
            </div>
          )}
          <EarlyRateNote fee={fee} noun={noun} />
          {fee.stall_kind === 'tack' && fee.horses_per_tack_stall ? (
            <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              Needs {fee.horses_per_tack_stall} horse stall
              {fee.horses_per_tack_stall === 1 ? '' : 's'}
              {fee.stall_period_id ? ' in the same period' : ''} for each tack stall.
            </div>
          ) : null}
          {/* Where the number came from rides on the `title` when
              it came from the show's shavings policy rather than a
              minimum typed on the fee — the callout at the top of
              this form has already said it in full, and on a phone
              the two are a thumb's width apart. */}
          {floor > 0 && (
            <div
              className="text-xs mt-0.5 font-medium"
              style={{ color: 'var(--warning)' }}
              title={
                !fee.min_quantity && BEDDING_UNITS.includes(fee.unit)
                  ? 'Outside shavings are not allowed here, so stalls must be bedded with bags bought from the show.'
                  : undefined
              }
            >
              At least {floor} {noun}
              {floor === 1 ? '' : 's'} required.
            </div>
          )}
        </div>
        {fee.one_per_exhibitor ? (
          // Once per exhibitor (migration 196): there is no number to pick.
          <label
            className="flex items-center gap-2 text-sm shrink-0 self-end sm:self-auto"
            style={{ color: 'var(--foreground)' }}
          >
            <input
              type="checkbox"
              checked={qty > 0}
              disabled={qty === 0 && (atCap || lockedUp)}
              title={qty === 0 && lockedUp ? lockedTitle : qty === 0 && atCap ? capTitle : undefined}
              onChange={(e) => setQuantity(fee.id, e.target.checked ? 1 : 0, floor)}
              aria-label={`Add ${fee.label}`}
            />
            Add
          </label>
        ) : (
        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
          <button
            type="button"
            onClick={() => setQuantity(fee.id, qty - 1, floor)}
            disabled={qty === 0 || atFloor}
            className="w-8 h-8 rounded border text-lg leading-none disabled:opacity-40"
            style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
            title={
              atFloor
                ? `This show requires at least ${floor} ${noun}${
                    floor === 1 ? '' : 's'
                  }`
                : qty === 0
                  ? `No ${noun}s reserved`
                  : `One fewer ${noun}`
            }
            aria-label={`One fewer ${fee.label}`}
          >
            −
          </button>
          <input
            type="number"
            min={0}
            max={999}
            value={qty}
            readOnly={lockedUp}
            title={lockedTitle}
            // Snapped back up to the floor on blur rather than
            // as they type: clamping mid-keystroke makes "1" on
            // the way to "12" jump to the minimum and the second
            // digit land somewhere nobody meant.
            onChange={(e) =>
              setRawQuantities((prev) => ({
                ...prev,
                [fee.id]: Math.max(0, Math.min(999, Number(e.target.value) || 0)),
              }))
            }
            onBlur={() =>
              setQuantity(fee.id, allowance !== null ? Math.min(qty, allowance.cap) : qty, floor)
            }
            className="w-16 border rounded px-2 py-1.5 text-sm text-center"
            style={{ borderColor: 'var(--border)' }}
            aria-label={`Number of ${noun}s — ${fee.label}`}
          />
          <button
            type="button"
            onClick={() => setQuantity(fee.id, qty + 1, floor)}
            disabled={atCap || lockedUp}
            title={lockedUp ? lockedTitle : atCap ? capTitle : undefined}
            className="w-8 h-8 rounded border text-lg leading-none disabled:opacity-40"
            style={{ borderColor: 'var(--border)', color: 'var(--text-deep)', backgroundColor: 'var(--surface)' }}
            aria-label={`One more ${fee.label}`}
          >
            +
          </button>
          {/* Against the box, not only in the heading. Nights and
              whole-show spots now sit in the same section, and
              this is the word that tells them apart at the moment
              the number is typed. */}
          <span
            className="text-xs w-11 text-left"
            style={{ color: 'var(--muted)' }}
            aria-hidden
          >
            {noun}
            {qty === 1 ? '' : 's'}
          </span>

        </div>
        )}
      </li>
    );
  };
  return (
    <form onSubmit={handleSubmit}>
      {/* Stated both ways, always. Only rendering the ban left the permissive
          case saying nothing at all, and "nothing" is not an answer to "do I
          need to load six bags into the trailer or not?" — the exhibitor is
          packing either way, and silence just moves the question to a phone
          call to the show office. Only at a show that sells bedding: one
          that sells none has nothing to say about it, and "bags are waiting
          at your stall" would be a promise nobody is keeping. */}
      {sellsBedding &&
        (show.shavings_ban_outside ? (
          <div
            className="rounded-lg border p-3 text-sm"
            style={{ backgroundColor: 'var(--warning-bg)', borderColor: 'var(--warning-border)', color: 'var(--warning)' }}
          >
            <strong>Outside shavings aren&apos;t allowed here.</strong> Order your bedding below.
          </div>
        ) : (
          <div
            className="rounded-lg border p-3 text-sm"
            style={{ backgroundColor: 'var(--success-bg)', borderColor: 'var(--success-border)', color: 'var(--success-strong)' }}
          >
            <strong>You may bring your own shavings.</strong> Ordering below is optional — bags are
            waiting at your stall.
          </div>
        ))}

      {hasLodging && (
        <div className="mt-4 space-y-4">
          {groups.map((group) => (
            <section
              key={group.key}
              className="rounded-lg border p-4"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
            >
              <h3 className="font-semibold" style={{ color: 'var(--foreground)' }}>{group.heading}</h3>
              <p className="text-xs mt-0.5 mb-3" style={{ color: 'var(--muted)' }}>
                {group.key === 'stalls' ? stallsBlurb : group.blurb}
                {/* Derived from the units actually present, so a show selling
                    camping by the night and a show selling it by the weekend
                    each get the sentence that applies to them. */}
                {group.key === 'camping' && (
                  <> {unitBlurb(group.fees.map((f) => f.unit))}</>
                )}
                {/* Repeated next to the number they're about to type. The
                    callout at the top of the form is read once; this is the
                    line they're looking at when they decide on a quantity. */}
                {group.key === 'bedding' && (
                  <span
                    className="font-medium"
                    style={{ color: show.shavings_ban_outside ? 'var(--warning)' : 'var(--success-strong)' }}
                  >
                    {show.shavings_ban_outside
                      ? ' Must be bought here.'
                      : ' Optional — you may bring your own.'}
                  </span>
                )}
              </p>
              {/* The show's General stalling notes (migration 207): for every
                  exhibitor with a stall, whichever period, so above them all. */}
              {group.key === 'stalls' && show.stalling_notes?.trim() && (
                <p
                  className="text-xs mb-3 rounded border px-3 py-2 whitespace-pre-wrap"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
                >
                  {show.stalling_notes.trim()}
                </p>
              )}
              {/* The exhibitor's stalling group (migration 216), at a show
                  that takes groups: above the stalls it counts together. */}
              {group.key === 'stalls' && (
                <StallGroupBox
                  showId={showId}
                  refreshKey={groupRefresh}
                  onChange={(next) => {
                    setStallGroup(next);
                    setGroupVersion((v) => v + 1);
                  }}
                />
              )}
              {/* Stall lines under the period each is sold for (migration
                  194), with its move-in and move-out, where the show sells
                  stalls for part of the show. Otherwise one list. */}
              {group.key === 'stalls' && stallGroups ? (
                <div className="space-y-4">
                  {stallGroups.map((sg) => (
                    <div key={sg.key}>
                      <h4 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
                        {sg.name}
                      </h4>
                      {sg.window && (
                        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>
                          {sg.window}
                        </p>
                      )}
                      {/* What to know about moving in for this period — where
                          to unload, when assignments are posted — as typed. */}
                      {sg.notes && (
                        <p
                          className="text-xs mb-2 rounded border px-3 py-2 whitespace-pre-wrap"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
                        >
                          {sg.notes}
                        </p>
                      )}
                      <ul className="space-y-2">{sg.fees.map((fee) => renderFee(fee, sg.names[fee.id]))}</ul>
                    </div>
                  ))}
                </div>
              ) : (
                <ul className="space-y-2">{group.fees.map((fee) => renderFee(fee))}</ul>
              )}
              {group.key === 'stalls' && stallChecks.length > 0 && (
                <StallChecksNotice checks={stallChecks} />
              )}
            </section>
          ))}
        </div>
      )}

      {/* Stabling requests get their own box, above the general notes.
          "Put me next to Bob Smith" and "arriving late Friday" were one field,
          and they are read at different moments by different people: whoever
          draws the stall chart wants every request together and nothing else,
          and reading them out of a column of arrival plans is how a request
          gets missed. Not asked where the show has no stalls to draw. */}
      {hasLodging && (
      <section
        className="mt-4 rounded-lg border p-4"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      >
        <h3 className="font-semibold" style={{ color: 'var(--foreground)' }}>Stabling requests</h3>
        <p className="text-xs mt-0.5 mb-3" style={{ color: 'var(--muted)' }}>
          Who you&apos;d like to be stalled near. The office does what it can — it&apos;s not a
          promise.
        </p>
        <label className="text-xs block" style={{ color: 'var(--muted)' }}>
          <span className="sr-only">Stabling requests</span>
          <textarea
            value={stallRequest}
            onChange={(e) => setStallRequest(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="e.g. please stall me next to my trainer Bob Smith / Willow Creek barn"
            className="w-full border rounded px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border)' }}
          />
        </label>
      </section>
      )}

      {/* Arrival dates plan the stall chart, so a show with no stalls, shavings
          or camping asks only for the note. */}
      <section
        className={`${hasLodging ? 'mt-4' : ''} rounded-lg border p-4`}
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      >
        <h3 className="font-semibold" style={{ color: 'var(--foreground)' }}>
          {hasLodging ? <>Arrival &amp; notes</> : 'Notes for the show office'}
        </h3>
        <p className="text-xs mt-0.5 mb-3" style={{ color: 'var(--muted)' }}>
          {hasLodging
            ? 'Optional — helps the office plan stall assignments.'
            : 'Optional — anything the office should know before the show.'}
        </p>
        {hasLodging && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-xs" style={{ color: 'var(--muted)' }}>
            Arriving
            <input
              type="date"
              value={arrival}
              onChange={(e) => setArrival(e.target.value)}
              className="mt-1 w-full border rounded px-3 py-2 text-sm"
              style={{ borderColor: 'var(--border)' }}
              aria-describedby={arrivalInfo ? 'stalls-open-note' : undefined}
            />
            {/* Said where the day is picked, and flagged rather than refused:
                an early arrival is the office's to allow, and a `min` on the
                input would stop the form saving over it. Held to the stalls
                actually booked — a games-only exhibitor to the games move-in —
                and where an Early Move-In Pass is the way to ask, it is named. */}
            {arrivalInfo && (
              <span
                id="stalls-open-note"
                className="block mt-1"
                style={{ color: arrivalInfo.warn ? 'var(--warning)' : 'var(--muted)' }}
              >
                {arrivalInfo.text}
              </span>
            )}
          </label>
          <label className="text-xs" style={{ color: 'var(--muted)' }}>
            Leaving
            <input
              type="date"
              value={departure}
              onChange={(e) => setDeparture(e.target.value)}
              className="mt-1 w-full border rounded px-3 py-2 text-sm"
              style={{ borderColor: 'var(--border)' }}
              aria-describedby={departureInfo ? 'stalls-out-note' : undefined}
            />
            {/* When the last booked period's stalls must be out (migration
                194), flagged like an early arrival rather than refused. */}
            {departureInfo && (
              <span
                id="stalls-out-note"
                className="block mt-1"
                style={{ color: departureInfo.warn ? 'var(--warning)' : 'var(--muted)' }}
              >
                {departureInfo.text}
              </span>
            )}
          </label>
        </div>
        )}
        <label className={`text-xs block ${hasLodging ? 'mt-3' : ''}`} style={{ color: 'var(--muted)' }}>
          {hasLodging ? 'Notes for the show office' : <span className="sr-only">Notes for the show office</span>}
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="e.g. arriving late Friday, hauling in with two others"
            className="mt-1 w-full border rounded px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border)' }}
          />
        </label>
      </section>

      <div
        className="mt-5 rounded-lg border p-4 space-y-3"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--background)' }}
      >
        <div className="flex items-center justify-between gap-3">
          {/* A $0.00 "Stalls, shavings & camping" total at a show selling
              none of them would read as something booked for nothing. */}
          {hasLodging ? (
            <div>
              <div className="text-xs uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                Stalls, shavings &amp; camping
              </div>
              <div className="text-xl font-bold" style={{ color: 'var(--foreground)' }}>
                {formatMoney(reservationTotal)}
              </div>
              <div className="text-xs" style={{ color: 'var(--muted)' }}>{totalHint}</div>
            </div>
          ) : (
            <div className="text-xs" style={{ color: 'var(--muted)' }}>{totalHint}</div>
          )}
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded font-medium text-white"
            style={{
              backgroundColor: saving ? 'var(--text-dimmed)' : 'var(--accent)',
              cursor: saving ? 'not-allowed' : 'pointer',
            }}
          >
            {saving ? 'Saving…' : submitLabel}
          </button>
        </div>
        {children}
      </div>

      {error && (
        <div
          className="mt-4 rounded-lg border p-3 text-sm"
          style={{ backgroundColor: 'var(--error-bg)', borderColor: 'var(--error-border)', color: 'var(--error-strong)' }}
        >
          {error}
        </div>
      )}
    </form>
  );
}
