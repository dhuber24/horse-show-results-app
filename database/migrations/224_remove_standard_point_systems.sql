-- 224: no pre-built points systems. Every chart is a show organizer's own.
--
-- Migration 151 seeded the associations' charts as GaitDesk standard systems
-- (no company, no show): every organization saw them and could score by them,
-- and only a GaitDesk admin could change them. The owner's call, 2026-12-14:
-- points systems are created and managed by the show organizers, and GaitDesk
-- ships none. So every library system with no company goes -- the seven from
-- 151 and any an admin kept under no company.
--
-- Nothing scoring by one loses its standings:
--
--   * A show scoring by one takes it as its own chart (migration 153's
--     `show_id` row) and scores by that instead. Same cells, same notes, so the
--     leaderboard does not move. A show's own chart that the show no longer
--     scores by is unreachable (moving off it deletes it, in the router), so
--     one left over is removed first to make room for the copy.
--   * A circuit scoring by one gets a copy in its creator's organization, when
--     the creator works for exactly one -- the circuit was theirs, so the chart
--     is theirs to manage now. Otherwise the circuit is left without a chart
--     until its creator chooses one, which its page already says.
--
-- Then a CHECK: a points system belongs to an organization or to a show.
-- Deleting an organization deletes its systems first (`delete_company`), so
-- the `ON DELETE SET NULL` that used to be the backstop now refuses instead of
-- leaving a chart nobody owns.
--
-- Backward-compatible with the code before it except for one path: an admin
-- saving a system under "None -- GaitDesk standard" is refused by the CHECK.
-- Release the code first, then this.

BEGIN;

CREATE TEMP TABLE _standard ON COMMIT DROP AS
SELECT id, name FROM point_systems WHERE company_id IS NULL AND show_id IS NULL;

-- Shows: an unreachable leftover chart of their own makes way for the copy.
DELETE FROM point_systems own
USING show_point_systems sps
WHERE own.show_id = sps.show_id
  AND sps.point_system_id IN (SELECT id FROM _standard)
  AND own.id <> sps.point_system_id;

CREATE TEMP TABLE _show_copies ON COMMIT DROP AS
SELECT sps.show_id, sps.point_system_id AS from_id, gen_random_uuid() AS new_id
FROM show_point_systems sps
WHERE sps.point_system_id IN (SELECT id FROM _standard);

INSERT INTO point_systems (id, name, company_id, show_id, association_id, notes, created_by_user_id, created_at, updated_at)
SELECT c.new_id, ps.name, NULL, c.show_id, ps.association_id, ps.notes, ps.created_by_user_id, now(), now()
FROM _show_copies c
JOIN point_systems ps ON ps.id = c.from_id;

INSERT INTO point_system_awards (point_system_id, min_entries, place, points)
SELECT c.new_id, a.min_entries, a.place, a.points
FROM _show_copies c
JOIN point_system_awards a ON a.point_system_id = c.from_id;

UPDATE show_point_systems sps
SET point_system_id = c.new_id
FROM _show_copies c
WHERE sps.show_id = c.show_id;

-- Circuits: one copy per chart per organization, however many of its circuits
-- used it. A name the organization already uses gets the copy's id after it,
-- since names are unique within an owner.
CREATE TEMP TABLE _circuit_owner ON COMMIT DROP AS
SELECT ci.id AS circuit_id, ci.point_system_id AS from_id, m.company_id
FROM circuits ci
JOIN (
    SELECT user_id, (array_agg(company_id))[1] AS company_id
    FROM show_company_members
    GROUP BY user_id
    HAVING count(*) = 1
) m ON m.user_id = ci.created_by_user_id
WHERE ci.point_system_id IN (SELECT id FROM _standard);

CREATE TEMP TABLE _circuit_copies ON COMMIT DROP AS
SELECT from_id, company_id, gen_random_uuid() AS new_id
FROM (SELECT DISTINCT from_id, company_id FROM _circuit_owner) pairs;

INSERT INTO point_systems (id, name, company_id, show_id, association_id, notes, created_by_user_id, created_at, updated_at)
SELECT c.new_id,
       CASE WHEN EXISTS (
                SELECT 1 FROM point_systems taken
                WHERE taken.company_id = c.company_id
                  AND lower(btrim(taken.name)) = lower(btrim(ps.name))
            )
            THEN left(ps.name, 185) || ' (' || left(c.new_id::text, 8) || ')'
            ELSE ps.name
       END,
       c.company_id, NULL, ps.association_id, ps.notes, ps.created_by_user_id, now(), now()
FROM _circuit_copies c
JOIN point_systems ps ON ps.id = c.from_id;

INSERT INTO point_system_awards (point_system_id, min_entries, place, points)
SELECT c.new_id, a.min_entries, a.place, a.points
FROM _circuit_copies c
JOIN point_system_awards a ON a.point_system_id = c.from_id;

UPDATE circuits ci
SET point_system_id = c.new_id
FROM _circuit_owner o
JOIN _circuit_copies c ON c.from_id = o.from_id AND c.company_id = o.company_id
WHERE ci.id = o.circuit_id;

UPDATE circuits
SET point_system_id = NULL
WHERE point_system_id IN (SELECT id FROM _standard);

-- Nothing points at them now. Their awards go with them (ON DELETE CASCADE).
DELETE FROM point_systems WHERE id IN (SELECT id FROM _standard);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_point_systems_has_owner') THEN
        ALTER TABLE point_systems
            ADD CONSTRAINT ck_point_systems_has_owner
            CHECK (company_id IS NOT NULL OR show_id IS NOT NULL);
    END IF;
END $$;

COMMENT ON TABLE point_systems IS
    'A named high-point chart, made by a show organizer: a template kept by a '
    'show management organization (company_id), or one show''s own chart '
    '(show_id). GaitDesk ships none (migration 224).';

COMMENT ON COLUMN point_systems.company_id IS
    'The show management organization that keeps this template. Only its '
    'people see or use it; GaitDesk admins see every one. NULL only for a '
    'show''s own chart (ck_point_systems_has_owner, migration 224).';

INSERT INTO _migrations (name) VALUES ('224_remove_standard_point_systems.sql')
ON CONFLICT DO NOTHING;

COMMIT;
