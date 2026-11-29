-- 210: the show's Horses & Riders rules, as the office writes them.
--
-- A setup step of that name (after the Class Builder) answers two questions,
-- each the same four ways:
--
--   horses per rider   the most different horses one rider may show
--   riders per horse   the most different riders who may show one horse
--
--   none                 no rule (the default)
--   division             a number for each division, counted across its classes
--   discipline           a number for each event, counted across its divisions
--   division_discipline  a number for each event within a division
--
-- `horse_rider_rules` holds the two answers, one row per show; no row is a show
-- that has not answered, which is no rules. `horse_rider_limits` holds the
-- numbers, one row per rule and division, discipline or both -- kept whichever
-- way the show answers, so switching back brings them back. A division or
-- event with no number has no limit. The rule books differ on all of it (AQHA
-- four or three horses a class, NRHA three, a barrel race none; WSCA a horse in
-- one division of an event), so nothing here names an association.
--
-- A horse is still shown once in each class (`entries_class_horse_uniq`,
-- migration 057): riders per horse counts riders across classes. Team classes
-- are not counted. The rules refuse -- they are the office's own -- online, and
-- at the desk unless the office enters the horse anyway.
--
-- Constraints are separate statements, named as in models.py, because the
-- backend's create_all can make these tables first (see migrations 087-089).
-- Idempotent and backward-compatible: production first.

BEGIN;

CREATE TABLE IF NOT EXISTS horse_rider_rules (
    show_id UUID PRIMARY KEY REFERENCES shows(id) ON DELETE CASCADE,
    horses_per_rider TEXT NOT NULL DEFAULT 'none',
    riders_per_horse TEXT NOT NULL DEFAULT 'none',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_horses_per_rider;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_horses_per_rider
    CHECK (horses_per_rider IN ('none', 'division', 'discipline', 'division_discipline'));
ALTER TABLE horse_rider_rules DROP CONSTRAINT IF EXISTS ck_horse_rider_rules_riders_per_horse;
ALTER TABLE horse_rider_rules ADD CONSTRAINT ck_horse_rider_rules_riders_per_horse
    CHECK (riders_per_horse IN ('none', 'division', 'discipline', 'division_discipline'));

CREATE TABLE IF NOT EXISTS horse_rider_limits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    rule TEXT NOT NULL,
    division_id UUID REFERENCES divisions(id) ON DELETE CASCADE,
    discipline_id UUID REFERENCES disciplines(id) ON DELETE CASCADE,
    max_count SMALLINT NOT NULL
);

ALTER TABLE horse_rider_limits DROP CONSTRAINT IF EXISTS ck_horse_rider_limits_rule;
ALTER TABLE horse_rider_limits ADD CONSTRAINT ck_horse_rider_limits_rule
    CHECK (rule IN ('horses_per_rider', 'riders_per_horse'));
ALTER TABLE horse_rider_limits DROP CONSTRAINT IF EXISTS ck_horse_rider_limits_max_count;
ALTER TABLE horse_rider_limits ADD CONSTRAINT ck_horse_rider_limits_max_count
    CHECK (max_count BETWEEN 1 AND 99);
ALTER TABLE horse_rider_limits DROP CONSTRAINT IF EXISTS ck_horse_rider_limits_scope;
ALTER TABLE horse_rider_limits ADD CONSTRAINT ck_horse_rider_limits_scope
    CHECK (division_id IS NOT NULL OR discipline_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_horse_rider_limits ON horse_rider_limits (
    show_id,
    rule,
    COALESCE(division_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(discipline_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

COMMENT ON TABLE horse_rider_rules IS
    'A show''s Horses & Riders answers: horses per rider and riders per horse, each none or by division, discipline, or both (migration 210). No row: no rules.';
COMMENT ON TABLE horse_rider_limits IS
    'The numbers for a show''s Horses & Riders rules, per division, discipline, or both (migration 210). No row: no limit there.';

INSERT INTO _migrations (name) VALUES ('210_horse_rider_rules.sql')
ON CONFLICT DO NOTHING;

COMMIT;
