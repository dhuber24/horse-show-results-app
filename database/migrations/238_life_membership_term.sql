-- 238: an association's memberships may all be for life (2026-12-22, the
-- owner: add "life" to the Memberships run list "that has no expiration").
--
-- `associations.membership_term` says how a body's base memberships run, and
-- only prefills the add form (migration 232): 'calendar_year' starts the date
-- at December 31, 'from_purchase' leaves it blank. 'life' starts the form with
-- Life ticked, so the membership is saved with no date (`is_life`, never
-- lapsed). It is a starting value like the others: a rider may untick it and
-- give a date, and memberships already on file are not changed.
--
-- Backward-compatible and idempotent: the constraint only allows more than the
-- old one, and the release running before this one never sends 'life'. Migrate
-- production first, then push: the new code would save 'life' against the old
-- constraint as a 500.

BEGIN;

ALTER TABLE associations DROP CONSTRAINT IF EXISTS ck_associations_membership_term;
ALTER TABLE associations ADD CONSTRAINT ck_associations_membership_term
    CHECK (membership_term IS NULL OR membership_term IN ('calendar_year', 'from_purchase', 'life'));

COMMENT ON COLUMN associations.membership_term IS
    'calendar_year (memberships end Dec 31), from_purchase, or life (no expiry date); NULL unknown. Prefills the add form. Migrations 232, 238.';

INSERT INTO _migrations (name) VALUES ('238_life_membership_term.sql')
ON CONFLICT DO NOTHING;

COMMIT;
