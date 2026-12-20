-- Payment policies are dormant until an administrator explicitly converts a tenant.
CREATE TABLE public.payment_policy_activation (
    organization_id uuid PRIMARY KEY,
    activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    activated_by uuid NOT NULL,
    FOREIGN KEY (activated_by, organization_id) REFERENCES public.profiles (id, organization_id) ON UPDATE CASCADE
);

CREATE TABLE public.payment_policies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
    trigger_kind text NOT NULL CHECK (trigger_kind IN ('after_session', 'booking', 'weekly', 'monthly')),
    scope text NOT NULL CHECK (scope IN ('all_open', 'triggering_appointment')),
    weekday integer CHECK (weekday BETWEEN 1 AND 7),
    monthly_day integer CHECK (monthly_day BETWEEN 1 AND 31),
    active boolean NOT NULL DEFAULT true,
    initial_key text CHECK (initial_key IN ('after_session', 'booking', 'monthly')),
    UNIQUE (id, organization_id),
    UNIQUE (organization_id, initial_key),
    CHECK ((trigger_kind = 'weekly' AND weekday IS NOT NULL AND monthly_day IS NULL AND scope = 'all_open')
        OR (trigger_kind = 'monthly' AND monthly_day IS NOT NULL AND weekday IS NULL AND scope = 'all_open')
        OR (trigger_kind IN ('after_session', 'booking') AND weekday IS NULL AND monthly_day IS NULL))
);
CREATE UNIQUE INDEX payment_policies_unique_name ON public.payment_policies (organization_id, lower(btrim(name)));

CREATE TABLE public.patient_payment_policies (
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    policy_id uuid NOT NULL,
    PRIMARY KEY (organization_id, lead_id),
    FOREIGN KEY (lead_id, organization_id) REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (policy_id, organization_id) REFERENCES public.payment_policies (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

ALTER TABLE public.payment_policy_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_payment_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_policy_activation, public.payment_policies, public.patient_payment_policies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payment_policy_activation, public.payment_policies, public.patient_payment_policies TO service_role;

-- The application supplies the authenticated actor, but the database checks the
-- active profile and tenant too; authenticated callers cannot invoke the RPCs.
CREATE FUNCTION public.payment_policy_authorize(p_org uuid, p_user uuid, p_admin boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
        AND status = 'active' AND (role = 'admin' OR (NOT p_admin AND role = 'finance'))) THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_FORBIDDEN';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.payment_policy_authorize(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Consent updates continue through the existing service path; the due-day
-- column can only be changed by an authorized actor through this RPC.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.patient_monthly_due_preferences FROM service_role;
CREATE FUNCTION public.set_patient_monthly_due_day(p_org uuid, p_user uuid, p_lead uuid, p_day numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF p_day IS NOT NULL AND (p_day < 1 OR p_day > 31 OR p_day <> trunc(p_day)) THEN RAISE EXCEPTION 'INVALID_MONTHLY_DUE_DAY'; END IF;
    INSERT INTO public.patient_monthly_due_preferences (organization_id, lead_id, monthly_due_day)
    VALUES (p_org, p_lead, p_day) ON CONFLICT (organization_id, lead_id) DO UPDATE SET monthly_due_day = excluded.monthly_due_day;
END;
$$;
REVOKE ALL ON FUNCTION public.set_patient_monthly_due_day(uuid, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_patient_monthly_due_day(uuid, uuid, uuid, numeric) TO service_role;
CREATE FUNCTION public.set_patient_whatsapp_consent(p_org uuid, p_user uuid, p_lead uuid, p_opted boolean, p_phone text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    IF p_opted IS NULL OR (p_opted AND (p_phone IS NULL OR p_phone !~ '^[0-9]{10,20}$')) THEN RAISE EXCEPTION 'INVALID_WHATSAPP_CONSENT'; END IF;
    INSERT INTO public.patient_monthly_due_preferences (organization_id, lead_id, whatsapp_billing_opt_in, whatsapp_billing_opt_in_phone, whatsapp_billing_consent_updated_at, whatsapp_billing_consent_updated_by)
    VALUES (p_org, p_lead, p_opted, CASE WHEN p_opted THEN p_phone ELSE NULL END, clock_timestamp(), p_user)
    ON CONFLICT (organization_id, lead_id) DO UPDATE SET whatsapp_billing_opt_in = excluded.whatsapp_billing_opt_in,
        whatsapp_billing_opt_in_phone = excluded.whatsapp_billing_opt_in_phone, whatsapp_billing_consent_updated_at = excluded.whatsapp_billing_consent_updated_at,
        whatsapp_billing_consent_updated_by = excluded.whatsapp_billing_consent_updated_by;
END;
$$;
REVOKE ALL ON FUNCTION public.set_patient_whatsapp_consent(uuid, uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_patient_whatsapp_consent(uuid, uuid, uuid, boolean, text) TO service_role;

CREATE FUNCTION public.activate_payment_policies(p_org uuid, p_user uuid, p_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actual jsonb; inserted_count bigint;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RETURN; END IF;
    LOCK TABLE public.leads IN SHARE ROW EXCLUSIVE MODE;
    SELECT jsonb_build_object('monthly', count(*) FILTER (WHERE lower(btrim(payment_method)) = 'mensal'),
        'after_session', count(*) FILTER (WHERE lower(btrim(payment_method)) = 'ao final de cada consulta'),
        'booking', count(*) FILTER (WHERE lower(btrim(payment_method)) = 'no agendamento'),
        'unmatched', count(*) FILTER (WHERE lower(btrim(COALESCE(payment_method, ''))) NOT IN ('mensal', 'ao final de cada consulta', 'no agendamento')))
    INTO actual FROM public.leads WHERE organization_id = p_org;
    IF actual IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'PAYMENT_POLICY_PREVIEW_CHANGED'; END IF;
    INSERT INTO public.payment_policies (organization_id, name, trigger_kind, scope, monthly_day, initial_key)
    VALUES (p_org, 'Após a sessão', 'after_session', 'all_open', NULL, 'after_session'),
           (p_org, 'Mensal', 'monthly', 'all_open', 5, 'monthly'),
           (p_org, 'No agendamento', 'booking', 'triggering_appointment', NULL, 'booking');
    INSERT INTO public.patient_payment_policies (organization_id, lead_id, policy_id)
    SELECT p_org, l.id, p.id FROM public.leads l JOIN public.payment_policies p ON p.organization_id = p_org
        AND p.initial_key = CASE lower(btrim(l.payment_method)) WHEN 'mensal' THEN 'monthly'
            WHEN 'ao final de cada consulta' THEN 'after_session' WHEN 'no agendamento' THEN 'booking' END
    WHERE l.organization_id = p_org;
    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    IF inserted_count <> (actual->>'monthly')::bigint + (actual->>'after_session')::bigint + (actual->>'booking')::bigint THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_CONVERSION_CHANGED';
    END IF;
    INSERT INTO public.payment_policy_activation (organization_id, activated_by) VALUES (p_org, p_user);
END;
$$;
REVOKE ALL ON FUNCTION public.activate_payment_policies(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_payment_policies(uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION public.save_payment_policy(p_org uuid, p_user uuid, p_id uuid, p_name text, p_trigger text,
    p_scope text, p_weekday integer, p_monthly_day integer, p_active boolean, p_confirmed_count integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result uuid;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF NOT EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RAISE EXCEPTION 'PAYMENT_POLICIES_NOT_ACTIVE'; END IF;
    IF p_active IS NULL THEN RAISE EXCEPTION 'PAYMENT_POLICY_INVALID'; END IF;
    IF p_trigger = 'weekly' THEN RAISE EXCEPTION 'PAYMENT_POLICY_WEEKLY_UNAVAILABLE'; END IF;
    IF p_id IS NULL THEN
        INSERT INTO public.payment_policies (organization_id, name, trigger_kind, scope, weekday, monthly_day, active)
        VALUES (p_org, btrim(p_name), p_trigger, p_scope, p_weekday, p_monthly_day, p_active) RETURNING id INTO result;
    ELSE
        IF EXISTS (SELECT 1 FROM public.payment_policies p JOIN public.patient_payment_policies a
            ON a.organization_id = p.organization_id AND a.policy_id = p.id
            WHERE p.organization_id = p_org AND p.id = p_id
              AND (p.trigger_kind IS DISTINCT FROM p_trigger OR p.scope IS DISTINCT FROM p_scope)) THEN
            RAISE EXCEPTION 'PAYMENT_POLICY_IN_USE';
        END IF;
        IF EXISTS (SELECT 1 FROM public.payment_policies p WHERE p.organization_id = p_org AND p.id = p_id
            AND p.monthly_day IS DISTINCT FROM p_monthly_day)
            AND EXISTS (SELECT 1 FROM public.patient_payment_policies a WHERE a.organization_id = p_org AND a.policy_id = p_id)
            AND p_confirmed_count IS DISTINCT FROM (SELECT count(*)::integer FROM public.patient_payment_policies a WHERE a.organization_id = p_org AND a.policy_id = p_id)
        THEN RAISE EXCEPTION 'PAYMENT_POLICY_DAY_CONFIRMATION_REQUIRED'; END IF;
        IF NOT p_active AND EXISTS (SELECT 1 FROM public.patient_payment_policies WHERE organization_id = p_org AND policy_id = p_id) THEN
            RAISE EXCEPTION 'PAYMENT_POLICY_IN_USE';
        END IF;
        UPDATE public.payment_policies SET name = btrim(p_name), trigger_kind = p_trigger, scope = p_scope,
            weekday = p_weekday, monthly_day = p_monthly_day, active = p_active
        WHERE organization_id = p_org AND id = p_id RETURNING id INTO result;
        IF result IS NULL THEN RAISE EXCEPTION 'PAYMENT_POLICY_NOT_FOUND'; END IF;
    END IF;
    RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, integer, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, integer, boolean, integer) TO service_role;

CREATE FUNCTION public.assign_patient_payment_policy(p_org uuid, p_user uuid, p_lead uuid, p_policy uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF NOT EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RAISE EXCEPTION 'PAYMENT_POLICIES_NOT_ACTIVE'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.leads WHERE id = p_lead AND organization_id = p_org) THEN RAISE EXCEPTION 'PAYMENT_POLICY_PATIENT_NOT_FOUND'; END IF;
    IF p_policy IS NULL THEN RAISE EXCEPTION 'PAYMENT_POLICY_REQUIRED'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.payment_policies WHERE organization_id = p_org AND id = p_policy AND active) THEN RAISE EXCEPTION 'PAYMENT_POLICY_NOT_FOUND'; END IF;
        INSERT INTO public.patient_payment_policies (organization_id, lead_id, policy_id) VALUES (p_org, p_lead, p_policy)
        ON CONFLICT (organization_id, lead_id) DO UPDATE SET policy_id = excluded.policy_id;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_patient_payment_policy(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_patient_payment_policy(uuid, uuid, uuid, uuid) TO service_role;

-- All existing Pix issuance paths insert one of these records. Serialize with
-- activation, assignment and deactivation to prevent a stale check racing them.
CREATE FUNCTION public.guard_payment_policy_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.organization_id::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = NEW.organization_id)
       AND NOT EXISTS (SELECT 1 FROM public.patient_payment_policies a JOIN public.payment_policies p
           ON p.id = a.policy_id AND p.organization_id = a.organization_id AND p.active AND p.trigger_kind = 'monthly'
           WHERE a.organization_id = NEW.organization_id AND a.lead_id = NEW.patient_id) THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_payment_policy_charge() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_payment_policy_charge BEFORE INSERT ON public.monthly_billing_charges FOR EACH ROW EXECUTE FUNCTION public.guard_payment_policy_charge();
CREATE TRIGGER guard_payment_policy_request BEFORE INSERT ON public.monthly_billing_pix_requests FOR EACH ROW EXECUTE FUNCTION public.guard_payment_policy_charge();

-- Before activation the legacy text and default day remain authoritative.
CREATE FUNCTION public.patient_monthly_policy_day(p_org uuid, p_lead uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT CASE WHEN EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org)
        THEN (SELECT COALESCE(d.monthly_due_day, p.monthly_day)::integer
              FROM public.patient_payment_policies a
              JOIN public.payment_policies p ON p.id = a.policy_id AND p.organization_id = a.organization_id
              LEFT JOIN public.patient_monthly_due_preferences d ON d.organization_id = a.organization_id AND d.lead_id = a.lead_id
              WHERE a.organization_id = p_org AND a.lead_id = p_lead AND p.active AND p.trigger_kind = 'monthly')
        ELSE (SELECT COALESCE(d.monthly_due_day, 5)::integer FROM public.leads l
              LEFT JOIN public.patient_monthly_due_preferences d ON d.organization_id = l.organization_id AND d.lead_id = l.id
              WHERE l.organization_id = p_org AND l.id = p_lead AND lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal') END;
$$;
REVOKE ALL ON FUNCTION public.patient_monthly_policy_day(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.patient_monthly_policy_day(uuid, uuid) TO service_role;

CREATE FUNCTION public.preview_payment_policy_conversion(p_org uuid, p_user uuid)
RETURNS TABLE (policy_key text, previous_method text, patient_count bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    RETURN QUERY SELECT CASE lower(btrim(l.payment_method))
        WHEN 'mensal' THEN 'monthly' WHEN 'ao final de cada consulta' THEN 'after_session'
        WHEN 'no agendamento' THEN 'booking' ELSE 'unmatched' END, l.payment_method, count(*)
    FROM public.leads l WHERE l.organization_id = p_org GROUP BY 1, l.payment_method ORDER BY 1, 2;
END;
$$;
REVOKE ALL ON FUNCTION public.preview_payment_policy_conversion(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_payment_policy_conversion(uuid, uuid) TO service_role;

CREATE FUNCTION public.list_payment_policy_patients(p_org uuid)
RETURNS TABLE (lead_id uuid, patient_name text, previous_method text, appointments jsonb, total_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT l.id, COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'), l.payment_method,
        COALESCE(appointments.items, '[]'::jsonb), count(*) OVER ()
    FROM public.leads l LEFT JOIN public.patient_payment_policies a ON a.organization_id = l.organization_id AND a.lead_id = l.id
    LEFT JOIN public.payment_policies p ON p.id = a.policy_id AND p.organization_id = a.organization_id AND p.active
    LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object(
        'appointment_id', ap.id, 'starts_at', ap.starts_at, 'lead_id', ap.lead_id,
        'service_id', ap.service_id, 'service_name', ap.service_name, 'professional_name', ap.professional_name,
        'provider', ap.provider, 'appointment_status', ap.status, 'attendance',
        CASE WHEN ap.attendance = 'no_show' AND ap.no_show_chargeable IS NOT TRUE THEN NULL ELSE ap.attendance END,
        'payment_status', ap.payment_status, 'cancel_charged', ap.cancel_charged, 'change_kind', ap.change_kind,
        'price_revision', snap.revision, 'price_lead_id', snap.lead_id, 'price_service_id', snap.service_id,
        'amount_cents', snap.amount_cents, 'coverage_kind', snap.coverage_kind, 'plan_id', snap.plan_id, 'plan_name', snap.plan_name
    ) ORDER BY ap.starts_at, ap.id) AS items
    FROM public.appointments ap LEFT JOIN LATERAL (
        SELECT s.revision,s.lead_id,s.service_id,s.amount_cents,s.coverage_kind,s.plan_id,s.plan_name
        FROM public.appointment_price_snapshots s WHERE s.organization_id = ap.organization_id AND s.appointment_id = ap.id
        ORDER BY s.revision DESC LIMIT 1
    ) snap ON true
    WHERE ap.organization_id = l.organization_id AND ap.lead_id = l.id AND ap.provider = 'crm'
        AND ap.starts_at < clock_timestamp() AND ap.payment_status IS DISTINCT FROM 'paid'
        AND (public.appointment_chargeable(ap.status, CASE WHEN ap.attendance = 'no_show' AND ap.no_show_chargeable IS NOT TRUE THEN NULL ELSE ap.attendance END, ap.cancel_charged, ap.change_kind)
             OR (ap.status = 'confirmed' AND ap.attendance IS NULL))
    ) appointments ON true
    WHERE l.organization_id = p_org AND p.id IS NULL
        AND (NULLIF(btrim(l.payment_method), '') IS NOT NULL OR EXISTS (SELECT 1 FROM public.appointments ap
            WHERE ap.organization_id = l.organization_id AND ap.lead_id = l.id AND ap.provider = 'crm'))
    ORDER BY l.id;
$$;
REVOKE ALL ON FUNCTION public.list_payment_policy_patients(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_payment_policy_patients(uuid) TO service_role;

CREATE FUNCTION public.payment_policy_counts(p_org uuid)
RETURNS TABLE (policy_id uuid, patient_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT a.policy_id, count(*) FROM public.patient_payment_policies a WHERE a.organization_id = p_org GROUP BY a.policy_id;
$$;
REVOKE ALL ON FUNCTION public.payment_policy_counts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_policy_counts(uuid) TO service_role;

-- Apply policy-aware eligibility to every existing monthly calculation.
CREATE OR REPLACE FUNCTION public.lock_monthly_balance(
    p_organization_id uuid, p_patient_id uuid, p_from_at timestamptz, p_before_at timestamptz,
    p_expected_appointment_ids uuid[], p_expected_total_cents numeric
) RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    current_ids uuid[];
    expected_ids uuid[];
    current_total numeric;
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text, 98123));
    PERFORM l.id FROM public.leads l
    WHERE l.id = p_patient_id AND l.organization_id = p_organization_id
        AND public.patient_monthly_policy_day(l.organization_id, l.id) IS NOT NULL
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;

    -- Lock the whole patient's eligible range so attendance, appointment and
    -- price-recording operations cannot race the amount being issued.
    PERFORM a.id FROM public.appointments a
    WHERE a.organization_id = p_organization_id AND a.lead_id = p_patient_id
        AND a.provider = 'crm' AND a.status IN ('confirmed','cancelled')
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
            AND a.provider = 'crm' AND public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind)
            AND a.payment_status IS DISTINCT FROM 'paid'
            AND a.starts_at >= p_from_at AND a.starts_at < p_before_at
            AND (price.revision IS NULL OR price.lead_id IS DISTINCT FROM p_patient_id
                OR price.service_id IS DISTINCT FROM a.service_id OR price.amount_cents IS NULL OR price.amount_cents < 0)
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
            AND a.provider = 'crm' AND public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind)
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

    RETURN current_ids;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_monthly_billing_preview(
    p_organization_id uuid, p_from_at timestamptz, p_before_at timestamptz, p_limit integer
) RETURNS TABLE (
    appointment_id uuid, starts_at timestamptz, lead_id uuid, patient_name text,
    service_id text, service_name text, professional_name text, provider text,
    appointment_status text, attendance text, payment_status text, payment_method text,
    monthly_due_day numeric, price_revision bigint, price_lead_id uuid, price_service_id text,
    amount_cents numeric, coverage_kind text, plan_id text, plan_name text, cancel_charged boolean, change_kind text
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
        a.status, a.attendance, a.payment_status, CASE WHEN public.patient_monthly_policy_day(l.organization_id, l.id) IS NOT NULL THEN 'Mensal' ELSE l.payment_method END, public.patient_monthly_policy_day(l.organization_id, l.id)::numeric,
        price.revision, price.lead_id, price.service_id, price.amount_cents,
        price.coverage_kind, price.plan_id, price.plan_name, a.cancel_charged, a.change_kind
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
        AND (public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind) OR (a.status = 'confirmed' AND a.attendance IS NULL))
        AND (
            a.lead_id IS NULL OR l.id IS NULL
            OR public.patient_monthly_policy_day(l.organization_id, l.id) IS NOT NULL
        )
    ORDER BY a.lead_id NULLS FIRST, a.starts_at, a.id
    LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_automatic_monthly_billing_pix_charge(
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
    current_month_due date;
    patient_due_day integer;
    system_actor uuid := pg_catalog.gen_random_uuid();
    new_charge_id uuid;
    persisted_creator uuid;
    persisted_source text;
    persisted_due_on date;
    now_at timestamptz := clock_timestamp();
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text, 98123));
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

    SELECT public.patient_monthly_policy_day(patient.organization_id, patient.id)
    INTO patient_due_day
    FROM public.leads patient
    LEFT JOIN public.patient_monthly_due_preferences due
        ON due.organization_id = patient.organization_id AND due.lead_id = patient.id
    WHERE patient.id = p_patient_id AND patient.organization_id = p_organization_id
        AND public.patient_monthly_policy_day(patient.organization_id, patient.id) IS NOT NULL
    FOR UPDATE OF patient;
    IF NOT FOUND OR patient_due_day NOT BETWEEN 1 AND 31 THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED';
    END IF;

    clinic_today := (now_at AT TIME ZONE clinic_time_zone)::date;
    current_month_first := date_trunc('month', clinic_today::timestamp)::date;
    current_month_last := (current_month_first + interval '1 month' - interval '1 day')::date;
    current_month_due := make_date(
        extract(year FROM clinic_today)::integer, extract(month FROM clinic_today)::integer,
        least(patient_due_day, extract(day FROM current_month_last)::integer)
    );
    IF clinic_today < current_month_due OR p_due_on <> current_month_due THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_AUTOMATIC_NOT_DUE';
    END IF;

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
