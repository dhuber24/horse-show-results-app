-- 227: Drop show_companies' verification columns -- the contract half of
-- taking company verification out (2026-12-13, 0e33f37c).
--
-- Migration 180 let a verified company -- verified by an admin's click, a
-- first payment, or because it already ran shows -- add, and so read, anybody.
-- Since 2026-12-13 it is the same for every company: an office reads an
-- exhibitor's details only at the published shows they registered for, and
-- only a GaitDesk admin reaches everybody (docs/design/companies.md). Nothing
-- reads or writes these since:
--
-- * verified_at
-- * verified_how, with ck_show_companies_verified_how
-- * verified_by_user_id, with its foreign key to users
-- * verification_removed_at
-- * verification_requested_at
--
-- Nothing is copied: nothing takes their place. judges.created_by_user_id,
-- which 180 added too, stays; it is still written.
--
-- Backward-incompatible on paper (DROP), and safe only because the release
-- running in production maps none of these: it ships after that release is
-- live (.claude/skills/release, Step 2b, Contract). Every statement is IF
-- EXISTS, so it re-runs cleanly. Dropping a column drops the CHECK and the
-- foreign key on it; no index or view uses any of them.

BEGIN;

ALTER TABLE show_companies DROP COLUMN IF EXISTS verified_at;
ALTER TABLE show_companies DROP COLUMN IF EXISTS verified_how;
ALTER TABLE show_companies DROP COLUMN IF EXISTS verified_by_user_id;
ALTER TABLE show_companies DROP COLUMN IF EXISTS verification_removed_at;
ALTER TABLE show_companies DROP COLUMN IF EXISTS verification_requested_at;

INSERT INTO _migrations (name) VALUES ('227_drop_company_verification.sql')
ON CONFLICT DO NOTHING;

COMMIT;
