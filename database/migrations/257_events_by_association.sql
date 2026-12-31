-- 257: nothing on a show is shared between associations (the owner, 2026-12-30: "no
-- events are shared, all classes either have the association code or none (for open
-- classes)").
--
-- A show's event is one association's, as its divisions are since 256: at an AQHA and
-- NSBA show AQHA's Trail, NSBA's Trail and the open Trail are three.
-- disciplines.association_id says whose, and divisions.association_id now takes a
-- club's as well as a breed association's. NULL is an open one. A class is whose its
-- division and its event are (`backend/whose.py`).
--
-- Until now NULL said nothing, and was read as the show's breed association's. So on
-- the shows there are, every division and event takes the breed association the show
-- runs under, and no show's bill, export or report changes. An Open show's are open
-- ones, as they are. That runs only when this migration is first recorded: a later
-- run would take the open divisions of newer shows for their breed association's.
--
-- An organization's lists are the same: an association's class is in that
-- association's division and event, and one of the organization's own in its own.
-- Where one was in another's, that division or event is copied for it, with its ages,
-- requirements, numbers and conflicts. Nothing is removed.
--
-- A nullable column and rows: backward-compatible and idempotent. Migrate production
-- first, then push. A division or event added to a show in between is an open one
-- once the push is live, and the Class Builder moves its classes.

BEGIN;

ALTER TABLE disciplines
    ADD COLUMN IF NOT EXISTS association_id UUID REFERENCES associations(id) ON DELETE SET NULL;

COMMENT ON COLUMN disciplines.association_id IS
    'The breed association or club whose event this is; NULL is an open one. A class is in a division and an event of the same one. Migration 257.';
COMMENT ON COLUMN divisions.association_id IS
    'The breed association or club whose division this is; NULL is an open one, for classes that are no association''s. Migrations 256 and 257.';

UPDATE divisions d
   SET association_id = s.breed_association_id
  FROM shows s
 WHERE s.id = d.show_id
   AND d.association_id IS NULL
   AND s.breed_association_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '257_events_by_association.sql');

UPDATE disciplines e
   SET association_id = s.breed_association_id
  FROM shows s
 WHERE s.id = e.show_id
   AND e.association_id IS NULL
   AND s.breed_association_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '257_events_by_association.sql');

-- ── An organization's lists ─────────────────────────────────────────────────

-- The divisions and events that hold somebody else's classes, and whose.
CREATE TEMP TABLE split_divisions ON COMMIT DROP AS
SELECT DISTINCT d.id AS old_id, d.company_id, c.association_id
  FROM company_classes c
  JOIN company_divisions d ON d.id = c.company_division_id AND d.association_id IS DISTINCT FROM c.association_id;

CREATE TEMP TABLE split_events ON COMMIT DROP AS
SELECT DISTINCT e.id AS old_id, e.company_id, c.association_id
  FROM company_classes c
  JOIN company_disciplines e ON e.id = c.company_discipline_id AND e.association_id IS DISTINCT FROM c.association_id;

-- One of each for them, straight after the one they were in. Each id is given: a
-- table the backend made has no default for it.
INSERT INTO company_divisions
    (id, company_id, association_id, name, sort_order, age_min, age_max, age_as_of, age_date_month,
     age_date_day, age_date_year_before, requires_relationship_to_owner, attestation_text, required_card)
SELECT gen_random_uuid(), d.company_id, split.association_id, d.name, d.sort_order + 1, d.age_min, d.age_max,
       d.age_as_of, d.age_date_month, d.age_date_day, d.age_date_year_before, d.requires_relationship_to_owner,
       d.attestation_text, d.required_card
  FROM split_divisions split
  JOIN company_divisions d ON d.id = split.old_id
ON CONFLICT DO NOTHING;

INSERT INTO company_disciplines (id, company_id, association_id, name, sort_order, default_score_type)
SELECT gen_random_uuid(), e.company_id, split.association_id, e.name, e.sort_order + 1, e.default_score_type
  FROM split_events split
  JOIN company_disciplines e ON e.id = split.old_id
ON CONFLICT DO NOTHING;

-- The numbers set for the old one, for the new one too: a number for a division in an
-- event is for the same association's division and event.
INSERT INTO company_horse_rider_limits (id, company_id, rule, company_division_id, company_discipline_id, max_count)
SELECT gen_random_uuid(), l.company_id, l.rule, its_d.id, its_e.id, l.max_count
  FROM company_horse_rider_limits l
  JOIN (SELECT company_id, association_id FROM split_divisions
        UNION
        SELECT company_id, association_id FROM split_events) whose ON whose.company_id = l.company_id
  LEFT JOIN company_divisions d ON d.id = l.company_division_id
  LEFT JOIN company_divisions its_d
    ON its_d.company_id = d.company_id AND lower(its_d.name) = lower(d.name)
   AND its_d.association_id IS NOT DISTINCT FROM whose.association_id
  LEFT JOIN company_disciplines e ON e.id = l.company_discipline_id
  LEFT JOIN company_disciplines its_e
    ON its_e.company_id = e.company_id AND lower(its_e.name) = lower(e.name)
   AND its_e.association_id IS NOT DISTINCT FROM whose.association_id
 WHERE (l.company_division_id IS NULL OR its_d.id IS NOT NULL)
   AND (l.company_discipline_id IS NULL OR its_e.id IS NOT NULL)
   AND (EXISTS (SELECT 1 FROM split_divisions s
                 WHERE s.old_id = l.company_division_id AND s.association_id IS NOT DISTINCT FROM whose.association_id)
        OR EXISTS (SELECT 1 FROM split_events s
                 WHERE s.old_id = l.company_discipline_id AND s.association_id IS NOT DISTINCT FROM whose.association_id))
ON CONFLICT DO NOTHING;

-- And the class conflicts it is in.
INSERT INTO company_class_conflict_members (id, rule_id, side, company_division_id, company_discipline_id)
SELECT gen_random_uuid(), m.rule_id, m.side, its.id, NULL
  FROM company_class_conflict_members m
  JOIN split_divisions split ON split.old_id = m.company_division_id
  JOIN company_divisions d ON d.id = split.old_id
  JOIN company_divisions its
    ON its.company_id = d.company_id AND lower(its.name) = lower(d.name)
   AND its.association_id IS NOT DISTINCT FROM split.association_id
ON CONFLICT DO NOTHING;

INSERT INTO company_class_conflict_members (id, rule_id, side, company_division_id, company_discipline_id)
SELECT gen_random_uuid(), m.rule_id, m.side, NULL, its.id
  FROM company_class_conflict_members m
  JOIN split_events split ON split.old_id = m.company_discipline_id
  JOIN company_disciplines e ON e.id = split.old_id
  JOIN company_disciplines its
    ON its.company_id = e.company_id AND lower(its.name) = lower(e.name)
   AND its.association_id IS NOT DISTINCT FROM split.association_id
ON CONFLICT DO NOTHING;

UPDATE company_classes c
   SET company_division_id = its.id
  FROM company_divisions d, company_divisions its
 WHERE d.id = c.company_division_id AND d.association_id IS DISTINCT FROM c.association_id
   AND its.company_id = d.company_id AND lower(its.name) = lower(d.name)
   AND its.association_id IS NOT DISTINCT FROM c.association_id;

UPDATE company_classes c
   SET company_discipline_id = its.id
  FROM company_disciplines e, company_disciplines its
 WHERE e.id = c.company_discipline_id AND e.association_id IS DISTINCT FROM c.association_id
   AND its.company_id = e.company_id AND lower(its.name) = lower(e.name)
   AND its.association_id IS NOT DISTINCT FROM c.association_id;

INSERT INTO _migrations (name) VALUES ('257_events_by_association.sql')
ON CONFLICT DO NOTHING;

COMMIT;
