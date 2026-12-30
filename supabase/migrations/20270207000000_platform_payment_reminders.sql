-- Due-date reminders of Pix charges: what was attempted for each charge, so no patient is told twice.
-- Ids and a short code only; no name, phone, amount or message text.
BEGIN;

CREATE TABLE public.billing_charge_reminders (
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('before', 'after')),
    sequence smallint NOT NULL CHECK (sequence BETWEEN 1 AND 3),
    patient_id uuid NOT NULL,
    -- 'skipped': nothing left the CRM, so it may be tried again. 'failed': the provider may have it.
    status text NOT NULL CHECK (status IN ('sending', 'sent', 'skipped', 'failed')),
    detail text CHECK (detail IS NULL OR char_length(detail) <= 80),
    attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, charge_id, kind, sequence),
    FOREIGN KEY (charge_id, organization_id) REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE CASCADE
);
CREATE INDEX billing_charge_reminders_attempted ON public.billing_charge_reminders (organization_id, attempted_at);

ALTER TABLE public.billing_charge_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_charge_reminders FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.billing_charge_reminders TO service_role;
GRANT UPDATE (status, detail, attempted_at) ON public.billing_charge_reminders TO service_role;

COMMIT;
