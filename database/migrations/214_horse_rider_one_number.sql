-- 214: one number for every division or event, or a different one for each.
--
-- Each Horses & Riders rule (migration 210) is answered per division, per
-- event, or per event within a division. Under that answer the office now picks
-- either one number that applies to all of them, or a different number for each
-- (the `horse_rider_limits` rows, as before):
--
--   <rule>_each   false: one number for all (the default); true: one each
--   <rule>_count  that one number, 1-99; NULL is no limit
--
-- for `horses_per_rider` and `riders_per_horse`. One number is kept on the rule
-- rather than copied onto a row per division, so a division or event the Class
-- Builder adds later is under it too. It is the rule's, whichever way the rule
-- is counted, and is kept while the office uses numbers one by one -- as those
-- are kept while it uses one number.
--
-- A show already answered with numbers one by one keeps them: `_each` is set
-- where it has any, once, when the column is added.
--
-- Columns with defaults every row meets: idempotent and backward-compatible,
-- production first.

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'horse_rider_rules' AND column_name = 'horses_per_rider_each'
    ) THEN
        ALTER TABLE horse_rider_rules ADD COLUMN horses_per_rider_each BOOLEAN NOT NULL DEFAULT false;
        UPDATE horse_rider_rules r SET horses_per_rider_each = true
        WHERE EXISTS (
            SELECT 1 FROM horse_rider_limits l WHERE l.show_id = r.show_id AND l.rule = 'horses_per_rider'
        );
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'horse_rider_rules' AND column_name = 'riders_per_horse_each'
    ) THEN
        ALTER TABLE horse_rider_rules ADD COLUMN riders_per_horse_each BOOLEAN NOT NULL DEFAULT false;
        UPDATE horse_rider_rules r SET riders_per_horse_each = true
        WHERE EXISTS (
            SELECT 1 FROM horse_rider_limits l WHERE l.show_id = r.show_id AND l.rule = 'riders_per_horse'
        );
    END IF;
END $$;

ALTER TABLE horse_rider_rules ADD COLUMN IF NOT EXISTS horses_per_rider_count SMALLINT;
ALTER TABLE horse_rider_rules ADD COLUMN IF NOT EXISTS riders_per_horse_count SMALLINT;

ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_horses_per_rider_count;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_horses_per_rider_count
    CHECK (horses_per_rider_count IS NULL OR horses_per_rider_count BETWEEN 1 AND 99);
ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_riders_per_horse_count;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_riders_per_horse_count
    CHECK (riders_per_horse_count IS NULL OR riders_per_horse_count BETWEEN 1 AND 99);

COMMENT ON COLUMN horse_rider_rules.horses_per_rider_each IS
    'Horses per rider: false is one number for every division or event (horses_per_rider_count), true a number for each (horse_rider_limits) (migration 214).';
COMMENT ON COLUMN horse_rider_rules.horses_per_rider_count IS
    'Horses per rider: the one number for every division or event, 1-99; NULL no limit (migration 214).';
COMMENT ON COLUMN horse_rider_rules.riders_per_horse_each IS
    'Riders per horse: false is one number for every division or event (riders_per_horse_count), true a number for each (horse_rider_limits) (migration 214).';
COMMENT ON COLUMN horse_rider_rules.riders_per_horse_count IS
    'Riders per horse: the one number for every division or event, 1-99; NULL no limit (migration 214).';

INSERT INTO _migrations (name) VALUES ('214_horse_rider_one_number.sql')
ON CONFLICT DO NOTHING;

COMMIT;
