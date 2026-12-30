-- Health plan batches (malote): the sessions sent to one operator on one date. A session is
-- settled (paid or refused) only against the batch that sent it, and what the plan paid
-- appears in the payment ledger.
BEGIN;

CREATE TABLE public.health_plan_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    plan_id text NOT NULL CHECK (char_length(plan_id) BETWEEN 1 AND 40),
    plan_name text NOT NULL CHECK (char_length(plan_name) BETWEEN 1 AND 80),
    number integer NOT NULL CHECK (number > 0),
    sent_on date NOT NULL,
    protocol text CHECK (protocol IS NULL OR char_length(protocol) BETWEEN 1 AND 80),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (organization_id, number),
    UNIQUE (id, organization_id),
    FOREIGN KEY (created_by, organization_id) REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT
);
CREATE INDEX health_plan_batches_actor ON public.health_plan_batches (created_by, organization_id);

CREATE TABLE public.health_plan_batch_items (
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL REFERENCES public.appointments (id) ON DELETE CASCADE,
    batch_id uuid NOT NULL,
    expected_cents integer NOT NULL CHECK (expected_cents BETWEEN 0 AND 10000000),
    -- One session is sent in one batch only.
    PRIMARY KEY (organization_id, appointment_id),
    FOREIGN KEY (batch_id, organization_id) REFERENCES public.health_plan_batches (id, organization_id) ON DELETE CASCADE
);
CREATE INDEX health_plan_batch_items_batch ON public.health_plan_batch_items (batch_id, organization_id);
CREATE INDEX health_plan_batch_items_appointment ON public.health_plan_batch_items (appointment_id);

ALTER TABLE public.health_plan_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_plan_batch_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.health_plan_batches, public.health_plan_batch_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.health_plan_batches, public.health_plan_batch_items TO service_role;

CREATE FUNCTION public.create_health_plan_batch(
    p_org uuid, p_actor uuid, p_plan_id text, p_plan_name text, p_sent_on date, p_protocol text, p_appointments uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    batch uuid;
    wanted integer;
    inserted integer;
    clean_protocol text := NULLIF(btrim(p_protocol), '');
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    SELECT count(DISTINCT item.id) INTO wanted FROM unnest(p_appointments) AS item(id);
    IF p_plan_id IS NULL OR char_length(p_plan_id) NOT BETWEEN 1 AND 40 OR btrim(COALESCE(p_plan_name, '')) = ''
        OR p_sent_on IS NULL OR p_appointments IS NULL OR wanted NOT BETWEEN 1 AND 500 OR wanted <> cardinality(p_appointments)
        OR char_length(COALESCE(clean_protocol, '')) > 80 THEN
        RAISE EXCEPTION 'INVALID_PLAN_BATCH';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('plan_batch:' || p_org::text, 0));
    PERFORM id FROM public.appointments WHERE organization_id = p_org AND id = ANY(p_appointments) ORDER BY id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.health_plan_batch_items WHERE organization_id = p_org AND appointment_id = ANY(p_appointments))
        OR EXISTS (SELECT 1 FROM public.appointment_plan_settlements WHERE organization_id = p_org AND appointment_id = ANY(p_appointments)) THEN
        RAISE EXCEPTION 'PLAN_BATCH_SESSION_ALREADY_SENT';
    END IF;
    INSERT INTO public.health_plan_batches (organization_id, plan_id, plan_name, number, sent_on, protocol, created_by)
    SELECT p_org, p_plan_id, left(btrim(p_plan_name), 80), COALESCE(max(b.number), 0) + 1, p_sent_on, clean_protocol, p_actor
    FROM public.health_plan_batches b WHERE b.organization_id = p_org
    RETURNING id INTO batch;
    -- Only performed (or charged no-show) sessions of this plan with its value recorded.
    INSERT INTO public.health_plan_batch_items (organization_id, appointment_id, batch_id, expected_cents)
    SELECT p_org, a.id, batch, price.clinic_session_price_cents::integer
    FROM public.appointments a
    JOIN LATERAL (
        SELECT s.coverage_kind, s.plan_id, s.clinic_session_price_cents FROM public.appointment_price_snapshots s
        WHERE s.organization_id = a.organization_id AND s.appointment_id = a.id ORDER BY s.revision DESC LIMIT 1
    ) price ON price.coverage_kind = 'plan' AND price.plan_id = p_plan_id AND price.clinic_session_price_cents IS NOT NULL
    WHERE a.organization_id = p_org AND a.id = ANY(p_appointments) AND a.provider = 'crm' AND a.status = 'confirmed'
        AND (a.attendance = 'attended' OR (a.attendance = 'no_show' AND a.no_show_chargeable IS TRUE));
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted <> wanted THEN RAISE EXCEPTION 'PLAN_BATCH_SESSION_NOT_ELIGIBLE'; END IF;
    RETURN batch;
END;
$$;
REVOKE ALL ON FUNCTION public.create_health_plan_batch(uuid, uuid, text, text, date, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_health_plan_batch(uuid, uuid, text, text, date, text, uuid[]) TO service_role;

-- A batch registered by mistake is removed while the plan has answered nothing.
CREATE FUNCTION public.delete_health_plan_batch(p_org uuid, p_actor uuid, p_batch uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE removed integer;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    PERFORM pg_advisory_xact_lock(hashtextextended('plan_batch:' || p_org::text, 0));
    IF EXISTS (SELECT 1 FROM public.health_plan_batch_items i
        JOIN public.appointment_plan_settlements s ON s.organization_id = i.organization_id AND s.appointment_id = i.appointment_id
        WHERE i.organization_id = p_org AND i.batch_id = p_batch) THEN
        RAISE EXCEPTION 'PLAN_BATCH_HAS_SETTLEMENTS';
    END IF;
    DELETE FROM public.health_plan_batches WHERE organization_id = p_org AND id = p_batch;
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_health_plan_batch(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_health_plan_batch(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.record_plan_settlement(
    p_org uuid, p_appointment uuid, p_actor uuid, p_status text, p_received_cents integer, p_reason text, p_settled_on date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    price_coverage text;
    sent date;
    clean_reason text := NULLIF(btrim(p_reason), '');
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    IF p_status NOT IN ('paid', 'denied') OR p_settled_on IS NULL
        OR (p_status = 'paid' AND (p_received_cents IS NULL OR p_received_cents < 0 OR p_received_cents > 10000000))
        OR (p_status = 'denied' AND (clean_reason IS NULL OR char_length(clean_reason) > 200)) THEN
        RAISE EXCEPTION 'INVALID_PLAN_SETTLEMENT';
    END IF;
    PERFORM 1 FROM public.appointments WHERE id = p_appointment AND organization_id = p_org AND provider = 'crm' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_SETTLEMENT_APPOINTMENT_NOT_FOUND'; END IF;
    -- Only a session whose latest recorded price is a health plan's can be settled.
    SELECT s.coverage_kind INTO price_coverage FROM public.appointment_price_snapshots s
        WHERE s.organization_id = p_org AND s.appointment_id = p_appointment ORDER BY s.revision DESC LIMIT 1;
    IF price_coverage IS DISTINCT FROM 'plan' THEN RAISE EXCEPTION 'PLAN_SETTLEMENT_NOT_PLAN_SESSION'; END IF;
    -- The plan answers for what was sent to it.
    SELECT b.sent_on INTO sent FROM public.health_plan_batch_items i
        JOIN public.health_plan_batches b ON b.id = i.batch_id AND b.organization_id = i.organization_id
        WHERE i.organization_id = p_org AND i.appointment_id = p_appointment;
    IF sent IS NULL THEN RAISE EXCEPTION 'PLAN_SETTLEMENT_NOT_IN_BATCH'; END IF;
    IF p_settled_on < sent THEN RAISE EXCEPTION 'PLAN_SETTLEMENT_BEFORE_SENT'; END IF;
    INSERT INTO public.appointment_plan_settlements (organization_id, appointment_id, status, received_cents, reason, settled_on, recorded_by, recorded_at)
    VALUES (p_org, p_appointment, p_status, CASE WHEN p_status = 'paid' THEN p_received_cents END, CASE WHEN p_status = 'denied' THEN clean_reason END,
        p_settled_on, p_actor, clock_timestamp())
    ON CONFLICT (organization_id, appointment_id) DO UPDATE SET status = excluded.status, received_cents = excluded.received_cents,
        reason = excluded.reason, settled_on = excluded.settled_on, recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at;
END;
$$;

-- Same ledger as 20270121000000, plus what the health plans paid, on the day they paid.
CREATE OR REPLACE FUNCTION public.list_payment_ledger(
    p_org uuid, p_from timestamptz, p_to timestamptz, p_patient uuid, p_limit integer
) RETURNS TABLE (
    kind text, occurred_at timestamptz, appointment_id uuid, patient_id uuid, patient_name text,
    service_name text, professional_name text, starts_at timestamptz, amount_cents bigint,
    method text, charge_id uuid, reference text
) LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF p_org IS NULL OR p_from IS NULL OR p_to IS NULL OR p_from >= p_to
        OR p_to - p_from > interval '400 days' OR p_limit IS NULL OR p_limit < 1 OR p_limit > 5001 THEN
        RAISE EXCEPTION 'INVALID_PAYMENT_LEDGER_RANGE';
    END IF;
    RETURN QUERY
    SELECT * FROM (
        SELECT 'payment'::text, a.paid_at, a.id, l.id,
            COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'),
            a.service_name, a.professional_name, a.starts_at, a.paid_amount_cents::bigint,
            CASE
                WHEN EXISTS (SELECT 1 FROM public.patient_credit_settlements s
                    WHERE s.organization_id = a.organization_id AND a.id = ANY(s.appointment_ids)) THEN 'credit'
                WHEN charge.id IS NOT NULL THEN 'pix_charge'
                ELSE 'manual'
            END,
            charge.id, NULL::text
        FROM public.appointments a
        LEFT JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
        LEFT JOIN LATERAL (
            SELECT c.id FROM public.monthly_billing_charges c
            WHERE c.organization_id = a.organization_id AND c.status = 'paid' AND a.id = ANY(c.appointment_ids)
            ORDER BY c.paid_at DESC, c.id LIMIT 1
        ) charge ON true
        WHERE a.organization_id = p_org AND a.provider = 'crm' AND a.payment_status = 'paid'
            AND a.paid_at >= p_from AND a.paid_at < p_to
            AND (p_patient IS NULL OR a.lead_id = p_patient)
        UNION ALL
        SELECT 'refund'::text, r.refunded_at, a.id, l.id,
            COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'),
            a.service_name, a.professional_name, a.starts_at, r.amount_cents::bigint,
            'refund'::text, NULL::uuid, r.reference
        FROM public.appointment_refund_installments r
        JOIN public.appointments a ON a.id = r.appointment_id AND a.organization_id = r.organization_id
        LEFT JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
        WHERE r.organization_id = p_org AND r.refunded_at >= p_from AND r.refunded_at < p_to
            AND (p_patient IS NULL OR a.lead_id = p_patient)
        UNION ALL
        SELECT 'payment'::text, paid.at, a.id, l.id,
            COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'),
            a.service_name, a.professional_name, a.starts_at, s.received_cents::bigint,
            'health_plan'::text, NULL::uuid,
            CASE WHEN b.id IS NOT NULL THEN b.plan_name || ' · malote ' || b.number || COALESCE(' · ' || b.protocol, '') END
        FROM public.appointment_plan_settlements s
        CROSS JOIN LATERAL (SELECT (s.settled_on + time '12:00') AT TIME ZONE public.organization_time_zone(p_org) AS at) paid
        JOIN public.appointments a ON a.id = s.appointment_id AND a.organization_id = s.organization_id
        LEFT JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
        LEFT JOIN public.health_plan_batch_items i ON i.organization_id = s.organization_id AND i.appointment_id = s.appointment_id
        LEFT JOIN public.health_plan_batches b ON b.id = i.batch_id AND b.organization_id = i.organization_id
        WHERE s.organization_id = p_org AND s.status = 'paid' AND s.received_cents > 0
            AND paid.at >= p_from AND paid.at < p_to
            AND (p_patient IS NULL OR a.lead_id = p_patient)
    ) ledger
    ORDER BY 2, 3
    LIMIT p_limit;
END;
$$;

COMMIT;
