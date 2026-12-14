-- Possible Pix receipts sent by patients in reply to an open monthly charge.
-- The attachment and extracted hints are private and server-only. Extraction
-- never confirms payment; Finance/Admin still check the bank statement.

CREATE TABLE public.monthly_pix_receipts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    message_external_id text NOT NULL CHECK (char_length(message_external_id) BETWEEN 1 AND 200),
    media_id text NOT NULL CHECK (char_length(media_id) BETWEEN 1 AND 200),
    channel text NOT NULL CHECK (channel IN ('whatsapp', 'whatsapp_evolution')),
    mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
    storage_path text,
    file_size bigint CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 8388608),
    ingest_status text NOT NULL DEFAULT 'pending' CHECK (ingest_status IN ('pending', 'stored', 'failed')),
    extraction_status text NOT NULL DEFAULT 'not_run' CHECK (extraction_status IN ('not_run', 'read', 'unavailable', 'failed')),
    is_pix_receipt boolean,
    extracted_amount_cents numeric CHECK (extracted_amount_cents IS NULL OR (extracted_amount_cents BETWEEN 1 AND 50000000000 AND extracted_amount_cents = trunc(extracted_amount_cents))),
    extracted_date date,
    extracted_txid text CHECK (extracted_txid IS NULL OR extracted_txid ~ '^[A-Za-z0-9]{1,25}$'),
    extracted_end_to_end_id text CHECK (extracted_end_to_end_id IS NULL OR extracted_end_to_end_id ~ '^[A-Za-z0-9]{10,100}$'),
    extracted_provider text CHECK (extracted_provider IS NULL OR extracted_provider IN ('anthropic', 'openai')),
    extracted_model text CHECK (extracted_model IS NULL OR char_length(extracted_model) BETWEEN 1 AND 100),
    extracted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    extracted_at timestamptz,
    received_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT monthly_pix_receipts_org_message_unique UNIQUE (organization_id, message_external_id),
    CONSTRAINT monthly_pix_receipts_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_pix_receipts_path_check CHECK (storage_path IS NULL OR (
        storage_path = organization_id::text || '/' || id::text ||
        CASE mime_type WHEN 'image/jpeg' THEN '.jpg' WHEN 'image/png' THEN '.png'
            WHEN 'image/webp' THEN '.webp' ELSE '.pdf' END
    )),
    CONSTRAINT monthly_pix_receipts_ingest_check CHECK (
        (ingest_status = 'pending' AND storage_path IS NULL AND file_size IS NULL)
        OR (ingest_status = 'stored' AND storage_path IS NOT NULL AND file_size IS NOT NULL)
        OR ingest_status = 'failed'
    ),
    CONSTRAINT monthly_pix_receipts_extraction_check CHECK (
        (extraction_status = 'read' AND is_pix_receipt IS NOT NULL AND extracted_by IS NOT NULL AND extracted_at IS NOT NULL)
        OR (extraction_status <> 'read' AND is_pix_receipt IS NULL AND extracted_amount_cents IS NULL
            AND extracted_date IS NULL AND extracted_txid IS NULL AND extracted_end_to_end_id IS NULL
            AND extracted_provider IS NULL AND extracted_model IS NULL AND extracted_by IS NULL AND extracted_at IS NULL)
    )
);

CREATE INDEX monthly_pix_receipts_org_received
    ON public.monthly_pix_receipts (organization_id, received_at DESC, id DESC);
CREATE INDEX monthly_pix_receipts_org_charge
    ON public.monthly_pix_receipts (organization_id, charge_id, received_at DESC);

ALTER TABLE public.monthly_pix_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_pix_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.monthly_pix_receipts TO service_role;

COMMENT ON TABLE public.monthly_pix_receipts IS
    'Private WhatsApp Pix evidence. AI extraction is a suggestion only; a Finance/Admin user must confirm the bank credit separately.';

-- Private bucket: no browser policies. Files are read through short signed
-- URLs only after the server checks the current Finance/Admin permission.
DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('monthly-pix-receipts', 'monthly-pix-receipts', false, 8388608,
            ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
        ON CONFLICT (id) DO UPDATE SET
            public = false,
            file_size_limit = 8388608,
            allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    END IF;
END $$;
