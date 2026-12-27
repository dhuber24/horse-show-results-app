-- 244: one horse per registration number, however the number is written
-- (2026-12-24, the owner: "I want to prevent duplicates, based on registration
-- number for an association").
--
-- Migration 034 made a number unique within its association, letter for letter.
-- So 01234567, as APHA prints it, and 1234567, as the same horse is filed here,
-- were two numbers, and one horse could be on file twice.
--
-- The index compares a number's letters and digits, in capitals and without
-- leading zeros (`number_key` in backend/horse_numbers.py). A letter in front
-- still counts: X0123456 and 123456 are two horses. Text with no number in it,
-- such as "pending", is outside the rule; the app no longer saves any.
--
-- It takes the place of 034's constraint, which refused nothing this does not.
-- If one number is already on two horses, nothing changes and the message names
-- them: only a person can say which horse should keep it.
--
-- Backward-compatible: the release before this one already answers a refused
-- number. Migrate production first, then push.

BEGIN;

DO $$
DECLARE
    twice text;
BEGIN
    SELECT string_agg(horses, '; ' ORDER BY horses) INTO twice
    FROM (
        SELECT a.code || ': '
               || string_agg(r.registration_number || ' (' || h.name || ')', ' and ' ORDER BY h.name, h.id) AS horses
        FROM horse_registrations r
        JOIN associations a ON a.id = r.association_id
        JOIN horses h ON h.id = r.horse_id
        WHERE r.registration_number ~ '[1-9]'
        GROUP BY a.id, a.code,
                 regexp_replace(upper(regexp_replace(r.registration_number, '[^A-Za-z0-9]', '', 'g')), '^([A-Z]*)0+', '\1')
        HAVING count(*) > 1
    ) same_number;
    IF twice IS NOT NULL THEN
        RAISE EXCEPTION 'The same registration number is on more than one horse. Remove it from the wrong one on its admin page, then run this again. %', twice;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_horse_registrations_number
    ON horse_registrations (
        association_id,
        (regexp_replace(upper(regexp_replace(registration_number, '[^A-Za-z0-9]', '', 'g')), '^([A-Z]*)0+', '\1'))
    )
    WHERE registration_number ~ '[1-9]';

ALTER TABLE horse_registrations DROP CONSTRAINT IF EXISTS uq_horse_registrations_association_number;

INSERT INTO _migrations (name) VALUES ('244_one_horse_per_number.sql')
ON CONFLICT DO NOTHING;

COMMIT;
