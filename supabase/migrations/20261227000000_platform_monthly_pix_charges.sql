-- Immutable, manually reconciled Pix requests for monthly clinic balances.
-- A static Pix payload has no bank-side expiry or settlement status, so only
-- one open request per patient is allowed until finance confirms its receipt.
CREATE TABLE public.monthly_billing_charges (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    starts_on date NOT NULL,
    from_at timestamptz NOT NULL,
    before_at timestamptz NOT NULL,
    due_on date NOT NULL,
    amount_cents numeric NOT NULL CHECK (amount_cents BETWEEN 1 AND 50000000000 AND amount_cents = trunc(amount_cents)),
    appointment_ids uuid[] NOT NULL CHECK (cardinality(appointment_ids) BETWEEN 1 AND 5000),
    pix_txid text NOT NULL CHECK (pix_txid ~ '^[A-Za-z0-9]{1,25}$'),
    pix_payload text NOT NULL CHECK (char_length(pix_payload) BETWEEN 40 AND 512),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid')),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    paid_by uuid,
    paid_at timestamptz,
    CONSTRAINT monthly_billing_charges_dates_check CHECK (from_at < before_at),
    CONSTRAINT monthly_billing_charges_paid_check CHECK (
        (status = 'paid' AND paid_by IS NOT NULL AND paid_at IS NOT NULL)
        OR (status = 'open' AND paid_by IS NULL AND paid_at IS NULL)
    ),
    CONSTRAINT monthly_billing_charges_organization_id_unique UNIQUE (id, organization_id),
    CONSTRAINT monthly_billing_charges_txid_unique UNIQUE (organization_id, pix_txid),
    CONSTRAINT monthly_billing_charges_patient_fkey FOREIGN KEY (patient_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX monthly_billing_charges_one_open_per_patient
    ON public.monthly_billing_charges (organization_id, patient_id) WHERE status = 'open';
CREATE INDEX monthly_billing_charges_org_created
    ON public.monthly_billing_charges (organization_id, created_at DESC, id DESC);
ALTER TABLE public.monthly_billing_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_charges FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.monthly_billing_charges TO service_role;

CREATE TABLE public.monthly_billing_charge_items (
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    starts_at timestamptz NOT NULL,
    service_id text NOT NULL,
    service_name text NOT NULL,
    professional_name text NOT NULL,
    coverage_kind text NOT NULL CHECK (coverage_kind IN ('particular', 'plan')),
    plan_id text,
    plan_name text,
    amount_cents numeric NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000 AND amount_cents = trunc(amount_cents)),
    PRIMARY KEY (charge_id, appointment_id),
    CONSTRAINT monthly_billing_charge_items_coverage_check CHECK (
        (coverage_kind = 'particular' AND plan_id IS NULL AND plan_name IS NULL)
        OR (coverage_kind = 'plan' AND plan_id IS NOT NULL AND plan_name IS NOT NULL)
    ),
    CONSTRAINT monthly_billing_charge_items_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_charge_items_appointment_fkey FOREIGN KEY (appointment_id, organization_id)
        REFERENCES public.appointments (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX monthly_billing_charge_items_appointment
    ON public.monthly_billing_charge_items (organization_id, appointment_id);
ALTER TABLE public.monthly_billing_charge_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_charge_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.monthly_billing_charge_items TO service_role;

-- Create one immutable request from the exact open appointment set. Repeated
-- submissions return the existing Pix only when its amount and item set match.
CREATE FUNCTION public.create_monthly_billing_pix_charge(
    p_organization_id uuid, p_patient_id uuid, p_starts_on date,
    p_from_at timestamptz, p_before_at timestamptz, p_due_on date,
    p_expected_appointment_ids uuid[], p_expected_total_cents numeric,
    p_pix_txid text, p_pix_payload text, p_created_by uuid
) RETURNS TABLE (
    charge_id uuid, charge_status text, amount_cents numeric, due_on date,
    pix_txid text, pix_payload text, created_at timestamptz
) LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    payment_config jsonb;
    scheduling_config jsonb;
    configured_start date;
    clinic_time_zone text;
    configured_from timestamptz;
    current_ids uuid[];
    expected_ids uuid[];
    current_total numeric;
    existing_charge public.monthly_billing_charges%ROWTYPE;
    new_charge public.monthly_billing_charges%ROWTYPE;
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
        OR p_created_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CHARGE';
    END IF;
    IF p_before_at > now_at THEN RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_CUTOFF'; END IF;

    SELECT payment_policy.value, scheduling.value
    INTO payment_config, scheduling_config
    FROM public.app_settings payment_policy
    JOIN public.app_settings scheduling
        ON scheduling.organization_id = payment_policy.organization_id AND scheduling.key = 'scheduling'
    WHERE payment_policy.organization_id = p_organization_id AND payment_policy.key = 'payment_policy'
    FOR SHARE OF payment_policy, scheduling;
    configured_start := (payment_config -> 'monthlyBilling' ->> 'startsOn')::date;
    clinic_time_zone := COALESCE(scheduling_config ->> 'timeZone', 'America/Sao_Paulo');
    IF configured_start IS NULL OR configured_start <> p_starts_on THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_START_CHANGED';
    END IF;
    configured_from := configured_start::timestamp AT TIME ZONE clinic_time_zone;
    IF configured_from IS DISTINCT FROM p_from_at THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_TIME_ZONE_CHANGED';
    END IF;

    PERFORM l.id FROM public.leads l
    WHERE l.id = p_patient_id AND l.organization_id = p_organization_id
        AND lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;

    -- Lock the whole patient's eligible range so attendance, appointment and
    -- price-recording operations cannot race the amount being issued.
    PERFORM a.id FROM public.appointments a
    WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
        AND a.provider = 'crm' AND a.status = 'confirmed'
        AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
    ORDER BY a.starts_at, a.id FOR UPDATE;

    IF EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
            AND a.provider = 'crm' AND a.status = 'confirmed' AND a.payment_status IS DISTINCT FROM 'paid'
            AND a.attendance IS NULL AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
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
                OR price.service_id IS DISTINCT FROM a.service_id OR price.amount_cents IS NULL OR price.amount_cents < 1)
    ) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PRICE_REQUIRES_REVIEW'; END IF;

    SELECT COALESCE(array_agg(eligible.id ORDER BY eligible.id), ARRAY[]::uuid[]), COALESCE(sum(eligible.amount_cents), 0)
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
    ) AS eligible;

    SELECT array_agg(id ORDER BY id) INTO expected_ids
    FROM (SELECT DISTINCT unnest(p_expected_appointment_ids) AS id) supplied;
    IF cardinality(expected_ids) <> cardinality(p_expected_appointment_ids)
        OR current_ids IS DISTINCT FROM expected_ids OR current_total <> p_expected_total_cents THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED';
    END IF;

    SELECT * INTO existing_charge FROM public.monthly_billing_charges c
    WHERE c.organization_id = p_organization_id AND c.patient_id = p_patient_id AND c.status = 'open'
    FOR UPDATE;
    IF FOUND THEN
        IF existing_charge.appointment_ids IS DISTINCT FROM current_ids
            OR existing_charge.amount_cents <> current_total THEN
            RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN';
        END IF;
        RETURN QUERY SELECT existing_charge.id, existing_charge.status, existing_charge.amount_cents,
            existing_charge.due_on, existing_charge.pix_txid, existing_charge.pix_payload, existing_charge.created_at;
        RETURN;
    END IF;

    INSERT INTO public.monthly_billing_charges (
        organization_id, patient_id, starts_on, from_at, before_at, due_on,
        amount_cents, appointment_ids, pix_txid, pix_payload, created_by
    ) VALUES (
        p_organization_id, p_patient_id, p_starts_on, p_from_at, p_before_at, p_due_on,
        current_total, current_ids, p_pix_txid, p_pix_payload, p_created_by
    ) RETURNING * INTO new_charge;

    INSERT INTO public.monthly_billing_charge_items (
        organization_id, charge_id, appointment_id, starts_at, service_id, service_name,
        professional_name, coverage_kind, plan_id, plan_name, amount_cents
    )
    SELECT a.organization_id, new_charge.id, a.id, a.starts_at, a.service_id, a.service_name,
        a.professional_name, price.coverage_kind, price.plan_id, price.plan_name, price.amount_cents
    FROM public.appointments a
    JOIN LATERAL (
        SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents,
            snap.coverage_kind, snap.plan_id, snap.plan_name
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) price ON true
    WHERE a.organization_id = p_organization_id AND a.id = ANY(current_ids);

    RETURN QUERY SELECT new_charge.id, new_charge.status, new_charge.amount_cents,
        new_charge.due_on, new_charge.pix_txid, new_charge.pix_payload, new_charge.created_at;
END;
$$;
REVOKE ALL ON FUNCTION public.create_monthly_billing_pix_charge(uuid, uuid, date, timestamptz, timestamptz, date, uuid[], numeric, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_monthly_billing_pix_charge(uuid, uuid, date, timestamptz, timestamptz, date, uuid[], numeric, text, text, uuid) TO service_role;

-- Confirmation uses the immutable issued item set. New appointments accrued
-- while the request was open remain unpaid for a later request.
CREATE FUNCTION public.confirm_monthly_billing_pix_charge(
    p_organization_id uuid, p_charge_id uuid, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    confirmed_at timestamptz := clock_timestamp();
    item_count integer;
    item_total numeric;
    item_ids uuid[];
    updated_count integer;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CONFIRMATION';
    END IF;
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;

    PERFORM l.id FROM public.leads l
    WHERE l.id = charge.patient_id AND l.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;

    PERFORM a.id FROM public.appointments a
    JOIN public.monthly_billing_charge_items i
        ON i.appointment_id = a.id AND i.organization_id = a.organization_id AND i.charge_id = charge.id
    ORDER BY a.id FOR UPDATE OF a;

    SELECT count(*), COALESCE(sum(i.amount_cents), 0), array_agg(i.appointment_id ORDER BY i.appointment_id)
    INTO item_count, item_total, item_ids
    FROM public.monthly_billing_charge_items i WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id;
    IF item_count <> cardinality(charge.appointment_ids) OR item_ids IS DISTINCT FROM charge.appointment_ids
        OR item_total <> charge.amount_cents THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PIX_ITEMS_CHANGED';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.monthly_billing_charge_items i
        LEFT JOIN public.appointments a ON a.id = i.appointment_id AND a.organization_id = i.organization_id
        WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
            AND (a.id IS NULL OR a.lead_id IS DISTINCT FROM charge.patient_id OR a.provider <> 'crm'
                OR a.status <> 'confirmed' OR a.attendance IS DISTINCT FROM 'attended'
                OR a.starts_at IS DISTINCT FROM i.starts_at OR a.payment_status = 'paid')
    ) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;

    UPDATE public.appointments a
    SET payment_status = 'paid', paid_at = confirmed_at, paid_by = p_confirmed_by,
        payment_due_at = NULL, updated_at = confirmed_at
    FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
        AND a.id = i.appointment_id AND a.organization_id = i.organization_id
        AND a.payment_status IS DISTINCT FROM 'paid';
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> item_count THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;

    UPDATE public.monthly_billing_charges
    SET status = 'paid', paid_by = p_confirmed_by, paid_at = confirmed_at
    WHERE id = charge.id AND organization_id = p_organization_id AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) TO service_role;
