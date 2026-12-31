-- 256: a show runs under as many breed associations as the office picks (the owner's
-- request, 2026-12-29: "there are times when organizations put on shows for two
-- breeds and maybe even one or more clubs in the same show").
--
-- Until now a show had one, shows.breed_association_id (migration 236). Each show's
-- breed associations are now rows here, in the order they came to the show, each with
-- the number and the region or zone that association gave it: APHA's number is not
-- AQHA's. Clubs stay where they are, in show_sanctioning.
--
-- shows.breed_association_id, show_number and region stay, holding the first one's,
-- and the server keeps the two in step (`breed_associations.set_breeds`). A show whose
-- column names another than its first row was changed by the release before this one,
-- and the column is believed (`breed_associations.show_breeds`). So nothing here has to
-- be repeated for rows written while production is being released.
--
-- A show's division now says which of them it is (divisions.association_id): APHA's
-- Amateur and AQHA's are two divisions on a show under both, and a class built in one
-- of them is that association's, for its judges, its reports and its export, whether
-- or not it has a code. NULL on every division there is, which reads as before.
--
-- A new table with its backfill, and a nullable column: idempotent and
-- backward-compatible. Migrate production first, then push.

BEGIN;

CREATE TABLE IF NOT EXISTS show_breed_associations (
    show_id        UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    association_id UUID NOT NULL REFERENCES associations(id),
    sort_order     SMALLINT NOT NULL DEFAULT 0,
    show_number    TEXT,
    region         TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (show_id, association_id)
);

CREATE INDEX IF NOT EXISTS idx_show_breed_associations_association
    ON show_breed_associations (association_id);

COMMENT ON TABLE show_breed_associations IS
    'The breed associations a show runs under, picked on Step 1; none is an Open show. The first is also shows.breed_association_id. Migration 256.';
COMMENT ON COLUMN show_breed_associations.sort_order IS
    'The order they came to the show in. The first is the one on the show''s own row, and the one a plainly named division or class is taken to be of where the show does not say.';
COMMENT ON COLUMN show_breed_associations.show_number IS
    'The number this association gave the show.';
COMMENT ON COLUMN show_breed_associations.region IS
    'The show''s region or zone, as this association writes it.';

INSERT INTO show_breed_associations (show_id, association_id, show_number, region)
SELECT s.id, s.breed_association_id, s.show_number, s.region
  FROM shows s
 WHERE s.breed_association_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM show_breed_associations b WHERE b.show_id = s.id)
ON CONFLICT DO NOTHING;

ALTER TABLE divisions
    ADD COLUMN IF NOT EXISTS association_id UUID REFERENCES associations(id) ON DELETE SET NULL;

COMMENT ON COLUMN divisions.association_id IS
    'The breed association whose division this is, where it came from that association''s list; NULL is nobody''s in particular. Migration 256.';

COMMENT ON COLUMN shows.breed_association_id IS
    'The first of the show''s breed associations (show_breed_associations, migration 256); NULL is an Open show. Migration 236.';

INSERT INTO _migrations (name) VALUES ('256_show_breed_associations.sql')
ON CONFLICT DO NOTHING;

COMMIT;
