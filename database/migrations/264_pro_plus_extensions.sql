-- 264: a GaitDesk admin extends an organization's Pro+ year by a number of days.
--
-- The owner, 2026-12-31: "allow the GaitDesk admin to extend their plan by any number of
-- days, but unless the GaitDesk admin extends, it will refuse sign ups". A show frozen by
-- an unpaid Pro+ renewal takes no sign-up from here, and an extension is how GaitDesk
-- opens it again without the renewal (`show_companies.extend_pro_plus`).
--
-- `ends_on` moves, so everything that reads the year follows it. `extended_from` keeps the
-- last day the year had of its own, which is what taking the extension back returns it to.
--
-- A nullable column: backward-compatible. Migrate production first, then push.

BEGIN;

ALTER TABLE show_company_subscriptions ADD COLUMN IF NOT EXISTS extended_from DATE;

ALTER TABLE show_company_subscriptions DROP CONSTRAINT IF EXISTS ck_show_company_subscriptions_extended;
ALTER TABLE show_company_subscriptions
    ADD CONSTRAINT ck_show_company_subscriptions_extended
    CHECK (extended_from IS NULL OR (extended_from >= starts_on AND ends_on > extended_from));

COMMENT ON COLUMN show_company_subscriptions.extended_from IS 'The last day the year had before a GaitDesk admin extended it (migration 264); ends_on is the day it runs through now. NULL: never extended.';

INSERT INTO _migrations (name) VALUES ('264_pro_plus_extensions.sql')
ON CONFLICT DO NOTHING;

COMMIT;
