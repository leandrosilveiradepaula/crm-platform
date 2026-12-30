-- Clinic finance management: accounts payable, yearly cash flow, monthly result and the totals that
-- support the DMED declaration.
--  * clinic_expenses: what the clinic owes and paid; professional payouts stay in professional_payouts.
--  * private money is counted from the bank statement credits linked to a charge, on their posting day.
-- Server-only objects: no access for anon/authenticated; the application enforces the permission.
BEGIN;

CREATE TABLE public.clinic_expenses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    -- The monthly rows of one recurring expense.
    series_id uuid,
    category text NOT NULL CHECK (category IN ('rent', 'payroll', 'taxes', 'utilities', 'supplies', 'services', 'marketing', 'other')),
    description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 2 AND 120),
    supplier text CHECK (supplier IS NULL OR char_length(supplier) BETWEEN 1 AND 120),
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 1000000000),
    due_on date NOT NULL,
    competence_month date NOT NULL CHECK (extract(day FROM competence_month) = 1),
    paid_on date,
    paid_by uuid,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT clinic_expenses_paid_check CHECK ((paid_on IS NULL) = (paid_by IS NULL)),
    CONSTRAINT clinic_expenses_author_fkey FOREIGN KEY (created_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT,
    CONSTRAINT clinic_expenses_payer_fkey FOREIGN KEY (paid_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT
);
CREATE INDEX clinic_expenses_due ON public.clinic_expenses (organization_id, due_on);
CREATE INDEX clinic_expenses_competence ON public.clinic_expenses (organization_id, competence_month);
CREATE INDEX clinic_expenses_paid ON public.clinic_expenses (organization_id, paid_on) WHERE paid_on IS NOT NULL;
CREATE INDEX clinic_expenses_author ON public.clinic_expenses (created_by, organization_id);
CREATE INDEX clinic_expenses_payer ON public.clinic_expenses (paid_by, organization_id);
ALTER TABLE public.clinic_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clinic_expenses FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.clinic_expenses TO service_role;
-- Only the settlement of an expense changes after it is written.
GRANT UPDATE (paid_on, paid_by) ON TABLE public.clinic_expenses TO service_role;

-- Money that really came in from patients: a statement credit linked to a charge, whether it settled
-- the charge or was one part of it. A charge settled by the patient's credit brings no money.
CREATE FUNCTION public.finance_private_receipts(p_org uuid, p_from date, p_before date)
RETURNS TABLE (posted_on date, amount_cents bigint, patient_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT c.posted_on, c.amount_cents::bigint, m.patient_id
    FROM public.pix_bank_statement_credits c
    LEFT JOIN public.monthly_billing_charge_partials p ON p.credit_id = c.id AND p.organization_id = c.organization_id
    JOIN public.monthly_billing_charges m
        ON m.organization_id = c.organization_id AND m.id = COALESCE(c.matched_charge_id, p.charge_id)
    WHERE c.organization_id = p_org AND c.posted_on >= p_from AND c.posted_on < p_before
$$;

-- Money in and out of each month of a year, by the day it moved.
CREATE FUNCTION public.finance_cash_year(p_org uuid, p_year integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    zone text;
    first_day date;
    next_year date;
    result jsonb;
BEGIN
    IF p_org IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 THEN
        RAISE EXCEPTION 'INVALID_FINANCE_PERIOD';
    END IF;
    zone := public.organization_time_zone(p_org);
    first_day := make_date(p_year, 1, 1);
    next_year := make_date(p_year + 1, 1, 1);

    WITH money (day, kind, cents) AS (
        SELECT r.posted_on, 'private', r.amount_cents
        FROM public.finance_private_receipts(p_org, first_day, next_year) r
        UNION ALL
        SELECT s.settled_on, 'plan', s.received_cents::bigint
        FROM public.appointment_plan_settlements s
        WHERE s.organization_id = p_org AND s.status = 'paid' AND s.settled_on >= first_day AND s.settled_on < next_year
        UNION ALL
        SELECT e.paid_on, 'expense', e.amount_cents
        FROM public.clinic_expenses e
        WHERE e.organization_id = p_org AND e.paid_on >= first_day AND e.paid_on < next_year
        UNION ALL
        SELECT (o.paid_at AT TIME ZONE zone)::date, 'payout', o.amount_cents
        FROM public.professional_payouts o
        WHERE o.organization_id = p_org AND o.status = 'paid'
        UNION ALL
        SELECT (f.refunded_at AT TIME ZONE zone)::date, 'refund', f.amount_cents::bigint
        FROM public.appointment_refund_installments f
        WHERE f.organization_id = p_org
        UNION ALL
        SELECT c.posted_on, 'unmatched', c.amount_cents::bigint
        FROM public.pix_bank_statement_credits c
        WHERE c.organization_id = p_org AND c.posted_on >= first_day AND c.posted_on < next_year
            AND c.matched_charge_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials p WHERE p.credit_id = c.id)
    ), totals AS (
        SELECT months.n AS month,
            COALESCE(sum(money.cents) FILTER (WHERE money.kind = 'private'), 0) AS private_cents,
            COALESCE(sum(money.cents) FILTER (WHERE money.kind = 'plan'), 0) AS plan_cents,
            COALESCE(sum(money.cents) FILTER (WHERE money.kind = 'expense'), 0) AS expense_cents,
            COALESCE(sum(money.cents) FILTER (WHERE money.kind = 'payout'), 0) AS payout_cents,
            COALESCE(sum(money.cents) FILTER (WHERE money.kind = 'refund'), 0) AS refund_cents,
            COALESCE(sum(money.cents) FILTER (WHERE money.kind = 'unmatched'), 0) AS unmatched_cents,
            count(*) FILTER (WHERE money.kind = 'unmatched') AS unmatched_count
        FROM generate_series(1, 12) AS months(n)
        LEFT JOIN money ON money.day >= first_day AND money.day < next_year AND extract(month FROM money.day) = months.n
        GROUP BY months.n
    )
    SELECT jsonb_agg(jsonb_build_object(
        'month', p_year::text || '-' || lpad(t.month::text, 2, '0'),
        'privateCents', t.private_cents, 'planCents', t.plan_cents, 'expenseCents', t.expense_cents,
        'payoutCents', t.payout_cents, 'refundCents', t.refund_cents,
        'unmatchedCents', t.unmatched_cents, 'unmatchedCount', t.unmatched_count
    ) ORDER BY t.month) INTO result FROM totals t;
    RETURN result;
END;
$$;

-- What one month earned and cost, whenever the money moves. A session is worth what was recorded for the
-- patient (private or co-payment) plus, for a health plan, the plan's value for the clinic. The plan is only
-- billed for a session that took place or a charged no-show (the batch rule); a charged late cancellation is
-- owed by the patient alone. Payouts exist only for attended sessions.
CREATE FUNCTION public.finance_month_result(p_org uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    zone text;
    from_at timestamptz;
    before_at timestamptz;
    result jsonb;
BEGIN
    IF p_org IS NULL OR p_month IS NULL OR extract(day FROM p_month) <> 1 THEN
        RAISE EXCEPTION 'INVALID_FINANCE_PERIOD';
    END IF;
    zone := public.organization_time_zone(p_org);
    from_at := p_month::timestamp AT TIME ZONE zone;
    before_at := (p_month + interval '1 month')::timestamp AT TIME ZONE zone;

    WITH sessions AS (
        SELECT price.coverage_kind AS coverage, price.amount_cents AS patient_cents,
            CASE WHEN a.status = 'confirmed' THEN price.clinic_session_price_cents END AS plan_cents,
            a.status = 'confirmed' AND a.attendance = 'attended' AS attended,
            s.status AS settlement, s.received_cents,
            price.coverage_kind IS NULL OR (price.coverage_kind = 'plan' AND a.status = 'confirmed'
                AND price.clinic_session_price_cents IS NULL) AS unpriced
        FROM public.appointments a
        LEFT JOIN LATERAL (
            SELECT snap.lead_id, snap.service_id, snap.coverage_kind, snap.amount_cents, snap.clinic_session_price_cents
            FROM public.appointment_price_snapshots snap
            WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
            ORDER BY snap.revision DESC LIMIT 1
        ) price ON price.lead_id = a.lead_id AND price.service_id = a.service_id
        LEFT JOIN public.appointment_plan_settlements s
            ON s.organization_id = a.organization_id AND s.appointment_id = a.id
        WHERE a.organization_id = p_org AND a.provider = 'crm' AND a.lead_id IS NOT NULL
            AND a.starts_at >= from_at AND a.starts_at < before_at
            AND public.appointment_chargeable(a.status, a.attendance, a.cancel_charged, a.change_kind)
            AND (a.attendance IS DISTINCT FROM 'no_show' OR a.no_show_chargeable IS TRUE)
    )
    SELECT jsonb_build_object(
        'sessions', count(*),
        'unpricedSessions', count(*) FILTER (WHERE unpriced),
        'privateSessions', count(*) FILTER (WHERE coverage = 'particular' AND attended),
        'planSessions', count(*) FILTER (WHERE coverage = 'plan' AND attended),
        'privateCents', COALESCE(sum(patient_cents), 0),
        'planCents', COALESCE(sum(plan_cents) FILTER (WHERE coverage = 'plan'), 0),
        -- What the plan refused, or paid short of what was expected.
        'planLossCents', COALESCE(sum(CASE
            WHEN settlement = 'denied' THEN plan_cents
            WHEN settlement = 'paid' THEN plan_cents - received_cents
        END) FILTER (WHERE coverage = 'plan'), 0)
    ) INTO result FROM sessions;

    RETURN result || jsonb_build_object(
        'payoutCents', (SELECT COALESCE(sum(o.amount_cents), 0) FROM public.professional_payouts o
            WHERE o.organization_id = p_org AND o.period_start = p_month),
        'payoutCoverages', (SELECT COALESCE(jsonb_agg(DISTINCT o.coverage), '[]'::jsonb) FROM public.professional_payouts o
            WHERE o.organization_id = p_org AND o.period_start = p_month),
        'expenses', (SELECT COALESCE(jsonb_agg(jsonb_build_object('category', grouped.category, 'cents', grouped.cents)), '[]'::jsonb)
            FROM (SELECT e.category, sum(e.amount_cents) AS cents FROM public.clinic_expenses e
                WHERE e.organization_id = p_org AND e.competence_month = p_month GROUP BY e.category) grouped)
    );
END;
$$;

-- Per patient, what came from the bank and what was given back in a calendar year.
CREATE FUNCTION public.finance_dmed_totals(p_org uuid, p_year integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    zone text;
    first_day date;
    next_year date;
    result jsonb;
BEGIN
    IF p_org IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 THEN
        RAISE EXCEPTION 'INVALID_FINANCE_PERIOD';
    END IF;
    zone := public.organization_time_zone(p_org);
    first_day := make_date(p_year, 1, 1);
    next_year := make_date(p_year + 1, 1, 1);

    WITH money (patient_id, received, refunded) AS (
        SELECT r.patient_id, r.amount_cents, 0::bigint
        FROM public.finance_private_receipts(p_org, first_day, next_year) r
        UNION ALL
        SELECT a.lead_id, 0::bigint, f.amount_cents::bigint
        FROM public.appointment_refund_installments f
        JOIN public.appointments a ON a.id = f.appointment_id AND a.organization_id = f.organization_id
        -- A consultation whose patient record was deleted has nobody to declare it under.
        WHERE f.organization_id = p_org AND a.lead_id IS NOT NULL
            AND (f.refunded_at AT TIME ZONE zone)::date >= first_day AND (f.refunded_at AT TIME ZONE zone)::date < next_year
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'patientId', grouped.patient_id, 'receivedCents', grouped.received, 'refundedCents', grouped.refunded)), '[]'::jsonb)
    INTO result
    FROM (SELECT patient_id, sum(received) AS received, sum(refunded) AS refunded FROM money GROUP BY patient_id) grouped;
    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.finance_private_receipts(uuid, date, date), public.finance_cash_year(uuid, integer),
    public.finance_month_result(uuid, date), public.finance_dmed_totals(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_private_receipts(uuid, date, date), public.finance_cash_year(uuid, integer),
    public.finance_month_result(uuid, date), public.finance_dmed_totals(uuid, integer) TO service_role;

COMMIT;
