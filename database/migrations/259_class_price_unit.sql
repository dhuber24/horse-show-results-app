-- 259: how a class's own price is charged (the owner, 2026-12-30: "there needs to be a
-- 'per exhibitor; per judge, etc' pricing options for every class price, just like for
-- club-sanctioned classes").
--
-- classes.entry_fee_cents was what every entry in the class pays, and nothing else. The
-- price now has a unit, from the words a club's fee has (migration 133):
--
--   per_entry                -- every entry pays it: the default, and what it always was
--   per_judge_per_entry      -- every entry pays it for each judge
--   per_exhibitor            -- once
--   per_horse                -- once for each horse
--   per_judge_per_horse      -- for each judge, for each horse
--   per_judge_per_exhibitor  -- for each judge, once
--
-- The last four belong to no single class, so they are charged once over the classes of
-- one association at the same price (`billing.class_price_lines`), as a club's are over
-- the classes it approves.
--
-- A defaulted column, and every class keeps the price it has: backward-compatible and
-- idempotent. Migrate production first, then push.

BEGIN;

ALTER TABLE classes ADD COLUMN IF NOT EXISTS entry_fee_unit TEXT NOT NULL DEFAULT 'per_entry';

ALTER TABLE classes DROP CONSTRAINT IF EXISTS classes_entry_fee_unit_check;

ALTER TABLE classes
    ADD CONSTRAINT classes_entry_fee_unit_check CHECK (entry_fee_unit IN (
        'per_entry',
        'per_judge_per_entry',
        'per_exhibitor',
        'per_horse',
        'per_judge_per_horse',
        'per_judge_per_exhibitor'
    ));

COMMENT ON COLUMN classes.entry_fee_unit IS
    'How entry_fee_cents is charged: per_entry (every entry, the default), per_judge_per_entry, or once over an association''s classes at that price: per_exhibitor, per_horse, per_judge_per_horse, per_judge_per_exhibitor. See billing.class_price_lines. Migration 259.';

INSERT INTO _migrations (name) VALUES ('259_class_price_unit.sql')
ON CONFLICT DO NOTHING;

COMMIT;
