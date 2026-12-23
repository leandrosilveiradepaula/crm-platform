BEGIN;

-- Read-only ledger of payments recorded on appointments and refunds settled by
-- Finance, for the receipts screen, the patient statement and the accountant
-- export. It is not a bank cash-flow statement: a payment is the value of an
-- appointment marked as paid, on the day it was marked, and a payment made
-- with patient credit is labelled as such because that money was received
-- when the credit was created.
CREATE FUNCTION public.list_payment_ledger(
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
        FROM public.appointment_refunds r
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
