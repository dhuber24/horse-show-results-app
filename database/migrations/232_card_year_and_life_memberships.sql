-- 232: When a card runs out, and life memberships (2026-12-18, the owner's
-- request: step 0 of Rider Card Rules, docs/design/show-rules.md).
--
-- A membership keeps one date (`expires_at`), and each association's cards
-- were checked against it (2026-12-18). Most fit: an AQHA Amateur card is a
-- converted membership with the membership's own date (GEN116.1), and PtHA,
-- ApHC and NRHA memberships and their cards all end December 31. Three things
-- do not, and this is what they need. **Display only**: nothing refuses or
-- flags on any of it.
--
-- * association_cards.runs: 'membership' (until the membership's own date) or
--   'calendar_year' (January 1 to December 31 of the card's year, apart from
--   the membership). Calendar-year: APHA's six show cards ("Amateur cards run
--   January 1-December 31 and must be renewed annually ... Show cards are
--   separate from the APHA membership") and AQHA's Level 1 Amateur and Level 1
--   Youth, assigned per show year (SHW245.3).
-- * card_year, on exhibitor_registrations and show_registration_memberships:
--   which year a calendar-year card is for. NULL for any other card, and for a
--   calendar-year card whose year was never given. Migration 230 dropped the
--   year the Competition Cards box kept (`valid_year`), so a 2026 APHA Amateur
--   card read as current in 2027. The old table is still here, and each
--   calendar-year card takes back the year it came in with -- matched as 230
--   matched the card.
-- * is_life, on both: a life membership (AQHA GEN117) has no date, and a breed
--   membership must have one (`_require_expiry_for_breed`), so a life member
--   typed a made-up date. Never both a date and life.
-- * associations.membership_term: 'calendar_year' for PtHA, ApHC and NRHA,
--   whose add form starts the date at December 31; 'from_purchase' for AQHA
--   (12 or 36 months, GEN104.2) and APHA (12 months); NULL for any other body.
--
-- Backward-compatible: nullable or defaulted columns and backfills. Defaults
-- and CHECKs are their own statements, so a column `create_all` made first
-- still gets them.

BEGIN;

ALTER TABLE associations ADD COLUMN IF NOT EXISTS membership_term TEXT;
ALTER TABLE associations DROP CONSTRAINT IF EXISTS ck_associations_membership_term;
ALTER TABLE associations ADD CONSTRAINT ck_associations_membership_term
    CHECK (membership_term IS NULL OR membership_term IN ('calendar_year', 'from_purchase'));

UPDATE associations SET membership_term = 'calendar_year'
WHERE code IN ('PtHA', 'ApHC', 'NRHA') AND membership_term IS NULL;
UPDATE associations SET membership_term = 'from_purchase'
WHERE code IN ('AQHA', 'APHA') AND membership_term IS NULL;

ALTER TABLE association_cards ADD COLUMN IF NOT EXISTS runs TEXT;
UPDATE association_cards SET runs = 'membership' WHERE runs IS NULL;
ALTER TABLE association_cards ALTER COLUMN runs SET DEFAULT 'membership';
ALTER TABLE association_cards ALTER COLUMN runs SET NOT NULL;
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS ck_association_cards_runs;
ALTER TABLE association_cards ADD CONSTRAINT ck_association_cards_runs
    CHECK (runs IN ('membership', 'calendar_year'));

UPDATE association_cards ac SET runs = 'calendar_year'
FROM associations a
WHERE a.id = ac.association_id
  AND (
      (a.code = 'APHA' AND ac.name IN (
          'Amateur', 'Novice Amateur', 'Amateur Walk-Trot',
          'Youth', 'Novice Youth', 'Youth Walk-Trot'))
      OR (a.code = 'AQHA' AND ac.name IN ('Level 1 Amateur', 'Level 1 Youth'))
  );

ALTER TABLE exhibitor_registrations ADD COLUMN IF NOT EXISTS card_year SMALLINT;
ALTER TABLE exhibitor_registrations ADD COLUMN IF NOT EXISTS is_life BOOLEAN;
UPDATE exhibitor_registrations SET is_life = false WHERE is_life IS NULL;
ALTER TABLE exhibitor_registrations ALTER COLUMN is_life SET DEFAULT false;
ALTER TABLE exhibitor_registrations ALTER COLUMN is_life SET NOT NULL;
ALTER TABLE exhibitor_registrations DROP CONSTRAINT IF EXISTS ck_exhibitor_registrations_card_year;
ALTER TABLE exhibitor_registrations ADD CONSTRAINT ck_exhibitor_registrations_card_year
    CHECK (card_year IS NULL OR card_year BETWEEN 1900 AND 2100);
ALTER TABLE exhibitor_registrations DROP CONSTRAINT IF EXISTS ck_exhibitor_registrations_life;
ALTER TABLE exhibitor_registrations ADD CONSTRAINT ck_exhibitor_registrations_life
    CHECK (NOT is_life OR expires_at IS NULL);

ALTER TABLE show_registration_memberships ADD COLUMN IF NOT EXISTS card_year SMALLINT;
ALTER TABLE show_registration_memberships ADD COLUMN IF NOT EXISTS is_life BOOLEAN;
UPDATE show_registration_memberships SET is_life = false WHERE is_life IS NULL;
ALTER TABLE show_registration_memberships ALTER COLUMN is_life SET DEFAULT false;
ALTER TABLE show_registration_memberships ALTER COLUMN is_life SET NOT NULL;
ALTER TABLE show_registration_memberships DROP CONSTRAINT IF EXISTS ck_show_registration_memberships_card_year;
ALTER TABLE show_registration_memberships ADD CONSTRAINT ck_show_registration_memberships_card_year
    CHECK (card_year IS NULL OR card_year BETWEEN 1900 AND 2100);
ALTER TABLE show_registration_memberships DROP CONSTRAINT IF EXISTS ck_show_registration_memberships_life;
ALTER TABLE show_registration_memberships ADD CONSTRAINT ck_show_registration_memberships_life
    CHECK (NOT is_life OR expires_at IS NULL);

-- The year each calendar-year card came in with, from the Competition Cards
-- box it was folded in from (migration 230): the latest year that exhibitor
-- filed a card of that name with that association, matched as 230 matched it
-- (lower case, letters and digits only; APHA's old 11-18 walk-trot code is the
-- Youth Walk-Trot card).
CREATE TEMP TABLE _card_years ON COMMIT DROP AS
SELECT c.exhibitor_id,
       c.association_id,
       regexp_replace(
           regexp_replace(lower(c.division), '[^0-9a-z]+', '', 'g'),
           '^youthwalktrot(1118|510)$', 'youthwalktrot'
       ) AS kind_key,
       max(c.valid_year) AS valid_year
FROM exhibitor_competition_cards c
WHERE btrim(c.division) <> ''
  AND c.valid_year BETWEEN 1900 AND 2100
GROUP BY 1, 2, 3;

UPDATE exhibitor_registrations reg
SET card_year = y.valid_year
FROM association_cards ac, _card_years y
WHERE ac.id = reg.card_id
  AND ac.runs = 'calendar_year'
  AND reg.card_year IS NULL
  AND y.exhibitor_id = reg.exhibitor_id
  AND y.association_id = reg.association_id
  AND y.kind_key = regexp_replace(lower(ac.name), '[^0-9a-z]+', '', 'g');

UPDATE show_registration_memberships m
SET card_year = y.valid_year
FROM show_registration_profiles p, association_cards ac, _card_years y
WHERE m.registration_id = p.id
  AND ac.id = m.card_id
  AND ac.runs = 'calendar_year'
  AND m.card_year IS NULL
  AND y.exhibitor_id = p.exhibitor_id
  AND y.association_id = m.association_id
  AND y.kind_key = regexp_replace(lower(ac.name), '[^0-9a-z]+', '', 'g');

COMMENT ON COLUMN association_cards.runs IS
    'How long the card runs: membership (until the membership''s own date) or calendar_year (Jan 1-Dec 31 of the membership''s card_year). Migration 232.';
COMMENT ON COLUMN exhibitor_registrations.card_year IS
    'The year a calendar-year card is for (association_cards.runs). Display only. Migration 232.';
COMMENT ON COLUMN exhibitor_registrations.is_life IS
    'A life membership: no expiry date, never lapses. Migration 232.';
COMMENT ON COLUMN associations.membership_term IS
    'calendar_year (memberships end Dec 31) or from_purchase; NULL unknown. Prefills the add form. Migration 232.';

INSERT INTO _migrations (name) VALUES ('232_card_year_and_life_memberships.sql')
ON CONFLICT DO NOTHING;

COMMIT;