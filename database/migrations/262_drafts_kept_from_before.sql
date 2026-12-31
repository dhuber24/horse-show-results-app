-- 262: the drafts an organization had already kept from its time on GaitDesk Pro.
--
-- From here a draft made on Pro is locked once its organization's Pro ends on its own (the
-- owner, 2026-12-30: "They have to either renew at Pro (or Pro+) or lose the show"; see
-- `plan_moves.py`). 260 marked every show made on Pro, those of organizations whose Pro
-- had ended before anybody was told of the rule among them. They would be locked the day
-- it arrives, so they are no longer marked. An organization whose Pro+ renewal is unpaid is
-- frozen, and not off Pro: its shows keep the mark.
--
-- Data only, and once: run again, it changes nothing. Migrate production first, then push.

BEGIN;

UPDATE shows s
SET made_on_pro = FALSE
FROM show_companies c
WHERE c.id = s.company_id
  AND s.made_on_pro
  AND s.status = 'DRAFT'
  AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '262_drafts_kept_from_before.sql')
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

INSERT INTO _migrations (name) VALUES ('262_drafts_kept_from_before.sql')
ON CONFLICT DO NOTHING;

COMMIT;
