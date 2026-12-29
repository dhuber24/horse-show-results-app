-- 251: the breed associations and clubs whose shows an organization puts on (the
-- owner's request, 2026-12-28): its answers to "What type of Breed/Club shows
-- does your organization put on?" on My Organizations.
--
-- They decide whose lists GaitDesk offers it. One that picks APHA is offered
-- APHA's divisions, events and classes on its Divisions & Events page, and no
-- other association's. The show rules and points systems the owner is to build
-- for each association are offered by the same answers
-- (`company_associations.py`). Until now every organization was offered APHA's
-- names and nobody else's, and got APHA's classes once it had added one.
--
-- A row only offers. It adds nothing to an organization's lists, and nothing on
-- them goes when the row does.
--
-- Existing organizations start with the ones they plainly put on, so nobody's
-- page loses what it offers today: the breed association a show of theirs runs
-- under, a body that sanctions one, and one a name or a class of theirs was
-- added from. The backfill runs only when this migration is first recorded: a
-- later run would put back one an organization had unticked.
--
-- A new table: idempotent and backward-compatible. Migrate production first,
-- then push.

BEGIN;

CREATE TABLE IF NOT EXISTS show_company_associations (
    company_id     UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    association_id UUID NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (company_id, association_id)
);

COMMENT ON TABLE show_company_associations IS
    'The breed associations and clubs whose shows an organization puts on, picked on My Organizations: whose divisions, events, classes, rules and points systems it is offered. Adds nothing by itself. Migration 251.';

INSERT INTO show_company_associations (company_id, association_id)
SELECT used.company_id, used.association_id
  FROM (
        SELECT company_id, association_id FROM company_divisions
        UNION
        SELECT company_id, association_id FROM company_disciplines
        UNION
        SELECT company_id, association_id FROM company_classes
        UNION
        SELECT company_id, breed_association_id FROM shows
        UNION
        SELECT s.company_id, sanctioned.association_id
          FROM show_sanctioning sanctioned
          JOIN shows s ON s.id = sanctioned.show_id
       ) used
  JOIN associations a ON a.id = used.association_id
 WHERE used.company_id IS NOT NULL
   AND a.association_type IN ('breed', 'club')
   AND a.is_active
   AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '251_company_associations.sql')
ON CONFLICT DO NOTHING;

-- Migration 250 had these two decide whose classes are created. The answers do.
COMMENT ON COLUMN company_divisions.association_id IS
    'The association whose list this division was added from; NULL for one typed or uploaded. Migration 250.';
COMMENT ON COLUMN company_disciplines.association_id IS
    'The association whose list this event was added from; NULL for one typed or uploaded. Migration 250.';

INSERT INTO _migrations (name) VALUES ('251_company_associations.sql')
ON CONFLICT DO NOTHING;

COMMIT;
