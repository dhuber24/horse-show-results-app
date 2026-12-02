-- 215: Drop four leftovers no release maps any more -- the contract half of
-- their expand/contract releases.
--
-- * shows.offers_clinic (migration 124). A checkbox on every show that changed
--   one check: SC-105.C.3's exemption from the SC-095 minimum classes, for a
--   two-judge show rotating three or more judges. The office tracks the clinic
--   now and the exemption is text on the APHA readiness panel; unmapped since
--   30c1760 (2026-12-02).
-- * shows.aqha_approval_status / _submitted_at / _notes (migration 043). The
--   app takes every show as already approved by its breed body and tracks no
--   approval for any association (docs/design/associations.md).
-- * venue_admins (migration 003). A list of secretaries per venue that nothing
--   read; a secretary works a show through the show or its company
--   (show_access.py), never through where it is held.
-- * show_bill_checks (migration 187). Migration 189 copied every unaccepted
--   check into its show's office notes; nothing has written a row since.
--
-- Backward-incompatible on paper (DROP), and safe only because the release
-- running in production maps none of these: it ships after that release is
-- live, applied by hand (.claude/skills/release, Step 2b, Contract). Every
-- statement is IF EXISTS, so it re-runs cleanly. Dropping the tables also
-- drops their indexes and constraints; no foreign key or view points at any
-- of the four.

BEGIN;

ALTER TABLE shows DROP COLUMN IF EXISTS offers_clinic;

ALTER TABLE shows DROP CONSTRAINT IF EXISTS shows_aqha_approval_status_check;
ALTER TABLE shows DROP COLUMN IF EXISTS aqha_approval_status;
ALTER TABLE shows DROP COLUMN IF EXISTS aqha_approval_submitted_at;
ALTER TABLE shows DROP COLUMN IF EXISTS aqha_approval_notes;

DROP TABLE IF EXISTS venue_admins;
DROP TABLE IF EXISTS show_bill_checks;

INSERT INTO _migrations (name) VALUES ('215_drop_unmapped_leftovers.sql')
ON CONFLICT DO NOTHING;

COMMIT;
