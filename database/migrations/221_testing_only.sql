-- 221: testing-only shows and the accounts that may see them.
--
-- So GaitDesk can run demos on production without the demo shows turning up
-- for everybody (the owner's call, 2026-12-13). Two flags, both set only by a
-- GaitDesk admin and both read only by one:
--
--   shows.is_testing   a demo show. Left out of every list of shows -- the
--                      home page, Upcoming / Active / Past Shows, the office's
--                      Shows list, the scribe and gate pickers, and a
--                      circuit's shows and standings -- for anybody who is not
--                      a GaitDesk admin or a tester, its own office, scribes
--                      and gate stewards included. An admin makes a company's
--                      staff testers to have them work a demo.
--   users.is_tester    an account that sees testing-only shows alongside every
--                      other show.
--
-- A testing show is hidden from lists, not locked: like a DRAFT, somebody
-- handed its link still opens it.
--
-- Defaulted columns: idempotent and backward-compatible, production first.

ALTER TABLE shows ADD COLUMN IF NOT EXISTS is_testing BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_tester BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN shows.is_testing IS
  'Testing-only (demo) show: listed only to GaitDesk admins and users.is_tester accounts, its own office included (migration 221).';
COMMENT ON COLUMN users.is_tester IS
  'Sees testing-only shows (shows.is_testing) in every list of shows (migration 221). Set by a GaitDesk admin.';

INSERT INTO _migrations (name) VALUES ('221_testing_only.sql')
ON CONFLICT DO NOTHING;
