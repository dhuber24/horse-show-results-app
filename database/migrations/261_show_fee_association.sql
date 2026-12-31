-- 261: whose classes one of the show's own fees is for (the owner, 2026-12-30: an "AQHA
-- fee" at a show for APHA and AQHA charges only the horses in AQHA's classes, "because
-- there would likely also be a separate APHA fee, too").
--
-- show_fees.association_id NULL is every class of the show, as it always was: an office
-- fee, a drug fee. Set, the fee counts only the horses, exhibitors and judges of that
-- association's classes (`billing.fee_counts_class`), and somebody in none of them owes
-- nothing. A class a club approves is still never counted: its club has a fee of its own.
--
-- Fees there are keep every class. A show that is being entered would otherwise charge
-- the next exhibitor differently from the last.
--
-- A nullable column: backward-compatible and idempotent. Migrate production first, then
-- push.

BEGIN;

ALTER TABLE show_fees ADD COLUMN IF NOT EXISTS association_id UUID REFERENCES associations(id);

COMMENT ON COLUMN show_fees.association_id IS
    'The association whose classes this fee counts; NULL is every class of the show. Only on a fee charged automatically. See billing.fee_counts_class. Migration 261.';

INSERT INTO _migrations (name) VALUES ('261_show_fee_association.sql')
ON CONFLICT DO NOTHING;

COMMIT;
