/**
 * Shared shape of `GET /my-shows`, used by the My Shows page and the Show
 * History tab on the profile. Both read the same payload so a bill can't say
 * one thing in one place and something else in the other.
 */
import type { BackNumberPer } from './back-numbers';
import { classPrice } from './fee-units';

/**
 * `GET /my-shows/{show_id}` — where the signed-in user stands at one show.
 *
 * Separate from `MyShow` on purpose: this one is answered for *anyone* signed
 * in, including staff and exhibitors with no standing at the show, so every
 * field has a meaningful "nothing here" value and the caller never has to
 * branch on a missing record.
 */
export type MyShowStanding = {
  show_id: string;
  /** True only when sign-up was actually completed. A `show_entries` row with
   *  no `registered_at` is the shell a secretary creates when adding a late
   *  entry by hand — the office has no stall numbers, so it does not count. */
  signed_up: boolean;
  registered_at: string | null;
  /** Set when the registration was called off — by the exhibitor while
   *  registration was open, or by the show office at any time. `signed_up` is
   *  already false for one of these; this is what lets a screen say so rather
   *  than reading as never having registered. */
  cancelled_at: string | null;
  /** Whether cancelling is still the exhibitor's own to do — while
   *  registration is open, up to the show company's cut-off. Null for a caller
   *  with no standing at the show. */
  cancellation: {
    self_service: boolean;
    days_until_show: number | null;
    days_before: number;
    deadline: string | null;
  } | null;
  back_number: number | null;
  /** Every number they wear here — one per horse at a show that numbers
   *  horses or pairs (migrations 161, 178) — and which kind the show issues. */
  back_numbers?: number[];
  back_number_per?: BackNumberPer;
  entry_count: number;
  arrival_date: string | null;
  departure_date: string | null;
  /** Required waivers with no signature yet, by either route. Optional ones are
   *  excluded — a permanent nag about something nobody has to sign teaches
   *  people to ignore the banner. */
  waivers_outstanding: number;
  /** Whether the show sells stalls, shavings or camping at all — the banner
   *  only offers to change them where there is something to change. Null when
   *  the caller has no exhibitor record, since that answer is given before the
   *  show is read; optional for a frontend ahead of its backend. Read it as
   *  `!== false`. */
  offers_lodging?: boolean | null;
};

export type BillClassLine = {
  entry_id: string;
  class_id: string;
  class_number: string;
  class_name: string;
  class_date: string;
  horse_name: string | null;
  /** What the line charges for the class itself — 0 where an All Day fee
   *  covered it (migration 186). `list_fee_cents` is the class's own price.
   *  Both All Day fields are optional for a payload built before them. */
  fee_cents: number;
  list_fee_cents?: number;
  /** The price the show set and how it is charged (migration 259). With so much for
   *  each judge, `price_judge_count` is how many. A `priced_once` class charges
   *  nothing here: its price is on `Bill.class_price_lines`. Optional for a payload
   *  built before them. */
  price_unit?: string;
  price_cents?: number;
  price_judge_count?: number | null;
  price_judge_association_code?: string | null;
  priced_once?: boolean;
  all_day_fee_id?: string | null;
  all_day_label?: string | null;
  sanction_cents: number;
  /** The show's own per-class-entry charges counted on this entry — the breed
   *  body's per-judge assessment — itemised. Already inside
   *  `charge_total_cents`; put on the class so a screen quoting a class's fee
   *  does not read $0 over a class that costs $5. Optional for a payload built
   *  before the field existed. */
  charge_cents?: number;
  charges?: BillClassCharge[];
  /** The office made the class free (migration 166): nothing on the line is
   *  owed. Optional for a payload built before the field existed. */
  is_free?: boolean;
  /** The class belongs to a futurity, which prices it (`futurity_lines`), so
   *  its fee here is 0. Optional for a payload built before the field. */
  is_futurity?: boolean;
};

/** One per-class charge, as it lands on one class entry. */
export type BillClassCharge = {
  show_fee_id: string;
  /** Which of the fee's lines this is, as on `BillChargeLine`: a per-judge fee has
   *  one for each breed association's judges at a show under several. Optional for a
   *  payload built before migration 256, whose fees have one line each. */
  judge_count?: number;
  judge_association_code?: string | null;
  label: string;
  cents: number;
};

export type BillReservationLine = {
  show_fee_id: string;
  code: string;
  label: string;
  unit: string;
  quantity: number;
  /** The rate actually charged — the early rate when this line was booked
   *  before the fee's deadline, otherwise the standard rate. */
  amount_cents: number;
  standard_amount_cents: number;
  is_early_rate: boolean;
  reserved_at: string;
  line_total_cents: number;
};

/**
 * One of the show's own charges, applied to this exhibitor.
 *
 * As against `BillReservationLine`, which is a quantity they booked: a charge is
 * derived from what they entered, so there is no `reserved_at` and no early rate
 * to choose between. The counts travel with the line so the bill can print the
 * arithmetic — "$5.00 × 3 judges × 2 horses" is checkable against a paper show
 * bill in a way "$5.00 × 6" is not.
 */
export type BillChargeLine = {
  show_fee_id: string;
  code: string;
  label: string;
  unit: string;
  amount_cents: number;
  horse_count: number;
  judge_count: number;
  /** Set when `judge_count` is one association's carded judges rather than the
   *  whole panel — see `billing.carded_judge_count`. */
  judge_association_code?: string | null;
  /** Entries this line is counted against. Always excludes classes a club
   *  (WSCA, MNSPHC, etc.) sanctions outright — those already carry their own
   *  separate price and are not reported to (or paid for by) the breed
   *  association at all. */
  entry_count: number;
  /** The association whose classes the fee is for, "AQHA" (migration 261); null for every
   *  class. Optional for a payload built before it. */
  whose?: string | null;
  /** Levied per class entry, so its money is also on the class lines
   *  (`BillClassLine.charges`) — a screen listing class fees must not list
   *  this line a second time. */
  per_class?: boolean;
  quantity: number;
  line_total_cents: number;
};

/** "× 2 WSCA judges" when the count is one association's carded judges, "× 4
 *  judges" when it is the whole panel — so a dual-sanctioned bill says whose
 *  judges a fee was multiplied by. */
function judgesText(count: number, code: string | null | undefined): string {
  return `× ${count} ${code ? `${code} ` : ''}judge${count === 1 ? '' : 's'}`;
}

/**
 * The arithmetic behind one of the show's own charges — "$5.00 × 3 judges × 2
 * horses", and for a fee that is one association's "… in AQHA classes". Shared by
 * the exhibitor's bill and the registration desk, so the
 * person at the counter reads the same sentence the exhibitor is holding.
 */
export function chargeArithmetic(
  line: Pick<
    BillChargeLine,
    'unit' | 'amount_cents' | 'horse_count' | 'judge_count' | 'judge_association_code' | 'entry_count' | 'whose'
  >,
): string {
  const parts = [formatMoney(line.amount_cents)];
  if (
    line.unit === 'per_judge_per_horse' ||
    line.unit === 'per_judge_per_exhibitor' ||
    line.unit === 'per_judge_per_entry'
  ) {
    parts.push(judgesText(line.judge_count, line.judge_association_code));
  }
  if (line.unit === 'per_horse' || line.unit === 'per_judge_per_horse') {
    parts.push(`× ${line.horse_count} horse${line.horse_count === 1 ? '' : 's'}`);
  }
  if (line.unit === 'per_judge_per_entry' || line.unit === 'per_entry') {
    // Only the classes the fee counts — never one a club like WSCA or MNSPHC
    // sanctions outright, nor a futurity's — so this can read lower than the
    // exhibitor's total entry count on the same bill.
    parts.push(`× ${line.entry_count} ${line.entry_count === 1 ? 'entry' : 'entries'}`);
  }
  if (line.whose) parts.push(`in ${line.whose} classes`);
  return parts.join(' ');
}

/** One class price paid once, however many of the classes at it somebody enters
 *  (migration 259): "$50.00 per horse" on APHA's classes. */
export type BillClassPriceLine = {
  /** Whose classes, "APHA"; null for open ones. */
  whose: string | null;
  unit: string;
  amount_cents: number;
  horse_count: number;
  judge_count: number;
  judge_association_code?: string | null;
  class_count: number;
  /** Which class lines this is the price of. */
  entry_ids: string[];
  quantity: number;
  line_total_cents: number;
};

/** What such a line is called: "APHA class fee". */
export const classPriceName = ({ whose }: BillClassPriceLine): string => (whose ? `${whose} class fee` : 'Class fee');

/** "$50.00 × 2 horses, for 3 classes". */
export const classPriceArithmetic = (line: BillClassPriceLine): string =>
  `${chargeArithmetic({ ...line, whose: null, entry_count: line.class_count })}, for ${line.class_count} ${
    line.class_count === 1 ? 'class' : 'classes'
  }`;

/** A class's own price as its line on a bill says it: "$25.00", "$36.00 ($9.00 × 4 APHA
 *  judges)", or "$50.00 per horse, charged once". */
export function classLinePrice(line: BillClassLine): string {
  if (line.priced_once) return `${classPrice(line.price_cents ?? 0, line.price_unit)}, charged once`;
  const price = formatMoney(line.list_fee_cents ?? line.fee_cents);
  return line.price_judge_count == null
    ? price
    : `${price} (${formatMoney(line.price_cents ?? 0)} ${judgesText(line.price_judge_count, line.price_judge_association_code)})`;
}

/** The same for a club charging per horse or per exhibitor, counted over that
 *  club's own classes — "$45.00 × 2 WSCA judges × 1 horse, in its 3 classes". */
export function sanctionArithmetic(line: BillSanctionLine): string {
  const parts = [formatMoney(line.amount_cents)];
  if (line.unit === 'per_judge_per_horse' || line.unit === 'per_judge_per_exhibitor') {
    parts.push(judgesText(line.judge_count, line.judge_association_code));
  }
  if (line.unit === 'per_horse' || line.unit === 'per_judge_per_horse') {
    parts.push(`× ${line.horse_count} horse${line.horse_count === 1 ? '' : 's'}`);
  }
  return `${parts.join(' ')}, in its ${line.entry_count} ${line.entry_count === 1 ? 'class' : 'classes'}`;
}

/**
 * One club's sanction fee, where the club charges per horse or per exhibitor
 * rather than per class (migration 133).
 *
 * The clubs that charge per class are not here — their money is on the class
 * lines as `sanction_cents`, which is where somebody looks for it. Every count
 * on this line is taken over that club's own approved classes and no others.
 */
export type BillSanctionLine = {
  association_id: string;
  code: string;
  name: string;
  unit: string;
  amount_cents: number;
  horse_count: number;
  judge_count: number;
  judge_association_code?: string | null;
  entry_count: number;
  quantity: number;
  line_total_cents: number;
};

/**
 * One futurity enrollment's share of the bill.
 *
 * A futurity class carries no `entry_fee_cents` of its own — the rate depends
 * on the entrant's category — so the per-class money here is
 * `tier_amount_cents × class_count` and appears nowhere in `class_lines`.
 */
export type BillFuturityLine = {
  futurity_id: string;
  futurity_name: string;
  futurity_entry_id: string;
  horse_id: string | null;
  horse_name: string | null;
  fee_tier_name: string | null;
  tier_amount_cents: number;
  class_count: number;
  is_member: boolean;
  /** A club membership bought with the entry, charged once. Separate from
   *  `is_member`, which decides the office fee: one is the card they already
   *  hold, the other is a card they are buying. */
  membership_name: string | null;
  membership_fee_cents: number;
  office_fee_cents: number;
  is_late: boolean;
  late_fee_cents: number;
  entered_at: string;
  /** The class entries the per-class money covers (`class_lines[].entry_id`).
   *  Optional for a payload built before the field. */
  entry_ids?: string[];
  line_total_cents: number;
};

/** One side pot's buy-in. On the bill because entering a class an open pot
 *  bundles is what buys somebody in — so this is money owed without having been
 *  separately chosen, and the bill is the only place that says so. One line per
 *  pot however many of its classes were entered: membership is per roster row,
 *  not per class entry. */
export type BillSidePotLine = {
  side_pot_id: string;
  name: string;
  status: string;
  /** How many classes the pot bundles, so the line can say what it covers. */
  class_count: number;
  /** Buy-ins on the line: 1, or the runs bought into a pot paid on time
   *  (migration 205). The name already says "× N runs". */
  quantity?: number;
  line_total_cents: number;
};

/** One All Day fee, charged in place of the class entry fees it covered because
 *  they came to more (migration 186). `horse_name` is set on a per-horse fee
 *  and `class_date` on a per-day one. */
export type BillAllDayLine = {
  show_fee_id: string;
  code: string;
  label: string;
  unit: string;
  amount_cents: number;
  horse_id: string | null;
  horse_name: string | null;
  class_date: string | null;
  class_count: number;
  /** What the covered classes would have cost one by one. */
  class_fee_cents: number;
  line_total_cents: number;
};

/** An office change to what is owed (migration 197): positive a charge,
 *  negative a credit, with the reason the bill prints. */
export type BillAdjustmentLine = {
  id: string;
  reason: string;
  amount_cents: number;
  /** `stall_inspection` for the desk's checkout box (migration 209); unset for
   *  a line the office typed. */
  kind?: string | null;
  recorded_by_name?: string | null;
  created_at?: string | null;
};

export type Bill = {
  class_lines: BillClassLine[];
  /** Optional for a payload built before migration 186. */
  all_day_lines?: BillAllDayLine[];
  all_day_total_cents?: number;
  /** The class prices charged once, left out of `class_fee_total_cents` as the All Day
   *  fees are. Optional for a payload built before migration 259. */
  class_price_lines?: BillClassPriceLine[];
  class_price_total_cents?: number;
  reservation_lines: BillReservationLine[];
  charge_lines: BillChargeLine[];
  sanction_lines: BillSanctionLine[];
  futurity_lines: BillFuturityLine[];
  side_pot_lines: BillSidePotLine[];
  class_fee_total_cents: number;
  /** The per-class portion of the sanction money — what the class lines above
   *  already carry. `sanction_total_cents` is that plus `sanction_lines`, so a
   *  screen prints this one beside those and foots without adding anything up
   *  itself. */
  class_sanction_total_cents: number;
  sanction_total_cents: number;
  reservation_total_cents: number;
  charge_total_cents: number;
  /** The part of `charge_total_cents` carried on the class lines. */
  class_charge_total_cents?: number;
  futurity_total_cents: number;
  side_pot_total_cents: number;
  /** The office's adjustments (migration 197). Optional for an older payload. */
  adjustment_lines?: BillAdjustmentLine[];
  adjustment_total_cents?: number;
  total_cents: number;
};

export type MyShow = {
  show_id: string;
  show_name: string;
  show_status: string;
  start_date: string;
  end_date: string;
  venue: string | null;
  /** The venue's town, "Rochester, MN" — printed under its name. Optional for
   *  a frontend deployed ahead of the backend that sends it. */
  location?: string | null;
  back_number: number | null;
  /** Every number they wear here — one per horse at a show that numbers
   *  horses or pairs (migrations 161, 178) — and which kind the show issues. */
  back_numbers?: number[];
  back_number_per?: BackNumberPer;
  registered_at: string | null;
  /** Set when the registration was called off. The backend leaves a cancelled
   *  registration off this list altogether (`my_shows.withdrawn`), so this is
   *  only ever set on a show the office has entered them in again since. */
  cancelled_at: string | null;
  arrival_date: string | null;
  departure_date: string | null;
  notes: string | null;
  /** Whether the show sells stalls, shavings or camping at all. Optional for a
   *  frontend deployed ahead of the backend that sends it. */
  offers_lodging?: boolean;
  entry_count: number;
  placed_count: number;
  best_place: number | null;
  bill: Bill;
};


/**
 * A show somebody started registering for and never signed up to
 * (migration 136).
 *
 * Not a `MyShow`. There is no `show_entries` row behind it, so there is no
 * back number, no entry count and no bill — folding it into `shows` would mean
 * a card of zeroes reading as a $0.00 registration, and `shows` is also what
 * the profile's Show History tab renders as shows the exhibitor competed in.
 *
 * Only ever a show whose online sign-up is still open: a bookmark on anything
 * else points at a form that would turn them away.
 */
export type StartedRegistration = {
  show_id: string;
  show_name: string;
  show_status: string;
  start_date: string;
  end_date: string;
  venue: string | null;
  /** The venue's town, "Rochester, MN" — printed under its name. Optional for
   *  a frontend deployed ahead of the backend that sends it. */
  location?: string | null;
  started_at: string;
  /** What the list is ordered by — the show they were looking at yesterday is
   *  the one they meant to come back to. */
  last_opened_at: string;
  /** Where the wizard picks up. Never `memberships`: that step blocks nothing,
   *  so naming it as the one to resume at would send somebody back for
   *  something optional. `signup` is a show selling no stalls, shavings or
   *  camping, where the horses step's own button is what is left to press. */
  next_step: 'details' | 'horses' | 'stalls' | 'signup';
  next_step_label: string;
  /** Blocking profile rows still outstanding, by name. Named rather than
   *  counted so the card itself says what to go and type. */
  still_needed: string[];
};

export type MyShowsData = {
  exhibitor: { id: string; full_name: string } | null;
  shows: MyShow[];
  started: StartedRegistration[];
};

export const SHOW_STATUS_BADGE: Record<
  string,
  { label: string; bgColor: string; textColor: string }
> = {
  ACTIVE: { label: 'In Progress', bgColor: 'var(--success-bg)', textColor: 'var(--success-strong)' },
  PUBLISHED: { label: 'Open for Registration', bgColor: 'var(--accent-bg)', textColor: 'var(--accent-hover)' },
  COMPLETED: { label: 'Completed', bgColor: 'var(--bg-subtle)', textColor: 'var(--muted)' },
  DRAFT: { label: 'Draft', bgColor: 'var(--bg-subtle)', textColor: 'var(--muted)' },
};

export function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function formatDateRange(start: string, end: string): string {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const yr = e.getFullYear();
  const mo = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (s.toDateString() === e.toDateString()) return `${mo(s)}, ${yr}`;
  if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear())
    return `${mo(s)}–${e.getDate()}, ${yr}`;
  return `${mo(s)} – ${mo(e)}, ${yr}`;
}

export function ordinal(n: number): string {
  const v = n % 100;
  const suffix = ['th', 'st', 'nd', 'rd'];
  return n + (suffix[(v - 20) % 10] ?? suffix[v] ?? suffix[0]);
}

/** A show is history once it can no longer be registered for or competed in. */
export function isPastShow(show: MyShow): boolean {
  return !['ACTIVE', 'PUBLISHED'].includes(show.show_status);
}

/**
 * Signed up for the show and not one class entered — the other half of an
 * unfinished registration.
 *
 * The `StartedRegistration` above is the abandon that leaves no record at all;
 * this one leaves a `show_entries` row, so the show has always appeared on My
 * Shows. It just appeared as an ordinary card reading "0 classes", which says
 * the same thing as a finished registration to a horse show with nothing but
 * halter on the Sunday. Derived rather than stored: the moment they enter a
 * class it stops being true, and there is no row to remember to close.
 *
 * Not a fault, so the card prompts rather than warns. Somebody may legitimately
 * book stalls now and enter at the desk on the day, and cancelling is not the
 * same thing at all — they finished and then withdrew, which is why a cancelled
 * registration is excluded rather than counted as the emptiest of all.
 */
export function hasNoClassesYet(show: MyShow): boolean {
  return (
    show.registered_at !== null &&
    show.cancelled_at === null &&
    show.entry_count === 0 &&
    !isPastShow(show)
  );
}
