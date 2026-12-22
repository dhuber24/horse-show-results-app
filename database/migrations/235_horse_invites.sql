-- 235: horse invites -- an owner adds a rider, or hands a horse over, by email.
--
-- Until now the owner picked the rider, or the new owner, from a list of every
-- exhibitor with an account (`GET /exhibitors/names`), and a rider was linked
-- the moment the owner picked them. That list let any signed-in account read
-- the name of everybody on GaitDesk, and the rider was never asked. Both go:
-- the owner types an address, GaitDesk emails a link, and only the account
-- under that address can accept it. Somebody without an account is sent
-- through the exhibitor sign-up first and lands back on the link.
--
--   horse_invites   one invite: the horse, the kind ('rider' puts the horse on
--                   the invitee's profile as a horse they ride; 'transfer'
--                   makes them its owner), the address, who sent it, and how
--                   it ended (accepted, declined or withdrawn). Only the
--                   SHA-256 of the link's token is kept. One open invite per
--                   horse, kind and address -- inviting again sends a fresh
--                   link -- and one open transfer per horse.
--
-- Answering a horse request somebody else opened (`horse_access_requests`,
-- migration 087) is unchanged: a rider asking an owner still goes there, and
-- transfers already pending there can still be answered.
--
-- Constraints and indexes are separate statements, named as in models.py,
-- because the backend's create_all can make this table first (migrations
-- 087-089). A new table: idempotent and backward-compatible, production first.

BEGIN;

CREATE TABLE IF NOT EXISTS horse_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind TEXT NOT NULL,
    horse_id UUID NOT NULL REFERENCES horses(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    invited_by_exhibitor_id UUID REFERENCES exhibitors(id) ON DELETE SET NULL,
    invited_by_name TEXT NOT NULL,
    message TEXT,
    email_sent BOOLEAN,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    accepted_exhibitor_id UUID REFERENCES exhibitors(id) ON DELETE SET NULL,
    declined_at TIMESTAMPTZ,
    withdrawn_at TIMESTAMPTZ
);

ALTER TABLE horse_invites DROP CONSTRAINT IF EXISTS ck_horse_invites_kind;
ALTER TABLE horse_invites ADD CONSTRAINT ck_horse_invites_kind
    CHECK (kind IN ('rider', 'transfer'));
ALTER TABLE horse_invites DROP CONSTRAINT IF EXISTS ck_horse_invites_email;
ALTER TABLE horse_invites ADD CONSTRAINT ck_horse_invites_email
    CHECK (email = lower(btrim(email)) AND position('@' in email) > 1);
ALTER TABLE horse_invites DROP CONSTRAINT IF EXISTS ck_horse_invites_message;
ALTER TABLE horse_invites ADD CONSTRAINT ck_horse_invites_message
    CHECK (message IS NULL OR char_length(message) <= 500);

CREATE UNIQUE INDEX IF NOT EXISTS uq_horse_invites_token
    ON horse_invites (token_hash);
-- Inviting the same address again sends a fresh link on the same row.
CREATE UNIQUE INDEX IF NOT EXISTS uq_horse_invites_open
    ON horse_invites (horse_id, kind, email)
    WHERE accepted_at IS NULL AND declined_at IS NULL AND withdrawn_at IS NULL;
-- A horse is offered to one new owner at a time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_horse_invites_open_transfer
    ON horse_invites (horse_id)
    WHERE kind = 'transfer' AND accepted_at IS NULL AND declined_at IS NULL AND withdrawn_at IS NULL;
-- "Waiting on you" reads open invites by address.
CREATE INDEX IF NOT EXISTS ix_horse_invites_email
    ON horse_invites (email)
    WHERE accepted_at IS NULL AND declined_at IS NULL AND withdrawn_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_horse_invites_horse
    ON horse_invites (horse_id);

COMMENT ON TABLE horse_invites IS
    'An owner''s emailed invite to ride a horse (kind=rider) or to take it over (kind=transfer). Only the account under the address may accept (migration 235).';
COMMENT ON COLUMN horse_invites.token_hash IS
    'SHA-256 of the link''s token. The token is in the email (and shown once to the owner when it did not send), never stored.';
COMMENT ON COLUMN horse_invites.invited_by_exhibitor_id IS
    'The owner who sent it. An invite stops working once the horse has another owner.';

INSERT INTO _migrations (name) VALUES ('235_horse_invites.sql')
ON CONFLICT DO NOTHING;

COMMIT;
