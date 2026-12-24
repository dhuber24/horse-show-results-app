-- 241: The rest of a judge's directory listing (2026-12-23, the owner's
-- request). The registry held a judge's name, email and phone; a judges'
-- directory also prints where they live, their type and their certification.
--
-- * judges.city / state / country -- where the judge is based. No default
--   country: nobody has said where the judges already on file live.
-- * judge_certifications -- a type and what it covers, as the directory words
--   them: "Specialized / Reining", "All-around / NSBA". A table rather than
--   two columns because a directory lists one judge once for each: AQHA's
--   1,150 lines are 786 judges. Free text: each association has its own, and
--   none is built in. What a judge is carded with stays `judge_associations`,
--   which per-judge fees count by.
--
-- Backward-compatible: three nullable columns and a new table.

BEGIN;

ALTER TABLE judges ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE judges ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE judges ADD COLUMN IF NOT EXISTS country TEXT;

CREATE TABLE IF NOT EXISTS judge_certifications (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    judge_id      UUID NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
    judge_type    TEXT NOT NULL,
    certification TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Each its own statement, so a table `create_all` made first still gets its
-- defaults, its CHECK and its index.
ALTER TABLE judge_certifications ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE judge_certifications ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE judge_certifications DROP CONSTRAINT IF EXISTS ck_judge_certifications_type;
ALTER TABLE judge_certifications ADD CONSTRAINT ck_judge_certifications_type
    CHECK (length(btrim(judge_type)) > 0);
-- Also the index a judge's own list is read by.
CREATE UNIQUE INDEX IF NOT EXISTS uq_judge_certifications
    ON judge_certifications (judge_id, lower(judge_type), lower(coalesce(certification, '')));

INSERT INTO _migrations (name) VALUES ('241_judge_directory_fields.sql')
ON CONFLICT DO NOTHING;

COMMIT;
