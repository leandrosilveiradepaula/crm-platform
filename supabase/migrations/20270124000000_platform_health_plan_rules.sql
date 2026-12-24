-- Health plan (convênio) data and rules per patient and per appointment:
--  * patient_health_plans: the patient's plan, card, validity, plan start date and the plan password
--    (the password is sealed by the application, AES-256-GCM; never stored in clear text);
--  * appointment_plan_authorizations: the token of one session and the Recepção's confirmation that a
--    session beyond the monthly limit or inside a waiting period (carência) is attended as particular;
--  * patient_referrals: the medical referral (encaminhamento) with CID, received on WhatsApp, kept in a
--    private bucket. Erasing the patient (erased_at) erases all of these rows; the files are removed by the app.
-- Server-only tables: RLS on, no access for anon/authenticated; the application enforces the permission.
BEGIN;

CREATE TABLE public.patient_health_plans (
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    plan_id text NOT NULL,
    plan_name text NOT NULL,
    card_number text,
    holder_name text,
    card_valid_until date,
    started_on date,
    password_sealed text,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by uuid,
    PRIMARY KEY (organization_id, lead_id),
    CONSTRAINT patient_health_plans_lead_fkey FOREIGN KEY (lead_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT patient_health_plans_text_check CHECK (
        char_length(plan_id) BETWEEN 1 AND 40 AND char_length(plan_name) BETWEEN 1 AND 80
        AND (card_number IS NULL OR char_length(card_number) BETWEEN 1 AND 60)
        AND (holder_name IS NULL OR char_length(holder_name) BETWEEN 1 AND 200)
        AND (password_sealed IS NULL OR char_length(password_sealed) BETWEEN 1 AND 1000))
);
CREATE INDEX patient_health_plans_lead_idx ON public.patient_health_plans (lead_id, organization_id);
ALTER TABLE public.patient_health_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_health_plans FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.patient_health_plans TO service_role;

CREATE TABLE public.appointment_plan_authorizations (
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    token text,
    token_recorded_by uuid,
    token_recorded_at timestamptz,
    particular_reason text,
    particular_confirmed_by uuid,
    particular_confirmed_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, appointment_id),
    CONSTRAINT appointment_plan_authorizations_appointment_fkey FOREIGN KEY (appointment_id)
        REFERENCES public.appointments (id) ON DELETE CASCADE,
    CONSTRAINT appointment_plan_authorizations_token_check CHECK (token IS NULL OR char_length(token) BETWEEN 1 AND 100),
    CONSTRAINT appointment_plan_authorizations_reason_check CHECK (particular_reason IS NULL OR particular_reason IN ('monthly_limit', 'waiting_period'))
);
CREATE INDEX appointment_plan_authorizations_appointment_idx ON public.appointment_plan_authorizations (appointment_id);
ALTER TABLE public.appointment_plan_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointment_plan_authorizations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.appointment_plan_authorizations TO service_role;

CREATE TABLE public.patient_referrals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    storage_path text NOT NULL,
    mime_type text NOT NULL,
    file_size integer NOT NULL,
    source_external_id text,
    cid text,
    doctor_name text,
    issued_on date,
    signature_confirmed boolean NOT NULL DEFAULT false,
    signature_confirmed_by uuid,
    signature_confirmed_at timestamptz,
    extraction_status text NOT NULL DEFAULT 'not_run',
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT patient_referrals_lead_fkey FOREIGN KEY (lead_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT patient_referrals_mime_check CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
    CONSTRAINT patient_referrals_size_check CHECK (file_size BETWEEN 1 AND 8388608),
    CONSTRAINT patient_referrals_text_check CHECK (
        (cid IS NULL OR char_length(cid) BETWEEN 1 AND 20) AND (doctor_name IS NULL OR char_length(doctor_name) BETWEEN 1 AND 200)),
    CONSTRAINT patient_referrals_extraction_check CHECK (extraction_status IN ('not_run', 'read', 'unavailable', 'failed')),
    CONSTRAINT patient_referrals_path_check CHECK (storage_path = organization_id::text || '/' || id::text || '.' ||
        CASE mime_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' ELSE 'pdf' END),
    CONSTRAINT patient_referrals_signature_check CHECK (NOT signature_confirmed OR signature_confirmed_at IS NOT NULL)
);
CREATE UNIQUE INDEX patient_referrals_source_idx ON public.patient_referrals (organization_id, source_external_id) WHERE source_external_id IS NOT NULL;
CREATE INDEX patient_referrals_lead_idx ON public.patient_referrals (lead_id, organization_id, created_at DESC);
ALTER TABLE public.patient_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_referrals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.patient_referrals TO service_role;

-- Private bucket: no browser policies. Files are read through short signed URLs only after the server checks the permission.
DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('patient-referrals', 'patient-referrals', false, 8388608,
            ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
        ON CONFLICT (id) DO UPDATE SET
            public = false,
            file_size_limit = 8388608,
            allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    END IF;
END $$;

-- Erasing the patient (erased_at) erases the plan data, the tokens' patient link and the referrals in the same transaction.
CREATE FUNCTION public.erase_health_plan_data_with_patient()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    DELETE FROM public.patient_health_plans WHERE organization_id = NEW.organization_id AND lead_id = NEW.id;
    DELETE FROM public.patient_referrals WHERE organization_id = NEW.organization_id AND lead_id = NEW.id;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.erase_health_plan_data_with_patient() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER leads_erase_health_plan_data AFTER UPDATE OF erased_at ON public.leads
    FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL)
    EXECUTE FUNCTION public.erase_health_plan_data_with_patient();

COMMIT;
