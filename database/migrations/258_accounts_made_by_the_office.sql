-- 258: an account the show office makes for somebody (the owner, 2026-12-30: "If they are
-- new and the user clicks 'Create new' I want an email to get sent to the user to confirm
-- their account, but still allow the record to be created by the user").
--
-- The account is there at once, with no password, so nobody signs in to it, and works
-- the show it was made for. The email's link is an invite, as a scribe's always was, and
-- user_invites.confirms_user_id says whose account opening it confirms: the person
-- chooses a password. An invite without one makes the account when it is accepted, as
-- before (`backend/account_setup.py`).
--
-- It goes with its account: removed before it is confirmed, the account is deleted, so
-- that a mistyped address is free again and its link does nothing.
--
-- A nullable column: backward-compatible and idempotent. Migrate production first, then
-- push.

BEGIN;

ALTER TABLE user_invites
    ADD COLUMN IF NOT EXISTS confirms_user_id UUID REFERENCES users(id) ON DELETE CASCADE;

COMMENT ON COLUMN user_invites.confirms_user_id IS
    'The account, made already by the show office, that opening this invite confirms; NULL for an invite that makes the account. Migration 258.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_invites_confirms_user
    ON user_invites (confirms_user_id)
    WHERE confirms_user_id IS NOT NULL;

COMMIT;
