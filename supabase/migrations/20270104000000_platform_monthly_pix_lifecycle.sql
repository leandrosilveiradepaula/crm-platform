-- Idempotent outbound receipts and one-shot D+1 reminders. Provider calls are
-- always made after claiming a row, outside of database transactions.
CREATE TABLE public.monthly_pix_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    delivery_type text NOT NULL CHECK (delivery_type IN ('receipt', 'reminder')),
    idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 160),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'suppressed', 'needs_review', 'failed')),
    detail text CHECK (detail IS NULL OR char_length(detail) <= 120),
    provider_message_id text CHECK (provider_message_id IS NULL OR char_length(provider_message_id) <= 200),
    fresh_pix_payload text CHECK (fresh_pix_payload IS NULL OR char_length(fresh_pix_payload) BETWEEN 40 AND 512),
    fresh_pix_registered_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    fresh_pix_registered_at timestamptz,
    attempted_at timestamptz,
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, idempotency_key),
    FOREIGN KEY (charge_id, organization_id)
      REFERENCES public.monthly_billing_charges(id, organization_id) ON DELETE RESTRICT,
    CHECK ((status = 'sent' AND sent_at IS NOT NULL AND provider_message_id IS NOT NULL)
       OR status <> 'sent')
);
CREATE INDEX monthly_pix_deliveries_due ON public.monthly_pix_deliveries(status, created_at)
  WHERE status IN ('pending', 'sending', 'needs_review');
ALTER TABLE public.monthly_pix_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.monthly_pix_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.monthly_pix_deliveries TO service_role;

-- A receipt is queued only by the authoritative transition to paid. Proof
-- ingestion and OCR cannot touch this table.
CREATE FUNCTION public.queue_monthly_pix_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.status = 'open' AND NEW.status = 'paid' THEN
    INSERT INTO public.monthly_pix_deliveries
      (organization_id, charge_id, delivery_type, idempotency_key)
    VALUES (NEW.organization_id, NEW.id, 'receipt', 'receipt:' || NEW.id::text)
    ON CONFLICT (organization_id, idempotency_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_monthly_pix_receipt() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER monthly_pix_paid_receipt_queue
  AFTER UPDATE OF status ON public.monthly_billing_charges
  FOR EACH ROW EXECUTE FUNCTION public.queue_monthly_pix_receipt();

COMMENT ON TABLE public.monthly_pix_deliveries IS
  'Private idempotent WhatsApp receipt/reminder outbox. Ambiguous provider outcomes require human reconciliation.';

-- Keep source OFX files for the agreed five years, then purge only the private
-- object. Parsed transactions and reconciliation metadata remain auditable.
ALTER TABLE public.pix_bank_statement_imports
  ADD COLUMN file_purged_at timestamptz;
CREATE INDEX pix_bank_statement_imports_retention
  ON public.pix_bank_statement_imports (imported_at, id)
  WHERE file_purged_at IS NULL;
