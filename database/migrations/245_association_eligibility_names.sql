-- 245: each association's own name for what says which classes a rider may
-- show in (the owner, 2026-12-25: "AQHA doesn't call them Rider Cards, they
-- call them Skill Level. Each association has its own naming. AQHA = Skill
-- Level; APHA = Rider Card"). GaitDesk's admin keeps the name, with the list
-- under it, on the Exhibitor Eligibility tab of the Breed Associations and
-- Clubs pages.
--
-- Until now every screen said "rider card" whatever the association, and the
-- admin pages "tier". `associations.eligibility_name` is what they say instead:
-- on a membership, at the desk, in the Data Export and on Show Rules. It names
-- what a rider picks on the membership (association_cards, kind 'card') and,
-- where the association's classes ask levels, those answers too (migration 240,
-- AQHA alone so far).
--
-- NULL where nobody has named it, which reads "Rider Card" as it did before
-- (`membership_cards.eligibility_name`). Only the two names the owner gave are
-- filled in; the rest are the admin's to give.
--
-- Backward-compatible and idempotent: one nullable column, and a name is set
-- only where there is none. Migrate production first, then push.

BEGIN;

ALTER TABLE associations ADD COLUMN IF NOT EXISTS eligibility_name TEXT;

ALTER TABLE associations DROP CONSTRAINT IF EXISTS ck_associations_eligibility_name;
ALTER TABLE associations ADD CONSTRAINT ck_associations_eligibility_name
    CHECK (eligibility_name IS NULL OR length(btrim(eligibility_name)) BETWEEN 1 AND 40);

COMMENT ON COLUMN associations.eligibility_name IS
    'What the association calls what says which classes a rider may show in: Skill Level (AQHA), Rider Card (APHA). NULL reads Rider Card. Migration 245.';

UPDATE associations SET eligibility_name = 'Skill Level' WHERE code = 'AQHA' AND eligibility_name IS NULL;
UPDATE associations SET eligibility_name = 'Rider Card' WHERE code = 'APHA' AND eligibility_name IS NULL;

INSERT INTO _migrations (name) VALUES ('245_association_eligibility_names.sql')
ON CONFLICT DO NOTHING;

COMMIT;
