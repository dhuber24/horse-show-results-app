-- 247: the primary holder of a joint membership, and asking to join one (the
-- owner, 2026-12-27).
--
-- `is_joint_primary` on a membership: it is the exhibitor's own, and other
-- people are on it. Never together with `is_joint` (migration 246), which is
-- the other side: on somebody else's.
--
-- `joint_membership_requests`: somebody asks the primary holder of a number to
-- be put on their membership. Nothing changes until the holder accepts it,
-- signed in: that writes the asker's joint membership and marks the holder's
-- as a joint one. The request is addressed to the number, not to a person:
-- whoever has it as their own with that association answers it. One open
-- request per exhibitor and association. The asker's rider card is kept on it
-- until there is a membership to put it on.
--
-- Recorded only, as 246: nothing refuses an entry for any of it.
--
-- Backward-compatible and idempotent: two columns with a default, one CHECK on
-- each, one new table. Constraints and indexes are separate statements, named
-- as in models.py, because the backend's create_all can make the table first.
-- Migrate production first, then push.

BEGIN;

ALTER TABLE exhibitor_registrations
    ADD COLUMN IF NOT EXISTS is_joint_primary BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE show_registration_memberships
    ADD COLUMN IF NOT EXISTS is_joint_primary BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE exhibitor_registrations DROP CONSTRAINT IF EXISTS ck_exhibitor_registrations_joint_primary;
ALTER TABLE exhibitor_registrations ADD CONSTRAINT ck_exhibitor_registrations_joint_primary
    CHECK (NOT (is_joint AND is_joint_primary));
ALTER TABLE show_registration_memberships DROP CONSTRAINT IF EXISTS ck_show_registration_memberships_joint_primary;
ALTER TABLE show_registration_memberships ADD CONSTRAINT ck_show_registration_memberships_joint_primary
    CHECK (NOT (is_joint AND is_joint_primary));

CREATE TABLE IF NOT EXISTS joint_membership_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_exhibitor_id UUID NOT NULL REFERENCES exhibitors(id) ON DELETE CASCADE,
    association_id UUID NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    member_number TEXT NOT NULL,
    member_key TEXT NOT NULL,
    card_id UUID REFERENCES association_cards(id) ON DELETE SET NULL,
    card_name TEXT,
    card_expires_at DATE,
    email_sent BOOLEAN,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    accepted_at TIMESTAMPTZ,
    declined_at TIMESTAMPTZ,
    withdrawn_at TIMESTAMPTZ,
    answered_by_exhibitor_id UUID REFERENCES exhibitors(id) ON DELETE SET NULL
);

ALTER TABLE joint_membership_requests DROP CONSTRAINT IF EXISTS ck_joint_membership_requests_key;
ALTER TABLE joint_membership_requests ADD CONSTRAINT ck_joint_membership_requests_key
    CHECK (member_key ~ '^[0-9A-Z]+$');

CREATE UNIQUE INDEX IF NOT EXISTS uq_joint_membership_requests_open
    ON joint_membership_requests (requester_exhibitor_id, association_id)
    WHERE accepted_at IS NULL AND declined_at IS NULL AND withdrawn_at IS NULL;
-- What is waiting on the holder of a number.
CREATE INDEX IF NOT EXISTS ix_joint_membership_requests_number
    ON joint_membership_requests (association_id, member_key);
CREATE INDEX IF NOT EXISTS ix_joint_membership_requests_answered_by
    ON joint_membership_requests (answered_by_exhibitor_id);

COMMENT ON COLUMN exhibitor_registrations.is_joint_primary IS
    'Their own membership, with other people on it. Never with is_joint. Migration 247.';
COMMENT ON COLUMN show_registration_memberships.is_joint_primary IS
    'As exhibitor_registrations.is_joint_primary. Migration 247.';
COMMENT ON TABLE joint_membership_requests IS
    'Somebody asks the primary holder of a membership number to be put on it. Whoever has the number as their own answers, signed in. Migration 247.';
COMMENT ON COLUMN joint_membership_requests.member_key IS
    'member_number as horse_relationships.member_key: letters and digits, in capitals.';

INSERT INTO _migrations (name) VALUES ('247_joint_membership_requests.sql')
ON CONFLICT DO NOTHING;

COMMIT;
