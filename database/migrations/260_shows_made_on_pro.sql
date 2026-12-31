-- 260: which shows were made on GaitDesk Pro (the owner, 2026-12-30: "Once a show is
-- created with a Pro license, the organization cannot downgrade and keep that show").
--
-- shows.made_on_pro is set as the show is made, from the plan of the organization it is
-- for: TRUE on Pro or Pro+, a trial of Pro included. An organization that moves down to
-- Basic loses the ones still in draft (`plan_moves.py`), and one of them can only be moved
-- to another organization that is on Pro.
--
-- Kept on the show rather than worked out from the plan log when it is needed: a show can
-- change organizations, and it decides what is deleted.
--
-- The shows there are get it from their organization's plan on the day each was made: the
-- plan it had chosen by then, a Pro+ year, or Pro given to it.
--
-- A defaulted column: backward-compatible. Idempotent, and running it again changes no
-- show it has marked. Migrate production first, then push.

BEGIN;

ALTER TABLE shows ADD COLUMN IF NOT EXISTS made_on_pro BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE shows s
SET made_on_pro = TRUE
WHERE NOT s.made_on_pro
  AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '260_shows_made_on_pro.sql')
  AND (
    (
        SELECT c.plan
        FROM show_company_plan_changes c
        WHERE c.company_id = s.company_id AND c.changed_at <= s.created_at
        ORDER BY c.changed_at DESC
        LIMIT 1
    ) IN ('pro', 'pro_plus')
    OR EXISTS (
        SELECT 1
        FROM show_company_subscriptions y
        WHERE y.company_id = s.company_id
          AND (s.created_at AT TIME ZONE 'UTC')::date BETWEEN y.starts_on AND y.ends_on
    )
    OR EXISTS (
        SELECT 1
        FROM show_company_grants g
        WHERE g.company_id = s.company_id
          AND g.plan = 'pro'
          AND g.starts_on <= (s.created_at AT TIME ZONE 'UTC')::date
          AND (g.ends_on IS NULL OR g.ends_on >= (s.created_at AT TIME ZONE 'UTC')::date)
    )
  );

COMMENT ON COLUMN shows.made_on_pro IS
    'The show was made while its organization was on GaitDesk Pro or Pro+. Moving the organization to Basic deletes it if it is still a draft. See plan_moves.py. Migration 260.';

INSERT INTO _migrations (name) VALUES ('260_shows_made_on_pro.sql')
ON CONFLICT DO NOTHING;

COMMIT;
