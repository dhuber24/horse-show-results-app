-- 222: online payments on or off, for an organization and for one show.
--
-- Until now an organization whose Stripe account was connected took exhibitors'
-- payments online at every show it ran, with no way to stop short of Stripe
-- itself. Two settings (the owner's call, 2026-12-14):
--
--   show_companies.accepts_online_payments  the organization's switch, under
--                                           "Your Stripe account is connected"
--                                           on My Organizations, Payment
--                                           Settings. Read live at every show.
--   shows.online_payments                   one show's own answer, on its Fees
--                                           setup step. NULL follows the
--                                           organization; true or false is the
--                                           show's, whatever the organization's
--                                           switch says.
--
-- The switch starts on, so an organization already taking payments goes on
-- taking them, and every show follows it. Off offers no payment through
-- Stripe, card or bank; it never stops one already made being recorded.
--
-- A defaulted column and a nullable one: idempotent and backward-compatible,
-- production first.

ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS accepts_online_payments BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE shows ADD COLUMN IF NOT EXISTS online_payments BOOLEAN;

COMMENT ON COLUMN show_companies.accepts_online_payments IS
  'Whether exhibitors may pay the organization online through its Stripe account, at every show that does not say otherwise (shows.online_payments). Migration 222.';
COMMENT ON COLUMN shows.online_payments IS
  'This show''s own answer to taking payments online; NULL follows show_companies.accepts_online_payments. Migration 222.';

INSERT INTO _migrations (name) VALUES ('222_online_payments_switch.sql')
ON CONFLICT DO NOTHING;
