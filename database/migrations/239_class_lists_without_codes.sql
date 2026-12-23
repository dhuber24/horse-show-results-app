-- 239: an association's class list may name classes it gives no code
-- (2026-12-23, the owner: "rebuild class profiles for each breed and club,
-- classes and class codes, where each has them").
--
-- AQHA, APHA and PtHA publish a code for every approved class, and those lists
-- stay as they were: one open version per (association, code). ApHC, NRHA and
-- FQHR list their approved classes in their rule books but number none of
-- them, and the owner wants those lists offered too. A class from such a list
-- has no code, so `code` may now be NULL, and a code-less row is told apart by
-- its division and name instead: at most one open version of each.
--
-- `breed_association_id` may also name a club now, for a club's own list
-- (NRHA's), which the Class Builder offers when the club sanctions the show.
-- No CHECK can see `associations.association_type`, and none was ever added,
-- so nothing changes in the schema for that; only a breed association's code
-- is ever written onto a class (`class_associations`), the owner's call.
--
-- Backward-compatible and idempotent: a column stops being required and an
-- index is added. The release running before this one never writes a NULL
-- code, and reads only lists that have codes. Migrate production first, then
-- push.

BEGIN;

ALTER TABLE association_standard_class_versions ALTER COLUMN code DROP NOT NULL;

-- A code-less class is one per division and name, as a coded one is one per
-- code (association_standard_class_current_breed_uniq, migration 236).
CREATE UNIQUE INDEX IF NOT EXISTS association_standard_class_uncoded_uniq
    ON association_standard_class_versions (breed_association_id, division, lower(name))
    WHERE code IS NULL AND inactive_date IS NULL;

COMMENT ON COLUMN association_standard_class_versions.code IS
    'The association''s own code for the class; NULL where its list gives none (ApHC, NRHA, FQHR), told apart by division and name. Migration 239.';

COMMENT ON COLUMN association_standard_class_versions.breed_association_id IS
    'The association whose list this is: a breed association, or a club with a list of its own (NRHA). Migrations 236, 239.';

INSERT INTO _migrations (name) VALUES ('239_class_lists_without_codes.sql')
ON CONFLICT DO NOTHING;

COMMIT;
