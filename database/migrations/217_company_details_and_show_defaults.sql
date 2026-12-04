-- 217: My Company in tabs -- the company's own details, its card on each of
-- its people, and the settings every new show of its starts with.
--
-- My Company was one long page: the plan, the staff, the crew, the
-- cancellation policy, GaitDesk's invoices and the Stripe account, one under
-- the other. It is four tabs now (Details, Staff, Show Settings,
-- Subscription), and three of them needed somewhere to keep what they show.
--
--   show_companies.contact_*     who to ask for at the company: the owner,
--                                club president or office manager. Free text,
--                                because they need not have a GaitDesk
--                                account (a club's president rarely does)
--   show_companies.phone/email/website
--                                the office's own, as it prints them
--   show_companies.mailing_*     where post reaches it
--   show_companies.billing_*     where a bill goes, when that is somewhere
--                                else (`billing_same_as_mailing`, true by
--                                default, says it is not). `billing_email`
--                                also gets GaitDesk's invoices, beside the
--                                show managers who always have
--
--   show_company_people          the company's own card on one of its staff
--                                or crew: a phone, an address, an emergency
--                                contact and notes, typed by the company.
--                                Not the person's profile -- a company adds
--                                somebody by email without asking them
--                                (migration 169), so reading what they keep
--                                on their own profile would hand any new
--                                company the phone number of anybody whose
--                                email it knew. Keyed on the person, not the
--                                membership, so somebody who leaves and comes
--                                back keeps their card
--
--   show_company_show_defaults   what a new show of the company's starts with,
--                                one row per company; no row is the app's own
--                                defaults, which are the column defaults here
--                                and on `shows`. **Copied onto a show when it
--                                is created and never read again**: a show's
--                                setup changes its own copy, and changing a
--                                default changes no show that exists. NULL in
--                                `self_entry_closes` / `entry_deadline_days_before`
--                                means "ask each time", as Step 1 always has
--
-- Constraints are separate statements, named as in models.py, because the
-- backend's create_all can make the new tables first (migrations 087-089).
-- New nullable or defaulted columns and new tables: backward-compatible, so
-- production first, then the code.

BEGIN;

-- ── The company's details ──────────────────────────────────────────────────

ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS contact_name TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS contact_title TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS contact_email TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS contact_phone TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS website TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS mailing_address TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS mailing_city TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS mailing_state TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS mailing_zip TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_same_as_mailing BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_name TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_address TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_city TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_state TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_zip TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS billing_email TEXT;
ALTER TABLE show_companies ADD COLUMN IF NOT EXISTS details_updated_at TIMESTAMPTZ;

-- ── The company's card on each of its people ───────────────────────────────

CREATE TABLE IF NOT EXISTS show_company_people (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES show_companies(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT,
    address TEXT,
    city TEXT,
    state TEXT,
    zip TEXT,
    emergency_contact_name TEXT,
    emergency_contact_phone TEXT,
    notes TEXT,
    updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE show_company_people DROP CONSTRAINT IF EXISTS uq_show_company_people;
ALTER TABLE show_company_people ADD CONSTRAINT uq_show_company_people UNIQUE (company_id, user_id);

-- ── What a new show starts with ────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS show_company_show_defaults (
    company_id UUID PRIMARY KEY REFERENCES show_companies(id) ON DELETE CASCADE,
    back_number_per TEXT NOT NULL DEFAULT 'exhibitor',
    self_entry_closes TEXT,
    self_entry_days_before INTEGER,
    entry_deadline_days_before INTEGER,
    requires_coggins BOOLEAN NOT NULL DEFAULT true,
    requires_health_certificate BOOLEAN NOT NULL DEFAULT false,
    health_certificate_valid_days INTEGER NOT NULL DEFAULT 30,
    requires_vaccination BOOLEAN NOT NULL DEFAULT false,
    vaccination_valid_days INTEGER NOT NULL DEFAULT 365,
    vaccination_notes TEXT,
    requires_physical_document_check BOOLEAN NOT NULL DEFAULT true,
    requires_membership_card_check BOOLEAN NOT NULL DEFAULT true,
    requires_horse_age_check BOOLEAN NOT NULL DEFAULT true,
    requires_registration_papers_check BOOLEAN NOT NULL DEFAULT true,
    shavings_ban_outside BOOLEAN NOT NULL DEFAULT false,
    stall_per_horse_required BOOLEAN NOT NULL DEFAULT false,
    stall_inspection_required BOOLEAN NOT NULL DEFAULT false,
    stall_inspection_fee_cents INTEGER,
    stall_groups_enabled BOOLEAN NOT NULL DEFAULT false,
    public_notes TEXT,
    updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_company_defaults_back_number_per;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_company_defaults_back_number_per
    CHECK (back_number_per IN ('exhibitor', 'horse', 'pair'));

-- `show_start` is not offered any more (migration 206), so it is no default.
ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_company_defaults_self_entry_closes;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_company_defaults_self_entry_closes
    CHECK (self_entry_closes IS NULL OR self_entry_closes IN ('class_start', 'office_only', 'on_date'));

-- An `on_date` default is a number of days before the first day, since the
-- date itself belongs to one show.
ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_company_defaults_self_entry_days;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_company_defaults_self_entry_days
    CHECK (
        (self_entry_closes = 'on_date' AND self_entry_days_before BETWEEN 0 AND 365)
        OR (self_entry_closes IS DISTINCT FROM 'on_date' AND self_entry_days_before IS NULL)
    );

ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_company_defaults_entry_deadline_days;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_company_defaults_entry_deadline_days
    CHECK (entry_deadline_days_before IS NULL OR entry_deadline_days_before BETWEEN 0 AND 365);

ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_company_defaults_valid_days;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_company_defaults_valid_days
    CHECK (
        health_certificate_valid_days BETWEEN 1 AND 3650
        AND vaccination_valid_days BETWEEN 1 AND 3650
    );

-- As on `shows` (migration 209).
ALTER TABLE show_company_show_defaults DROP CONSTRAINT IF EXISTS ck_company_defaults_inspection_fee;
ALTER TABLE show_company_show_defaults ADD CONSTRAINT ck_company_defaults_inspection_fee
    CHECK (stall_inspection_fee_cents IS NULL OR stall_inspection_fee_cents BETWEEN 1 AND 10000000);

INSERT INTO _migrations (name) VALUES ('217_company_details_and_show_defaults.sql')
ON CONFLICT DO NOTHING;

COMMIT;
