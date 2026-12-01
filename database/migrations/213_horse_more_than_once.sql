-- 213: a horse more than once in a class, where the show allows it.
--
-- A horse is shown once in each class (`entries_class_horse_uniq`, migration
-- 057). A show may make an exception for some classes -- a fun class that does
-- not count toward high point, where two kids share the family pony -- by
-- ticking a box on its Horses & Riders step and then the classes it applies to:
--
--   horse_rider_rules.horse_more_than_once  the box, for the show
--   classes.horse_more_than_once            the class is ticked
--
-- A class allows it only while both are true. The ticks are kept when the box
-- is cleared, so ticking it again brings them back.
--
-- A unique index cannot read the class, so each entry records the answer the
-- class gave when it was made:
--
--   entries.horse_more_than_once  entered while its class allowed a horse more
--                                 than once; such entries are outside
--                                 `entries_class_horse_uniq`
--
-- `entries_class_horse_uniq` is rebuilt to skip those entries; every other
-- class keeps the database's guarantee. `entries_class_horse_rider_uniq` is
-- new: one rider still shows one horse once in a class, wherever. No existing
-- row breaks it, since the old index allowed a horse only once in a class.
-- Entries made before a class is ticked or after it is cleared stay as they
-- are; the entry doors refuse a horse twice wherever the class does not allow
-- it (`horse_rider_rules.check_entry`).
--
-- Booleans defaulting false and an index the old code never trips on:
-- idempotent and backward-compatible, production first.

BEGIN;

ALTER TABLE horse_rider_rules ADD COLUMN IF NOT EXISTS horse_more_than_once BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS horse_more_than_once BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS horse_more_than_once BOOLEAN NOT NULL DEFAULT false;

DROP INDEX IF EXISTS entries_class_horse_uniq;
CREATE UNIQUE INDEX entries_class_horse_uniq
    ON entries (class_id, horse_id)
    WHERE horse_id IS NOT NULL AND NOT horse_more_than_once;

CREATE UNIQUE INDEX IF NOT EXISTS entries_class_horse_rider_uniq
    ON entries (class_id, horse_id, exhibitor_id)
    WHERE horse_id IS NOT NULL;

COMMENT ON COLUMN horse_rider_rules.horse_more_than_once IS
    'The show allows a horse more than once in the classes it has ticked (classes.horse_more_than_once) (migration 213).';
COMMENT ON COLUMN classes.horse_more_than_once IS
    'Ticked on the Horses & Riders step: a horse may be shown more than once in this class, while horse_rider_rules.horse_more_than_once is set (migration 213).';
COMMENT ON COLUMN entries.horse_more_than_once IS
    'Entered while its class allowed a horse more than once; outside entries_class_horse_uniq (migration 213).';

INSERT INTO _migrations (name) VALUES ('213_horse_more_than_once.sql')
ON CONFLICT DO NOTHING;

COMMIT;
