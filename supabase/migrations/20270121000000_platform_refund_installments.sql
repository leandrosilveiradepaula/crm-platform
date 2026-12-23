BEGIN;

-- A decided refund can be returned in installments, each with an optional receipt file.
-- public.appointment_refunds stays the "settled" record: one row, created when the
-- installments reach the decided amount. The CRM moves no money.
CREATE TABLE public.appointment_refund_installments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 10000000),
    reference text CHECK (reference IS NULL OR (char_length(reference) BETWEEN 1 AND 120 AND reference = btrim(reference))),
    receipt_path text CHECK (receipt_path IS NULL OR (char_length(receipt_path) <= 300 AND receipt_path LIKE 'refunds/%')),
    receipt_mime text CHECK (receipt_mime IS NULL OR receipt_mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
    refunded_by uuid NOT NULL,
    refunded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT refund_installment_receipt_pair CHECK ((receipt_path IS NULL) = (receipt_mime IS NULL)),
    FOREIGN KEY (appointment_id, organization_id) REFERENCES public.appointments(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (refunded_by, organization_id) REFERENCES public.profiles(id, organization_id)
);
CREATE INDEX appointment_refund_installments_appointment ON public.appointment_refund_installments (organization_id, appointment_id);
ALTER TABLE public.appointment_refund_installments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.appointment_refund_installments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.appointment_refund_installments TO service_role;

-- Refunds already settled in one piece become one installment each.
INSERT INTO public.appointment_refund_installments (organization_id, appointment_id, amount_cents, reference, refunded_by, refunded_at)
SELECT organization_id, appointment_id, amount_cents, reference, refunded_by, refunded_at FROM public.appointment_refunds;

DROP FUNCTION public.record_appointment_refund(uuid, uuid, uuid, integer, text);

-- Records one installment. p_total is the decided amount the caller saw; any change since then fails closed.
-- Returns the cents still to return (0 when settled), or NULL when refused.
CREATE FUNCTION public.record_refund_installment(
    p_org uuid, p_appointment uuid, p_actor uuid, p_amount integer, p_total integer, p_reference text, p_receipt_path text, p_receipt_mime text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE appt public.appointments%ROWTYPE; returned bigint; reference text := NULLIF(btrim(p_reference), '');
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    IF p_amount IS NULL OR p_amount <= 0 OR p_total IS NULL OR p_total <= 0 THEN RETURN NULL; END IF;
    IF (p_receipt_path IS NULL) <> (p_receipt_mime IS NULL)
        OR (p_receipt_path IS NOT NULL AND p_receipt_path NOT LIKE 'refunds/' || p_org::text || '/%') THEN RETURN NULL; END IF;
    SELECT * INTO appt FROM public.appointments WHERE organization_id = p_org AND id = p_appointment FOR UPDATE;
    IF NOT FOUND OR appt.paid_resolution IS DISTINCT FROM 'refund' OR appt.resolution_cents IS DISTINCT FROM p_total::numeric THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM public.appointment_refunds WHERE organization_id = p_org AND appointment_id = p_appointment) THEN RETURN NULL; END IF;
    SELECT COALESCE(sum(amount_cents), 0) INTO returned FROM public.appointment_refund_installments
        WHERE organization_id = p_org AND appointment_id = p_appointment;
    IF returned + p_amount > p_total THEN RETURN NULL; END IF;
    INSERT INTO public.appointment_refund_installments (organization_id, appointment_id, amount_cents, reference, receipt_path, receipt_mime, refunded_by)
    VALUES (p_org, p_appointment, p_amount, reference, p_receipt_path, p_receipt_mime, p_actor);
    IF returned + p_amount = p_total THEN
        INSERT INTO public.appointment_refunds (organization_id, appointment_id, amount_cents, reference, refunded_by)
        VALUES (p_org, p_appointment, p_total, reference, p_actor) ON CONFLICT (organization_id, appointment_id) DO NOTHING;
    END IF;
    RETURN (p_total - returned - p_amount)::integer;
END;
$$;
REVOKE ALL ON FUNCTION public.record_refund_installment(uuid, uuid, uuid, integer, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_refund_installment(uuid, uuid, uuid, integer, integer, text, text, text) TO service_role;

-- The ledger lists each installment on the day it was returned.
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
    ) ledger
    ORDER BY 2, 3
    LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.list_payment_ledger(uuid, timestamptz, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_payment_ledger(uuid, timestamptz, timestamptz, uuid, integer) TO service_role;
COMMIT;
