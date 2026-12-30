-- WhatsApp usernames, message count and written authorization for minors.
BEGIN;

-- A person may hide the phone number: WhatsApp then identifies them only by a business-scoped user ID.
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS wa_user_id text
    CONSTRAINT omnichannel_conversations_wa_user_check CHECK (wa_user_id IS NULL OR char_length(wa_user_id) BETWEEN 4 AND 160);
CREATE INDEX IF NOT EXISTS idx_omni_conversations_wa_user
    ON public.omnichannel_conversations (organization_id, wa_user_id) WHERE wa_user_id IS NOT NULL;

-- One row per message Meta priced, from the delivery webhook. A hash and Meta's labels only; no name, phone or text.
-- Meta's message IDs can embed the recipient's number, and these rows outlive a patient's erasure.
CREATE TABLE public.whatsapp_message_charges (
    organization_id uuid NOT NULL,
    message_hash text NOT NULL CHECK (message_hash ~ '^[0-9a-f]{64}$'),
    category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 40),
    pricing_type text NOT NULL CHECK (char_length(pricing_type) BETWEEN 1 AND 40),
    subtype text CHECK (subtype IS NULL OR char_length(subtype) BETWEEN 1 AND 40),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, message_hash)
);
CREATE INDEX whatsapp_message_charges_occurred ON public.whatsapp_message_charges (organization_id, occurred_at);

ALTER TABLE public.whatsapp_message_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_message_charges FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.whatsapp_message_charges TO service_role;

-- Birth date of the patient and, for a minor, the guardian's written authorization.
CREATE TABLE public.patient_minor_records (
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    birth_date date NOT NULL CHECK (birth_date >= DATE '1900-01-01'),
    guardian_name text CHECK (guardian_name IS NULL OR char_length(guardian_name) BETWEEN 1 AND 200),
    guardian_relationship text CHECK (guardian_relationship IS NULL OR char_length(guardian_relationship) BETWEEN 1 AND 40),
    signed_on date,
    authorized_by uuid,
    authorized_at timestamptz,
    storage_path text,
    mime_type text CHECK (mime_type IS NULL OR mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
    file_size integer CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 4194304),
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, lead_id),
    CONSTRAINT patient_minor_records_lead_fkey FOREIGN KEY (lead_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    -- An authorization is complete or absent.
    CONSTRAINT patient_minor_records_authorization_check CHECK (
        num_nonnulls(guardian_name, signed_on, authorized_by, authorized_at) IN (0, 4)
        AND (authorized_at IS NOT NULL OR (guardian_relationship IS NULL AND storage_path IS NULL))),
    CONSTRAINT patient_minor_records_file_check CHECK (num_nonnulls(storage_path, mime_type, file_size) IN (0, 3)),
    CONSTRAINT patient_minor_records_path_check CHECK (
        storage_path IS NULL OR storage_path LIKE organization_id::text || '/' || lead_id::text || '/%')
);

ALTER TABLE public.patient_minor_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_minor_records FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_minor_records TO service_role;

-- Private bucket: no browser policies. Files are read through short signed URLs only after the server checks the permission.
DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('patient-consents', 'patient-consents', false, 4194304,
            ARRAY['image/jpeg', 'image/png', 'application/pdf'])
        ON CONFLICT (id) DO UPDATE SET
            public = false,
            file_size_limit = 4194304,
            allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'application/pdf'];
    END IF;
END $$;

COMMIT;
