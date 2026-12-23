-- 231: Drop rider status -- the contract half of taking migration 229 out
-- (the owner's request, 2026-12-18).
--
-- Migration 229 had every rider pick Youth, Amateur/Non-Pro or Open, and let
-- each division say which of them may enter. The exhibitor's breed association
-- membership card (migration 230) is to take its place in division rules later,
-- so nothing asks, reads or writes these since:
--
-- * exhibitors.rider_status, with ck_exhibitors_rider_status
-- * show_registration_profiles.rider_status, with
--   ck_show_registration_profiles_rider_status
-- * divisions.rider_statuses, with ck_divisions_rider_statuses
-- * company_divisions.rider_statuses, with ck_company_divisions_rider_statuses
--
-- Nothing is copied: nothing takes their place yet. association_cards.rider_status
-- (migration 230), the status a card counts as, stays; it is still written.
--
-- Backward-incompatible on paper (DROP), and safe only because the release
-- running in production maps none of these: it ships after that release is
-- live (.claude/skills/release, Step 2b, Contract). Every statement is IF
-- EXISTS, so it re-runs cleanly. Dropping a column drops the CHECK on it; no
-- index or view uses any of them.

BEGIN;

ALTER TABLE exhibitors DROP COLUMN IF EXISTS rider_status;
ALTER TABLE show_registration_profiles DROP COLUMN IF EXISTS rider_status;
ALTER TABLE divisions DROP COLUMN IF EXISTS rider_statuses;
ALTER TABLE company_divisions DROP COLUMN IF EXISTS rider_statuses;

INSERT INTO _migrations (name) VALUES ('231_drop_rider_status.sql')
ON CONFLICT DO NOTHING;

COMMIT;
