-- Retain the original Pix while freeing its other appointments for a new charge.
ALTER TABLE public.monthly_billing_charges DROP CONSTRAINT monthly_billing_charges_replaced_reason_check;
ALTER TABLE public.monthly_billing_charges ADD CONSTRAINT monthly_billing_charges_replaced_reason_check
    CHECK (replaced_reason IN ('new_charge', 'appointment_no_longer_chargeable', 'old_code_paid', 'appointment_paid'));

CREATE OR REPLACE FUNCTION public.mark_appointment_paid(p_org uuid, p_id uuid, p_user uuid, p_amount_cents numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    a public.appointments%ROWTYPE;
    amount numeric;
    charge_id uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
        AND status = 'active' AND role IN ('admin','finance'))
        THEN RAISE EXCEPTION 'INVALID_PAYMENT_ACTOR'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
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
    -- A bank request without a code has no charge yet; its snapshot is stale.
    UPDATE public.monthly_billing_pix_requests SET status = 'cancelled', cancelled_by = p_user,
        cancelled_at = clock_timestamp(), cancel_reason = 'balance_changed', updated_at = clock_timestamp()
    WHERE organization_id = p_org AND status = 'awaiting_code' AND p_id = ANY(appointment_ids);
    SELECT x.charge_id INTO charge_id FROM public.monthly_billing_active_appointments x
        WHERE x.organization_id = p_org AND x.appointment_id = p_id;
    IF charge_id IS NOT NULL THEN
        PERFORM public.replace_billing_charge(p_org, charge_id, 'appointment_paid', p_user);
    END IF;
    UPDATE public.appointments SET payment_status = 'paid', paid_amount_cents = amount,
        paid_at = statement_timestamp(), paid_by = p_user, payment_due_at = NULL, updated_at = statement_timestamp()
    WHERE organization_id = p_org AND id = a.id;
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.rebuild_billing_charge(p_org uuid, p_charge uuid, p_listed uuid[], p_ids uuid[], p_total numeric,
    p_pix_txid text, p_pix_payload text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    old public.monthly_billing_charges%ROWTYPE;
    result uuid;
BEGIN
    IF p_org IS NULL OR p_charge IS NULL OR p_listed IS NULL OR p_ids IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CHARGE';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    SELECT * INTO old FROM public.monthly_billing_charges c
    WHERE c.organization_id = p_org AND c.id = p_charge AND c.status = 'replaced' AND c.replaced_by IS NULL
        AND c.replaced_reason IN ('appointment_no_longer_chargeable', 'old_code_paid', 'appointment_paid') AND c.created_via <> 'bank'
    FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF NOT p_ids <@ old.appointment_ids THEN RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED'; END IF;
    IF EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.organization_id = p_org AND c.status = 'open'
        AND c.appointment_ids && p_ids) THEN RETURN false; END IF;
    result := public.issue_plan_charge(p_org, old.patient_id, p_listed, p_ids, p_total, '{}',
        p_pix_txid, p_pix_payload, COALESCE(old.created_by, gen_random_uuid()), NULL, NULL);
    IF old.created_via = 'automatic' THEN
        UPDATE public.monthly_billing_charges SET created_by = NULL, created_via = 'automatic', cycle_key = 'rebuild:' || old.id::text
        WHERE organization_id = p_org AND id = result;
    END IF;
    UPDATE public.monthly_billing_charges SET replaced_by = result WHERE organization_id = p_org AND id = old.id;
    RETURN true;
END;
$$;
