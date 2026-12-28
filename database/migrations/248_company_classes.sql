-- 248: an organization's own class list (the owner, 2026-12-27): a Classes tab
-- on Divisions & Events, where the organization chooses the classes that are
-- standard at every show it puts on, built from its own divisions and events or
-- added from APHA's class list with APHA's code.
--
-- One row per class: its name, the organization's division and event it is in,
-- and, where it came from an association's list, whose and which code. They have
-- no day. A new show of one day starts with a copy of them
-- (`backend/company_classes.py`), and a longer one is offered them in its Class
-- Builder, where the office gives each its day
-- (`backend/company_classes_on_show.py`). Changing the list changes no class
-- already on a show.
--
-- Removing a division or an event from the organization's lists takes its
-- classes with it. The code is kept as text beside the association, as
-- class_associations keeps a show's: the association's list is versioned, and
-- its row ids change each year.
--
-- Backward-compatible and idempotent: one new table. Defaults, constraints and
-- indexes are separate statements, named as in models.py, because the backend's
-- create_all can make the table first. Migrate production first, then push.

BEGIN;

CREATE TABLE IF NOT EXISTS company_classes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    company_division_id UUID NOT NULL REFERENCES company_divisions(id) ON DELETE CASCADE,
    company_discipline_id UUID NOT NULL REFERENCES company_disciplines(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    association_id UUID REFERENCES associations(id) ON DELETE SET NULL,
    association_class_code TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE company_classes ALTER COLUMN id SET DEFAULT gen_random_uuid();

-- A show runs one class of a name a day, and these can all go on one day.
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_classes_name
    ON company_classes (company_id, lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS uq_company_classes_code
    ON company_classes (company_id, association_id, association_class_code)
    WHERE association_class_code IS NOT NULL;

COMMENT ON TABLE company_classes IS
    'The classes every show of an organization starts from. They have no day: a one-day show starts with a copy, and a longer one is offered them in its Class Builder. Migration 248.';
COMMENT ON COLUMN company_classes.association_class_code IS
    'The class''s code on association_id''s list, for one added from it. A new show gets it only where it runs under that association and the list still has it.';

INSERT INTO _migrations (name) VALUES ('248_company_classes.sql')
ON CONFLICT DO NOTHING;

COMMIT;
