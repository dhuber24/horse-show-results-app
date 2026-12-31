-- 255: a class name is on an organization's list once for each association, and once
-- as the organization's own, as its divisions and events are since 254.
--
-- No show takes another breed association's classes any more (the owner, 2026-12-29:
-- "An Open Show will need to create its own Divisions and Events"). APHA's list and
-- AQHA's share five names, so an organization that puts on both needs *Broodmares*
-- twice, each with its own code, and may want one of its own for its Open shows.
--
-- Backward-compatible and idempotent: the index only gets looser, and the code still
-- running keeps a name once by itself. Migrate production first, then push.

BEGIN;

DROP INDEX IF EXISTS uq_company_classes_name;
CREATE UNIQUE INDEX uq_company_classes_name ON company_classes
    (company_id, COALESCE(association_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

INSERT INTO _migrations (name) VALUES ('255_classes_by_association.sql')
ON CONFLICT DO NOTHING;

COMMIT;
