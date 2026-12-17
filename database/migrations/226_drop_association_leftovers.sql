-- 226: Drop what migration 225 replaced -- the contract half of the
-- association-neutral release (741b5b2c, live 2026-12-16).
--
-- GaitDesk applies no association's rule book (2026-12-14). Migration 225 gave
-- association data generic names, and the release it shipped with maps none of
-- these, so nothing running reads or writes them:
--
-- * shows.apha_show_number (migration 010), shows.aqha_show_number (043) and
--   shows.apha_zone (119, with ck_shows_apha_zone): now shows.show_number and
--   shows.region.
-- * shows.show_category_id and the show_categories table (124): APHA's show
--   categories and the judge panels they allowed. Dropping the column drops
--   its foreign key; nothing else points at the table.
-- * entries.apha_division (010, with check_entries_apha_division): an entry's
--   division is its class's.
-- * exhibitors.apha_member_number / apha_member_expiry (010): every membership
--   is an exhibitor_registrations row (copied there by 117 and 225).
-- * horses.is_solid_paint_bred (010): a registration type is
--   horse_registrations.registration_type.
-- * users.aqha_management_workshop_completed_at (044): now
--   show_secretary_certifications.completed_on.
--
-- First 225's copies run again, for anything the release before it wrote to
-- the old columns while 225's was deploying. Each fills only what is still
-- empty and says how many rows it filled. A value somebody cleared since the
-- release comes back where the old column still holds one; that is the price
-- of not losing a write from the deploy window. Each copy is skipped once its
-- column is gone, so the migration re-runs cleanly. 225's "a show of type APHA
-- posts 7 places and breaks ties" is not run again: it was a starting answer,
-- not a copy, and an office may have changed it since.
--
-- A Solid Paint-Bred tick on a horse with no APHA registration has nowhere to
-- go (a registration needs a number) and is dropped with the column; the
-- notice counts them.
--
-- The two INSERTs name their ids rather than leave them to a default: where
-- the backend's create_all made exhibitor_registrations or
-- show_secretary_certifications before their migrations ran (031, 006), the
-- table has no default on id at all -- dev is like that.
--
-- Backward-incompatible on paper (DROP), and safe only because the release
-- running in production maps none of these: it ships after that release is
-- live, applied by hand (.claude/skills/release, Step 2b, Contract). Nothing
-- here uses CASCADE, so anything unexpected still depending on a column or the
-- table stops the migration and rolls it back whole.

BEGIN;

DO $$
DECLARE
    n integer;
BEGIN
    IF (SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'shows'
          AND column_name IN ('apha_show_number', 'aqha_show_number')) = 2 THEN
        UPDATE shows s SET show_number = CASE t.code
                WHEN 'APHA' THEN NULLIF(btrim(s.apha_show_number), '')
                WHEN 'AQHA' THEN NULLIF(btrim(s.aqha_show_number), '')
            END
        FROM show_types t
        WHERE t.id = s.show_type_id AND s.show_number IS NULL
          AND ((t.code = 'APHA' AND NULLIF(btrim(s.apha_show_number), '') IS NOT NULL)
            OR (t.code = 'AQHA' AND NULLIF(btrim(s.aqha_show_number), '') IS NOT NULL));
        GET DIAGNOSTICS n = ROW_COUNT;
        RAISE NOTICE '226: % show number(s) copied to shows.show_number', n;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'shows' AND column_name = 'apha_zone') THEN
        UPDATE shows SET region = apha_zone::text
        WHERE region IS NULL AND apha_zone IS NOT NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
        RAISE NOTICE '226: % zone(s) copied to shows.region', n;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'horses' AND column_name = 'is_solid_paint_bred') THEN
        UPDATE horse_registrations r SET registration_type = 'Solid Paint-Bred'
        FROM horses h, associations a
        WHERE h.id = r.horse_id AND a.id = r.association_id AND a.code = 'APHA'
          AND h.is_solid_paint_bred AND r.registration_type IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
        RAISE NOTICE '226: % Solid Paint-Bred registration type(s) copied', n;

        SELECT count(*) INTO n FROM horses h
        WHERE h.is_solid_paint_bred AND NOT EXISTS (
            SELECT 1 FROM horse_registrations r
            JOIN associations a ON a.id = r.association_id
            WHERE r.horse_id = h.id AND a.code = 'APHA'
        );
        RAISE NOTICE '226: % Solid Paint-Bred horse(s) have no APHA registration to carry it', n;
    END IF;

    IF (SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'exhibitors'
          AND column_name IN ('apha_member_number', 'apha_member_expiry')) = 2 THEN
        INSERT INTO exhibitor_registrations (id, exhibitor_id, association_id, member_number, expires_at)
        SELECT gen_random_uuid(), e.id, a.id, btrim(e.apha_member_number), e.apha_member_expiry
        FROM exhibitors e
        JOIN associations a ON a.code = 'APHA'
        WHERE NULLIF(btrim(e.apha_member_number), '') IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM exhibitor_registrations r
              WHERE r.exhibitor_id = e.id AND r.association_id = a.id
          );
        GET DIAGNOSTICS n = ROW_COUNT;
        RAISE NOTICE '226: % APHA membership(s) copied to exhibitor_registrations', n;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'users'
                 AND column_name = 'aqha_management_workshop_completed_at') THEN
        INSERT INTO show_secretary_certifications (id, user_id, association_id, completed_on)
        SELECT gen_random_uuid(), u.id, a.id, u.aqha_management_workshop_completed_at
        FROM users u
        JOIN associations a ON a.code = 'AQHA'
        WHERE u.aqha_management_workshop_completed_at IS NOT NULL
        ON CONFLICT (user_id, association_id) DO UPDATE
            SET completed_on = EXCLUDED.completed_on
            WHERE show_secretary_certifications.completed_on IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
        RAISE NOTICE '226: % workshop date(s) copied to show_secretary_certifications', n;
    END IF;
END $$;

-- Dropping a column drops the CHECKs and the foreign key on it.
ALTER TABLE shows DROP COLUMN IF EXISTS apha_show_number;
ALTER TABLE shows DROP COLUMN IF EXISTS aqha_show_number;
ALTER TABLE shows DROP COLUMN IF EXISTS apha_zone;
ALTER TABLE shows DROP COLUMN IF EXISTS show_category_id;
DROP TABLE IF EXISTS show_categories;

ALTER TABLE entries DROP COLUMN IF EXISTS apha_division;

ALTER TABLE exhibitors DROP COLUMN IF EXISTS apha_member_number;
ALTER TABLE exhibitors DROP COLUMN IF EXISTS apha_member_expiry;

ALTER TABLE horses DROP COLUMN IF EXISTS is_solid_paint_bred;

ALTER TABLE users DROP COLUMN IF EXISTS aqha_management_workshop_completed_at;

INSERT INTO _migrations (name) VALUES ('226_drop_association_leftovers.sql')
ON CONFLICT DO NOTHING;

COMMIT;
