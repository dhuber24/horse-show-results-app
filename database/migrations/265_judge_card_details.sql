-- 265: what an association's own judges list says of a judge (2026-12-31, the owner's
-- request, from APHA's list): their number, standing and year approved there, and how
-- many shows they have judged for it.
--
-- * judge_associations.* -- facts of one card, not of the person: Provisional with APHA
--   says nothing about AQHA. All free of any rule: nothing reads them to bill or refuse.
-- * listed_on -- the date of the list they were read from. `shows_judged` is a count on
--   that day and goes out of date by itself.
-- * judges.phone2 / address / postal_code -- the rest of the contact details. The street
--   address goes to a GaitDesk admin only (`routers/judges.py`).
--
-- Nullable columns: backward-compatible. Migrate production first, then push.

BEGIN;

ALTER TABLE judges ADD COLUMN IF NOT EXISTS phone2 TEXT;
ALTER TABLE judges ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE judges ADD COLUMN IF NOT EXISTS postal_code TEXT;

ALTER TABLE judge_associations ADD COLUMN IF NOT EXISTS judge_number TEXT;
ALTER TABLE judge_associations ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE judge_associations ADD COLUMN IF NOT EXISTS year_approved INTEGER;
ALTER TABLE judge_associations ADD COLUMN IF NOT EXISTS shows_judged INTEGER;
ALTER TABLE judge_associations ADD COLUMN IF NOT EXISTS listed_on DATE;

ALTER TABLE judge_associations DROP CONSTRAINT IF EXISTS ck_judge_associations_year_approved;
ALTER TABLE judge_associations ADD CONSTRAINT ck_judge_associations_year_approved
    CHECK (year_approved IS NULL OR year_approved BETWEEN 1900 AND 2100);
ALTER TABLE judge_associations DROP CONSTRAINT IF EXISTS ck_judge_associations_shows_judged;
ALTER TABLE judge_associations ADD CONSTRAINT ck_judge_associations_shows_judged
    CHECK (shows_judged IS NULL OR shows_judged >= 0);

INSERT INTO _migrations (name) VALUES ('265_judge_card_details.sql')
ON CONFLICT DO NOTHING;

COMMIT;
