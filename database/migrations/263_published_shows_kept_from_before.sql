-- 263: the published shows of organizations whose time on GaitDesk Pro had already ended.
--
-- From here a published show made on Pro is locked, as a draft is, once its organization's
-- Pro ends on its own before the show's first day (the owner, 2026-12-30: "lock them"; see
-- `plan_moves.py`). The ones whose Pro had ended before the rule would be locked the day it
-- arrives, with exhibitors entered and nobody told, so they are no longer marked, as 262
-- did for their drafts. An organization whose Pro+ renewal is unpaid is frozen, and not
-- off Pro: its shows keep the mark.
--
-- Data only, and once: run again, it changes nothing. Migrate production first, then push.

BEGIN;

UPDATE shows s
SET made_on_pro = FALSE
FROM show_companies c
WHERE c.id = s.company_id
  AND s.made_on_pro
  AND s.status IN ('PUBLISHED', 'ACTIVE')
  AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '263_published_shows_kept_from_before.sql')
  AND c.plan <> 'pro'
  AND NOT c.renews_pro_plus
  AND NOT EXISTS (
    SELECT 1
    FROM show_company_subscriptions y
    WHERE y.company_id = c.id
      AND (now() AT TIME ZONE 'UTC')::date BETWEEN y.starts_on AND y.ends_on
  )
  AND NOT EXISTS (
    SELECT 1
    FROM show_company_grants g
    WHERE g.company_id = c.id
      AND g.plan = 'pro'
      AND g.starts_on <= (now() AT TIME ZONE 'UTC')::date
      AND (g.ends_on IS NULL OR g.ends_on >= (now() AT TIME ZONE 'UTC')::date)
  );

INSERT INTO _migrations (name) VALUES ('263_published_shows_kept_from_before.sql')
ON CONFLICT DO NOTHING;

COMMIT;
