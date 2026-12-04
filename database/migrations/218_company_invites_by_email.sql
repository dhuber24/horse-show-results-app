-- 218: an invite from My Company is an email address and a role.
--
-- The company types an address and presses Invite; GaitDesk emails a link
-- (the user's design, 2026-12-04, after the stalling-group invite of 216).
-- Whoever has an account under that address signs in to accept it, and
-- whoever has none makes one there, typing their own name. So the company no
-- longer types a name, and an invite from My Company carries none.
--
-- Invites from a show's staff page still carry the name the office typed.
--
-- Backward-compatible: the code before this always writes a name, and DROP
-- NOT NULL refuses nothing it wrote. Production first, then the code.

ALTER TABLE user_invites ALTER COLUMN first_name DROP NOT NULL;
ALTER TABLE user_invites ALTER COLUMN last_name DROP NOT NULL;

INSERT INTO _migrations (name) VALUES ('218_company_invites_by_email.sql')
ON CONFLICT DO NOTHING;
