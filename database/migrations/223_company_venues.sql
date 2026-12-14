-- 223: the venues an organization keeps on its own list.
--
-- `venues` is one directory shared by every organization, and the Venues page
-- showed all of it to every show manager. Each organization now has its own
-- list, picked from that directory (the owner's call, 2026-12-14). A venue it
-- creates goes in the directory, where every other organization finds it, and
-- on its own list.
--
-- A row is only "this organization uses this venue". It gives nobody the right
-- to edit the venue, and no show reads it: a show keeps its own `venue_id`, so
-- taking a venue off the list changes no show.
--
-- Existing organizations start with the venues their shows are held at and the
-- ones their people created, so nobody's page opens empty. The backfill runs
-- only when this migration is first recorded: a later run would put back what
-- an organization had taken off.
--
-- A new table: idempotent and backward-compatible, production first.

CREATE TABLE IF NOT EXISTS show_company_venues (
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    venue_id   UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (company_id, venue_id)
);

CREATE INDEX IF NOT EXISTS idx_show_company_venues_venue ON show_company_venues (venue_id);

COMMENT ON TABLE show_company_venues IS
  'The venues an organization keeps on its own list, from the shared venues directory. Not who may edit one, and not read by any show. Migration 223.';

INSERT INTO show_company_venues (company_id, venue_id)
SELECT s.company_id, s.venue_id
  FROM shows s
 WHERE s.company_id IS NOT NULL AND s.venue_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '223_company_venues.sql')
UNION
SELECT m.company_id, v.id
  FROM venues v
  JOIN show_company_members m ON m.user_id = v.created_by_user_id
 WHERE NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '223_company_venues.sql')
ON CONFLICT DO NOTHING;

INSERT INTO _migrations (name) VALUES ('223_company_venues.sql')
ON CONFLICT DO NOTHING;
