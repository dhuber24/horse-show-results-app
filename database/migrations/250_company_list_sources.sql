-- 250: whose list a division or an event on an organization's lists was added
-- from (the owner, 2026-12-27: classes are created once a division and an event
-- have been added).
--
-- The class made for "Open" and "Trail" depends on it. An organization that
-- picks from APHA's list gets APHA's Open Trail, with its code. One that typed
-- the same two names, and has nothing of APHA's, gets a class named after them,
-- "Trail Open". The names alone cannot tell the two apart
-- (`company_classes.catalogs_used`).
--
-- Set for a name added with its + on the Divisions or Events tab, or brought in
-- by an association's class added on the Classes tab. NULL for one typed or read
-- from a CSV file, and for every row older than this.
--
-- Backward-compatible and idempotent: one nullable column on each of two tables.
-- Migrate production first, then push.

BEGIN;

ALTER TABLE company_divisions
    ADD COLUMN IF NOT EXISTS association_id UUID REFERENCES associations(id) ON DELETE SET NULL;

ALTER TABLE company_disciplines
    ADD COLUMN IF NOT EXISTS association_id UUID REFERENCES associations(id) ON DELETE SET NULL;

COMMENT ON COLUMN company_divisions.association_id IS
    'The association whose list this division was added from; NULL for one typed or uploaded. Decides whose classes are created for it. Migration 250.';
COMMENT ON COLUMN company_disciplines.association_id IS
    'The association whose list this event was added from; NULL for one typed or uploaded. Decides whose classes are created for it. Migration 250.';

INSERT INTO _migrations (name) VALUES ('250_company_list_sources.sql')
ON CONFLICT DO NOTHING;

COMMIT;
