-- 249: a class on an association's list can be corrected by hand (the owner,
-- 2026-12-27: "I need the ability to manually modify class codes ... there is
-- an error in what the model read ... and I have no way to fix it").
--
-- Until now the list was loaded from the association's file and never edited,
-- because the next upload would have put a hand correction back without saying
-- so. These columns are what lets an upload leave one standing:
--
-- * edited_by_hand: an admin typed this version, on Class Codes.
-- * replaces_id: the version it took the place of. Followed back to the first
--   version nobody typed, it is what the file said. NULL for a class added.
-- * removed_by_hand: an admin took the class off the list, on the version that
--   was open then. An upload's retirement does not set it.
-- * edited_by: who, for either.
--
-- Backward-compatible and idempotent: four columns, each nullable or with a
-- default, on a table the view reads by name. Migrate production first, then
-- push.

BEGIN;

ALTER TABLE association_standard_class_versions
    ADD COLUMN IF NOT EXISTS edited_by_hand BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS removed_by_hand BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS edited_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS replaces_id UUID
        REFERENCES association_standard_class_versions(id) ON DELETE SET NULL;

COMMENT ON COLUMN association_standard_class_versions.edited_by_hand IS
    'An admin typed this version on Class Codes. An upload leaves it standing while the file still says what it corrected. Migration 249.';
COMMENT ON COLUMN association_standard_class_versions.replaces_id IS
    'The version this one corrected; NULL for a loaded row or a class added by hand. Migration 249.';
COMMENT ON COLUMN association_standard_class_versions.removed_by_hand IS
    'An admin took this class off the list, so an upload that still has it does not add it back. Migration 249.';

INSERT INTO _migrations (name) VALUES ('249_class_code_corrections.sql')
ON CONFLICT DO NOTHING;

COMMIT;
