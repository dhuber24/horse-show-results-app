-- 252: another check the registration desk may do, "Horse and Exhibitor Class
-- Eligibility" (the owner's request, 2026-12-28): that an exhibitor and their
-- horse are both eligible for the classes they entered.
--
-- A show asks for it or it does not, like the other desk checks (migration
-- 160). Those default to true because every show already did them. No show does
-- this one, so it defaults to FALSE: true would put a red row on every horse at
-- every desk, for a check nobody there had agreed to do. An organization's own
-- answer, in show_company_show_defaults, is what its new shows start with.
--
-- The office decides who is eligible, and GaitDesk works nothing out. What is
-- kept is the sign-off: one show_verifications row for each exhibitor and horse,
-- with verified_value the ids of the classes it covered. A class entered later
-- is not among them, so the check comes back for that class.
--
-- Backward compatible (defaulted columns, a wider CHECK, and an index over a
-- kind nobody writes yet): production database first, then the code.

BEGIN;

ALTER TABLE shows
    ADD COLUMN IF NOT EXISTS requires_class_eligibility_check BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE show_company_show_defaults
    ADD COLUMN IF NOT EXISTS requires_class_eligibility_check BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN shows.requires_class_eligibility_check IS
    'Whether the show office confirms at the desk that each exhibitor and their horse are eligible for the classes they entered. False leaves the check off the desk. Migration 252.';
COMMENT ON COLUMN show_company_show_defaults.requires_class_eligibility_check IS
    'What a new show of this organization starts with for shows.requires_class_eligibility_check. Migration 252.';

ALTER TABLE show_verifications DROP CONSTRAINT IF EXISTS ck_show_verifications_kind;
ALTER TABLE show_verifications ADD CONSTRAINT ck_show_verifications_kind
    CHECK (kind IN (
        'horse_age',
        'horse_registration',
        'exhibitor_membership',
        'horse_health_document',
        'class_eligibility'
    ));

ALTER TABLE show_verifications DROP CONSTRAINT IF EXISTS ck_show_verifications_subject;
ALTER TABLE show_verifications ADD CONSTRAINT ck_show_verifications_subject CHECK (
    (kind = 'horse_age'
        AND horse_id IS NOT NULL AND exhibitor_id IS NULL AND association_id IS NULL
        AND document_type IS NULL)
    OR (kind = 'horse_registration'
        AND horse_id IS NOT NULL AND exhibitor_id IS NULL AND association_id IS NOT NULL
        AND document_type IS NULL)
    OR (kind = 'exhibitor_membership'
        AND exhibitor_id IS NOT NULL AND horse_id IS NULL AND association_id IS NOT NULL
        AND document_type IS NULL)
    OR (kind = 'horse_health_document'
        AND horse_id IS NOT NULL AND exhibitor_id IS NULL AND association_id IS NULL
        AND document_type IN ('COGGINS', 'VACCINATION', 'HEALTH_CERTIFICATE'))
    OR (kind = 'class_eligibility'
        AND horse_id IS NOT NULL AND exhibitor_id IS NOT NULL AND association_id IS NULL
        AND document_type IS NULL)
);

-- One sign-off for each exhibitor and horse at a show. Signing again replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_show_verifications_class_eligibility
    ON show_verifications (show_id, exhibitor_id, horse_id)
    WHERE kind = 'class_eligibility';

INSERT INTO _migrations (name) VALUES ('252_class_eligibility_check.sql')
ON CONFLICT DO NOTHING;

COMMIT;
