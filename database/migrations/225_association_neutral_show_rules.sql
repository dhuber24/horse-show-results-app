-- 225: GaitDesk is association-neutral; an organization's Show Rules.
--
-- Decided 2026-12-14: the app enforces no breed association's rule book. Every
-- rule it enforces is one the show organizer turned on; everything else is
-- managed outside GaitDesk. So:
--
--   * Association data keeps its place under generic names -- a show's number
--     with the body it runs under, its region, a horse's registration type --
--     because the office already knows which body that is.
--   * What the APHA rules used to decide becomes the organizer's option, off
--     unless set: how many places a class must post, whether ties must be
--     broken, and per division whether an entry needs the horse's relationship
--     to its owner, a signed statement (the organizer's own words) or a
--     competition card of a named kind.
--   * An organization keeps its own division and event lists and its own
--     Horses & Riders rules (migrations 210, 213-214) on its Show Rules page.
--     They are copied onto each new show, never read live, like the show
--     defaults of migration 217.
--
-- Additive and idempotent: production first. The APHA/AQHA-named columns this
-- replaces stay until 226 drops them, so the code running before this release
-- keeps working while it deploys. Every copy below only fills what is empty,
-- and 226 runs the same copies again before it drops anything.

BEGIN;

-- ── The show ─────────────────────────────────────────────────────────────────

ALTER TABLE shows ADD COLUMN IF NOT EXISTS show_number TEXT;
ALTER TABLE shows ADD COLUMN IF NOT EXISTS region TEXT;
ALTER TABLE shows ADD COLUMN IF NOT EXISTS places_required SMALLINT;
ALTER TABLE shows ADD COLUMN IF NOT EXISTS ties_must_be_broken BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE shows DROP CONSTRAINT IF EXISTS ck_shows_places_required;
ALTER TABLE shows ADD CONSTRAINT ck_shows_places_required
    CHECK (places_required IS NULL OR places_required BETWEEN 1 AND 20);

-- The number the show's own type used; a show has one type.
UPDATE shows s SET show_number = CASE t.code
        WHEN 'APHA' THEN NULLIF(btrim(s.apha_show_number), '')
        WHEN 'AQHA' THEN NULLIF(btrim(s.aqha_show_number), '')
    END
FROM show_types t
WHERE t.id = s.show_type_id AND s.show_number IS NULL AND t.code IN ('APHA', 'AQHA');

UPDATE shows SET region = apha_zone::text
WHERE region IS NULL AND apha_zone IS NOT NULL;

-- A show that ran under the APHA rules keeps behaving as it did: seven places
-- (SC-110.I) and every tie broken. Only shows that have not answered yet.
UPDATE shows s SET places_required = 7, ties_must_be_broken = true
FROM show_types t
WHERE t.id = s.show_type_id AND t.code = 'APHA'
  AND s.places_required IS NULL AND NOT s.ties_must_be_broken;

COMMENT ON COLUMN shows.show_number IS
    'The number the association the show runs under gave it, for its results (migration 225).';
COMMENT ON COLUMN shows.region IS
    'The association''s region or zone the show is in, as the association writes it (migration 225).';
COMMENT ON COLUMN shows.places_required IS
    'Show Rules: each judge places this deep before a class is posted, or the class''s entries if fewer. NULL: no rule (migration 225).';
COMMENT ON COLUMN shows.ties_must_be_broken IS
    'Show Rules: a tie must be broken before a class is posted (migration 225).';

-- ── The show's divisions ─────────────────────────────────────────────────────

ALTER TABLE divisions ADD COLUMN IF NOT EXISTS requires_relationship_to_owner BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS attestation_text TEXT;
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS required_card TEXT;

COMMENT ON COLUMN divisions.requires_relationship_to_owner IS
    'Show Rules: an entry in this division says how the rider is entitled to show the horse (migration 225).';
COMMENT ON COLUMN divisions.attestation_text IS
    'Show Rules: the statement an entry in this division signs, in the organizer''s words. NULL: none (migration 225).';
COMMENT ON COLUMN divisions.required_card IS
    'Show Rules: the kind of competition card an entry in this division holds, e.g. Amateur. NULL: none (migration 225).';

-- A division's ages are a requirement wherever one is typed (2026-12-15): a
-- rider outside them is refused online, and the desk is asked before entering
-- one. How a rider's age is counted is the organizer's choice per division: on
-- a date they choose -- a day of the show's year or of the year before it,
-- which then sets a rider's age for the whole of the show's year -- by the age
-- turned during the show's year, or on the show's first day. The date is a
-- month and day, not a year, so an organization's choice carries to each of
-- its shows in their own year.
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS age_as_of TEXT NOT NULL DEFAULT 'date';
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS age_date_month SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS age_date_day SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS age_date_year_before BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE divisions DROP CONSTRAINT IF EXISTS ck_divisions_age_as_of;
ALTER TABLE divisions ADD CONSTRAINT ck_divisions_age_as_of
    CHECK (age_as_of IN ('date', 'calendar_year', 'show_day'));
ALTER TABLE divisions DROP CONSTRAINT IF EXISTS ck_divisions_age_date;
ALTER TABLE divisions ADD CONSTRAINT ck_divisions_age_date
    CHECK (age_date_month BETWEEN 1 AND 12 AND age_date_day BETWEEN 1 AND
        CASE WHEN age_date_month = 2 THEN 29 WHEN age_date_month IN (4, 6, 9, 11) THEN 30 ELSE 31 END);
COMMENT ON COLUMN divisions.age_as_of IS
    'Show Rules: how a rider''s age is counted against age_min/age_max -- date (on age_date_month/age_date_day of the show''s year, or of the year before with age_date_year_before), calendar_year (the age turned during the show''s year), or show_day (the show''s first day) (migration 225).';
COMMENT ON COLUMN divisions.age_date_year_before IS
    'Show Rules: the age date is in the year before the show, and sets a rider''s age for the whole of the show''s year (migration 225).';

-- The statement an entry signs is the division's own now: one kind, whatever
-- the words. `novice_eligibility` stays allowed for the rows already signed.
ALTER TABLE entry_attestations DROP CONSTRAINT IF EXISTS ck_entry_attestations_kind;
ALTER TABLE entry_attestations ADD CONSTRAINT ck_entry_attestations_kind
    CHECK (kind IN ('novice_eligibility', 'division_statement'));

-- ── Association data under generic names ─────────────────────────────────────

-- A competition card's kind is the organizer's word now, not APHA's list. The
-- year floor was APHA's founding; any year a card could name will do.
ALTER TABLE exhibitor_competition_cards DROP CONSTRAINT IF EXISTS ck_exhibitor_competition_cards_division;
ALTER TABLE exhibitor_competition_cards DROP CONSTRAINT IF EXISTS exhibitor_competition_cards_division_check;
ALTER TABLE exhibitor_competition_cards DROP CONSTRAINT IF EXISTS ck_exhibitor_competition_cards_valid_year;
ALTER TABLE exhibitor_competition_cards ADD CONSTRAINT ck_exhibitor_competition_cards_valid_year
    CHECK (valid_year BETWEEN 1900 AND 2100);

-- A horse's registration type with a body -- Solid Paint-Bred, Appendix -- on
-- its registration with that body, in place of `horses.is_solid_paint_bred`.
ALTER TABLE horse_registrations ADD COLUMN IF NOT EXISTS registration_type TEXT;

UPDATE horse_registrations r SET registration_type = 'Solid Paint-Bred'
FROM horses h, associations a
WHERE h.id = r.horse_id AND a.id = r.association_id AND a.code = 'APHA'
  AND h.is_solid_paint_bred AND r.registration_type IS NULL;

COMMENT ON COLUMN horse_registrations.registration_type IS
    'The horse''s registration type with this body, e.g. Solid Paint-Bred or Appendix (migration 225).';

-- The pre-080 APHA membership columns, into the registry every other
-- membership lives in, where the person has no APHA row yet.
INSERT INTO exhibitor_registrations (exhibitor_id, association_id, member_number, expires_at)
SELECT e.id, a.id, btrim(e.apha_member_number), e.apha_member_expiry
FROM exhibitors e
JOIN associations a ON a.code = 'APHA'
WHERE NULLIF(btrim(e.apha_member_number), '') IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM exhibitor_registrations r
      WHERE r.exhibitor_id = e.id AND r.association_id = a.id
  );

-- When somebody completed an association's course for show staff, on their
-- certification with that body, in place of
-- `users.aqha_management_workshop_completed_at`.
ALTER TABLE show_secretary_certifications ADD COLUMN IF NOT EXISTS completed_on DATE;

INSERT INTO show_secretary_certifications (user_id, association_id, completed_on)
SELECT u.id, a.id, u.aqha_management_workshop_completed_at
FROM users u
JOIN associations a ON a.code = 'AQHA'
WHERE u.aqha_management_workshop_completed_at IS NOT NULL
ON CONFLICT (user_id, association_id) DO UPDATE
    SET completed_on = COALESCE(show_secretary_certifications.completed_on, EXCLUDED.completed_on);

COMMENT ON COLUMN show_secretary_certifications.completed_on IS
    'When the person completed this association''s course for show staff, where it has one (migration 225).';

-- ── An organization's Show Rules ─────────────────────────────────────────────
-- Constraints are separate statements, named as in models.py, because the
-- backend's create_all can make these tables first (see migrations 087-089).

ALTER TABLE show_company_show_defaults ADD COLUMN IF NOT EXISTS places_required SMALLINT;
ALTER TABLE show_company_show_defaults ADD COLUMN IF NOT EXISTS ties_must_be_broken BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_show_company_show_defaults_places_required;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_show_company_show_defaults_places_required
    CHECK (places_required IS NULL OR places_required BETWEEN 1 AND 20);

CREATE TABLE IF NOT EXISTS company_divisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    age_min SMALLINT,
    age_max SMALLINT,
    requires_relationship_to_owner BOOLEAN NOT NULL DEFAULT false,
    attestation_text TEXT,
    required_card TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_divisions_name ON company_divisions (company_id, lower(name));
ALTER TABLE company_divisions DROP CONSTRAINT IF EXISTS ck_company_divisions_age_min;
ALTER TABLE company_divisions ADD CONSTRAINT ck_company_divisions_age_min
    CHECK (age_min IS NULL OR age_min BETWEEN 1 AND 120);
ALTER TABLE company_divisions DROP CONSTRAINT IF EXISTS ck_company_divisions_age_max;
ALTER TABLE company_divisions ADD CONSTRAINT ck_company_divisions_age_max
    CHECK (age_max IS NULL OR age_max BETWEEN 1 AND 120);
ALTER TABLE company_divisions DROP CONSTRAINT IF EXISTS ck_company_divisions_age_order;
ALTER TABLE company_divisions ADD CONSTRAINT ck_company_divisions_age_order
    CHECK (age_min IS NULL OR age_max IS NULL OR age_min <= age_max);
ALTER TABLE company_divisions ADD COLUMN IF NOT EXISTS age_as_of TEXT NOT NULL DEFAULT 'date';
ALTER TABLE company_divisions ADD COLUMN IF NOT EXISTS age_date_month SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE company_divisions ADD COLUMN IF NOT EXISTS age_date_day SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE company_divisions ADD COLUMN IF NOT EXISTS age_date_year_before BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE company_divisions DROP CONSTRAINT IF EXISTS ck_company_divisions_age_as_of;
ALTER TABLE company_divisions ADD CONSTRAINT ck_company_divisions_age_as_of
    CHECK (age_as_of IN ('date', 'calendar_year', 'show_day'));
ALTER TABLE company_divisions DROP CONSTRAINT IF EXISTS ck_company_divisions_age_date;
ALTER TABLE company_divisions ADD CONSTRAINT ck_company_divisions_age_date
    CHECK (age_date_month BETWEEN 1 AND 12 AND age_date_day BETWEEN 1 AND
        CASE WHEN age_date_month = 2 THEN 29 WHEN age_date_month IN (4, 6, 9, 11) THEN 30 ELSE 31 END);

CREATE TABLE IF NOT EXISTS company_disciplines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    default_score_type TEXT NOT NULL DEFAULT 'placement',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_disciplines_name ON company_disciplines (company_id, lower(name));

CREATE TABLE IF NOT EXISTS company_horse_rider_rules (
    company_id UUID PRIMARY KEY REFERENCES show_companies(id) ON DELETE CASCADE,
    horses_per_rider TEXT NOT NULL DEFAULT 'none',
    riders_per_horse TEXT NOT NULL DEFAULT 'none',
    horses_per_rider_each BOOLEAN NOT NULL DEFAULT false,
    horses_per_rider_count SMALLINT,
    riders_per_horse_each BOOLEAN NOT NULL DEFAULT false,
    riders_per_horse_count SMALLINT,
    horse_more_than_once BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_horses_per_rider;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_horses_per_rider
    CHECK (horses_per_rider IN ('none', 'division', 'discipline', 'division_discipline'));
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_riders_per_horse;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_riders_per_horse
    CHECK (riders_per_horse IN ('none', 'division', 'discipline', 'division_discipline'));
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_horses_per_rider_count;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_horses_per_rider_count
    CHECK (horses_per_rider_count IS NULL OR horses_per_rider_count BETWEEN 1 AND 99);
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_riders_per_horse_count;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_riders_per_horse_count
    CHECK (riders_per_horse_count IS NULL OR riders_per_horse_count BETWEEN 1 AND 99);

CREATE TABLE IF NOT EXISTS company_horse_rider_limits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    rule TEXT NOT NULL,
    company_division_id UUID REFERENCES company_divisions(id) ON DELETE CASCADE,
    company_discipline_id UUID REFERENCES company_disciplines(id) ON DELETE CASCADE,
    max_count SMALLINT NOT NULL
);

ALTER TABLE company_horse_rider_limits DROP CONSTRAINT IF EXISTS ck_company_horse_rider_limits_rule;
ALTER TABLE company_horse_rider_limits ADD CONSTRAINT ck_company_horse_rider_limits_rule
    CHECK (rule IN ('horses_per_rider', 'riders_per_horse'));
ALTER TABLE company_horse_rider_limits DROP CONSTRAINT IF EXISTS ck_company_horse_rider_limits_max_count;
ALTER TABLE company_horse_rider_limits ADD CONSTRAINT ck_company_horse_rider_limits_max_count
    CHECK (max_count BETWEEN 1 AND 99);
ALTER TABLE company_horse_rider_limits DROP CONSTRAINT IF EXISTS ck_company_horse_rider_limits_scope;
ALTER TABLE company_horse_rider_limits ADD CONSTRAINT ck_company_horse_rider_limits_scope
    CHECK (company_division_id IS NOT NULL OR company_discipline_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_company_horse_rider_limits ON company_horse_rider_limits (
    company_id,
    rule,
    COALESCE(company_division_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(company_discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

COMMENT ON TABLE company_divisions IS
    'An organization''s own division list and each division''s entry requirements, copied onto its new shows (migration 225).';
COMMENT ON TABLE company_disciplines IS
    'An organization''s own event list, copied onto its new shows (migration 225).';
COMMENT ON TABLE company_horse_rider_rules IS
    'An organization''s default Horses & Riders answers, copied onto its new shows (migration 225; the show''s own are migration 210).';
COMMENT ON TABLE company_horse_rider_limits IS
    'The numbers for an organization''s default Horses & Riders rules, per its own division, event, or both (migration 225).';

INSERT INTO _migrations (name) VALUES ('225_association_neutral_show_rules.sql')
ON CONFLICT DO NOTHING;

COMMIT;
