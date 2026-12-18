-- 230: The card an exhibitor holds with each association (2026-12-17, the
-- owner's request). Adding a membership to a profile now asks which card it
-- is -- AQHA General, Amateur or Youth; APHA Amateur Walk-Trot; NRHA Non Pro --
-- so the show office sees the exact card, not just "a member".
--
-- * associations: PtHA and NRHA, which had no row. PtHA is a breed registry;
--   NRHA a club, as NSBA is: it sanctions classes and registers no breed.
-- * association_cards: each association's own list, as its own pages give it
--   (checked 2026-12-17), including the levels a rider files for each year
--   (AQHA Level 1) or earns by points (ApHC novice). `rider_status` is which of
--   the three rider statuses (migration 229) a card counts as -- NULL for a
--   card nobody rides on (NRHA General, Associate). No rule reads it yet: the
--   organizer will choose what to enforce from these cards later.
-- * exhibitor_registrations / show_registration_memberships: `card_id`, one of
--   that association's cards, or `card_name`, typed, for a body with no list
--   (NSBA, WSCA, a saddle club). One or the other, never both.
--
-- Replaces the Competition Cards box (migration 134, free text since 225).
-- Each exhibitor's latest card for an association moves onto that
-- membership -- the profile's, and every show's copy of it -- where it has
-- none yet. A card whose membership was removed stays behind: the exhibitor
-- took the membership off. The old table stays until a later migration drops
-- it, after copying again whatever was added before this release reached
-- production (the 225/226 pattern).
--
-- Backward-compatible: two association rows, a new table, nullable columns.

BEGIN;

INSERT INTO associations (code, name, association_type)
VALUES ('PtHA', 'Pinto Horse Association of America', 'breed'),
       ('NRHA', 'National Reining Horse Association', 'club')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS association_cards (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    association_id UUID NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,
    rider_status   TEXT,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    is_active      BOOLEAN NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Each its own statement, so a table `create_all` made first still gets its
-- defaults and constraints.
ALTER TABLE association_cards ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE association_cards ALTER COLUMN sort_order SET DEFAULT 0;
ALTER TABLE association_cards ALTER COLUMN is_active SET DEFAULT true;
ALTER TABLE association_cards ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS uq_association_cards_association_name;
ALTER TABLE association_cards ADD CONSTRAINT uq_association_cards_association_name
    UNIQUE (association_id, name);
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS ck_association_cards_rider_status;
ALTER TABLE association_cards ADD CONSTRAINT ck_association_cards_rider_status
    CHECK (rider_status IS NULL OR rider_status IN ('youth', 'amateur', 'open'));
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS ck_association_cards_name;
ALTER TABLE association_cards ADD CONSTRAINT ck_association_cards_name
    CHECK (length(btrim(name)) BETWEEN 1 AND 60);

INSERT INTO association_cards (association_id, name, rider_status, sort_order)
SELECT a.id, v.name, v.rider_status, v.sort_order
FROM associations a
JOIN (VALUES
    -- aqha.com: Amateur is an upgrade on a General or Lifetime membership;
    -- Level 1 is an application filed each year.
    ('AQHA', 'General',           'open',    10),
    ('AQHA', 'Amateur',           'amateur', 20),
    ('AQHA', 'Level 1 Amateur',   'amateur', 30),
    ('AQHA', 'Youth',             'youth',   40),
    ('AQHA', 'Level 1 Youth',     'youth',   50),
    -- apha.com: Individual and Youth (AjPHA) memberships, and the cards on
    -- top of them. An amateur holds one amateur card at a time.
    ('APHA', 'Individual',        'open',    10),
    ('APHA', 'Amateur',           'amateur', 20),
    ('APHA', 'Novice Amateur',    'amateur', 30),
    ('APHA', 'Amateur Walk-Trot', 'amateur', 40),
    ('APHA', 'Youth',             'youth',   50),
    ('APHA', 'Novice Youth',      'youth',   60),
    ('APHA', 'Youth Walk-Trot',   'youth',   70),
    -- pinto.org lists the same seven, novice second.
    ('PtHA', 'Individual',        'open',    10),
    ('PtHA', 'Amateur',           'amateur', 20),
    ('PtHA', 'Amateur Novice',    'amateur', 30),
    ('PtHA', 'Amateur Walk-Trot', 'amateur', 40),
    ('PtHA', 'Youth',             'youth',   50),
    ('PtHA', 'Youth Novice',      'youth',   60),
    ('PtHA', 'Youth Walk-Trot',   'youth',   70),
    -- appaloosa.com: Non-Pro, not Amateur -- an enrollment on the membership.
    -- Novice is earned by points, and ApHC checks it.
    ('ApHC', 'Individual',        'open',    10),
    ('ApHC', 'Non-Pro',           'amateur', 20),
    ('ApHC', 'Novice Non-Pro',    'amateur', 30),
    ('ApHC', 'Youth',             'youth',   40),
    ('ApHC', 'Novice Youth',      'youth',   50),
    -- nrha.com (2026 application): General shows no horse as a rider;
    -- Associate rides only entry-level (Category 10) classes.
    ('NRHA', 'Professional',      'open',    10),
    ('NRHA', 'Non Pro',           'amateur', 20),
    ('NRHA', 'Youth',             'youth',   30),
    ('NRHA', 'Youth Non Pro',     'youth',   40),
    ('NRHA', 'General',           NULL,      50),
    ('NRHA', 'Associate',         NULL,      60)
) AS v(code, name, rider_status, sort_order) ON v.code = a.code
ON CONFLICT (association_id, name) DO NOTHING;

ALTER TABLE exhibitor_registrations ADD COLUMN IF NOT EXISTS card_id UUID
    REFERENCES association_cards(id) ON DELETE SET NULL;
ALTER TABLE exhibitor_registrations ADD COLUMN IF NOT EXISTS card_name TEXT;
ALTER TABLE exhibitor_registrations DROP CONSTRAINT IF EXISTS ck_exhibitor_registrations_card;
ALTER TABLE exhibitor_registrations ADD CONSTRAINT ck_exhibitor_registrations_card
    CHECK ((card_id IS NULL OR card_name IS NULL)
           AND (card_name IS NULL OR length(btrim(card_name)) BETWEEN 1 AND 60));

ALTER TABLE show_registration_memberships ADD COLUMN IF NOT EXISTS card_id UUID
    REFERENCES association_cards(id) ON DELETE SET NULL;
ALTER TABLE show_registration_memberships ADD COLUMN IF NOT EXISTS card_name TEXT;
ALTER TABLE show_registration_memberships DROP CONSTRAINT IF EXISTS ck_show_registration_memberships_card;
ALTER TABLE show_registration_memberships ADD CONSTRAINT ck_show_registration_memberships_card
    CHECK ((card_id IS NULL OR card_name IS NULL)
           AND (card_name IS NULL OR length(btrim(card_name)) BETWEEN 1 AND 60));

-- The Competition Cards box, folded in. One card per exhibitor and
-- association: the latest year, then the latest filed; where those tie, the
-- narrower card (walk-trot, then novice) over the plain one.
CREATE TEMP TABLE _latest_cards ON COMMIT DROP AS
WITH keyed AS (
    SELECT c.exhibitor_id,
           c.association_id,
           btrim(c.division) AS kind,
           -- Matched as `card_kind_key` matches: lower case, letters and
           -- digits only. The age band on APHA's old 11-18 walk-trot code is
           -- not part of the card's name.
           regexp_replace(
               regexp_replace(lower(c.division), '[^0-9a-z]+', '', 'g'),
               '^youthwalktrot(1118|510)$', 'youthwalktrot'
           ) AS kind_key,
           c.valid_year,
           c.created_at
    FROM exhibitor_competition_cards c
    WHERE btrim(c.division) <> ''
), ranked AS (
    SELECT k.*,
           row_number() OVER (
               PARTITION BY k.exhibitor_id, k.association_id
               ORDER BY k.valid_year DESC,
                        k.created_at DESC NULLS LAST,
                        CASE WHEN k.kind_key LIKE '%walktrot%' THEN 0
                             WHEN k.kind_key LIKE '%novice%' THEN 1
                             ELSE 2 END,
                        k.kind_key
           ) AS rn
    FROM keyed k
)
SELECT r.exhibitor_id,
       r.association_id,
       ac.id AS card_id,
       -- No list for this body, or no card of that name on it: the name as
       -- the old box showed it, an old upper-case code as words.
       CASE WHEN ac.id IS NOT NULL THEN NULL
            WHEN r.kind = upper(r.kind) AND r.kind <> lower(r.kind)
                THEN left(btrim(initcap(regexp_replace(r.kind, '_+', ' ', 'g'))), 60)
            ELSE left(r.kind, 60)
       END AS card_name
FROM ranked r
LEFT JOIN association_cards ac
       ON ac.association_id = r.association_id
      AND regexp_replace(lower(ac.name), '[^0-9a-z]+', '', 'g') = r.kind_key
WHERE r.rn = 1;

UPDATE exhibitor_registrations reg
SET card_id = l.card_id,
    card_name = l.card_name
FROM _latest_cards l
WHERE reg.exhibitor_id = l.exhibitor_id
  AND reg.association_id = l.association_id
  AND reg.card_id IS NULL
  AND reg.card_name IS NULL;

UPDATE show_registration_memberships m
SET card_id = l.card_id,
    card_name = l.card_name
FROM show_registration_profiles p, _latest_cards l
WHERE m.registration_id = p.id
  AND p.exhibitor_id = l.exhibitor_id
  AND m.association_id = l.association_id
  AND m.card_id IS NULL
  AND m.card_name IS NULL;

INSERT INTO _migrations (name) VALUES ('230_membership_cards.sql')
ON CONFLICT DO NOTHING;

COMMIT;
