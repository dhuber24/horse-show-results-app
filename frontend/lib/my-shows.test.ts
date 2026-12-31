import { describe, expect, it } from '@jest/globals';

import {
  chargeArithmetic,
  classLinePrice,
  classPriceArithmetic,
  classPriceName,
  formatDateRange,
  formatMoney,
  hasNoClassesYet,
  isPastShow,
  ordinal,
} from './my-shows';
import type { BillClassLine, BillClassPriceLine, MyShow } from './my-shows';

describe('formatMoney', () => {
  it('renders whole and part dollars', () => {
    expect(formatMoney(0)).toBe('$0.00');
    expect(formatMoney(2500)).toBe('$25.00');
    expect(formatMoney(123456)).toBe('$1,234.56');
  });

  it('renders a credit as negative rather than dropping the sign', () => {
    // An exhibitor who overpaid, or a refunded account. This is the one nobody
    // looks at, and a bill that renders a credit as a charge is worse than one
    // that fails to render.
    expect(formatMoney(-5000)).toBe('-$50.00');
  });
});

describe("a class's price on a bill", () => {
  const line = (over: Partial<BillClassLine>) => ({ fee_cents: 0, sanction_cents: 0, ...over }) as BillClassLine;

  it('says what it is made of, where every entry does not simply pay it', () => {
    expect(classLinePrice(line({ fee_cents: 2500 }))).toBe('$25.00');
    expect(classLinePrice(line({ list_fee_cents: 2500, price_unit: 'per_entry', price_cents: 2500 }))).toBe('$25.00');
    const each = { price_unit: 'per_judge_per_entry', price_cents: 900 };
    expect(
      classLinePrice(
        line({ ...each, list_fee_cents: 3600, price_judge_count: 4, price_judge_association_code: 'APHA' }),
      ),
    ).toBe('$36.00 ($9.00 × 4 APHA judges)');
    expect(classLinePrice(line({ ...each, list_fee_cents: 0, price_judge_count: 0 }))).toBe(
      '$0.00 ($9.00 × 0 judges)',
    );
    expect(classLinePrice(line({ priced_once: true, price_unit: 'per_horse', price_cents: 5000 }))).toBe(
      '$50.00 per horse, charged once',
    );
  });

  it('charged once, is named for whose classes it is and says what it was multiplied by', () => {
    const once = (over: Partial<BillClassPriceLine>) =>
      ({
        whose: 'APHA',
        amount_cents: 5000,
        horse_count: 2,
        judge_count: 3,
        judge_association_code: 'APHA',
        class_count: 5,
        ...over,
      }) as BillClassPriceLine;
    expect(classPriceName(once({}))).toBe('APHA class fee');
    expect(classPriceName(once({ whose: null }))).toBe('Class fee');
    expect(classPriceArithmetic(once({ unit: 'per_exhibitor' }))).toBe('$50.00, for 5 classes');
    expect(classPriceArithmetic(once({ unit: 'per_horse' }))).toBe('$50.00 × 2 horses, for 5 classes');
    expect(classPriceArithmetic(once({ unit: 'per_judge_per_horse', class_count: 1 }))).toBe(
      '$50.00 × 3 APHA judges × 2 horses, for 1 class',
    );
  });
});

describe("one of the show's own charges on a bill", () => {
  it('says whose classes it counted, where it is one association’s', () => {
    const line = { unit: 'per_horse', amount_cents: 500, horse_count: 1, judge_count: 3, entry_count: 4 };
    expect(chargeArithmetic(line)).toBe('$5.00 × 1 horse');
    expect(chargeArithmetic({ ...line, whose: 'AQHA' })).toBe('$5.00 × 1 horse in AQHA classes');
    expect(chargeArithmetic({ ...line, unit: 'per_judge_per_horse', judge_association_code: 'AQHA', whose: 'AQHA' })).toBe(
      '$5.00 × 3 AQHA judges × 1 horse in AQHA classes',
    );
  });
});

describe('ordinal', () => {
  it('suffixes the first three places', () => {
    expect(ordinal(1)).toBe('1st');
    expect(ordinal(2)).toBe('2nd');
    expect(ordinal(3)).toBe('3rd');
    expect(ordinal(4)).toBe('4th');
  });

  it('handles the teens, which do not follow their last digit', () => {
    // The classic ordinal bug: 11/12/13 take "th", not "st"/"nd"/"rd".
    expect(ordinal(11)).toBe('11th');
    expect(ordinal(12)).toBe('12th');
    expect(ordinal(13)).toBe('13th');
  });

  it('picks the suffix back up in the twenties', () => {
    expect(ordinal(21)).toBe('21st');
    expect(ordinal(22)).toBe('22nd');
    expect(ordinal(23)).toBe('23rd');
    expect(ordinal(24)).toBe('24th');
  });

  it('handles hundreds, where the teens rule repeats', () => {
    expect(ordinal(100)).toBe('100th');
    expect(ordinal(101)).toBe('101st');
    expect(ordinal(111)).toBe('111th');
    expect(ordinal(121)).toBe('121st');
  });
});

describe('formatDateRange', () => {
  it('collapses a one-day show to a single date', () => {
    expect(formatDateRange('2026-06-01', '2026-06-01')).toBe('Jun 1, 2026');
  });

  it('shows only the closing day when a show stays in one month', () => {
    expect(formatDateRange('2026-06-01', '2026-06-03')).toBe('Jun 1–3, 2026');
  });

  it('spells out both months when a show crosses one', () => {
    expect(formatDateRange('2026-05-30', '2026-06-02')).toBe('May 30 – Jun 2, 2026');
  });
});

describe('isPastShow', () => {
  const show = (show_status: string) => ({ show_status }) as MyShow;

  it('keeps a show current while it can still be entered or shown in', () => {
    expect(isPastShow(show('PUBLISHED'))).toBe(false);
    expect(isPastShow(show('ACTIVE'))).toBe(false);
  });

  it('treats everything else as history', () => {
    expect(isPastShow(show('COMPLETED'))).toBe(true);
    expect(isPastShow(show('CANCELLED'))).toBe(true);
    expect(isPastShow(show('DRAFT'))).toBe(true);
  });
});

describe('hasNoClassesYet', () => {
  const show = (over: Partial<MyShow>) =>
    ({
      show_status: 'PUBLISHED',
      registered_at: '2026-08-01T00:00:00Z',
      cancelled_at: null,
      entry_count: 0,
      ...over,
    }) as MyShow;

  it('prompts somebody who signed up and entered nothing', () => {
    expect(hasNoClassesYet(show({}))).toBe(true);
  });

  it('says nothing once a class is entered', () => {
    expect(hasNoClassesYet(show({ entry_count: 1 }))).toBe(false);
  });

  it('says nothing to somebody the office only shelled a row for', () => {
    // `registered_at` NULL is the shell a secretary creates while adding a
    // late entry by hand. They have not signed up, so there is no unfinished
    // registration of theirs to prompt about.
    expect(hasNoClassesYet(show({ registered_at: null }))).toBe(false);
  });

  it('says nothing to somebody who cancelled', () => {
    // They finished and then withdrew, which is not the same as never having
    // got round to entering — and the emptiest card of all would otherwise be
    // the one belonging to somebody who is deliberately not coming.
    expect(
      hasNoClassesYet(show({ cancelled_at: '2026-08-10T00:00:00Z' })),
    ).toBe(false);
  });

  it('says nothing once the show is over', () => {
    // Nothing can be entered any more, so the prompt would be an accusation
    // about a weekend that has already happened.
    expect(hasNoClassesYet(show({ show_status: 'COMPLETED' }))).toBe(false);
  });

  it('still prompts on an active show, where the desk can add entries', () => {
    expect(hasNoClassesYet(show({ show_status: 'ACTIVE' }))).toBe(true);
  });
});
