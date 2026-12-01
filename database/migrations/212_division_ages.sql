-- 212: the riders' ages a division is for.
--
-- A show bill names its divisions short -- "PW", "Jr.", "Int.", "Sr+" -- and
-- says once, in a legend, what ages each one is: PW 10 & under, Jr 11-13, Int
-- 14-17. Read on their own (a list of divisions, a high-point table, a class
-- row on the show bill) the short names mean nothing to an exhibitor who has
-- not seen the legend, so the app prints the ages beside them: "Jr. (11-13)".
-- `division_names.division_label` writes that, and leaves the name alone where
-- it already says its ages ("Jr. 17 & Under").
--
--   age_min  the youngest rider, in years; NULL for no lower bound ("10 & under")
--   age_max  the oldest rider, in years; NULL for no upper bound ("50 & over")
--
-- Both NULL is a division with no stated ages -- Open, Pony, Yearling -- and
-- prints as its name. A rider's age, never a horse's (Yearling, 2 Yr Old) or a
-- pony's height. Read off the bill by the show bill import, and set by the
-- office in the Class Builder. Nothing is refused on them: they are words on
-- the page, not an eligibility check.
--
-- Nullable columns with CHECKs every existing row meets: idempotent and
-- backward-compatible, production first.

BEGIN;

ALTER TABLE divisions ADD COLUMN IF NOT EXISTS age_min SMALLINT;
ALTER TABLE divisions ADD COLUMN IF NOT EXISTS age_max SMALLINT;

ALTER TABLE divisions DROP CONSTRAINT IF EXISTS ck_divisions_age_min;
ALTER TABLE divisions ADD CONSTRAINT ck_divisions_age_min
    CHECK (age_min IS NULL OR age_min BETWEEN 1 AND 120);
ALTER TABLE divisions DROP CONSTRAINT IF EXISTS ck_divisions_age_max;
ALTER TABLE divisions ADD CONSTRAINT ck_divisions_age_max
    CHECK (age_max IS NULL OR age_max BETWEEN 1 AND 120);
ALTER TABLE divisions DROP CONSTRAINT IF EXISTS ck_divisions_age_order;
ALTER TABLE divisions ADD CONSTRAINT ck_divisions_age_order
    CHECK (age_min IS NULL OR age_max IS NULL OR age_min <= age_max);

COMMENT ON COLUMN divisions.age_min IS
    'Youngest rider in this division, in years; NULL for no lower bound (migration 212).';
COMMENT ON COLUMN divisions.age_max IS
    'Oldest rider in this division, in years; NULL for no upper bound (migration 212).';

INSERT INTO _migrations (name) VALUES ('212_division_ages.sql')
ON CONFLICT DO NOTHING;

COMMIT;
