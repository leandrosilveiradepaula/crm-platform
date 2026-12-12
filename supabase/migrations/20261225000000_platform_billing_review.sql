-- A read-only review queue. It does not create debts, payment records or Pix.
-- The caller is a permission-checked server action; direct client access is denied.
CREATE FUNCTION public.list_billing_review(
    p_organization_id uuid, p_before_at timestamptz, p_before_id uuid, p_limit integer
) RETURNS TABLE (
    appointment_id uuid, starts_at timestamptz, lead_id uuid, patient_name text,
    service_name text, professional_name text, payment_status text,
    price_revision bigint, amount_cents numeric, coverage_kind text, plan_name text,
    price_mismatch boolean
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
        (s.revision IS NOT NULL AND (s.lead_id IS DISTINCT FROM a.lead_id OR s.service_id IS DISTINCT FROM a.service_id))
    FROM public.appointments a
    LEFT JOIN public.leads l ON l.id = a.lead_id AND l.organization_id = a.organization_id
    LEFT JOIN LATERAL (
        SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents, snap.coverage_kind, snap.plan_name
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) s ON true
    WHERE a.organization_id = p_organization_id AND a.provider = 'crm'
        AND a.status = 'confirmed' AND a.attendance = 'attended'
        AND (p_before_at IS NULL OR (a.starts_at, a.id) < (p_before_at, p_before_id))
    ORDER BY a.starts_at DESC, a.id DESC LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.list_billing_review(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_billing_review(uuid, timestamptz, uuid, integer) TO service_role;
