-- Financial guardian of a patient: the person who is billed (and consents to receive the
-- WhatsApp charge) instead of the patient. Kept apart from public.leads so the guardian
-- never becomes a patient. Writes only through the functions below (admin or finance).
BEGIN;

CREATE TABLE public.patient_financial_guardians (
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    enabled boolean NOT NULL DEFAULT false,
    name text,
    relationship text,
    cpf text,
    phone text,
    email text,
    whatsapp_billing_opt_in boolean NOT NULL DEFAULT false,
    whatsapp_billing_opt_in_phone text,
    whatsapp_billing_consent_updated_at timestamptz,
    whatsapp_billing_consent_updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by uuid,
    PRIMARY KEY (organization_id, lead_id),
    CONSTRAINT patient_financial_guardians_lead_fkey FOREIGN KEY (lead_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT patient_financial_guardians_relationship_check
        CHECK (relationship IS NULL OR relationship IN ('parent', 'relative', 'company', 'other')),
    CONSTRAINT patient_financial_guardians_enabled_check
        CHECK (NOT enabled OR (char_length(btrim(name)) BETWEEN 1 AND 200 AND phone ~ '^[0-9]{10,20}$')),
    CONSTRAINT patient_financial_guardians_consent_check
        CHECK (NOT whatsapp_billing_opt_in OR (enabled AND whatsapp_billing_opt_in_phone = phone))
);
ALTER TABLE public.patient_financial_guardians ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_financial_guardians FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.patient_financial_guardians TO service_role;

CREATE FUNCTION public.set_patient_financial_guardian(
    p_org uuid, p_user uuid, p_lead uuid, p_enabled boolean, p_name text, p_relationship text, p_cpf text, p_phone text, p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_row public.patient_financial_guardians%ROWTYPE; new_name text := NULLIF(btrim(p_name), ''); new_phone text := NULLIF(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '');
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    IF p_enabled IS NULL THEN RAISE EXCEPTION 'INVALID_FINANCIAL_GUARDIAN'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.leads WHERE id = p_lead AND organization_id = p_org AND erased_at IS NULL) THEN
        RAISE EXCEPTION 'FINANCIAL_GUARDIAN_PATIENT_NOT_FOUND';
    END IF;
    IF p_enabled AND (new_name IS NULL OR char_length(new_name) > 200 OR new_phone IS NULL OR new_phone !~ '^[0-9]{10,20}$') THEN
        RAISE EXCEPTION 'INVALID_FINANCIAL_GUARDIAN';
    END IF;
    IF p_relationship IS NOT NULL AND p_relationship NOT IN ('parent', 'relative', 'company', 'other') THEN
        RAISE EXCEPTION 'INVALID_FINANCIAL_GUARDIAN';
    END IF;
    SELECT * INTO current_row FROM public.patient_financial_guardians WHERE organization_id = p_org AND lead_id = p_lead FOR UPDATE;
    INSERT INTO public.patient_financial_guardians (organization_id, lead_id, enabled, name, relationship, cpf, phone, email, updated_at, updated_by)
    VALUES (p_org, p_lead, p_enabled, new_name, p_relationship, NULLIF(btrim(p_cpf), ''), new_phone, NULLIF(btrim(p_email), ''), clock_timestamp(), p_user)
    ON CONFLICT (organization_id, lead_id) DO UPDATE SET enabled = excluded.enabled, name = excluded.name,
        relationship = excluded.relationship, cpf = excluded.cpf, phone = excluded.phone, email = excluded.email,
        updated_at = excluded.updated_at, updated_by = excluded.updated_by,
        -- A new number or turning the guardian off ends the consent: it must be given again.
        whatsapp_billing_opt_in = CASE WHEN excluded.enabled AND excluded.phone IS NOT DISTINCT FROM public.patient_financial_guardians.phone
            THEN public.patient_financial_guardians.whatsapp_billing_opt_in ELSE false END,
        whatsapp_billing_opt_in_phone = CASE WHEN excluded.enabled AND excluded.phone IS NOT DISTINCT FROM public.patient_financial_guardians.phone
            THEN public.patient_financial_guardians.whatsapp_billing_opt_in_phone ELSE NULL END;
END;
$$;
REVOKE ALL ON FUNCTION public.set_patient_financial_guardian(uuid, uuid, uuid, boolean, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_patient_financial_guardian(uuid, uuid, uuid, boolean, text, text, text, text, text) TO service_role;

CREATE FUNCTION public.set_financial_guardian_whatsapp_consent(p_org uuid, p_user uuid, p_lead uuid, p_opted boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g public.patient_financial_guardians%ROWTYPE;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    IF p_opted IS NULL THEN RAISE EXCEPTION 'INVALID_WHATSAPP_CONSENT'; END IF;
    SELECT * INTO g FROM public.patient_financial_guardians WHERE organization_id = p_org AND lead_id = p_lead FOR UPDATE;
    IF NOT FOUND OR NOT g.enabled THEN RAISE EXCEPTION 'FINANCIAL_GUARDIAN_NOT_ENABLED'; END IF;
    UPDATE public.patient_financial_guardians SET whatsapp_billing_opt_in = p_opted,
        whatsapp_billing_opt_in_phone = CASE WHEN p_opted THEN g.phone ELSE NULL END,
        whatsapp_billing_consent_updated_at = clock_timestamp(), whatsapp_billing_consent_updated_by = p_user
    WHERE organization_id = p_org AND lead_id = p_lead;
END;
$$;
REVOKE ALL ON FUNCTION public.set_financial_guardian_whatsapp_consent(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_financial_guardian_whatsapp_consent(uuid, uuid, uuid, boolean) TO service_role;

-- The manual delivery needs the consent of whoever is billed: the guardian when enabled, else the patient.
CREATE OR REPLACE FUNCTION public.begin_charge_manual_delivery(p_org uuid, p_charge uuid, p_actor uuid, p_phone text, p_checked boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.monthly_billing_charges%ROWTYPE;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    SELECT * INTO c FROM public.monthly_billing_charges WHERE organization_id = p_org AND id = p_charge FOR UPDATE;
    IF NOT FOUND OR c.status <> 'open' OR c.source_request_id IS NOT NULL
        OR c.whatsapp_notification_status NOT IN ('not_queued', 'pending', 'suppressed', 'needs_review')
        OR (c.whatsapp_notification_status = 'needs_review' AND (c.whatsapp_notification_detail = 'manual_link_pending' OR p_checked IS DISTINCT FROM true))
        OR NOT (
            CASE WHEN EXISTS (SELECT 1 FROM public.patient_financial_guardians g WHERE g.organization_id = p_org AND g.lead_id = c.patient_id AND g.enabled)
                THEN EXISTS (SELECT 1 FROM public.patient_financial_guardians g WHERE g.organization_id = p_org AND g.lead_id = c.patient_id
                    AND g.enabled AND g.whatsapp_billing_opt_in AND g.whatsapp_billing_opt_in_phone = p_phone)
                ELSE EXISTS (SELECT 1 FROM public.patient_monthly_due_preferences d WHERE d.organization_id = p_org
                    AND d.lead_id = c.patient_id AND d.whatsapp_billing_opt_in AND d.whatsapp_billing_opt_in_phone = p_phone)
            END)
        OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.organization_id = p_org
            AND a.id = ANY(c.appointment_ids) AND a.payment_status = 'paid') THEN RETURN false; END IF;
    INSERT INTO public.monthly_billing_manual_deliveries (organization_id, charge_id, started_by) VALUES (p_org, p_charge, p_actor);
    UPDATE public.monthly_billing_charges SET whatsapp_notification_status = 'needs_review',
        whatsapp_notification_detail = 'manual_link_pending', whatsapp_notification_attempted_at = clock_timestamp()
        WHERE organization_id = p_org AND id = p_charge;
    RETURN true;
END;
$$;

-- Erasing the patient (erased_at) erases the guardian in the same transaction.
CREATE FUNCTION public.erase_financial_guardian_with_patient()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    DELETE FROM public.patient_financial_guardians WHERE organization_id = NEW.organization_id AND lead_id = NEW.id;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.erase_financial_guardian_with_patient() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER leads_erase_financial_guardian AFTER UPDATE OF erased_at ON public.leads
    FOR EACH ROW WHEN (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL)
    EXECUTE FUNCTION public.erase_financial_guardian_with_patient();

COMMIT;
