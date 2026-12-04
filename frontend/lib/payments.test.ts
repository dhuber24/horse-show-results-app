// Globals are imported rather than declared ambiently: see api-error.test.ts.
import { describe, expect, it } from '@jest/globals';

import {
  cardFeeCapLabel,
  cardFeeNotice,
  cardRateLabel,
  exampleCardFeeCents,
  formatCents,
  quoteMethodLabel,
} from './payments';

describe('payments', () => {
  it('names the card rate the way Stripe prices it', () => {
    expect(cardRateLabel(290, 30)).toBe('2.9% + 30¢');
    expect(cardRateLabel(300, 0)).toBe('3%');
    expect(cardRateLabel(275, 25)).toBe('2.75% + 25¢');
  });

  it("names a show company's own fee in dollars once it reaches one", () => {
    expect(cardRateLabel(300, 100)).toBe('3% + $1.00');
    expect(cardRateLabel(350, 150)).toBe('3.5% + $1.50');
    expect(cardRateLabel(0, 200)).toBe('$2.00');
  });

  it('says "capped at" only where a ceiling applies', () => {
    expect(cardFeeCapLabel(300)).toBe(', capped at 3%');
    expect(cardFeeCapLabel(null)).toBe('');
  });

  it('warns about the card fee only when the payee passes it on', () => {
    const gaitDesk = { card_percent_bp: 290, card_fixed_cents: 30, card_fee_cap_bp: 300 };
    expect(cardFeeNotice({ ...gaitDesk, pass_card_fees: false })).toBeNull();
    expect(cardFeeNotice({ ...gaitDesk, pass_card_fees: true })).toBe(
      'Paying by credit card adds a card processing fee of up to 3%. Debit cards and bank transfers add nothing.',
    );
  });

  it("names a show company's own fee, which has no ceiling", () => {
    const company = { card_percent_bp: 350, card_fixed_cents: 100, card_fee_cap_bp: null };
    expect(cardFeeNotice({ ...company, pass_card_fees: false })).toBeNull();
    expect(cardFeeNotice({ ...company, pass_card_fees: true })).toBe(
      'Paying by credit card adds a card processing fee of 3.5% + $1.00. Debit cards and bank transfers add nothing.',
    );
  });

  it("works a company's example fee out the way the backend charges it", () => {
    // The same cases as billing.company_card_fee_cents in test_payments.py.
    expect(exampleCardFeeCents(10_000, 290, 30)).toBe(320);
    expect(exampleCardFeeCents(5_000, 300, 100)).toBe(250);
    expect(exampleCardFeeCents(1_234, 290, 0)).toBe(36);
    expect(exampleCardFeeCents(0, 300, 100)).toBe(0);
  });

  it('says how the total is being paid', () => {
    const quote = { amount_cents: 100, card_fee_cents: 0, total_cents: 100, card_funding: null, method_type: null };
    expect(quoteMethodLabel({ ...quote, method_type: 'card', card_funding: 'credit' })).toBe('credit card');
    expect(quoteMethodLabel({ ...quote, method_type: 'card', card_funding: 'unknown' })).toBe('card');
    expect(quoteMethodLabel({ ...quote, method_type: 'us_bank_account' })).toBe('bank transfer');
  });

  it('prints cents as dollars', () => {
    expect(formatCents(149_900)).toBe('$1,499.00');
  });
});
