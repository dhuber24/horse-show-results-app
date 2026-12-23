-- 237: a membership type and a rider card may share a name (2026-12-22, the
-- owner: "there could be a base membership of Amateur, as well as a Rider Card
-- of Amateur").
--
-- `association_cards` holds both of an association's lists: the types of base
-- membership it sells (kind 'membership') and the rider cards it issues (kind
-- 'card'). Migration 230 made a name unique per association across the two,
-- so the admin's Breed Associations page refused a card called Amateur where a
-- type was already called Amateur. A name is now once per association and
-- kind. Every picker offers one kind, and a membership stores its type and its
-- card in columns of their own, so nothing reads a name as one row or the
-- other. Two cards of one name still could not be told apart, so they stay
-- refused (`association_lists.check_name_free`, case and spacing aside).
--
-- Backward-compatible and idempotent: the new constraint only allows more than
-- the old one, and the release running before this one checks names across
-- both kinds itself. Migrate production first, then push: the new code passes
-- a card named as a type is, which the old constraint would refuse with a 500.

BEGIN;

ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS uq_association_cards_association_name;
ALTER TABLE association_cards DROP CONSTRAINT IF EXISTS uq_association_cards_association_kind_name;
ALTER TABLE association_cards ADD CONSTRAINT uq_association_cards_association_kind_name
    UNIQUE (association_id, kind, name);

INSERT INTO _migrations (name) VALUES ('237_association_card_names_per_kind.sql')
ON CONFLICT DO NOTHING;

COMMIT;
