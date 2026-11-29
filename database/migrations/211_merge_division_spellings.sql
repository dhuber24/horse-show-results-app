-- 211: one division per spelling of its name.
--
-- The show bill import matched divisions by exact name, so a bill that printed
-- "Jr." on one page and "Jr" on the next made two divisions of one age group
-- ("Int"/"Int.", "Sr"/"Sr.", "2 Yr Old"/"2 Yr. Old" on the 2026 WSCA
-- Championship). Every screen that groups by division -- the class list, high
-- point, the Horses & Riders limits -- then showed the age group twice. The
-- import now matches on `division_names.division_key`: periods, case and runs
-- of spaces ignored. This merges the divisions made before it.
--
-- Within a show, divisions whose names are equal once folded the same way are
-- one division. The one kept is the one with the most classes, then a spelling
-- with a period ("Jr." over "Jr"), then the earliest in the show's order. The
-- others' classes and discipline memberships move to it, it takes their Horses &
-- Riders answers where it has none, and they are deleted.
--
-- Only `classes` (RESTRICT, and the (discipline, division) pair key),
-- `discipline_divisions` and `horse_rider_limits` (both CASCADE)
-- reference a division. Runs after 210, whose table it reads. Idempotent: a
-- second run finds nothing to merge. Data only, and the code before this
-- migration reads merged divisions as it reads any other, so it is safe before
-- or after the release.

BEGIN;

CREATE TEMP TABLE _division_merge ON COMMIT DROP AS
WITH keyed AS (
    SELECT d.id,
           d.show_id,
           lower(btrim(regexp_replace(replace(d.name, '.', ' '), '\s+', ' ', 'g'))) AS name_key,
           d.name,
           d.sort_order,
           (SELECT count(*) FROM classes c WHERE c.division_id = d.id) AS class_count
    FROM divisions d
),
ranked AS (
    SELECT k.*,
           first_value(k.id) OVER (
               PARTITION BY k.show_id, k.name_key
               ORDER BY k.class_count DESC,
                        (position('.' IN k.name) > 0) DESC,
                        k.sort_order NULLS LAST,
                        k.name,
                        k.id
           ) AS keeper_id
    FROM keyed k
)
SELECT id AS division_id, keeper_id
FROM ranked
WHERE id <> keeper_id;

-- Memberships first: classes carry a (discipline_id, division_id) foreign key
-- to discipline_divisions, so the keeper must be in each discipline before its
-- classes arrive.
INSERT INTO discipline_divisions (discipline_id, division_id, sort_order)
SELECT dd.discipline_id, m.keeper_id, dd.sort_order
FROM discipline_divisions dd
JOIN _division_merge m ON m.division_id = dd.division_id
ON CONFLICT DO NOTHING;

UPDATE classes c
SET division_id = m.keeper_id
FROM _division_merge m
WHERE c.division_id = m.division_id;

-- The show's Horses & Riders numbers for a merged division (migration 210):
-- the keeper keeps its own, and takes a merged spelling's where it has none.
UPDATE horse_rider_limits l
SET division_id = pick.keeper_id
FROM (
    -- One number per keeper, rule and discipline: two merged spellings with a
    -- number each would otherwise both move and collide.
    SELECT DISTINCT ON (x.show_id, x.rule, m.keeper_id, x.discipline_id) x.id, m.keeper_id
    FROM horse_rider_limits x
    JOIN _division_merge m ON m.division_id = x.division_id
    WHERE NOT EXISTS (
        SELECT 1 FROM horse_rider_limits k
        WHERE k.show_id = x.show_id
          AND k.rule = x.rule
          AND k.division_id = m.keeper_id
          AND k.discipline_id IS NOT DISTINCT FROM x.discipline_id
    )
    ORDER BY x.show_id, x.rule, m.keeper_id, x.discipline_id, x.id
) pick
WHERE l.id = pick.id;

DELETE FROM divisions d
USING _division_merge m
WHERE d.id = m.division_id;

INSERT INTO _migrations (name) VALUES ('211_merge_division_spellings.sql')
ON CONFLICT DO NOTHING;

COMMIT;
