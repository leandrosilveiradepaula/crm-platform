-- Decisions are frozen on the original, server-only appointment. A request is
-- timestamped by Postgres, once per kind, never by the browser or the model.
ALTER TABLE public.appointments
    -- Existing rows keep the instant this migration ran; see the default below.
    ADD COLUMN charge_rule_activated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    -- Decided by when the appointment was, never by when someone marked it.
    ADD COLUMN no_show_chargeable boolean GENERATED ALWAYS AS (starts_at >= charge_rule_activated_at) STORED,
    -- What was received when the team confirmed the payment; NULL when unknown.
    ADD COLUMN paid_amount_cents integer CHECK (paid_amount_cents BETWEEN 1 AND 10000000),
    ADD COLUMN change_notice_history jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN cancel_requested_at timestamptz,
    ADD COLUMN reschedule_requested_at timestamptz,
    ADD COLUMN change_kind text CHECK (change_kind IN ('cancel','reschedule')),
    ADD COLUMN change_notice_at timestamptz,
    ADD COLUMN change_free_hours integer CHECK (change_free_hours IN (12,24,48,72)),
    ADD COLUMN change_policy_enabled boolean,
    ADD COLUMN change_time_zone text,
    ADD COLUMN paid_resolution text CHECK (paid_resolution IN ('credit','refund')),
    ADD COLUMN resolution_cents numeric,
    ADD CONSTRAINT paid_resolution_valid CHECK (
        (paid_resolution IS NULL AND resolution_cents IS NULL) OR
        (paid_resolution IS NOT NULL AND resolution_cents IS NOT NULL
         AND resolution_cents BETWEEN 1 AND 10000000 AND resolution_cents = trunc(resolution_cents)
         AND status = 'cancelled' AND payment_status IS NOT DISTINCT FROM 'paid'
         AND cancel_charged IS FALSE AND cancelled_by_type = 'user' AND cancelled_at IS NOT NULL)
    );
-- Rows created from now on are entirely under the rule, whatever their date.
ALTER TABLE public.appointments ALTER COLUMN charge_rule_activated_at SET DEFAULT '-infinity';

-- The team confirms a pending payment. The recorded price wins; without one the
-- amount checked in the bank statement must be informed.
CREATE FUNCTION public.mark_appointment_paid(p_org uuid, p_id uuid, p_user uuid, p_amount_cents numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    a public.appointments%ROWTYPE;
    amount numeric;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
        AND status = 'active' AND role IN ('admin','finance'))
        THEN RAISE EXCEPTION 'INVALID_PAYMENT_ACTOR'; END IF;
    SELECT * INTO a FROM public.appointments
        WHERE organization_id = p_org AND id = p_id AND payment_status = 'pending' FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    -- Only the latest revision counts, and only while it matches patient and service.
    SELECT CASE WHEN snap.lead_id = a.lead_id AND snap.service_id = a.service_id THEN NULLIF(snap.amount_cents, 0) END
        INTO amount FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = p_org AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1;
    amount := COALESCE(amount, p_amount_cents);
    IF amount IS NULL OR amount NOT BETWEEN 1 AND 10000000 OR amount <> trunc(amount)
        THEN RAISE EXCEPTION 'PAID_AMOUNT_REQUIRED'; END IF;
    UPDATE public.appointments SET payment_status = 'paid', paid_amount_cents = amount,
        paid_at = statement_timestamp(), paid_by = p_user, payment_due_at = NULL, updated_at = statement_timestamp()
    WHERE organization_id = p_org AND id = a.id;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_appointment_paid(uuid,uuid,uuid,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_appointment_paid(uuid,uuid,uuid,numeric) TO service_role;

-- Historical items predate the charge rule and have no inferred label.
ALTER TABLE public.monthly_billing_charge_items ADD COLUMN outcome text
    CHECK (outcome IN ('attended','no_show','cancel','reschedule'));

CREATE FUNCTION public.appointment_chargeable(p_status text, p_attendance text, p_cancel_charged boolean, p_change_kind text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT CASE p_status WHEN 'confirmed' THEN COALESCE(p_attendance IN ('attended','no_show'), false)
        WHEN 'cancelled' THEN p_cancel_charged IS TRUE AND p_change_kind IS NOT NULL ELSE false END
$$;

CREATE FUNCTION public.change_charge_due(p_start timestamptz, p_notice timestamptz, p_hours integer,
    p_enabled boolean, p_clinic boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = '' AS $$
    SELECT p_enabled AND NOT p_clinic AND p_start - p_notice < make_interval(hours => p_hours)
$$;

-- The event trail is private to the appointment. Withdrawing requires the
-- exact active timestamp so an old form cannot remove a subsequent request.
CREATE FUNCTION public.request_appointment_change(p_org uuid, p_id uuid, p_lead uuid, p_kind text,
    p_actor text, p_user uuid, p_reason text, p_withdraw_at timestamptz)
RETURNS timestamptz LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    active_at timestamptz;
    event_at timestamptz := statement_timestamp();
    next_at timestamptz;
BEGIN
    IF p_actor IS NULL OR p_actor NOT IN ('user','agent') OR (p_actor = 'user') <> (p_user IS NOT NULL)
        OR (p_actor = 'agent' AND p_withdraw_at IS NOT NULL)
        OR p_reason IS NULL OR btrim(p_reason) = '' OR length(p_reason) > 100
        OR (p_actor = 'user' AND NOT EXISTS (
            SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
                AND status = 'active' AND role IN ('admin','manager','vendedor')
        )) THEN RAISE EXCEPTION 'INVALID_CHANGE_REQUEST'; END IF;
    SELECT CASE WHEN p_kind = 'cancel' THEN cancel_requested_at ELSE reschedule_requested_at END
    INTO active_at FROM public.appointments
    WHERE organization_id = p_org AND id = p_id AND lead_id = p_lead AND status = 'confirmed'
        AND starts_at > event_at AND attendance IS NULL
        AND provider IN ('crm','simulated') AND p_kind IN ('cancel','reschedule') FOR UPDATE;
    IF NOT FOUND OR (p_withdraw_at IS NOT NULL AND active_at IS DISTINCT FROM p_withdraw_at)
        THEN RAISE EXCEPTION 'INVALID_CHANGE_REQUEST'; END IF;
    IF p_withdraw_at IS NULL AND active_at IS NOT NULL THEN RETURN active_at; END IF;
    next_at := CASE WHEN p_withdraw_at IS NULL THEN event_at END;
    UPDATE public.appointments SET
        cancel_requested_at = CASE WHEN p_kind = 'cancel' THEN next_at ELSE cancel_requested_at END,
        reschedule_requested_at = CASE WHEN p_kind = 'reschedule' THEN next_at ELSE reschedule_requested_at END,
        change_notice_history = change_notice_history || jsonb_build_array(jsonb_build_object(
            'kind',p_kind,'actor',p_actor,'user_id',p_user,'reason',btrim(p_reason),'at',event_at,
            'event',CASE WHEN p_withdraw_at IS NULL THEN 'registered' ELSE 'withdrawn' END,
            'notice_at',COALESCE(active_at,event_at)))
    WHERE organization_id = p_org AND id = p_id;
    RETURN event_at;
END;
$$;

CREATE FUNCTION public.decide_appointment_change(
    p_org uuid, p_id uuid, p_lead uuid, p_actor text, p_user uuid, p_reason text, p_note text,
    p_expected_charged boolean, p_resolution text, p_cents numeric, p_replacement jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    a public.appointments%ROWTYPE;
    replacement public.appointments%ROWTYPE;
    policy jsonb;
    zone text;
    hours integer;
    enabled boolean;
    moving boolean := p_replacement IS NOT NULL;
    clinic boolean := p_actor = 'system' OR COALESCE(p_reason IN ('Profissional desmarcou','Clínica precisou desmarcar'), false);
    action_at timestamptz := statement_timestamp();
    notice_at timestamptz;
    charged boolean;
BEGIN
    IF p_actor IS NULL OR p_actor NOT IN ('user','agent','system')
        OR (p_actor = 'user') <> (p_user IS NOT NULL)
        OR (p_actor = 'user' AND NOT EXISTS (
            SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
                -- Finance only takes part to record a credit or refund.
                AND status = 'active' AND (role IN ('admin','manager','vendedor')
                    OR (role = 'finance' AND p_resolution IS NOT NULL))
        )) OR (moving AND p_reason IS NOT NULL AND (p_actor <> 'user'
            OR p_reason NOT IN ('Profissional desmarcou','Clínica precisou desmarcar')))
        OR (NOT moving AND p_reason IS NULL)
        OR (p_actor <> 'system' AND p_reason = 'Pagamento não confirmado')
        OR (p_actor = 'agent' AND clinic) THEN RAISE EXCEPTION 'INVALID_CHANGE_ACTOR'; END IF;

    SELECT value -> 'cancellation' INTO policy FROM public.app_settings
        WHERE organization_id = p_org AND key = 'payment_policy' FOR SHARE;
    SELECT value ->> 'timeZone' INTO zone FROM public.app_settings
        WHERE organization_id = p_org AND key = 'scheduling' FOR SHARE;
    zone := COALESCE(zone, 'America/Sao_Paulo');
    PERFORM action_at AT TIME ZONE zone;
    hours := COALESCE((policy ->> 'freeHours')::integer, 48);
    enabled := COALESCE((policy ->> 'enabled')::boolean, true);

    SELECT * INTO a FROM public.appointments
        WHERE organization_id = p_org AND id = p_id AND lead_id IS NOT DISTINCT FROM p_lead FOR UPDATE;
    IF NOT FOUND OR a.status <> 'confirmed' OR a.provider NOT IN ('crm','simulated')
        OR (p_actor = 'system' AND (moving OR p_reason IS DISTINCT FROM 'Pagamento não confirmado'
            OR a.payment_status IS DISTINCT FROM 'pending' OR a.attendance IS NOT NULL OR a.payment_due_at IS NULL OR a.payment_due_at >= action_at))
        OR (p_actor = 'agent' AND (a.starts_at - action_at < make_interval(hours => hours) OR a.payment_status = 'paid'))
        THEN RAISE EXCEPTION 'CHANGE_UNAVAILABLE'; END IF;

    -- Same lock as monthly issuance. An outstanding instrument cannot be silently invalidated.
    IF EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.organization_id = p_org
        AND c.patient_id = a.lead_id AND c.status = 'open' AND a.id = ANY(c.appointment_ids))
        OR EXISTS (SELECT 1 FROM public.monthly_billing_pix_requests r WHERE r.organization_id = p_org
        AND r.patient_id = a.lead_id AND r.status = 'awaiting_code' AND a.id = ANY(r.appointment_ids))
        THEN RAISE EXCEPTION 'CHANGE_PIX_OPEN'; END IF;
    IF p_actor IN ('agent','user') AND (a.attendance IS NOT NULL OR a.starts_at <= clock_timestamp())
        THEN RAISE EXCEPTION 'CHANGE_UNAVAILABLE'; END IF;
    notice_at := COALESCE(CASE WHEN moving THEN LEAST(a.reschedule_requested_at, a.cancel_requested_at) ELSE a.cancel_requested_at END, action_at);
    -- A move only changes which request timestamp applies. No caller can
    -- override the charge. A stale preview can only abort the transaction.
    charged := public.change_charge_due(a.starts_at, notice_at, hours, enabled, clinic);
    IF charged IS NULL OR (p_actor <> 'user' AND charged) THEN RAISE EXCEPTION 'CHANGE_UNAVAILABLE'; END IF;
    IF p_actor = 'user' AND charged IS DISTINCT FROM p_expected_charged
        THEN RAISE EXCEPTION 'CHANGE_PREVIEW_EXPIRED'; END IF;

    IF NOT charged AND a.payment_status = 'paid' THEN
        -- Same roles as the billing:confirm permission.
        IF p_actor <> 'user' OR NOT EXISTS (SELECT 1 FROM public.profiles
                WHERE id = p_user AND organization_id = p_org AND status = 'active' AND role IN ('admin','finance'))
            THEN RAISE EXCEPTION 'PAID_RESOLUTION_REQUIRED'; END IF;
        -- Fail closed: never credit or refund against an unknown payment.
        IF a.paid_amount_cents IS NULL THEN RAISE EXCEPTION 'PAID_AMOUNT_UNKNOWN'; END IF;
        IF p_resolution IS NULL OR p_cents IS NULL OR p_cents > a.paid_amount_cents
            THEN RAISE EXCEPTION 'PAID_RESOLUTION_REQUIRED'; END IF;
    ELSIF p_resolution IS NOT NULL OR p_cents IS NOT NULL THEN RAISE EXCEPTION 'INVALID_PAID_RESOLUTION';
    END IF;

    IF moving THEN
        IF a.lead_id IS NULL OR p_replacement ->> 'provider' IS DISTINCT FROM a.provider
            OR (p_replacement ->> 'lead_id')::uuid IS DISTINCT FROM a.lead_id
            OR (p_actor = 'agent' AND (p_replacement ->> 'professional_id' IS DISTINCT FROM a.professional_id
                OR p_replacement ->> 'service_id' IS DISTINCT FROM a.service_id))
            THEN RAISE EXCEPTION 'INVALID_REPLACEMENT'; END IF;
        INSERT INTO public.appointments (organization_id, lead_id, conversation_id, provider, external_id,
            service_id, service_name, professional_id, professional_name, starts_at, ends_at,
            booked_by_type, booked_by, modality, unit, rescheduled_from)
        VALUES (p_org, a.lead_id, a.conversation_id, a.provider, p_replacement ->> 'external_id',
            p_replacement ->> 'service_id', p_replacement ->> 'service_name', p_replacement ->> 'professional_id',
            p_replacement ->> 'professional_name', (p_replacement ->> 'starts_at')::timestamptz,
            (p_replacement ->> 'ends_at')::timestamptz, p_actor, p_user, a.modality, p_replacement ->> 'unit', a.id)
        RETURNING * INTO replacement;
    END IF;

    UPDATE public.appointments SET status = 'cancelled', cancelled_at = action_at, updated_at = action_at,
        cancel_reason = p_reason, cancelled_by_type = p_actor, cancelled_by = p_user, cancel_note = p_note,
        cancel_charged = charged, change_kind = CASE WHEN moving THEN 'reschedule' ELSE 'cancel' END,
        change_notice_at = notice_at, change_free_hours = hours, change_policy_enabled = enabled, change_time_zone = zone,
        payment_status = CASE WHEN charged OR payment_status = 'paid' THEN payment_status END,
        payment_due_at = CASE WHEN charged OR payment_status = 'paid' THEN payment_due_at END,
        paid_resolution = p_resolution, resolution_cents = p_cents
    WHERE organization_id = p_org AND id = a.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'CHANGE_NOT_RECORDED'; END IF;
    RETURN jsonb_build_object('charged', charged, 'replacement', to_jsonb(replacement));
END;
$$;

-- Preview and confirm the exact same set of dates. Paid sessions require
-- individual handling. A changed set or outcome rolls back the entire series.
CREATE FUNCTION public.end_appointment_series(p_org uuid, p_series uuid, p_user uuid, p_expected jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    series public.appointment_series%ROWTYPE;
    slot record;
    policy jsonb;
    zone text;
    at_time timestamptz := statement_timestamp();
    decisions jsonb := '{}'::jsonb;
    due boolean;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
        AND status = 'active' AND role IN ('admin','manager','vendedor'))
        THEN RAISE EXCEPTION 'INVALID_CHANGE_ACTOR'; END IF;
    SELECT * INTO series FROM public.appointment_series
        WHERE id = p_series AND organization_id = p_org AND ends_on IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SERIES_UNAVAILABLE'; END IF;
    SELECT value -> 'cancellation' INTO policy FROM public.app_settings
        WHERE organization_id = p_org AND key = 'payment_policy' FOR SHARE;
    SELECT value ->> 'timeZone' INTO zone FROM public.app_settings
        WHERE organization_id = p_org AND key = 'scheduling' FOR SHARE;
    FOR slot IN SELECT id, lead_id, starts_at, cancel_requested_at FROM public.appointments
        WHERE organization_id = p_org AND series_id = p_series AND status = 'confirmed'
            AND starts_at > at_time AND attendance IS NULL AND payment_status IS DISTINCT FROM 'paid'
        ORDER BY id FOR UPDATE
    LOOP
        IF slot.lead_id IS DISTINCT FROM series.lead_id THEN RAISE EXCEPTION 'CHANGE_UNAVAILABLE'; END IF;
        due := public.change_charge_due(slot.starts_at, COALESCE(slot.cancel_requested_at, at_time),
            COALESCE((policy ->> 'freeHours')::integer, 48), COALESCE((policy ->> 'enabled')::boolean, true), false);
        decisions := decisions || jsonb_build_object(slot.id::text, due);
    END LOOP;
    IF p_expected IS NULL THEN RETURN decisions; END IF;
    IF p_expected IS DISTINCT FROM decisions THEN RAISE EXCEPTION 'CHANGE_PREVIEW_EXPIRED'; END IF;
    FOR slot IN SELECT key::uuid AS id, value::boolean AS charged FROM jsonb_each_text(decisions)
    LOOP
        PERFORM public.decide_appointment_change(p_org, slot.id, series.lead_id, 'user', p_user,
            'Horário fixo encerrado', NULL, slot.charged, NULL, NULL, NULL);
    END LOOP;
    UPDATE public.appointment_series SET updated_at = at_time,
        ends_on = GREATEST(series.starts_on, (at_time AT TIME ZONE COALESCE(zone,'America/Sao_Paulo'))::date)
        WHERE organization_id = p_org AND id = p_series;
    RETURN decisions;
END;
$$;
REVOKE ALL ON FUNCTION public.end_appointment_series(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.end_appointment_series(uuid,uuid,uuid,jsonb) TO service_role;

-- A single locked balance for settlement, manual/automatic issuance and bank requests.
CREATE FUNCTION public.lock_monthly_balance(
    p_organization_id uuid, p_patient_id uuid, p_from_at timestamptz, p_before_at timestamptz,
    p_expected_appointment_ids uuid[], p_expected_total_cents numeric
) RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    current_ids uuid[];
    expected_ids uuid[];
    current_total numeric;
BEGIN
    PERFORM l.id FROM public.leads l
    WHERE l.id = p_patient_id AND l.organization_id = p_organization_id
        AND lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal'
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
REVOKE ALL ON FUNCTION public.lock_monthly_balance(uuid,uuid,timestamptz,timestamptz,uuid[],numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_monthly_balance(uuid,uuid,timestamptz,timestamptz,uuid[],numeric) TO service_role;

-- Serialize the initial bank request too. The final registration and the
-- automatic due-date guard both call create_monthly_billing_pix_charge.
CREATE FUNCTION public.guard_request_appointments() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM public.lock_monthly_balance(NEW.organization_id, NEW.patient_id, NEW.from_at, NEW.before_at,
        NEW.appointment_ids, NEW.amount_cents);
    IF EXISTS (SELECT FROM public.monthly_billing_charges WHERE organization_id = NEW.organization_id
        AND patient_id = NEW.patient_id AND status = 'open') THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_EXISTING_CHARGE'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER check_request_appointments BEFORE INSERT ON public.monthly_billing_pix_requests
    FOR EACH ROW EXECUTE FUNCTION public.guard_request_appointments();
REVOKE ALL ON FUNCTION public.appointment_chargeable(text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.appointment_chargeable(text,text,boolean,text) TO service_role;
REVOKE ALL ON FUNCTION public.change_charge_due(timestamptz,timestamptz,integer,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_charge_due(timestamptz,timestamptz,integer,boolean,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.request_appointment_change(uuid,uuid,uuid,text,text,uuid,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_appointment_change(uuid,uuid,uuid,text,text,uuid,text,timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.decide_appointment_change(uuid,uuid,uuid,text,uuid,text,text,boolean,text,numeric,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_appointment_change(uuid,uuid,uuid,text,uuid,text,text,boolean,text,numeric,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.guard_request_appointments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_request_appointments() TO service_role;

CREATE OR REPLACE FUNCTION public.record_appointment_price_snapshot(
    p_organization_id uuid, p_appointment_id uuid, p_lead_id uuid, p_expected_revision bigint,
    p_service_id text, p_coverage_kind text, p_plan_id text, p_plan_name text,
    p_amount_cents numeric, p_clinic_session_price_cents numeric, p_recorded_by uuid, p_expected_settings jsonb
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    a public.appointments%ROWTYPE;
    latest_revision bigint;
    new_revision bigint;
    current_settings jsonb;
BEGIN
    -- Settings must still be exactly the configuration used to compute the
    -- displayed price; the shared lock prevents an update until we commit.
    SELECT value INTO current_settings FROM public.app_settings
        WHERE organization_id = p_organization_id AND key = 'scheduling' FOR SHARE;
    IF NOT FOUND OR current_settings IS NULL OR current_settings IS DISTINCT FROM p_expected_settings THEN
        RAISE EXCEPTION 'PRICE_SETTINGS_CHANGED';
    END IF;
    SELECT * INTO a FROM public.appointments
        WHERE id = p_appointment_id AND organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND OR a.provider <> 'crm' OR NOT public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind)
        OR a.lead_id IS NULL OR a.lead_id IS DISTINCT FROM p_lead_id OR a.service_id <> p_service_id THEN
        RAISE EXCEPTION 'APPOINTMENT_NOT_ELIGIBLE';
    END IF;
    SELECT revision INTO latest_revision FROM public.appointment_price_snapshots
        WHERE organization_id = p_organization_id AND appointment_id = p_appointment_id
        ORDER BY revision DESC LIMIT 1;
    IF latest_revision IS DISTINCT FROM p_expected_revision THEN
        RAISE EXCEPTION 'STALE_APPOINTMENT_PRICE';
    END IF;
    INSERT INTO public.appointment_price_snapshots (
        organization_id, appointment_id, lead_id, service_id, service_name,
        coverage_kind, plan_id, plan_name, amount_cents, clinic_session_price_cents, recorded_by
    ) VALUES (
        p_organization_id, p_appointment_id, a.lead_id, a.service_id, a.service_name,
        p_coverage_kind, p_plan_id, p_plan_name, p_amount_cents, p_clinic_session_price_cents, p_recorded_by
    ) RETURNING revision INTO new_revision;
    RETURN new_revision;
END;
$$;
REVOKE ALL ON FUNCTION public.record_appointment_price_snapshot(uuid, uuid, uuid, bigint, text, text, text, text, numeric, numeric, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_appointment_price_snapshot(uuid, uuid, uuid, bigint, text, text, text, text, numeric, numeric, uuid, jsonb) TO service_role;

DROP FUNCTION public.list_billing_review(uuid,timestamptz,uuid,integer);
CREATE OR REPLACE FUNCTION public.list_billing_review(
    p_organization_id uuid, p_before_at timestamptz, p_before_id uuid, p_limit integer, p_resolutions boolean DEFAULT false
) RETURNS TABLE (
    appointment_id uuid, starts_at timestamptz, lead_id uuid, patient_name text,
    service_name text, professional_name text, payment_status text,
    price_revision bigint, amount_cents numeric, coverage_kind text, plan_name text,
    price_mismatch boolean, outcome text, paid_resolution text, resolution_cents numeric,
    decided_at timestamptz, decided_by uuid, decided_by_name text
) LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF p_organization_id IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 51
        OR (p_before_at IS NULL) <> (p_before_id IS NULL) THEN
        RAISE EXCEPTION 'INVALID_BILLING_REVIEW_PAGE';
    END IF;
    RETURN QUERY
    SELECT a.id, a.starts_at, l.id,
        COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'),
        a.service_name, a.professional_name, a.payment_status,
        CASE WHEN s.lead_id = a.lead_id AND s.service_id = a.service_id THEN s.revision ELSE NULL END,
        CASE WHEN s.lead_id = a.lead_id AND s.service_id = a.service_id THEN s.amount_cents ELSE NULL END,
        CASE WHEN s.lead_id = a.lead_id AND s.service_id = a.service_id THEN s.coverage_kind ELSE NULL END,
        CASE WHEN s.lead_id = a.lead_id AND s.service_id = a.service_id THEN s.plan_name ELSE NULL END,
        (s.revision IS NOT NULL AND (s.lead_id IS DISTINCT FROM a.lead_id OR s.service_id IS DISTINCT FROM a.service_id)),
        CASE WHEN a.status = 'cancelled' THEN a.change_kind ELSE a.attendance END,
        a.paid_resolution, a.resolution_cents, a.cancelled_at, a.cancelled_by, staff.full_name::text
    FROM public.appointments a
    LEFT JOIN public.profiles staff ON staff.id = a.cancelled_by AND staff.organization_id = a.organization_id
    LEFT JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
    LEFT JOIN LATERAL (
        SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents, snap.coverage_kind, snap.plan_name
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) s ON true
    WHERE a.organization_id = p_organization_id AND a.provider = 'crm'
        AND CASE WHEN p_resolutions THEN a.paid_resolution IS NOT NULL ELSE public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind) END
        AND (p_before_at IS NULL OR (a.starts_at, a.id) < (p_before_at, p_before_id))
    ORDER BY a.starts_at DESC, a.id DESC LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.list_billing_review(uuid, timestamptz, uuid, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_billing_review(uuid, timestamptz, uuid, integer, boolean) TO service_role;

DROP FUNCTION public.list_monthly_billing_preview(uuid,timestamptz,timestamptz,integer);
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
        a.status, a.attendance, a.payment_status, l.payment_method, due.monthly_due_day,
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
            OR lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal'
        )
    ORDER BY a.lead_id NULLS FIRST, a.starts_at, a.id
    LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.list_monthly_billing_preview(uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_monthly_billing_preview(uuid, timestamptz, timestamptz, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_paid(
    p_organization_id uuid, p_patient_id uuid, p_starts_on date,
    p_from_at timestamptz, p_before_at timestamptz,
    p_expected_appointment_ids uuid[], p_expected_total_cents numeric, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    configured_start date;
    clinic_time_zone text;
    configured_from timestamptz;
    current_ids uuid[];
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

    current_ids := public.lock_monthly_balance(p_organization_id, p_patient_id, p_from_at, p_before_at,
        p_expected_appointment_ids, p_expected_total_cents);

    IF EXISTS (SELECT FROM public.monthly_billing_charges WHERE organization_id = p_organization_id
            AND patient_id = p_patient_id AND status = 'open')
        OR EXISTS (SELECT FROM public.monthly_billing_pix_requests WHERE organization_id = p_organization_id
            AND patient_id = p_patient_id AND status = 'awaiting_code')
        THEN RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN'; END IF;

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

CREATE OR REPLACE FUNCTION public.create_monthly_billing_pix_charge(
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

    current_ids := public.lock_monthly_balance(p_organization_id, p_patient_id, p_from_at, p_before_at,
        p_expected_appointment_ids, p_expected_total_cents);

    SELECT * INTO existing_charge FROM public.monthly_billing_charges c
    WHERE c.organization_id = p_organization_id AND c.patient_id = p_patient_id AND c.status = 'open'
    FOR UPDATE;
    IF FOUND THEN
        IF existing_charge.appointment_ids IS DISTINCT FROM current_ids
            OR existing_charge.amount_cents <> p_expected_total_cents THEN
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
        p_expected_total_cents, current_ids, p_pix_txid, p_pix_payload, p_created_by
    ) RETURNING * INTO new_charge;

    INSERT INTO public.monthly_billing_charge_items (
        organization_id, charge_id, appointment_id, starts_at, service_id, service_name,
        professional_name, coverage_kind, plan_id, plan_name, amount_cents, outcome
    )
    SELECT a.organization_id, new_charge.id, a.id, a.starts_at, a.service_id, a.service_name,
        a.professional_name, price.coverage_kind, price.plan_id, price.plan_name, price.amount_cents,
        CASE WHEN a.status = 'cancelled' THEN a.change_kind ELSE a.attendance END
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

CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge(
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
    -- Keep the organization lock introduced by the 20270102 OFX confirmation path.
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    PERFORM l.id FROM public.leads l WHERE l.id = charge.patient_id AND l.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;
    PERFORM a.id FROM public.appointments a
    JOIN public.monthly_billing_charge_items i ON i.appointment_id = a.id
        AND i.organization_id = a.organization_id AND i.charge_id = charge.id
    ORDER BY a.id FOR UPDATE OF a;
    SELECT count(*), COALESCE(sum(i.amount_cents), 0), array_agg(i.appointment_id ORDER BY i.appointment_id)
    INTO item_count, item_total, item_ids FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id;
    IF item_count <> cardinality(charge.appointment_ids) OR item_ids IS DISTINCT FROM charge.appointment_ids
        OR item_total <> charge.amount_cents THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PIX_ITEMS_CHANGED';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.monthly_billing_charge_items i
        LEFT JOIN public.appointments a ON a.id = i.appointment_id AND a.organization_id = i.organization_id
        WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
            AND (a.id IS NULL OR a.lead_id IS DISTINCT FROM charge.patient_id OR a.provider <> 'crm'
                OR NOT public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind)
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
    UPDATE public.monthly_billing_charges SET status = 'paid', paid_by = p_confirmed_by, paid_at = confirmed_at
    WHERE id = charge.id AND organization_id = p_organization_id AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    IF charge.source_request_id IS NOT NULL THEN
        UPDATE public.monthly_billing_pix_requests SET status = 'paid', updated_at = confirmed_at
        WHERE id = charge.source_request_id AND organization_id = p_organization_id AND status IN ('ready', 'sent', 'manual_pending', 'needs_review');
        IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_LINK_CHANGED'; END IF;
    END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) TO service_role;
