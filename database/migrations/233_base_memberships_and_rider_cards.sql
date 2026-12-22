-- 233: The base membership and the rider card on it, each with its own expiry
-- date, and which associations number their members (2026-12-21, the owner's
-- request).
--
-- An association sells a base membership, and all but WSCA and MNSPHC also sell,
-- apart from it, a card for a division: APHA's Amateur, PtHA's Youth Walk-Trot.
-- The two run out on different days. Until this a membership held one date, and
-- a card with at most a year. A rider holds one card with an association at a
-- time (the owner's call), so the card stays on the membership (230) and a new
-- one takes the old one's place.
--
-- Each association's rules, read 2026-12-21:
--
--   AQHA  Base: 12 or 36 months from purchase, or life (FEE110, GEN117).
--         Amateur: "the expiration date ... will coincide with the membership
--         being converted" (GEN116.1); a life member buys it for 12 or 36
--         months, so there it has its own. Level 1: assigned for a show year
--         (SHW245.3).
--   APHA  Base: 12, 36 or 60 months from the month of purchase, or life. "All
--         Amateur and Youth program cards follow the point year and expire on
--         December 31 of the year issued. This is different than the APHA
--         membership, which is valid for 12 months." The youth membership
--         (AjPHA) is a base membership: Youth classes need no card.
--   PtHA  Base: 1, 3 or 5 years to December 31, or life. Rider cards are sold
--         by the year.
--   ApHC  Base: the calendar year, 3 years, or life. Non-Pro "must be applied
--         for annually" (rule 900.E); novice is judged each January 1 (806, 906).
--         Its Novice Non-Pro and Novice Youth, listed since 230, are not cards
--         but declarations (the owner, 2026-12-22), so they are removed: a
--         membership holding Novice Non-Pro holds the Non-Pro card that novice
--         needs, with the same date, and one holding Novice Youth is a Youth
--         membership with no card.
--   NRHA  Base: 12 or 36 months from the day it starts, or life -- not the
--         calendar year. Non Pro is declared once and stands while the
--         membership does. Professional goes with the membership too, or is a
--         one-year upgrade on a General or Lifetime one.
--   NSBA  Base: "All memberships expire December 31", or life. Non Pro is a
--         card of its own; how long it runs is not said. Novice Non Pro is not a
--         card but a declaration the exhibitor makes apart from it (the owner,
--         2026-12-22), so it is not listed.
--   FQHR  "All memberships including novice/amateur cards are valid for one
--         year from date issued" -- each from its own day -- or life.
--   MNSPHC  1 or 3 years to December 31. No card, and no member number: its
--         application asks for none and gives none.
--   WSCA  Held through a member saddle club. No card, and no member number: it
--         lists its riders by name, zip and birth year.
--
-- Three of these correct migration 232: NRHA's memberships are not calendar
-- years, APHA's Youth is a membership and not a yearly card, and PtHA's and
-- ApHC's cards end December 31 however long the membership runs.
--
-- * association_cards.kind: 'membership' (a type of base membership) or 'card'
--   (a rider card). `ends`: when a rider card runs out -- see the comment on
--   the column. It replaces `runs`, which nothing reads after this release.
-- * A type has no rider status (the owner, 2026-12-22: the Individual
--   membership needs no Open, Amateur/Non-Pro, Youth or none, and GaitDesk
--   validates nothing with a Youth one). The types lose the Open or Youth 230
--   filed them under, and ck_association_cards_type_status keeps it so.
-- * On exhibitor_registrations and show_registration_memberships:
--   membership_type_id, which type the base membership is, and card_expires_at,
--   the rider card's own date, which replaces card_year. The card stays where
--   it was (card_id, or card_name typed), and is no longer ever a type.
-- * associations.issues_member_numbers: FALSE for WSCA and MNSPHC, where a
--   membership's number is optional, as a saddle club's is (193).
--
-- Backward-compatible: nullable columns, defaulted ones, backfills, and CHECKs
-- on association_cards, which only migrations and the new admin pages write. The
-- release still running reads a membership whose card was a type (Individual,
-- General) as having no card until the new one is up: shown, never enforced.
-- card_year and runs stay for it; a later migration drops them.

BEGIN;

-- ── Each association's list ──────────────────────────────────────────────────

ALTER TABLE association_cards ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'card';
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS ck_association_cards_kind;
ALTER TABLE association_cards ADD CONSTRAINT ck_association_cards_kind
    CHECK (kind IN ('membership', 'card'));

ALTER TABLE association_cards ADD COLUMN IF NOT EXISTS ends TEXT;
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS ck_association_cards_ends;
ALTER TABLE association_cards ADD CONSTRAINT ck_association_cards_ends
    CHECK (ends IS NULL OR (kind = 'card' AND ends IN (
        'december_31', 'with_membership', 'with_dated_membership', 'own_date')));

CREATE TEMP TABLE _lists (
    code TEXT, name TEXT, kind TEXT, ends TEXT, rider_status TEXT, sort_order INTEGER
) ON COMMIT DROP;
INSERT INTO _lists (code, name, kind, ends, rider_status, sort_order) VALUES
    ('AQHA', 'General',           'membership', NULL,                    NULL,      10),
    ('AQHA', 'Youth',             'membership', NULL,                    NULL,      20),
    ('AQHA', 'Amateur',           'card',       'with_dated_membership', 'amateur', 30),
    ('AQHA', 'Level 1 Amateur',   'card',       'december_31',           'amateur', 40),
    ('AQHA', 'Level 1 Youth',     'card',       'december_31',           'youth',   50),
    ('APHA', 'Individual',        'membership', NULL,                    NULL,      10),
    ('APHA', 'Youth',             'membership', NULL,                    NULL,      20),
    ('APHA', 'Amateur',           'card',       'december_31',           'amateur', 30),
    ('APHA', 'Novice Amateur',    'card',       'december_31',           'amateur', 40),
    ('APHA', 'Amateur Walk-Trot', 'card',       'december_31',           'amateur', 50),
    ('APHA', 'Novice Youth',      'card',       'december_31',           'youth',   60),
    ('APHA', 'Youth Walk-Trot',   'card',       'december_31',           'youth',   70),
    ('PtHA', 'Individual',        'membership', NULL,                    NULL,      10),
    ('PtHA', 'Youth',             'membership', NULL,                    NULL,      20),
    ('PtHA', 'Amateur',           'card',       'december_31',           'amateur', 30),
    ('PtHA', 'Amateur Novice',    'card',       'december_31',           'amateur', 40),
    ('PtHA', 'Amateur Walk-Trot', 'card',       'december_31',           'amateur', 50),
    ('PtHA', 'Youth Novice',      'card',       'december_31',           'youth',   60),
    ('PtHA', 'Youth Walk-Trot',   'card',       'december_31',           'youth',   70),
    ('ApHC', 'Individual',        'membership', NULL,                    NULL,      10),
    ('ApHC', 'Youth',             'membership', NULL,                    NULL,      20),
    ('ApHC', 'Non-Pro',           'card',       'december_31',           'amateur', 30),
    ('NRHA', 'General',           'membership', NULL,                    NULL,      10),
    ('NRHA', 'Youth',             'membership', NULL,                    NULL,      20),
    ('NRHA', 'Associate',         'membership', NULL,                    NULL,      30),
    ('NRHA', 'Professional',      'card',       'with_dated_membership', 'open',    40),
    ('NRHA', 'Non Pro',           'card',       'with_membership',       'amateur', 50),
    ('NRHA', 'Youth Non Pro',     'card',       'with_membership',       'youth',   60),
    ('NSBA', 'Regular',           'membership', NULL,                    NULL,      10),
    ('NSBA', 'Youth',             'membership', NULL,                    NULL,      20),
    ('NSBA', 'Non Pro',           'card',       NULL,                    'amateur', 30),
    ('FQHR', 'Individual',        'membership', NULL,                    NULL,      10),
    ('FQHR', 'Joint',             'membership', NULL,                    NULL,      20),
    ('FQHR', 'Youth',             'membership', NULL,                    NULL,      30),
    ('FQHR', 'Amateur',           'card',       'own_date',              'amateur', 40),
    ('FQHR', 'Novice Amateur',    'card',       'own_date',              'amateur', 50);

INSERT INTO association_cards (association_id, name, kind, ends, rider_status, sort_order)
SELECT a.id, l.name, l.kind, l.ends, l.rider_status, l.sort_order
FROM _lists l JOIN associations a ON a.code = l.code
ON CONFLICT (association_id, name) DO NOTHING;

UPDATE association_cards ac
SET kind = l.kind, ends = l.ends, sort_order = l.sort_order
FROM _lists l JOIN associations a ON a.code = l.code
WHERE ac.association_id = a.id AND ac.name = l.name;

-- A base membership has no rider status: the types 230 filed under Open or
-- Youth lose it. Only a rider card counts as one.
UPDATE association_cards SET rider_status = NULL
WHERE kind = 'membership' AND rider_status IS NOT NULL;
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS ck_association_cards_type_status;
ALTER TABLE association_cards ADD CONSTRAINT ck_association_cards_type_status
    CHECK (kind = 'card' OR rider_status IS NULL);

-- ApHC's novice levels are declared, not carried on a card (the owner,
-- 2026-12-22), so they come off its list. First the memberships holding one,
-- the profile's and every show's copy: Novice Non-Pro needs the Non-Pro card,
-- which is the card they hold now; Novice Youth needs only the youth
-- membership, so they hold Youth, which becomes their membership's type below.
-- Before the card years below, so a moved card's year still becomes its date.

UPDATE exhibitor_registrations m SET card_id = non_pro.id
FROM association_cards novice
JOIN associations a ON a.id = novice.association_id AND a.code = 'ApHC'
JOIN association_cards non_pro ON non_pro.association_id = a.id AND non_pro.name = 'Non-Pro'
WHERE m.card_id = novice.id AND novice.name = 'Novice Non-Pro';

UPDATE show_registration_memberships m SET card_id = non_pro.id
FROM association_cards novice
JOIN associations a ON a.id = novice.association_id AND a.code = 'ApHC'
JOIN association_cards non_pro ON non_pro.association_id = a.id AND non_pro.name = 'Non-Pro'
WHERE m.card_id = novice.id AND novice.name = 'Novice Non-Pro';

UPDATE exhibitor_registrations m SET card_id = youth.id
FROM association_cards novice
JOIN associations a ON a.id = novice.association_id AND a.code = 'ApHC'
JOIN association_cards youth ON youth.association_id = a.id AND youth.name = 'Youth'
WHERE m.card_id = novice.id AND novice.name = 'Novice Youth';

UPDATE show_registration_memberships m SET card_id = youth.id
FROM association_cards novice
JOIN associations a ON a.id = novice.association_id AND a.code = 'ApHC'
JOIN association_cards youth ON youth.association_id = a.id AND youth.name = 'Youth'
WHERE m.card_id = novice.id AND novice.name = 'Novice Youth';

DELETE FROM association_cards ac USING associations a
WHERE a.id = ac.association_id AND a.code = 'ApHC'
  AND ac.name IN ('Novice Non-Pro', 'Novice Youth');

UPDATE associations SET membership_term = 'from_purchase' WHERE code IN ('NRHA', 'FQHR');
UPDATE associations SET membership_term = 'calendar_year' WHERE code IN ('NSBA', 'MNSPHC');

-- ── A membership's type, its rider card's own date, and who numbers members ──

ALTER TABLE associations ADD COLUMN IF NOT EXISTS issues_member_numbers BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE associations SET issues_member_numbers = FALSE WHERE code IN ('WSCA', 'MNSPHC');

ALTER TABLE exhibitor_registrations ADD COLUMN IF NOT EXISTS membership_type_id UUID
    REFERENCES association_cards(id) ON DELETE SET NULL;
ALTER TABLE exhibitor_registrations ADD COLUMN IF NOT EXISTS card_expires_at DATE;
ALTER TABLE show_registration_memberships ADD COLUMN IF NOT EXISTS membership_type_id UUID
    REFERENCES association_cards(id) ON DELETE SET NULL;
ALTER TABLE show_registration_memberships ADD COLUMN IF NOT EXISTS card_expires_at DATE;

-- ── What memberships hold now ────────────────────────────────────────────────
--
-- The profile's rows, then every show's copy of them, the same way.
--
-- A name typed where there was no list (NSBA, FQHR) becomes the row it names on
-- the new one -- case, spaces and punctuation aside -- and any other stays as
-- it was typed.

UPDATE exhibitor_registrations m SET card_id = ac.id, card_name = NULL
FROM association_cards ac
WHERE m.card_id IS NULL AND ac.association_id = m.association_id
  AND regexp_replace(lower(ac.name), '[^0-9a-z]+', '', 'g')
    = regexp_replace(lower(m.card_name), '[^0-9a-z]+', '', 'g');

UPDATE show_registration_memberships m SET card_id = ac.id, card_name = NULL
FROM association_cards ac
WHERE m.card_id IS NULL AND ac.association_id = m.association_id
  AND regexp_replace(lower(ac.name), '[^0-9a-z]+', '', 'g')
    = regexp_replace(lower(m.card_name), '[^0-9a-z]+', '', 'g');

-- A card that was a type of base membership (Individual, General, Youth) is
-- the membership's type.

UPDATE exhibitor_registrations m
SET membership_type_id = COALESCE(m.membership_type_id, ac.id), card_id = NULL
FROM association_cards ac
WHERE ac.id = m.card_id AND ac.kind = 'membership';

UPDATE show_registration_memberships m
SET membership_type_id = COALESCE(m.membership_type_id, ac.id), card_id = NULL
FROM association_cards ac
WHERE ac.id = m.card_id AND ac.kind = 'membership';

-- A card's year is December 31 of it. One with no year keeps no date: not
-- known is not the membership's date. First run only: run again after the
-- release, this would put back a date somebody has taken off.

UPDATE exhibitor_registrations m SET card_expires_at = make_date(m.card_year, 12, 31)
FROM association_cards ac
WHERE ac.id = m.card_id AND ac.ends = 'december_31'
  AND m.card_year IS NOT NULL AND m.card_expires_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '233_base_memberships_and_rider_cards.sql');

UPDATE show_registration_memberships m SET card_expires_at = make_date(m.card_year, 12, 31)
FROM association_cards ac
WHERE ac.id = m.card_id AND ac.ends = 'december_31'
  AND m.card_year IS NOT NULL AND m.card_expires_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '233_base_memberships_and_rider_cards.sql');

COMMENT ON COLUMN associations.issues_member_numbers IS
    'FALSE where members get no number (WSCA, MNSPHC), so a membership may be saved without one. A saddle club never numbers its members, whatever this says. Migration 233.';
COMMENT ON COLUMN association_cards.kind IS
    'membership: a type of base membership (Individual, General, Youth). card: a rider card held on top of one. Migration 233.';
COMMENT ON COLUMN association_cards.ends IS
    'When a rider card runs out. december_31: of the year it is for. with_membership: when the membership does, so never on a life one. with_dated_membership: when the membership does, but on a date of its own on a life one. own_date: the date on the card. NULL: the association does not say. Migration 233.';
COMMENT ON COLUMN exhibitor_registrations.card_expires_at IS
    'The rider card''s own date. NULL: with the membership where association_cards.ends says so, else not given. Migration 233.';
COMMENT ON COLUMN show_registration_memberships.card_expires_at IS
    'As exhibitor_registrations.card_expires_at. Migration 233.';

INSERT INTO _migrations (name) VALUES ('233_base_memberships_and_rider_cards.sql')
ON CONFLICT DO NOTHING;

COMMIT;
