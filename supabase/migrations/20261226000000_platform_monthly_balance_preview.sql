-- Read-only preview of monthly patients' unpaid, completed CRM appointments.
-- It never creates a statement, marks a payment or calls a Pix provider.
CREATE FUNCTION public.list_monthly_billing_preview(
    p_organization_id uuid, p_from_at timestamptz, p_before_at timestamptz, p_limit integer
) RETURNS TABLE (
    appointment_id uuid, starts_at timestamptz, lead_id uuid, patient_name text,
    service_id text, service_name text, professional_name text, provider text,
    appointment_status text, attendance text, payment_status text, payment_method text,
    monthly_due_day numeric, price_revision bigint, price_lead_id uuid, price_service_id text,
    amount_cents numeric, coverage_kind text, plan_id text, plan_name text
) LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF p_organization_id IS NULL OR p_from_at IS NULL OR p_before_at IS NULL
        OR p_from_at > p_before_at OR p_limit IS NULL OR p_limit < 1 OR p_limit > 5001 THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_PREVIEW';
    END IF;

    RETURN QUERY
    SELECT a.id, a.starts_at, a.lead_id,
        COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'),
        a.service_id, a.service_name, a.professional_name, a.provider,
        a.status, a.attendance, a.payment_status, l.payment_method, due.monthly_due_day,
        price.revision, price.lead_id, price.service_id, price.amount_cents,
        price.coverage_kind, price.plan_id, price.plan_name
    FROM public.appointments a
    LEFT JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
    LEFT JOIN public.patient_monthly_due_preferences due
        ON due.lead_id = a.lead_id AND due.organization_id = a.organization_id
    LEFT JOIN LATERAL (
        SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents,
            snap.coverage_kind, snap.plan_id, snap.plan_name
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) price ON true
    WHERE a.organization_id = p_organization_id AND a.provider = 'crm'
        AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
        AND a.status IN ('confirmed', 'cancelled')
        AND (
            a.lead_id IS NULL OR l.id IS NULL
            OR lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal'
        )
    ORDER BY a.lead_id NULLS FIRST, a.starts_at, a.id
    LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.list_monthly_billing_preview(uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_monthly_billing_preview(uuid, timestamptz, timestamptz, integer) TO service_role;

-- Confirm one complete monthly balance atomically after the finance team has
-- matched the full amount in the bank. The appointment list and total are
-- recomputed under row locks; stale screens cannot mark a partial set paid.
CREATE FUNCTION public.confirm_monthly_billing_paid(
    p_organization_id uuid, p_patient_id uuid, p_starts_on date,
    p_from_at timestamptz, p_before_at timestamptz,
    p_expected_appointment_ids uuid[], p_expected_total_cents numeric, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    configured_start date;
    clinic_time_zone text;
    configured_from timestamptz;
    current_ids uuid[];
    expected_ids uuid[];
    current_total numeric;
    updated_count integer;
    confirmed_at timestamptz := clock_timestamp();
BEGIN
    IF p_organization_id IS NULL OR p_patient_id IS NULL OR p_starts_on IS NULL
        OR p_from_at IS NULL OR p_before_at IS NULL OR p_from_at >= p_before_at
        OR p_expected_appointment_ids IS NULL OR cardinality(p_expected_appointment_ids) < 1
        OR cardinality(p_expected_appointment_ids) > 5000
        OR p_expected_total_cents IS NULL OR p_expected_total_cents < 1
        OR p_expected_total_cents <> trunc(p_expected_total_cents) OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_CONFIRMATION';
    END IF;

    SELECT (payment_config.value -> 'monthlyBilling' ->> 'startsOn')::date,
        COALESCE(scheduling_config.value ->> 'timeZone', 'America/Sao_Paulo')
    INTO configured_start, clinic_time_zone
    FROM public.app_settings payment_config
    JOIN public.app_settings scheduling_config
        ON scheduling_config.organization_id = payment_config.organization_id AND scheduling_config.key = 'scheduling'
    WHERE payment_config.organization_id = p_organization_id AND payment_config.key = 'payment_policy'
    FOR SHARE OF payment_config, scheduling_config;
    IF configured_start IS NULL OR configured_start <> p_starts_on THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_START_CHANGED';
    END IF;
    configured_from := configured_start::timestamp AT TIME ZONE clinic_time_zone;
    IF configured_from IS DISTINCT FROM p_from_at THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_TIME_ZONE_CHANGED';
    END IF;
    IF p_before_at > confirmed_at THEN RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_CUTOFF'; END IF;

    PERFORM l.id FROM public.leads l
    WHERE l.id = p_patient_id AND l.organization_id = p_organization_id
        AND lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;

    -- Serialize with attendance, price snapshot and payment changes for this patient's period.
    PERFORM a.id FROM public.appointments a
    WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
        AND a.provider = 'crm' AND a.status = 'confirmed'
        AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
    ORDER BY a.starts_at, a.id FOR UPDATE;

    IF EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
            AND a.provider = 'crm' AND a.status = 'confirmed' AND a.attendance IS NULL
            AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
    ) THEN RAISE EXCEPTION 'MONTHLY_BILLING_ATTENDANCE_REQUIRES_REVIEW'; END IF;

    IF EXISTS (
        SELECT 1 FROM public.appointments a
        LEFT JOIN LATERAL (
            SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents
            FROM public.appointment_price_snapshots snap
            WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
            ORDER BY snap.revision DESC LIMIT 1
        ) price ON true
        WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
            AND a.provider = 'crm' AND a.status = 'confirmed' AND a.attendance = 'attended'
            AND a.payment_status IS DISTINCT FROM 'paid'
            AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
            AND (price.revision IS NULL OR price.lead_id IS DISTINCT FROM p_patient_id
                OR price.service_id IS DISTINCT FROM a.service_id OR price.amount_cents IS NULL)
    ) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PRICE_REQUIRES_REVIEW'; END IF;

    SELECT COALESCE(array_agg(id ORDER BY id), ARRAY[]::uuid[]), COALESCE(sum(amount_cents), 0)
    INTO current_ids, current_total
    FROM (
        SELECT a.id, price.amount_cents
        FROM public.appointments a
        JOIN LATERAL (
            SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents
            FROM public.appointment_price_snapshots snap
            WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
            ORDER BY snap.revision DESC LIMIT 1
        ) price ON true
        WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
            AND a.provider = 'crm' AND a.status = 'confirmed' AND a.attendance = 'attended'
            AND a.payment_status IS DISTINCT FROM 'paid'
            AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
            AND price.amount_cents > 0
    ) eligible;

    SELECT array_agg(id ORDER BY id) INTO expected_ids
    FROM (SELECT DISTINCT unnest(p_expected_appointment_ids) AS id) supplied;
    IF cardinality(expected_ids) <> cardinality(p_expected_appointment_ids)
        OR current_ids IS DISTINCT FROM expected_ids OR current_total <> p_expected_total_cents THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED';
    END IF;

    UPDATE public.appointments
    SET payment_status = 'paid', paid_at = confirmed_at, paid_by = p_confirmed_by,
        payment_due_at = NULL, updated_at = confirmed_at
    WHERE organization_id = p_organization_id AND lead_id = p_patient_id
        AND id = ANY(current_ids) AND payment_status IS DISTINCT FROM 'paid';
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> cardinality(current_ids) THEN RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED'; END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_paid(uuid, uuid, date, timestamptz, timestamptz, uuid[], numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_paid(uuid, uuid, date, timestamptz, timestamptz, uuid[], numeric, uuid) TO service_role;
