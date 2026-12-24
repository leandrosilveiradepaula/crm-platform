-- Professional payouts (repasse): each month the CRM closes the sessions a professional attended, applies the
-- professional's percentage, alerts the professional on WhatsApp to issue the service invoice (NFS-e) and send it
-- back, and the Financeiro checks it and marks the payout as paid.
--  * professional_payouts: one row per professional and month (frozen values), the invoice file received on WhatsApp
--    (kept in the private bucket professional-invoices) and who marked it paid.
-- Server-only table: RLS on, no access for anon/authenticated; the application enforces the permission.
BEGIN;

CREATE TABLE public.professional_payouts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    professional_id text NOT NULL CHECK (char_length(professional_id) BETWEEN 1 AND 40),
    professional_name text NOT NULL CHECK (char_length(professional_name) BETWEEN 1 AND 120),
    period_start date NOT NULL CHECK (period_start = date_trunc('month', period_start)::date),
    sessions_count integer NOT NULL CHECK (sessions_count >= 0),
    unpriced_count integer NOT NULL DEFAULT 0 CHECK (unpriced_count >= 0),
    base_cents bigint NOT NULL CHECK (base_cents >= 0),
    percent numeric(5, 2) NOT NULL CHECK (percent BETWEEN 0 AND 100),
    amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
    status text NOT NULL DEFAULT 'waiting_invoice' CHECK (status IN ('waiting_invoice', 'invoice_received', 'paid')),
    alert_status text NOT NULL DEFAULT 'pending' CHECK (alert_status IN ('pending', 'sent', 'failed', 'no_phone')),
    alerted_at timestamptz,
    invoice_path text,
    invoice_mime text,
    invoice_message_id text,
    invoice_received_at timestamptz,
    paid_at timestamptz,
    paid_by uuid,
    paid_note text CHECK (paid_note IS NULL OR char_length(paid_note) <= 300),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT professional_payouts_period_unique UNIQUE (organization_id, professional_id, period_start),
    CONSTRAINT professional_payouts_invoice_message_unique UNIQUE (organization_id, invoice_message_id),
    CONSTRAINT professional_payouts_invoice_check CHECK (
        status = 'waiting_invoice' OR (invoice_path IS NOT NULL AND invoice_mime IS NOT NULL AND invoice_received_at IS NOT NULL)),
    CONSTRAINT professional_payouts_paid_check CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
    CONSTRAINT professional_payouts_path_check CHECK (
        invoice_path IS NULL OR invoice_path ~ ('^' || organization_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$'))
);
CREATE INDEX professional_payouts_period ON public.professional_payouts (organization_id, period_start DESC, status);
ALTER TABLE public.professional_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.professional_payouts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.professional_payouts TO service_role;

DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('professional-invoices', 'professional-invoices', false, 8388608,
            ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
        ON CONFLICT (id) DO UPDATE SET
            public = false,
            file_size_limit = 8388608,
            allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    END IF;
END $$;

COMMIT;
