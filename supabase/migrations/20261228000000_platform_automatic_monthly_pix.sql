-- Automatic monthly issuance creates the same immutable Pix snapshot as the
-- manual flow. It does not contact WhatsApp or confirm bank receipt.
ALTER TABLE public.monthly_billing_charges
    ADD COLUMN created_via text NOT NULL DEFAULT 'manual'
        CHECK (created_via IN ('manual', 'automatic'));
ALTER TABLE public.monthly_billing_charges
    ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.monthly_billing_charges
    ADD CONSTRAINT monthly_billing_charges_creator_source_check CHECK (
        (created_via = 'manual' AND created_by IS NOT NULL)
        OR (created_via = 'automatic' AND created_by IS NULL)
    );

-- At most one automatically issued charge per patient and monthly due date,
-- including after it has been paid. A later balance waits for the next cycle.
CREATE UNIQUE INDEX monthly_billing_charges_one_automatic_per_cycle
    ON public.monthly_billing_charges (organization_id, patient_id, due_on)
    WHERE created_via = 'automatic';

CREATE FUNCTION public.create_automatic_monthly_billing_pix_charge(
    p_organization_id uuid, p_patient_id uuid, p_starts_on date,
    p_from_at timestamptz, p_before_at timestamptz, p_due_on date,
    p_expected_appointment_ids uuid[], p_expected_total_cents numeric,
    p_pix_txid text, p_pix_payload text,
    p_expected_pix_key text, p_expected_pix_name text, p_expected_pix_city text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    payment_config jsonb;
    scheduling_config jsonb;
    configured_start date;
    clinic_time_zone text;
    configured_from timestamptz;
    clinic_today date;
    current_month_first date;
    current_month_last date;
    previous_month_first date;
    previous_month_last date;
    current_month_due date;
    previous_month_due date;
    expected_due date;
    patient_due_day integer;
    system_actor uuid := pg_catalog.gen_random_uuid();
    new_charge_id uuid;
    persisted_creator uuid;
    persisted_source text;
    persisted_due_on date;
    now_at timestamptz := clock_timestamp();
BEGIN
    IF p_organization_id IS NULL OR p_patient_id IS NULL OR p_starts_on IS NULL
        OR p_from_at IS NULL OR p_before_at IS NULL OR p_from_at >= p_before_at
        OR p_due_on IS NULL OR p_expected_appointment_ids IS NULL
        OR cardinality(p_expected_appointment_ids) < 1 OR cardinality(p_expected_appointment_ids) > 5000
        OR p_expected_total_cents IS NULL OR p_expected_total_cents < 1
        OR p_expected_total_cents <> trunc(p_expected_total_cents)
        OR p_pix_txid IS NULL OR p_pix_txid !~ '^[A-Za-z0-9]{1,25}$'
        OR p_pix_payload IS NULL OR char_length(p_pix_payload) NOT BETWEEN 40 AND 512
        OR p_expected_pix_key IS NULL OR p_expected_pix_key = ''
        OR p_expected_pix_name IS NULL OR p_expected_pix_name = ''
        OR p_expected_pix_city IS NULL OR p_expected_pix_city = '' THEN
        RAISE EXCEPTION 'INVALID_AUTOMATIC_MONTHLY_PIX_CHARGE';
    END IF;
    IF p_before_at > now_at THEN RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_CUTOFF'; END IF;

    SELECT payment_policy.value, scheduling.value
    INTO payment_config, scheduling_config
    FROM public.app_settings payment_policy
    JOIN public.app_settings scheduling
        ON scheduling.organization_id = payment_policy.organization_id AND scheduling.key = 'scheduling'
    WHERE payment_policy.organization_id = p_organization_id AND payment_policy.key = 'payment_policy'
    FOR SHARE OF payment_policy, scheduling;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_SETTINGS_UNAVAILABLE'; END IF;

    configured_start := (payment_config -> 'monthlyBilling' ->> 'startsOn')::date;
    clinic_time_zone := COALESCE(scheduling_config ->> 'timeZone', 'America/Sao_Paulo');
    IF (payment_config -> 'monthlyBilling' ->> 'automaticPixIssuanceEnabled') IS DISTINCT FROM 'true'
        OR configured_start IS NULL OR configured_start <> p_starts_on THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_AUTOMATION_DISABLED_OR_START_CHANGED';
    END IF;
    IF (payment_config -> 'monthlyBilling' -> 'pixRecipient' ->> 'key') IS DISTINCT FROM p_expected_pix_key
        OR (payment_config -> 'monthlyBilling' -> 'pixRecipient' ->> 'name') IS DISTINCT FROM p_expected_pix_name
        OR (payment_config -> 'monthlyBilling' -> 'pixRecipient' ->> 'city') IS DISTINCT FROM p_expected_pix_city THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PIX_SETTINGS_CHANGED';
    END IF;
    configured_from := configured_start::timestamp AT TIME ZONE clinic_time_zone;
    IF configured_from IS DISTINCT FROM p_from_at THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_TIME_ZONE_CHANGED';
    END IF;

    SELECT COALESCE(due.monthly_due_day, 5)::integer
    INTO patient_due_day
    FROM public.leads patient
    LEFT JOIN public.patient_monthly_due_preferences due
        ON due.organization_id = patient.organization_id AND due.lead_id = patient.id
    WHERE patient.id = p_patient_id AND patient.organization_id = p_organization_id
        AND lower(btrim(COALESCE(patient.payment_method, ''))) = 'mensal'
    FOR UPDATE OF patient;
    IF NOT FOUND OR patient_due_day NOT BETWEEN 1 AND 31 THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED';
    END IF;

    clinic_today := (now_at AT TIME ZONE clinic_time_zone)::date;
    current_month_first := date_trunc('month', clinic_today::timestamp)::date;
    current_month_last := (current_month_first + interval '1 month' - interval '1 day')::date;
    previous_month_first := (current_month_first - interval '1 month')::date;
    previous_month_last := (previous_month_first + interval '1 month' - interval '1 day')::date;
    current_month_due := make_date(
        extract(year FROM clinic_today)::integer, extract(month FROM clinic_today)::integer,
        least(patient_due_day, extract(day FROM current_month_last)::integer)
    );
    previous_month_due := make_date(
        extract(year FROM previous_month_first)::integer, extract(month FROM previous_month_first)::integer,
        least(patient_due_day, extract(day FROM previous_month_last)::integer)
    );
    expected_due := CASE WHEN clinic_today >= current_month_due THEN current_month_due ELSE previous_month_due END;
    IF p_due_on <> expected_due THEN RAISE EXCEPTION 'MONTHLY_BILLING_AUTOMATIC_NOT_DUE'; END IF;

    -- Idempotent retries for this cycle do not issue a second request.
    IF EXISTS (
        SELECT 1 FROM public.monthly_billing_charges charge
        WHERE charge.organization_id = p_organization_id AND charge.patient_id = p_patient_id
            AND charge.due_on = p_due_on AND charge.created_via = 'automatic'
    ) THEN RETURN false; END IF;

    -- Reuse the established financial validation and appointment locks. The
    -- temporary random actor is replaced by NULL in this same transaction.
    SELECT created.charge_id INTO new_charge_id
    FROM public.create_monthly_billing_pix_charge(
        p_organization_id, p_patient_id, p_starts_on, p_from_at, p_before_at, p_due_on,
        p_expected_appointment_ids, p_expected_total_cents, p_pix_txid, p_pix_payload, system_actor
    ) AS created;

    SELECT charge.created_by, charge.created_via, charge.due_on
    INTO persisted_creator, persisted_source, persisted_due_on
    FROM public.monthly_billing_charges charge
    WHERE charge.id = new_charge_id AND charge.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_CREATE_FAILED'; END IF;
    IF persisted_source = 'automatic' AND persisted_due_on = p_due_on THEN RETURN false; END IF;
    IF persisted_creator IS DISTINCT FROM system_actor OR persisted_source <> 'manual' THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN';
    END IF;

    UPDATE public.monthly_billing_charges
    SET created_by = NULL, created_via = 'automatic'
    WHERE id = new_charge_id AND organization_id = p_organization_id
        AND created_by = system_actor AND created_via = 'manual';
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_CREATE_FAILED'; END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.create_automatic_monthly_billing_pix_charge(
    uuid, uuid, date, timestamptz, timestamptz, date, uuid[], numeric, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_automatic_monthly_billing_pix_charge(
    uuid, uuid, date, timestamptz, timestamptz, date, uuid[], numeric, text, text, text, text, text
) TO service_role;
