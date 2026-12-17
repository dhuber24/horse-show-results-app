-- 228: Horses & Riders, the follow-up to Show Rules (2026-12-16, the owner's
-- answers): three more rules an organizer may set, each off until set and
-- each refusing an entry as the existing ones do (the desk may enter anyway).
--
-- 1. A limit for the whole show. Horses per rider and riders per horse take
--    a fifth answer, 'show': one number counted across every class ("3
--    horses for the week"). Widens the four mode CHECKs.
-- 2. Classes that conflict, both ways: "not both group A and group B", for
--    the same rider, the same horse, or the same rider on the same horse.
--    A group is a set of divisions and/or events; group B may instead be
--    every class not in group A. class_conflict_rules /
--    class_conflict_members per show, company_class_conflict_rules /
--    company_class_conflict_members for an organization's defaults, keyed to
--    its own lists.
-- 3. How many classes a horse goes in: classes_per_horse_day (by each
--    class's date) and classes_per_horse_show, NULL for no limit.
--
-- Backward-compatible: new tables, nullable columns, and a value added to a
-- CHECK list. Defaults, CHECKs and indexes are separate statements so a
-- table create_all made first still gets them.

BEGIN;

-- 1. The whole show, as an answer.
ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_horses_per_rider;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_horses_per_rider
    CHECK (horses_per_rider IN ('none', 'division', 'discipline', 'division_discipline', 'show'));
ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_riders_per_horse;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_riders_per_horse
    CHECK (riders_per_horse IN ('none', 'division', 'discipline', 'division_discipline', 'show'));
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_horses_per_rider;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_horses_per_rider
    CHECK (horses_per_rider IN ('none', 'division', 'discipline', 'division_discipline', 'show'));
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_riders_per_horse;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_riders_per_horse
    CHECK (riders_per_horse IN ('none', 'division', 'discipline', 'division_discipline', 'show'));

-- 3. Classes per horse.
ALTER TABLE horse_rider_rules ADD COLUMN IF NOT EXISTS classes_per_horse_day SMALLINT;
ALTER TABLE horse_rider_rules ADD COLUMN IF NOT EXISTS classes_per_horse_show SMALLINT;
ALTER TABLE company_horse_rider_rules ADD COLUMN IF NOT EXISTS classes_per_horse_day SMALLINT;
ALTER TABLE company_horse_rider_rules ADD COLUMN IF NOT EXISTS classes_per_horse_show SMALLINT;

ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_classes_per_horse_day;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_classes_per_horse_day
    CHECK (classes_per_horse_day IS NULL OR classes_per_horse_day BETWEEN 1 AND 99);
ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_classes_per_horse_show;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_classes_per_horse_show
    CHECK (classes_per_horse_show IS NULL OR classes_per_horse_show BETWEEN 1 AND 99);
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_classes_per_horse_day;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_classes_per_horse_day
    CHECK (classes_per_horse_day IS NULL OR classes_per_horse_day BETWEEN 1 AND 99);
ALTER TABLE company_horse_rider_rules DROP CONSTRAINT IF EXISTS ck_company_horse_rider_rules_classes_per_horse_show;
ALTER TABLE company_horse_rider_rules ADD CONSTRAINT ck_company_horse_rider_rules_classes_per_horse_show
    CHECK (classes_per_horse_show IS NULL OR classes_per_horse_show BETWEEN 1 AND 99);

-- 2. Classes that conflict: a show's.
CREATE TABLE IF NOT EXISTS class_conflict_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    applies_to TEXT NOT NULL DEFAULT 'rider',
    b_every_other BOOLEAN NOT NULL DEFAULT false,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE class_conflict_rules ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE class_conflict_rules ALTER COLUMN applies_to SET DEFAULT 'rider';
ALTER TABLE class_conflict_rules ALTER COLUMN b_every_other SET DEFAULT false;
ALTER TABLE class_conflict_rules ALTER COLUMN sort_order SET DEFAULT 0;
ALTER TABLE class_conflict_rules ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE class_conflict_rules DROP CONSTRAINT IF EXISTS ck_class_conflict_rules_applies_to;
ALTER TABLE class_conflict_rules ADD CONSTRAINT ck_class_conflict_rules_applies_to
    CHECK (applies_to IN ('rider', 'horse', 'pair'));
CREATE INDEX IF NOT EXISTS ix_class_conflict_rules_show_id ON class_conflict_rules (show_id);

CREATE TABLE IF NOT EXISTS class_conflict_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id UUID NOT NULL REFERENCES class_conflict_rules(id) ON DELETE CASCADE,
    side TEXT NOT NULL,
    division_id UUID REFERENCES divisions(id) ON DELETE CASCADE,
    discipline_id UUID REFERENCES disciplines(id) ON DELETE CASCADE
);
ALTER TABLE class_conflict_members ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE class_conflict_members DROP CONSTRAINT IF EXISTS ck_class_conflict_members_side;
ALTER TABLE class_conflict_members ADD CONSTRAINT ck_class_conflict_members_side
    CHECK (side IN ('a', 'b'));
ALTER TABLE class_conflict_members DROP CONSTRAINT IF EXISTS ck_class_conflict_members_one;
ALTER TABLE class_conflict_members ADD CONSTRAINT ck_class_conflict_members_one
    CHECK ((division_id IS NULL) <> (discipline_id IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_class_conflict_members ON class_conflict_members (
    rule_id,
    side,
    COALESCE(division_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

-- 2. Classes that conflict: an organization's defaults.
CREATE TABLE IF NOT EXISTS company_class_conflict_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    applies_to TEXT NOT NULL DEFAULT 'rider',
    b_every_other BOOLEAN NOT NULL DEFAULT false,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE company_class_conflict_rules ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE company_class_conflict_rules ALTER COLUMN applies_to SET DEFAULT 'rider';
ALTER TABLE company_class_conflict_rules ALTER COLUMN b_every_other SET DEFAULT false;
ALTER TABLE company_class_conflict_rules ALTER COLUMN sort_order SET DEFAULT 0;
ALTER TABLE company_class_conflict_rules ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE company_class_conflict_rules DROP CONSTRAINT IF EXISTS ck_company_class_conflict_rules_applies_to;
ALTER TABLE company_class_conflict_rules ADD CONSTRAINT ck_company_class_conflict_rules_applies_to
    CHECK (applies_to IN ('rider', 'horse', 'pair'));
CREATE INDEX IF NOT EXISTS ix_company_class_conflict_rules_company_id ON company_class_conflict_rules (company_id);

CREATE TABLE IF NOT EXISTS company_class_conflict_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id UUID NOT NULL REFERENCES company_class_conflict_rules(id) ON DELETE CASCADE,
    side TEXT NOT NULL,
    company_division_id UUID REFERENCES company_divisions(id) ON DELETE CASCADE,
    company_discipline_id UUID REFERENCES company_disciplines(id) ON DELETE CASCADE
);
ALTER TABLE company_class_conflict_members ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE company_class_conflict_members DROP CONSTRAINT IF EXISTS ck_company_class_conflict_members_side;
ALTER TABLE company_class_conflict_members ADD CONSTRAINT ck_company_class_conflict_members_side
    CHECK (side IN ('a', 'b'));
ALTER TABLE company_class_conflict_members DROP CONSTRAINT IF EXISTS ck_company_class_conflict_members_one;
ALTER TABLE company_class_conflict_members ADD CONSTRAINT ck_company_class_conflict_members_one
    CHECK ((company_division_id IS NULL) <> (company_discipline_id IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_class_conflict_members ON company_class_conflict_members (
    rule_id,
    side,
    COALESCE(company_division_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(company_discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

COMMENT ON TABLE class_conflict_rules IS
    'A show''s classes that conflict: not both group A and group B, for a rider, a horse or a pair (migration 228).';
COMMENT ON TABLE class_conflict_members IS
    'A division or event in one group of a class_conflict_rules row (migration 228).';
COMMENT ON TABLE company_class_conflict_rules IS
    'An organization''s default class conflicts, copied onto its new shows (migration 228).';
COMMENT ON TABLE company_class_conflict_members IS
    'A division or event, on the organization''s own lists, in one group of a company_class_conflict_rules row (migration 228).';

INSERT INTO _migrations (name) VALUES ('228_show_rules_followup.sql')
ON CONFLICT DO NOTHING;

COMMIT;
