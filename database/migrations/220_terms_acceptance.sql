-- 220: who accepted the Terms of Service, when, and which version.
--
-- Until now nobody was asked: the Terms said you accept them by creating an
-- account or using the Service, and the only link was in the site footer. That
-- is the weakest kind of agreement to rely on, and since migration 219 a show
-- company's responsibility for the card fee it charges rests on the Terms
-- alone. So every form where somebody makes their own account -- exhibitor,
-- show manager or secretary, trainer, and an emailed invite -- now has a
-- required "I agree to the Terms of Service and Privacy Policy" box, and the
-- account keeps what was agreed to (the owner's call, 2026-12-04).
--
--   users.terms_accepted_at  when the box was ticked and the account made
--   users.terms_version      the Terms' effective date at that moment
--                            (`TERMS_EFFECTIVE`, e.g. 'December 4, 2026'),
--                            stamped by the web server, never the browser
--
-- NULL on every account made before this, and on one an admin makes for
-- somebody (a judge's login, Manage Users): nobody ticked anything there.
--
-- Nullable columns: idempotent and backward-compatible, production first.

ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT;

INSERT INTO _migrations (name) VALUES ('220_terms_acceptance.sql')
ON CONFLICT DO NOTHING;
