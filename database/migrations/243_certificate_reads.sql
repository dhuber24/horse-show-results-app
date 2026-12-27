-- 243: a horse's registration certificate, read by AI as it is added
-- (2026-12-24, the owner: "The GaitDesk admin will control which breed
-- association to enable the AI reader for").
--
-- `associations.reads_certificates` is the admin's switch, on the Breed
-- Associations page. Off for every association until the admin turns it on, and
-- it can be turned on only where a reader has been built
-- (`backend/extraction/certificates`).
--
-- `certificate_reads` is one certificate an exhibitor uploaded while adding a
-- horse, and what was read off it: `extracted` is the read and `accepted` is
-- what the horse was saved with, so the fields a reader gets wrong can be
-- counted by association. `horse_id` is NULL until Create Horse.
--
-- `certificate_read_files` holds its pages until then. Creating the horse moves
-- them to `horse_documents` in the same transaction, so a horse is never saved
-- without the certificate it was read from. Pages no horse was made from are
-- deleted after a week (`certificate_reads.py`), and the read's row stays,
-- emptied of what it read.
--
-- `horse_documents.association_id` says which registry a certificate is from,
-- for a horse with papers from two. NULL on everything uploaded before, and on
-- health paperwork.
--
-- Backward-compatible and idempotent: two new tables, a defaulted column and a
-- nullable one. Migrate production first, then push.

BEGIN;

ALTER TABLE associations ADD COLUMN IF NOT EXISTS reads_certificates boolean NOT NULL DEFAULT false;

ALTER TABLE horse_documents ADD COLUMN IF NOT EXISTS association_id uuid;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'horse_documents_association_id_fkey') THEN
        ALTER TABLE horse_documents
            ADD CONSTRAINT horse_documents_association_id_fkey
            FOREIGN KEY (association_id) REFERENCES associations(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS certificate_reads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exhibitor_id uuid NOT NULL REFERENCES exhibitors(id) ON DELETE CASCADE,
    association_id uuid NOT NULL REFERENCES associations(id) ON DELETE CASCADE,
    horse_id uuid REFERENCES horses(id) ON DELETE SET NULL,
    uploaded_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    status text NOT NULL,
    extracted jsonb,
    accepted jsonb,
    error_message text,
    model text,
    input_tokens integer,
    output_tokens integer,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS certificate_read_files (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    certificate_read_id uuid NOT NULL REFERENCES certificate_reads(id) ON DELETE CASCADE,
    page_order integer NOT NULL DEFAULT 0,
    original_filename text NOT NULL,
    mime_type text NOT NULL,
    file_size integer NOT NULL,
    file_data bytea NOT NULL
);

-- `create_all` may have made the tables first, without these defaults.
ALTER TABLE certificate_reads ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE certificate_reads ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE certificate_read_files ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE certificate_read_files ALTER COLUMN page_order SET DEFAULT 0;

CREATE INDEX IF NOT EXISTS ix_certificate_reads_exhibitor_created
    ON certificate_reads (exhibitor_id, created_at);
CREATE INDEX IF NOT EXISTS ix_certificate_read_files_read
    ON certificate_read_files (certificate_read_id);

INSERT INTO _migrations (name) VALUES ('243_certificate_reads.sql')
ON CONFLICT DO NOTHING;

COMMIT;
