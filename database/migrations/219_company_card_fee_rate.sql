-- 219: a show company sets its own credit card fee.
--
-- Until now a company chose only whether a credit card payer pays the
-- processing fee on an exhibitor's online payment. The fee itself was
-- GaitDesk's Stripe rate (2.9% + 30c unless the environment said otherwise),
-- grossed up so the company netted the whole balance, and capped at 3%.
--
-- Now the company decides the fee: a percentage of the balance plus a dollar
-- amount, added exactly as it set them -- no gross-up and no ceiling (the
-- owner's call, 2026-12-04). The company is the merchant and, under the
-- Terms (section 8), answers for the card networks' and its state's limits.
-- Still only ever a credit card: never debit, prepaid or a bank payment.
--
--   show_companies.card_fee_percent_bp   the percentage, in basis points
--                                        (290 = 2.9%)
--   show_companies.card_fee_fixed_cents  the dollar amount, in cents
--
-- Both start at Stripe's standard US rate, 2.9% + 30c, so a company already
-- passing the fee on goes on charging close to what it did (3% on most
-- balances before, capped; 2.9% + 30c now) until it sets its own.
--
-- GaitDesk's own invoices and Pro+ years are untouched: they still add
-- GaitDesk's rate, grossed up and capped at 3% (`billing.card_fee_cents`).
--
-- Defaulted columns and a CHECK every existing row passes: idempotent and
-- backward-compatible, production first.

ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS card_fee_percent_bp INTEGER NOT NULL DEFAULT 290;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS card_fee_fixed_cents INTEGER NOT NULL DEFAULT 30;

ALTER TABLE show_companies DROP CONSTRAINT IF EXISTS ck_show_companies_card_fee;
ALTER TABLE show_companies ADD CONSTRAINT ck_show_companies_card_fee
    CHECK (card_fee_percent_bp >= 0 AND card_fee_fixed_cents >= 0);

INSERT INTO _migrations (name) VALUES ('219_company_card_fee_rate.sql')
ON CONFLICT DO NOTHING;
