'use client';

import { useState } from 'react';
import {
  chargeArithmetic,
  classLinePrice,
  classPriceArithmetic,
  classPriceName,
  formatMoney,
  sanctionArithmetic,
  type Bill,
  type BillAdjustmentLine,
  type BillAllDayLine,
  type BillChargeLine,
  type BillClassLine,
  type BillClassPriceLine,
  type BillFuturityLine,
  type BillReservationLine,
  type BillSanctionLine,
  type BillSidePotLine,
} from '@/lib/my-shows';
import { unitLabel } from '@/lib/fee-units';

/**
 * What one show costs the signed-in exhibitor, itemised.
 *
 * Shared between the My Shows card and the per-show bill page so the two
 * cannot quote different totals for the same weekend. Every figure here comes
 * from `billing.build_bill` on the backend — nothing is summed in the browser,
 * for the same reason the desk quotes rather than computes (see Claude.md).
 *
 * The Class fees line expands to a sub-line per class. `detailed` only decides
 * whether it starts open: the card wants a total and a shape, while somebody
 * who clicked through to "what do I owe" wants the line that surprised them
 * already in front of them.
 *
 * **Each class is one line, carrying everything charged on that class**: its
 * own entry fee, a sanctioning club's per-class fee, and the show's per-class
 * fees (`per_entry`, `per_judge_per_entry`), which `build_bill` attributes to
 * the class entries it counted (`class_lines[].charges`). The Class fees total
 * is the three backend totals together, so the sub-lines foot to it. The
 * per-class charge lines (`per_class`) and the old "Club sanction fees" roll-up
 * are therefore **not** listed again below — they were, and a $0 class with a
 * "+ $5.00" note under it and the same $5.00 as a line of its own read as a
 * class entered twice. What stays below is money that belongs to no class: a
 * per-horse office fee, a club charging per horse, stalls, a futurity, a pot.
 * Same shape as the registration desk's Classes section.
 */
export default function ShowBillBreakdown({
  bill,
  detailed = false,
}: {
  bill: Bill;
  detailed?: boolean;
}) {
  const [classesOpen, setClassesOpen] = useState(detailed);

  // Whether the backend put the per-class charges on the class lines. A
  // payload from before it did has no `class_charge_total_cents`, and then the
  // charge lines are the only place that money is shown, so they stay.
  const attributed = bill.class_charge_total_cents != null;
  const classTotal =
    bill.class_fee_total_cents +
    (bill.class_sanction_total_cents ?? 0) +
    (bill.class_charge_total_cents ?? 0);
  const otherCharges = (bill.charge_lines ?? []).filter((line) => !(attributed && line.per_class));

  if (bill.total_cents === 0) {
    return (
      <p className="text-sm" style={{ color: 'var(--muted)' }}>
        Nothing charged for this show yet.
      </p>
    );
  }

  return (
    <div>
      <dl className="text-sm grid grid-cols-2 gap-y-1.5" style={{ color: 'var(--text-deep)' }}>
        {/* Guarded on the class list rather than on the money: an exhibitor
            entered only in futurity classes has a $0 class-fee total and three
            classes, and hiding the row would leave the futurity charge below
            looking like it came from nowhere. */}
        {bill.class_lines.length > 0 && (
          <>
            <dt>
              <button
                type="button"
                onClick={() => setClassesOpen((open) => !open)}
                aria-expanded={classesOpen}
                className="text-left"
                style={{ color: 'var(--text-deep)' }}
                title={
                  classesOpen
                    ? 'Hide the class-by-class breakdown'
                    : 'Show every class entered and what each one costs, per-class fees included'
                }
              >
                <span aria-hidden>{classesOpen ? '▾' : '▸'}</span> Class fees
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  {' '}({bill.class_lines.length})
                </span>
              </button>
            </dt>
            <dd className="text-right">{formatMoney(classTotal)}</dd>
            {classesOpen &&
              bill.class_lines.map((line) => (
                <ClassSubLine key={line.entry_id} line={line} />
              ))}
          </>
        )}
        {/* Charged in place of the class entry fees it covered, which read
            "All Day" on their class lines above. */}
        {(bill.all_day_lines ?? []).map((line) => (
          <AllDayLine key={`${line.show_fee_id}-${line.horse_id}-${line.class_date}`} line={line} />
        ))}
        {/* The class prices charged once, however many of their classes were
            entered: those read "charged once" on their lines above. */}
        {(bill.class_price_lines ?? []).map((line, i) => (
          <ClassPriceLine key={i} line={line} />
        ))}
        {/* A club charging per horse or per exhibitor, with its arithmetic.
            A club charging per class is already inside the class lines above. */}
        {(bill.sanction_lines ?? []).map((line) => (
          <SanctionLine key={line.association_id} line={line} />
        ))}
        {bill.reservation_lines.map((line) => (
          <ReservationLine key={line.show_fee_id} line={line} />
        ))}
        {/* Not by fee: a per-judge one has a line for each breed association's
            judges at a show under several. */}
        {otherCharges.map((line, i) => (
          <ChargeLine key={i} line={line} />
        ))}
        {(bill.futurity_lines ?? []).map((line) => (
          <FuturityLine key={line.futurity_entry_id} line={line} />
        ))}
        {/* Buy-ins are in `total_cents` (entering a class a pot bundles is the
            buy-in), so they are listed or the bill would not foot. */}
        {(bill.side_pot_lines ?? []).map((line) => (
          <SidePotLine key={line.side_pot_id} line={line} />
        ))}
        {/* The show office's own changes (migration 197) — a credit for a tie
            stall given in place of a box stall, a cleaning fee — each with the
            reason it was made. In `total_cents`, so listed or the bill would
            not foot. */}
        {(bill.adjustment_lines ?? []).map((line) => (
          <AdjustmentLine key={line.id} line={line} />
        ))}
        <dt
          className="pt-1.5 mt-1 border-t font-semibold"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--foreground)' }}
        >
          Total
        </dt>
        <dd
          className="pt-1.5 mt-1 border-t text-right font-bold"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--foreground)' }}
        >
          {formatMoney(bill.total_cents)}
        </dd>
      </dl>
    </div>
  );
}

/**
 * One class, under the Class fees total it is part of.
 *
 * A `dt`/`dd` pair like every other row rather than a nested table, so the
 * amounts sit in the same column as the totals they add up to — which is the
 * whole point of breaking the line open, and what a table indented under it
 * would lose.
 */
function ClassSubLine({ line }: { line: BillClassLine }) {
  const charges = line.charges ?? [];
  // Everything charged on this class, in one figure — the line's amount.
  const total = line.fee_cents + line.sanction_cents + (line.charge_cents ?? 0);
  // What makes it up, only when it is more than the class's own entry fee:
  // "Entry $0.00 · Standard Class Fee $5.00" is what the amount is checked
  // against, and a class with nothing on top says nothing extra.
  const allDay = line.all_day_fee_id != null;
  const parts =
    allDay || line.priced_once || line.price_judge_count != null || line.sanction_cents > 0 || charges.length > 0
      ? [
          `Entry ${classLinePrice(line)}${allDay ? ` — in ${line.all_day_label ?? 'the All Day fee'}` : ''}`,
          ...(line.sanction_cents > 0 ? [`club sanction ${formatMoney(line.sanction_cents)}`] : []),
          ...charges.map((charge) => `${charge.label} ${formatMoney(charge.cents)}`),
        ]
      : [];
  return (
    <>
      <dt className="pl-3 ml-1 border-l text-xs" style={{ borderColor: 'var(--bg-subtle)' }}>
        <span className="font-mono" style={{ color: 'var(--accent)' }}>
          {line.class_number}
        </span>{' '}
        <span style={{ color: 'var(--muted)' }}>{line.class_name}</span>
        {/* The horse is the reason a class can appear twice: one exhibitor may
            run two horses in the same pattern class, which is two entries and
            two fees. Without the name the second line looks like a duplicate
            charge. */}
        {line.horse_name && (
          <span className="block" style={{ color: 'var(--muted)' }}>
            {line.horse_name}
          </span>
        )}
        {parts.length > 0 && (
          <span className="block" style={{ color: 'var(--muted)' }}>
            {parts.join(' · ')}
          </span>
        )}
      </dt>
      <dd className="text-right text-xs self-start" style={{ color: 'var(--muted)' }}>
        {/* A class the office made free owes nothing, and says so: $0.00 is
            also what an unpriced class reads. */}
        {line.is_free ? 'Free' : formatMoney(total)}
      </dd>
    </>
  );
}

/** One class price paid once: what it is, and what it was multiplied by. */
function ClassPriceLine({ line }: { line: BillClassPriceLine }) {
  return (
    <>
      <dt>
        {classPriceName(line)}
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {' '}({classPriceArithmetic(line)})
        </span>
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}

/**
 * One All Day fee, charged instead of the class entry fees it covered. Says
 * what those would have come to one by one, because "why am I paying $180?"
 * is answered by "your six classes were $216".
 */
function AllDayLine({ line }: { line: BillAllDayLine }) {
  return (
    <>
      <dt>
        {line.label}
        {line.horse_name && (
          <span className="text-xs" style={{ color: 'var(--muted)' }}>
            {' '}— {line.horse_name}
          </span>
        )}
        <span className="block text-xs" style={{ color: 'var(--muted)' }}>
          {line.class_date ? `${formatDay(line.class_date)}: ` : ''}
          {line.class_count} {line.class_count === 1 ? 'class' : 'classes'} at{' '}
          {formatMoney(line.class_fee_cents)} — charged {formatMoney(line.line_total_cents)} instead
        </span>
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}

/** "Sat, Jun 13" — a date-only string read as a calendar day, not shifted
 *  into the reader's zone. */
function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** One side pot buy-in: once per pot however many of its classes were entered. */
/** An office adjustment: its reason, and the amount — a credit with a minus. */
function AdjustmentLine({ line }: { line: BillAdjustmentLine }) {
  const credit = line.amount_cents < 0;
  return (
    <>
      <dt>
        {line.reason}
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {' '}({credit ? 'credit' : 'charge'} from the show office)
        </span>
      </dt>
      <dd className="text-right" style={credit ? { color: 'var(--success)' } : undefined}>
        {credit ? `−${formatMoney(-line.amount_cents)}` : formatMoney(line.amount_cents)}
      </dd>
    </>
  );
}

function SidePotLine({ line }: { line: BillSidePotLine }) {
  return (
    <>
      <dt>
        {line.name} buy-in
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {' '}(side pot, {line.class_count} {line.class_count === 1 ? 'class' : 'classes'})
        </span>
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}

/**
 * One club's sanction fee, where the club charges per horse or per exhibitor.
 *
 * Named for the club rather than lumped under "Club sanction fees", and the
 * arithmetic spelled out, for the same reason a `ChargeLine` is: this is money
 * nobody booked, and "$180.00" beside a club code is a figure an exhibitor
 * cannot check. The counts are of that club's own classes only, which is what
 * makes them differ from the show's own charges above.
 */
function SanctionLine({ line }: { line: BillSanctionLine }) {
  return (
    <>
      <dt>
        {line.name || line.code} sanction fee
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {' '}({sanctionArithmetic(line)})
        </span>
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}

/**
 * One of the show's own charges.
 *
 * The arithmetic is shown rather than only the total, because this is the line
 * an exhibitor did not ask for and will want to check: "$5.00 × 3 judges × 2
 * horses" answers the question that a bare $30.00 raises.
 */
function ChargeLine({ line }: { line: BillChargeLine }) {
  return (
    <>
      <dt
        title={`Charged ${unitLabel(
          line.unit,
        )}, counted only against horses/entries in ${
          line.whose ? `${line.whose} classes` : "the breed association's own classes"
        } — not ones a club like WSCA or MNSPHC sanctions outright.`}
      >
        {line.label}
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {' '}({chargeArithmetic(line)})
        </span>
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}

function ReservationLine({ line }: { line: BillReservationLine }) {
  return (
    <>
      <dt>
        {line.label}
        <span className="text-xs" style={{ color: 'var(--muted)' }}>
          {' '}({line.quantity} × {formatMoney(line.amount_cents)})
        </span>
        {line.is_early_rate && (
          <span
            className="text-xs ml-1.5 px-1.5 py-0.5 rounded whitespace-nowrap"
            style={{ backgroundColor: 'var(--success-bg)', color: 'var(--success)' }}
            title={`Early rate — reserved ${line.reserved_at}. Standard rate is ${formatMoney(
              line.standard_amount_cents,
            )}.`}
          >
            early rate
          </span>
        )}
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}

/**
 * One horse's futurity charge.
 *
 * Spelled out rather than folded into "Class fees", because the futurity's
 * classes are $0 on the class row and their money arrives here instead — an
 * exhibitor reading a $150-per-class futurity bill against a class list showing
 * nothing would reasonably think they had been charged twice.
 */
function FuturityLine({ line }: { line: BillFuturityLine }) {
  const perClass = `${line.class_count} × ${formatMoney(line.tier_amount_cents)}`;
  return (
    <>
      <dt>
        {line.futurity_name}
        {line.horse_name && (
          <span className="text-xs" style={{ color: 'var(--muted)' }}>
            {' '}— {line.horse_name}
          </span>
        )}
        <span className="block text-xs" style={{ color: 'var(--muted)' }}>
          {line.fee_tier_name ? `${line.fee_tier_name}: ` : ''}
          {perClass}
          {line.office_fee_cents > 0 &&
            ` + ${formatMoney(line.office_fee_cents)} office fee${
              line.is_member ? ' (member)' : ''
            }`}
          {line.membership_fee_cents > 0 &&
            ` + ${formatMoney(line.membership_fee_cents)} ${
              line.membership_name ?? 'membership'
            }`}
          {line.is_late && ` + ${formatMoney(line.late_fee_cents)} late`}
        </span>
      </dt>
      <dd className="text-right">{formatMoney(line.line_total_cents)}</dd>
    </>
  );
}
