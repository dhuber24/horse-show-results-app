-- Bulk-add shows.
-- breed_association_id is looked up by code (APHA / AQHA); NULL is an Open show
-- (migration 236).
-- venue_id is looked up by venue name; leave NULL if venue row is absent.

INSERT INTO shows (name, venue, venue_id, breed_association_id, start_date, end_date, status)
VALUES
    -- ('Spring Classic',  'Main Arena', (SELECT id FROM venues WHERE name = 'Main Arena'), (SELECT id FROM associations WHERE code = 'APHA' AND association_type = 'breed'), '2026-05-01', '2026-05-03', 'PUBLISHED'),
    -- ('Summer Open',     'North Barn', (SELECT id FROM venues WHERE name = 'North Barn'), NULL, '2026-07-10', '2026-07-12', 'DRAFT'),
    (NULL, NULL, NULL, NULL, NULL, NULL, NULL) -- placeholder: remove this line before running
;
