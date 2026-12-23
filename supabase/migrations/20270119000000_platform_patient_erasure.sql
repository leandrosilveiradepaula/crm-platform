BEGIN;

-- LGPD erasure keeps the consultation and financial records and removes who the
-- patient is: the row stays (appointments, charges and credits point to it) with
-- every identifying field cleared, and the conversations, tasks, history, surveys
-- and waiting lists of the patient are deleted. All of it runs in one transaction.
ALTER TABLE public.leads ADD COLUMN erased_at timestamptz;
CREATE INDEX leads_erased ON public.leads (organization_id) WHERE erased_at IS NOT NULL;

-- A Pix request keeps its snapshot, except for the patient name on an erasure.
CREATE OR REPLACE FUNCTION public.guard_monthly_billing_pix_request_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF (NEW.organization_id, NEW.patient_id, NEW.starts_on, NEW.from_at, NEW.before_at,
        NEW.due_on, NEW.amount_cents, NEW.appointment_ids, NEW.appointment_snapshot, NEW.recipient_profile_id,
        NEW.recipient_snapshot, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        (OLD.organization_id, OLD.patient_id, OLD.starts_on, OLD.from_at, OLD.before_at,
        OLD.due_on, OLD.amount_cents, OLD.appointment_ids, OLD.appointment_snapshot, OLD.recipient_profile_id,
        OLD.recipient_snapshot, OLD.created_by, OLD.created_at)
        OR (NEW.patient_name IS DISTINCT FROM OLD.patient_name
            AND current_setting('crm.patient_erasure', true) IS DISTINCT FROM 'on') THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_SNAPSHOT_IMMUTABLE';
    END IF;
    IF OLD.pix_payload IS NOT NULL AND (NEW.pix_payload, NEW.pix_txid, NEW.charge_id, NEW.code_registered_by, NEW.code_registered_at)
        IS DISTINCT FROM (OLD.pix_payload, OLD.pix_txid, OLD.charge_id, OLD.code_registered_by, OLD.code_registered_at) THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_CODE_IMMUTABLE';
    END IF;
    IF OLD.status IN ('paid', 'cancelled') AND NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_TERMINAL';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
        (OLD.status = 'awaiting_code' AND NEW.status IN ('ready', 'cancelled', 'needs_review'))
        OR (OLD.status IN ('ready', 'sent', 'manual_pending', 'needs_review') AND NEW.status IN ('sent', 'manual_pending', 'needs_review', 'paid'))
        OR (OLD.status IN ('ready', 'sent', 'manual_pending', 'needs_review') AND NEW.status = 'cancelled'
            AND EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.id = NEW.charge_id
                AND c.organization_id = NEW.organization_id AND c.status = 'replaced'))
    ) THEN RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_INVALID_TRANSITION'; END IF;
    IF NEW.status = 'cancelled' AND (NEW.cancelled_by IS NULL OR NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL) THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_CANCELLATION_AUDIT_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;

-- Administrators and managers only (leads:delete), repeated in the database.
-- Running it again on an erased patient is harmless, so a failed cleanup of the
-- session audio can be retried.
CREATE FUNCTION public.erase_patient_data(p_org uuid, p_patient uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE conversation_ids uuid[];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor AND organization_id = p_org
        AND status = 'active' AND role IN ('admin', 'manager')) THEN
        RAISE EXCEPTION 'PATIENT_ERASURE_ACTOR_NOT_ALLOWED';
    END IF;
    PERFORM 1 FROM public.leads WHERE id = p_patient AND organization_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM set_config('crm.patient_erasure', 'on', true);

    SELECT COALESCE(array_agg(id), '{}') INTO conversation_ids FROM public.omnichannel_conversations
        WHERE organization_id = p_org AND lead_id = p_patient;
    DELETE FROM public.team_messages WHERE organization_id = p_org AND conversation_id = ANY(conversation_ids);
    DELETE FROM public.omnichannel_conversations WHERE organization_id = p_org AND id = ANY(conversation_ids);
    DELETE FROM public.activities WHERE organization_id = p_org AND lead_id = p_patient;
    DELETE FROM public.waitlist_entries WHERE organization_id = p_org AND lead_id = p_patient;
    DELETE FROM public.appointment_series WHERE organization_id = p_org AND lead_id = p_patient;
    DELETE FROM public.lead_events WHERE organization_id = p_org AND lead_id = p_patient;
    DELETE FROM public.patient_surveys WHERE organization_id = p_org AND lead_id = p_patient;
    DELETE FROM public.patient_survey_opt_outs WHERE organization_id = p_org AND lead_id = p_patient;

    UPDATE public.appointments SET cancel_note = NULL, reminder_note = NULL, modality_change_note = NULL,
        conversation_id = NULL WHERE organization_id = p_org AND lead_id = p_patient;
    UPDATE public.monthly_billing_pix_requests SET patient_name = 'Paciente excluído'
        WHERE organization_id = p_org AND patient_id = p_patient;
    UPDATE public.patient_monthly_due_preferences SET whatsapp_billing_opt_in = false, whatsapp_billing_opt_in_phone = NULL
        WHERE organization_id = p_org AND lead_id = p_patient;

    UPDATE public.leads SET name = 'Paciente excluído', contact_name = 'Paciente excluído', company = '', company_name = NULL,
        email = NULL, phone = NULL, mobile_phone = NULL, landline_phone = NULL, cnpj = NULL, ie = NULL, position = NULL,
        street = NULL, number = NULL, complement = NULL, neighborhood = NULL, city = NULL, state = NULL, zip = NULL,
        notes = NULL, description = NULL, external_ref = NULL, lost_reason = NULL, interest = NULL, tags = '{}',
        utm_source = NULL, utm_medium = NULL, utm_campaign = NULL, utm_content = NULL,
        erased_at = COALESCE(erased_at, clock_timestamp()), updated_at = clock_timestamp()
    WHERE id = p_patient AND organization_id = p_org;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.erase_patient_data(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erase_patient_data(uuid, uuid, uuid) TO service_role;
COMMIT;
