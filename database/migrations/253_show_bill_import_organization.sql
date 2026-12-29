-- 253: which organization a show bill was uploaded for (the owner's request,
-- 2026-12-28: "the wizard doesn't ask me to select what organization I am
-- setting up the show for").
--
-- New Show asks that first now, whichever way the show is then set up. A read
-- takes minutes, and its page is come back to later from the list of shows, so
-- the answer is kept with the upload rather than asked a second time.
--
-- NULL on an upload from before this; its page asks. SET NULL, as on shows:
-- deleting an organization keeps what was uploaded for it.
--
-- Additive: production database first, then the code.

BEGIN;

ALTER TABLE show_bill_imports
    ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES show_companies(id) ON DELETE SET NULL;

COMMENT ON COLUMN show_bill_imports.company_id IS
    'The organization the show is for, picked on New Show before the upload. The confirm page starts from it and may change it. NULL: asked there. Migration 253.';

INSERT INTO _migrations (name) VALUES ('253_show_bill_import_organization.sql')
ON CONFLICT DO NOTHING;

COMMIT;
