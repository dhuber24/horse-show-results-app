-- 246: joint memberships, and who co-owns a horse (the owner, 2026-12-27: "add
-- a feature that allows GaitDesk to manage the relationships between horses,
-- owners, and riders").
--
-- `is_joint` on a membership: the exhibitor holds no membership of their own
-- with the association and is on somebody else's. `member_number` is then the
-- **primary holder's**, and is what ties the two people together: whoever has
-- that number with that association as their own is the primary holder. Never
-- the rider card's number, and never stored as a link, so it holds whichever
-- of them comes to GaitDesk first (`backend/horse_relationships.py`).
--
-- `exhibitor_horses.is_co_owner`: this rider owns the horse together with its
-- owner of record. Two people who each hold a membership of their own share no
-- number, so who owns a horse is said on the horse.
--
-- Recorded only. Nothing refuses an entry or gives anybody access for either.
--
-- Backward-compatible and idempotent: three columns with a default, one CHECK
-- on each membership table, one index. Migrate production first, then push.

BEGIN;

ALTER TABLE exhibitor_registrations
    ADD COLUMN IF NOT EXISTS is_joint BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE show_registration_memberships
    ADD COLUMN IF NOT EXISTS is_joint BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE exhibitor_horses
    ADD COLUMN IF NOT EXISTS is_co_owner BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE exhibitor_registrations DROP CONSTRAINT IF EXISTS ck_exhibitor_registrations_joint;
ALTER TABLE exhibitor_registrations ADD CONSTRAINT ck_exhibitor_registrations_joint
    CHECK (NOT is_joint OR length(btrim(coalesce(member_number, ''))) > 0);
ALTER TABLE show_registration_memberships DROP CONSTRAINT IF EXISTS ck_show_registration_memberships_joint;
ALTER TABLE show_registration_memberships ADD CONSTRAINT ck_show_registration_memberships_joint
    CHECK (NOT is_joint OR length(btrim(coalesce(member_number, ''))) > 0);

-- A number as two people may type it differently ("12-345", "12 345"):
-- `horse_relationships.member_key`.
CREATE INDEX IF NOT EXISTS ix_exhibitor_registrations_member_key
    ON exhibitor_registrations (association_id, (regexp_replace(upper(member_number), '[^0-9A-Z]', '', 'g')));

COMMENT ON COLUMN exhibitor_registrations.is_joint IS
    'On somebody else''s membership: member_number is the primary holder''s, and ties the two together. Migration 246.';
COMMENT ON COLUMN show_registration_memberships.is_joint IS
    'As exhibitor_registrations.is_joint. Migration 246.';
COMMENT ON COLUMN exhibitor_horses.is_co_owner IS
    'This rider owns the horse together with its owner of record (horses.owner_exhibitor_id). Migration 246.';

INSERT INTO _migrations (name) VALUES ('246_joint_memberships_and_co_owners.sql')
ON CONFLICT DO NOTHING;

COMMIT;
