-- 254: a division or an event is on an organization's lists once for each
-- association (the owner, 2026-12-29): "Amateur Division added by APHA and AQHA
-- divisions should show two records in Divisions".
--
-- Until now a name was there once, under whichever association's list brought it
-- first, and the other's classes went in it. Now each association's is a row of
-- its own, and so is one the organization typed or uploaded (association_id NULL),
-- which its Open shows use (`backend/company_list_sources.py`).
--
-- What is there already is split the same way. An AQHA class in APHA's Amateur
-- moves to an Amateur of AQHA's, made with the same ages, requirements, numbers
-- and conflicts, so a new show is set up as it was. Nothing is removed.
--
-- Backward-compatible and idempotent. Migrate production first, then push. In
-- between, the code still running takes a name once, so an organization split here
-- cannot save its lists or make a show until the push is live. That is only one
-- with classes from two associations in the same division or event.

BEGIN;

DROP INDEX IF EXISTS uq_company_divisions_name;
CREATE UNIQUE INDEX uq_company_divisions_name ON company_divisions
    (company_id, COALESCE(association_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

DROP INDEX IF EXISTS uq_company_disciplines_name;
CREATE UNIQUE INDEX uq_company_disciplines_name ON company_disciplines
    (company_id, COALESCE(association_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- A row for each association with classes in another's, straight after that one.
-- Each id is given: a table the backend made has no default for it.
INSERT INTO company_divisions
    (id, company_id, association_id, name, sort_order, age_min, age_max, age_as_of, age_date_month,
     age_date_day, age_date_year_before, requires_relationship_to_owner, attestation_text, required_card)
SELECT gen_random_uuid(), split.*
  FROM (
        SELECT DISTINCT
               d.company_id, c.association_id, d.name, d.sort_order + 1, d.age_min, d.age_max, d.age_as_of,
               d.age_date_month, d.age_date_day, d.age_date_year_before, d.requires_relationship_to_owner,
               d.attestation_text, d.required_card
          FROM company_classes c
          JOIN company_divisions d ON d.id = c.company_division_id AND d.association_id <> c.association_id
       ) split
ON CONFLICT DO NOTHING;

INSERT INTO company_disciplines (id, company_id, association_id, name, sort_order, default_score_type)
SELECT gen_random_uuid(), split.*
  FROM (
        SELECT DISTINCT e.company_id, c.association_id, e.name, e.sort_order + 1, e.default_score_type
          FROM company_classes c
          JOIN company_disciplines e ON e.id = c.company_discipline_id AND e.association_id <> c.association_id
       ) split
ON CONFLICT DO NOTHING;

-- The rules set for the old row, for the new one too. Before the classes move:
-- they say which rows were split.
WITH divisions AS (
    SELECT DISTINCT d.id AS old_id, own.id AS new_id, own.association_id
      FROM company_classes c
      JOIN company_divisions d ON d.id = c.company_division_id AND d.association_id <> c.association_id
      JOIN company_divisions own
        ON own.company_id = d.company_id AND own.association_id = c.association_id AND lower(own.name) = lower(d.name)
), events AS (
    SELECT DISTINCT e.id AS old_id, own.id AS new_id, own.association_id
      FROM company_classes c
      JOIN company_disciplines e ON e.id = c.company_discipline_id AND e.association_id <> c.association_id
      JOIN company_disciplines own
        ON own.company_id = e.company_id AND own.association_id = c.association_id AND lower(own.name) = lower(e.name)
), limits AS (
    INSERT INTO company_horse_rider_limits
        (id, company_id, rule, company_division_id, company_discipline_id, max_count)
    SELECT gen_random_uuid(), l.company_id, l.rule, COALESCE(d.new_id, l.company_division_id),
           COALESCE(e.new_id, l.company_discipline_id), l.max_count
      FROM company_horse_rider_limits l
     CROSS JOIN (SELECT association_id FROM divisions UNION SELECT association_id FROM events) whose
      LEFT JOIN divisions d ON d.old_id = l.company_division_id AND d.association_id = whose.association_id
      LEFT JOIN events e ON e.old_id = l.company_discipline_id AND e.association_id = whose.association_id
     WHERE d.new_id IS NOT NULL OR e.new_id IS NOT NULL
    ON CONFLICT DO NOTHING
)
INSERT INTO company_class_conflict_members (id, rule_id, side, company_division_id, company_discipline_id)
SELECT gen_random_uuid(), m.rule_id, m.side, d.new_id, e.new_id
  FROM company_class_conflict_members m
  LEFT JOIN divisions d ON d.old_id = m.company_division_id
  LEFT JOIN events e ON e.old_id = m.company_discipline_id
 WHERE d.new_id IS NOT NULL OR e.new_id IS NOT NULL
ON CONFLICT DO NOTHING;

UPDATE company_classes c
   SET company_division_id = own.id
  FROM company_divisions d, company_divisions own
 WHERE d.id = c.company_division_id AND d.association_id <> c.association_id
   AND own.company_id = d.company_id AND own.association_id = c.association_id AND lower(own.name) = lower(d.name);

UPDATE company_classes c
   SET company_discipline_id = own.id
  FROM company_disciplines e, company_disciplines own
 WHERE e.id = c.company_discipline_id AND e.association_id <> c.association_id
   AND own.company_id = e.company_id AND own.association_id = c.association_id AND lower(own.name) = lower(e.name);

COMMENT ON COLUMN company_divisions.association_id IS
    'The association whose list this division was added from (migration 250); NULL for one typed or uploaded. Two associations'' of one name are two rows (migration 254).';
COMMENT ON COLUMN company_disciplines.association_id IS
    'The association whose list this event was added from (migration 250); NULL for one typed or uploaded. Two associations'' of one name are two rows (migration 254).';

INSERT INTO _migrations (name) VALUES ('254_lists_by_association.sql')
ON CONFLICT DO NOTHING;

COMMIT;
