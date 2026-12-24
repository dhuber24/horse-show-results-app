-- 242: A judge's types and certifications come apart (2026-12-23, the owner's
-- request). Migration 241 kept them as pairs -- "Specialized / Reining" -- so a
-- certification could not be saved without a type. They are two lists now: a
-- judge has any number of either, and neither says anything about the other.
--
-- * judge_types -- new. Each type a judge holds, once whatever its capitals,
--   copied from the pairs.
-- * judge_certifications -- a judge's certifications. Its rows stay as they
--   are. Its judge_type column is read and written by nothing from this
--   release on, so a row may be saved without one: the CHECK that refused a
--   blank type goes, and blank is the default.
--
-- Backward-compatible: a new table, a CHECK removed and a default. The release
-- before this one goes on reading and writing its pairs.
--
-- Its contract is a later migration, once this release is live. In order:
--   1. copy the type of any pair the old release saved after this ran
--      (judge_type <> '' and created_at after this migration's applied_at):
--      the only types judge_types can be missing. Never every pair's: that
--      would bring back a type somebody has since removed;
--   2. delete the rows with no certification, which were types alone;
--   3. drop judge_type (uq_judge_certifications goes with it), and make
--      certification NOT NULL, not blank, and unique per judge.
-- Which certification came with which type is lost at step 3, and shown
-- nowhere from this release on.

BEGIN;

CREATE TABLE IF NOT EXISTS judge_types (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    judge_id   UUID NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
    judge_type TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Each its own statement, so a table `create_all` made first still gets its
-- defaults, its CHECK and its index.
ALTER TABLE judge_types ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE judge_types ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE judge_types DROP CONSTRAINT IF EXISTS ck_judge_types_type;
ALTER TABLE judge_types ADD CONSTRAINT ck_judge_types_type
    CHECK (length(btrim(judge_type)) > 0);
-- Also the index a judge's own list is read by.
CREATE UNIQUE INDEX IF NOT EXISTS uq_judge_types
    ON judge_types (judge_id, lower(judge_type));

INSERT INTO judge_types (judge_id, judge_type)
SELECT DISTINCT ON (judge_id, lower(judge_type)) judge_id, judge_type
FROM judge_certifications
WHERE length(btrim(judge_type)) > 0
ORDER BY judge_id, lower(judge_type), created_at
ON CONFLICT DO NOTHING;

ALTER TABLE judge_certifications DROP CONSTRAINT IF EXISTS ck_judge_certifications_type;
ALTER TABLE judge_certifications ALTER COLUMN judge_type SET DEFAULT '';

INSERT INTO _migrations (name) VALUES ('242_split_judge_types.sql')
ON CONFLICT DO NOTHING;

COMMIT;
