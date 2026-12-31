-- 266: how an association lays out its class list, learned from an admin's answers (the
-- owner, 2026-12-31: a PDF reader for the class uploader that "can scan any format and
-- learn each associations format", with free Python packages and no AI).
--
-- association_class_imports.layout is what the reader was told about the PDF an import
-- came from (`Layout`, `backend/imports/pdf_layout.py`): which division each heading is,
-- what its codes look like, and what to do with a code printed twice or misprinted. An
-- association's latest import that has one is what its next PDF is read with. NULL for a
-- CSV, and for a PDF its own reader read (APHA, AQHA, PtHA).
--
-- A nullable column: backward-compatible. Migrate production first, then push.

BEGIN;

ALTER TABLE association_class_imports ADD COLUMN IF NOT EXISTS layout JSONB;

COMMENT ON COLUMN association_class_imports.layout IS 'What the admin answered about how this PDF is laid out (migration 266); the latest one is what the association''s next PDF is read with. NULL: a CSV, or a PDF with a reader of its own.';

INSERT INTO _migrations (name) VALUES ('266_class_list_layouts.sql')
ON CONFLICT DO NOTHING;

COMMIT;
