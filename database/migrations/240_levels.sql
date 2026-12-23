-- 240: an exhibitor's and a horse's AQHA Levels, as they report them
-- (2026-12-23, the owner: "enable exhibitors to self-report ... the exhibitor
-- can retrieve their current skill level from AQHA. Once retrieved, they
-- should be able to select their skills in GaitDesk").
--
-- AQHA publishes no feed of who is eligible for what, and GaitDesk never
-- checks: a person looks their standing up on AQHA's Find Your Level and says
-- Yes or No, class by class, the way that page shows it. Recorded only; a show
-- office's own rules may read it later.
--
-- One row is one answer: in this class, for this show year, is the exhibitor
-- (or the horse) eligible for this level? `level` is `rookie`, `level_1` or
-- `level_2` -- never Level 3, which anybody may enter (SHW251.1: a level may
-- be shown above, never below). Rookie is its own answer rather than a step
-- below Level 1 because AQHA does not nest it (SHW252.3: a rider may enter
-- both), and it counts every division (SHW252.1), so an exhibitor's Rookie
-- answer has no division while their Level 1 and Level 2 answers do (SHW250:
-- amateur and youth points are not counted toward Open). A horse's answers
-- have no division either: Rookie and Level 1 Horse Non-Pro count all of
-- them, and the horse's Level 1 and 2 exist only in the Open division.
--
-- `class_key` is the class as AQHA levels it: the class list's own name with
-- the level, Select, Junior/Senior and the youth age groups taken off
-- (SHW114.3 calls those splits of one class). `class_levels.py` makes it.
--
-- Levels last 1 January to 31 December (SHW251), so an answer is for one
-- `show_year` and a new year starts empty.
--
-- `show_registration_levels` is one show's copy, taken when a leveled class
-- is entered: what the profile said then, or what was answered at
-- registration. A rider who does not own the horse answers for it there, and
-- that answer stays on the show's copy (only the owner reports on the
-- horse's profile).
--
-- Also removes AQHA's Level 1 Amateur and Level 1 Youth rider cards, which
-- these answers replace (the owner, 12-23: "remove them in the same
-- release"), where nobody holds one.
--
-- Backward-compatible and idempotent: three new tables, and two rider cards
-- nobody holds go. Migrate production first, then push.

BEGIN;

CREATE TABLE IF NOT EXISTS exhibitor_levels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exhibitor_id uuid NOT NULL REFERENCES exhibitors(id) ON DELETE CASCADE,
    association_id uuid NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    show_year integer NOT NULL,
    division text,
    class_key text NOT NULL,
    class_name text NOT NULL,
    level text NOT NULL,
    eligible boolean NOT NULL,
    reported_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    reported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS horse_levels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    horse_id uuid NOT NULL REFERENCES horses(id) ON DELETE CASCADE,
    association_id uuid NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    show_year integer NOT NULL,
    class_key text NOT NULL,
    class_name text NOT NULL,
    level text NOT NULL,
    eligible boolean NOT NULL,
    reported_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    reported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS show_registration_levels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    registration_id uuid NOT NULL REFERENCES show_registration_profiles(id) ON DELETE CASCADE,
    association_id uuid NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    show_year integer NOT NULL,
    subject text NOT NULL,
    horse_id uuid REFERENCES horses(id) ON DELETE CASCADE,
    division text,
    class_key text NOT NULL,
    class_name text NOT NULL,
    level text NOT NULL,
    eligible boolean NOT NULL,
    -- `profile`: copied from the exhibitor's or the horse's profile.
    -- `registration`: answered while entering the class.
    source text NOT NULL,
    reported_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    reported_by_name text,
    reported_at timestamptz NOT NULL DEFAULT now()
);

-- Server defaults and CHECKs in statements of their own, so a table that
-- startup's create_all made first still gets them.
ALTER TABLE exhibitor_levels ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE exhibitor_levels ALTER COLUMN reported_at SET DEFAULT now();
ALTER TABLE horse_levels ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE horse_levels ALTER COLUMN reported_at SET DEFAULT now();
ALTER TABLE show_registration_levels ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE show_registration_levels ALTER COLUMN reported_at SET DEFAULT now();

ALTER TABLE exhibitor_levels DROP CONSTRAINT IF EXISTS ck_exhibitor_levels_level;
ALTER TABLE exhibitor_levels ADD CONSTRAINT ck_exhibitor_levels_level
    CHECK (level IN ('rookie', 'level_1', 'level_2'));
ALTER TABLE exhibitor_levels DROP CONSTRAINT IF EXISTS ck_exhibitor_levels_division;
ALTER TABLE exhibitor_levels ADD CONSTRAINT ck_exhibitor_levels_division
    CHECK ((level = 'rookie') = (division IS NULL));
ALTER TABLE exhibitor_levels DROP CONSTRAINT IF EXISTS ck_exhibitor_levels_year;
ALTER TABLE exhibitor_levels ADD CONSTRAINT ck_exhibitor_levels_year
    CHECK (show_year BETWEEN 2000 AND 2100);

ALTER TABLE horse_levels DROP CONSTRAINT IF EXISTS ck_horse_levels_level;
ALTER TABLE horse_levels ADD CONSTRAINT ck_horse_levels_level
    CHECK (level IN ('rookie', 'level_1', 'level_2'));
ALTER TABLE horse_levels DROP CONSTRAINT IF EXISTS ck_horse_levels_year;
ALTER TABLE horse_levels ADD CONSTRAINT ck_horse_levels_year
    CHECK (show_year BETWEEN 2000 AND 2100);

ALTER TABLE show_registration_levels DROP CONSTRAINT IF EXISTS ck_show_registration_levels_level;
ALTER TABLE show_registration_levels ADD CONSTRAINT ck_show_registration_levels_level
    CHECK (level IN ('rookie', 'level_1', 'level_2'));
ALTER TABLE show_registration_levels DROP CONSTRAINT IF EXISTS ck_show_registration_levels_subject;
ALTER TABLE show_registration_levels ADD CONSTRAINT ck_show_registration_levels_subject
    CHECK (
        (subject = 'exhibitor' AND horse_id IS NULL AND (level = 'rookie') = (division IS NULL))
        OR (subject = 'horse' AND horse_id IS NOT NULL AND division IS NULL)
    );
ALTER TABLE show_registration_levels DROP CONSTRAINT IF EXISTS ck_show_registration_levels_source;
ALTER TABLE show_registration_levels ADD CONSTRAINT ck_show_registration_levels_source
    CHECK (source IN ('profile', 'registration'));

-- One answer per question. A Rookie answer has no division, and NULLs are
-- never equal in a unique index, hence COALESCE.
CREATE UNIQUE INDEX IF NOT EXISTS exhibitor_levels_answer_uniq
    ON exhibitor_levels (exhibitor_id, association_id, show_year, COALESCE(division, ''), class_key, level);
CREATE UNIQUE INDEX IF NOT EXISTS horse_levels_answer_uniq
    ON horse_levels (horse_id, association_id, show_year, class_key, level);
CREATE UNIQUE INDEX IF NOT EXISTS show_registration_levels_answer_uniq
    ON show_registration_levels (
        registration_id, association_id, subject,
        COALESCE(horse_id, '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE(division, ''), class_key, level
    );

-- The rider cards the answers replace, where nobody holds one. A held card
-- stays: the admin page moves its riders before removing it.
DELETE FROM association_cards c
USING associations a
WHERE c.association_id = a.id
  AND a.code = 'AQHA'
  AND c.kind = 'card'
  AND c.name IN ('Level 1 Amateur', 'Level 1 Youth')
  AND NOT EXISTS (SELECT 1 FROM exhibitor_registrations r WHERE r.card_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM show_registration_memberships m WHERE m.card_id = c.id);

INSERT INTO _migrations (name) VALUES ('240_levels.sql')
ON CONFLICT DO NOTHING;

COMMIT;
