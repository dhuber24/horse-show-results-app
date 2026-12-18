-- 229: Rider status (2026-12-17, the owner's request): each rider is Youth,
-- Amateur/Non-Pro or Open -- one of the three -- and each division may say
-- which of them may enter it, so an Open rider is kept out of an Amateur
-- class.
--
-- * exhibitors.rider_status -- the rider's own answer, on their profile.
-- * show_registration_profiles.rider_status -- one show's copy of it, taken
--   with the rest of the details step (migration 145): a rider who turned
--   professional changes it for the shows ahead without rewriting the past.
-- * divisions.rider_statuses / company_divisions.rider_statuses -- which
--   statuses may enter, the organizer's own (Show Rules > Entry
--   Requirements). NULL is every status, the default: nothing is checked.
--   GaitDesk never guesses it from a division's name.
--
-- Values: 'youth', 'amateur' (shown as Amateur/Non-Pro), 'open'.
--
-- Backward-compatible: four nullable columns and their CHECKs, each its own
-- statement so a column create_all made first still gets one.

BEGIN;

ALTER TABLE exhibitors ADD COLUMN IF NOT EXISTS rider_status TEXT;
ALTER TABLE exhibitors DROP CONSTRAINT IF EXISTS ck_exhibitors_rider_status;
ALTER TABLE exhibitors ADD CONSTRAINT ck_exhibitors_rider_status
    CHECK (rider_status IS NULL OR rider_status IN ('youth', 'amateur', 'open'));

ALTER TABLE show_registration_profiles ADD COLUMN IF NOT EXISTS rider_status TEXT;
ALTER TABLE show_registration_profiles DROP CONSTRAINT IF EXISTS ck_show_registration_profiles_rider_status;
ALTER TABLE show_registration_profiles ADD CONSTRAINT ck_show_registration_profiles_rider_status
    CHECK (rider_status IS NULL OR rider_status IN ('youth', 'amateur', 'open'));

-- At least one status, and only the three: a division open to nobody is a
-- mistake the page refuses, and every status is NULL.
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS rider_statuses TEXT[];
ALTER TABLE divisions DROP CONSTRAINT IF EXISTS ck_divisions_rider_statuses;
ALTER TABLE divisions ADD CONSTRAINT ck_divisions_rider_statuses
    CHECK (
        rider_statuses IS NULL
        OR (cardinality(rider_statuses) > 0
            AND rider_statuses <@ ARRAY['youth', 'amateur', 'open']::TEXT[])
    );

ALTER TABLE company_divisions ADD COLUMN IF NOT EXISTS rider_statuses TEXT[];
ALTER TABLE company_divisions DROP CONSTRAINT IF EXISTS ck_company_divisions_rider_statuses;
ALTER TABLE company_divisions ADD CONSTRAINT ck_company_divisions_rider_statuses
    CHECK (
        rider_statuses IS NULL
        OR (cardinality(rider_statuses) > 0
            AND rider_statuses <@ ARRAY['youth', 'amateur', 'open']::TEXT[])
    );

INSERT INTO _migrations (name) VALUES ('229_rider_status.sql')
ON CONFLICT DO NOTHING;

COMMIT;
