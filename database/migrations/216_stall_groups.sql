-- 216: stalling groups.
--
-- Friends, a saddle club or a barn stall together: they share tack stalls and
-- often one person pays for everybody's stalls. WSCA runs it on a paper group
-- form (group name, barn preference, one row per horse with its stall option,
-- "name on the account that paid for the stall"). Here it is a group the
-- exhibitors build themselves, and the stall checks (`stabling.py`) count a
-- group as one booking: its members' horse stalls, tack stalls, passes and
-- horses together, period by period.
--
--   shows.stall_groups_enabled   the office offers groups at this show (off
--                                by default; turned off, groups are kept and
--                                ignored)
--   shows.stall_groups_close_on  the last day exhibitors may change a group
--                                (inclusive, like entry_deadline); after it
--                                only the office does. NULL: until the show
--                                starts
--
--   show_stall_groups            the group: its name, notes for the stalling
--                                coordinator (barn preference, who goes next
--                                to whom), and how it pays -- 'each' member
--                                books their own stalls, or the 'leader'
--                                books everybody's and members may not book
--                                their own
--   show_stall_group_members     who is in it, one group per exhibitor per
--                                show, exactly one leader, in the order the
--                                group wants its stalls. Keyed on the
--                                exhibitor rather than the registration, so
--                                somebody can accept an invite before signing
--                                up for the show; only members at the show
--                                count toward its stalls
--   show_stall_group_invites     the leader invites by email, GaitDesk
--                                account or not. The link carries a token;
--                                only its SHA-256 is kept. Accepting makes the
--                                membership
--
-- Constraints and indexes are separate statements, named as in models.py,
-- because the backend's create_all can make these tables first (see
-- migrations 087-089). New tables and defaulted columns: idempotent and
-- backward-compatible, production first.

BEGIN;

ALTER TABLE shows ADD COLUMN IF NOT EXISTS stall_groups_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE shows ADD COLUMN IF NOT EXISTS stall_groups_close_on DATE;

CREATE TABLE IF NOT EXISTS show_stall_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    notes TEXT,
    pays TEXT NOT NULL DEFAULT 'each',
    created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE show_stall_groups DROP CONSTRAINT IF EXISTS ck_show_stall_groups_name;
ALTER TABLE show_stall_groups ADD CONSTRAINT ck_show_stall_groups_name
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 80);
ALTER TABLE show_stall_groups DROP CONSTRAINT IF EXISTS ck_show_stall_groups_pays;
ALTER TABLE show_stall_groups ADD CONSTRAINT ck_show_stall_groups_pays
    CHECK (pays IN ('each', 'leader'));
-- The members' composite foreign key points at this, so a member's show is
-- always its group's show and "one group per exhibitor per show" holds.
ALTER TABLE show_stall_groups DROP CONSTRAINT IF EXISTS uq_show_stall_groups_id_show CASCADE;
ALTER TABLE show_stall_groups ADD CONSTRAINT uq_show_stall_groups_id_show UNIQUE (id, show_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_show_stall_groups_name
    ON show_stall_groups (show_id, lower(btrim(name)));

CREATE TABLE IF NOT EXISTS show_stall_group_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL,
    show_id UUID NOT NULL,
    exhibitor_id UUID NOT NULL REFERENCES exhibitors(id) ON DELETE CASCADE,
    is_leader BOOLEAN NOT NULL DEFAULT false,
    sort_order INTEGER NOT NULL DEFAULT 0,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    added_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL
);

ALTER TABLE show_stall_group_members DROP CONSTRAINT IF EXISTS fk_show_stall_group_members_group;
ALTER TABLE show_stall_group_members ADD CONSTRAINT fk_show_stall_group_members_group
    FOREIGN KEY (group_id, show_id) REFERENCES show_stall_groups (id, show_id) ON DELETE CASCADE;
ALTER TABLE show_stall_group_members DROP CONSTRAINT IF EXISTS uq_show_stall_group_members_exhibitor;
ALTER TABLE show_stall_group_members ADD CONSTRAINT uq_show_stall_group_members_exhibitor
    UNIQUE (show_id, exhibitor_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_show_stall_group_members_leader
    ON show_stall_group_members (group_id) WHERE is_leader;
CREATE INDEX IF NOT EXISTS ix_show_stall_group_members_group
    ON show_stall_group_members (group_id);

CREATE TABLE IF NOT EXISTS show_stall_group_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES show_stall_groups(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    invited_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    invited_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ,
    accepted_at TIMESTAMPTZ,
    accepted_exhibitor_id UUID REFERENCES exhibitors(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ
);

ALTER TABLE show_stall_group_invites DROP CONSTRAINT IF EXISTS ck_show_stall_group_invites_email;
ALTER TABLE show_stall_group_invites ADD CONSTRAINT ck_show_stall_group_invites_email
    CHECK (email = lower(btrim(email)) AND position('@' in email) > 1);
CREATE UNIQUE INDEX IF NOT EXISTS uq_show_stall_group_invites_token
    ON show_stall_group_invites (token_hash);
-- One open invite per address per group: inviting again resends it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_show_stall_group_invites_open
    ON show_stall_group_invites (group_id, email)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

COMMENT ON COLUMN shows.stall_groups_enabled IS
    'The office offers stalling groups at this show; their stall checks count the group as one booking (migration 216).';
COMMENT ON COLUMN shows.stall_groups_close_on IS
    'Last day (inclusive) exhibitors may change a stalling group; after it only the office does. NULL: until the show starts (migration 216).';
COMMENT ON TABLE show_stall_groups IS
    'A stalling group at a show: name, notes for the stalling coordinator, and whether each member or the leader pays for stalls (migration 216).';
COMMENT ON TABLE show_stall_group_members IS
    'Who is in a stalling group: one group per exhibitor per show, one leader, in stall order (migration 216).';
COMMENT ON TABLE show_stall_group_invites IS
    'An email invite into a stalling group; only the SHA-256 of the link''s token is kept (migration 216).';

INSERT INTO _migrations (name) VALUES ('216_stall_groups.sql')
ON CONFLICT DO NOTHING;

COMMIT;
