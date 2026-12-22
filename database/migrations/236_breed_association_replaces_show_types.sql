-- 236: A show's breed association takes the place of its show type -- the
-- expand half (2026-12-22, the owner's request).
--
-- `show_types` held APHA, AQHA, ApHC, FQHR and OPEN. Every one but OPEN is the
-- same body as the `associations` row with its code, and everything the type
-- decided -- which cards and papers the desk asks for, the judges a per-judge
-- fee counts, the class codes and registration numbers in the reports, the
-- judge's-card sheets a show is offered -- was found by matching the type's
-- code against `associations.code` as text. Its `config` was never read.
--
-- After this a show points at its breed association, and Open is no breed
-- association at all:
--
-- * shows.breed_association_id, NULL for an Open show (every new show starts
--   Open). The server accepts only an association_type 'breed' row.
-- * breed_association_id beside show_type_id on every table that keyed on the
--   type: class_associations (a class's code in the body's catalog),
--   association_standard_class_versions and its view, association_class_imports,
--   judging_systems, standard_disciplines, standard_divisions and
--   standard_classes. NULL keeps meaning "generic" where it did.
--
-- Each is filled from the association whose code is the type's. Checked
-- 2026-12-22, read-only, on production and dev: APHA, AQHA, ApHC and FQHR each
-- have a 'breed' row of the same code, and nothing but `shows` holds an OPEN
-- row (production: 1 AQHA show, 2 Open). The DO block refuses to go on if a
-- row keyed on a type has no association to move to, rather than make it Open
-- or generic without saying so.
--
-- Backward-compatible: columns are added nullable, show_type_id stops being
-- required (the release this ships with never writes it), indexes are added,
-- and the view gains a column at its end. The running release keeps reading
-- and writing show_type_id.
--
-- The contract half, after this release is live (.claude/skills/release, Step
-- 2b) and in a migration of its own:
--   1. repeat each backfill below, for rows the old release wrote in the
--      deploy window (they carry show_type_id and no breed_association_id);
--   2. SET NOT NULL on breed_association_id in class_associations,
--      association_standard_class_versions, association_class_imports and
--      standard_classes;
--   3. DROP VIEW association_standard_classes and create it again without
--      show_type_id (CREATE OR REPLACE cannot drop a column);
--   4. DROP COLUMN show_type_id on all nine tables, which takes its indexes
--      and constraints with it;
--   5. DROP TABLE show_affiliations (0 rows on production and dev, and no
--      screen ever wrote it) and DROP TABLE show_types.

BEGIN;

-- Nothing keyed on a type may be left without its association.
DO $$
DECLARE
    missing TEXT;
BEGIN
    SELECT string_agg(DISTINCT st.code, ', ') INTO missing
    FROM show_types st
    LEFT JOIN associations a
           ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
    WHERE st.code <> 'OPEN'
      AND a.id IS NULL
      AND (
            EXISTS (SELECT 1 FROM shows x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM class_associations x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM association_standard_class_versions x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM association_class_imports x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM judging_systems x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM standard_disciplines x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM standard_divisions x WHERE x.show_type_id = st.id)
         OR EXISTS (SELECT 1 FROM standard_classes x WHERE x.show_type_id = st.id)
      );
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'Show types with no breed association of the same code: %', missing;
    END IF;
END $$;

-- Each backfill takes the association whose code is the type's: OPEN has none.

-- ── shows ─────────────────────────────────────────────────────────────────────

ALTER TABLE shows ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id);
UPDATE shows x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
ALTER TABLE shows ALTER COLUMN show_type_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shows_breed_association ON shows (breed_association_id);

-- ── class_associations ────────────────────────────────────────────────────────

ALTER TABLE class_associations
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE class_associations x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
ALTER TABLE class_associations ALTER COLUMN show_type_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS class_associations_class_breed_association_uniq
    ON class_associations (class_id, breed_association_id);
CREATE INDEX IF NOT EXISTS idx_class_associations_breed_association
    ON class_associations (breed_association_id);

-- ── association_standard_class_versions and its view ──────────────────────────

ALTER TABLE association_standard_class_versions
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE association_standard_class_versions x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
ALTER TABLE association_standard_class_versions ALTER COLUMN show_type_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS association_standard_class_current_breed_uniq
    ON association_standard_class_versions (breed_association_id, code)
    WHERE inactive_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_association_standard_class_current_breed
    ON association_standard_class_versions (breed_association_id, division, sort_order)
    WHERE inactive_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_association_standard_class_history_breed
    ON association_standard_class_versions (breed_association_id, code, effective_date);

-- A column may only be added at the end of a view that is replaced.
CREATE OR REPLACE VIEW association_standard_classes AS
SELECT id, show_type_id, code, name, division, sort_order, source_year, notes,
       effective_date, breed_association_id
FROM association_standard_class_versions
WHERE inactive_date IS NULL;

-- ── association_class_imports ─────────────────────────────────────────────────

ALTER TABLE association_class_imports
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE association_class_imports x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
ALTER TABLE association_class_imports ALTER COLUMN show_type_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_association_class_imports_breed_association
    ON association_class_imports (breed_association_id, uploaded_at DESC);

-- ── judging_systems (NULL: any show) ──────────────────────────────────────────

ALTER TABLE judging_systems
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE judging_systems x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;

-- ── The standard library (NULL: generic) ──────────────────────────────────────

ALTER TABLE standard_disciplines
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE standard_disciplines x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS standard_disciplines_breed_association_name_uniq
    ON standard_disciplines (breed_association_id, name) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS idx_standard_disciplines_breed_association
    ON standard_disciplines (breed_association_id, sort_order);

ALTER TABLE standard_divisions
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE standard_divisions x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS standard_divisions_breed_association_name_uniq
    ON standard_divisions (breed_association_id, name) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS idx_standard_divisions_breed_association
    ON standard_divisions (breed_association_id, sort_order);

ALTER TABLE standard_classes
    ADD COLUMN IF NOT EXISTS breed_association_id UUID REFERENCES associations(id) ON DELETE CASCADE;
UPDATE standard_classes x SET breed_association_id = a.id
FROM show_types st
JOIN associations a ON upper(a.code) = upper(st.code) AND a.association_type = 'breed'
WHERE x.show_type_id = st.id AND x.breed_association_id IS NULL;
ALTER TABLE standard_classes ALTER COLUMN show_type_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS standard_classes_breed_association_code_uniq
    ON standard_classes (breed_association_id, class_code) NULLS NOT DISTINCT;

COMMENT ON COLUMN shows.breed_association_id IS
    'The breed association the show runs under (association_type breed); NULL is an Open show. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN class_associations.breed_association_id IS
    'Whose catalog association_class_code is in. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN association_standard_class_versions.breed_association_id IS
    'The breed association whose class list this is. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN association_class_imports.breed_association_id IS
    'The breed association whose class list was loaded. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN judging_systems.breed_association_id IS
    'The breed association whose sheet this is; NULL is offered at any show. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN standard_disciplines.breed_association_id IS
    'NULL is generic. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN standard_divisions.breed_association_id IS
    'NULL is generic. Replaces show_type_id. Migration 236.';
COMMENT ON COLUMN standard_classes.breed_association_id IS
    'Replaces show_type_id. Migration 236.';

INSERT INTO _migrations (name) VALUES ('236_breed_association_replaces_show_types.sql')
ON CONFLICT DO NOTHING;

COMMIT;
