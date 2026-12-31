BEGIN;

-- Prepaid session package: the clinic sells an amount in reais, the patient pays it by a Pix issued here, and
-- Finance confirms it with the bank statement credit. Only then does the amount become credit of the patient
-- (patient_credit_lots), which the existing flow already uses to reduce the next charges. A package is a sale of
-- its own and never a monthly charge: charges always have sessions, a sale does not.
CREATE TABLE public.patient_package_sales (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
    amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 100 AND 10000000),
    pix_txid text NOT NULL CHECK (pix_txid ~ '^[A-Za-z0-9]{1,25}$'),
    pix_payload text NOT NULL CHECK (char_length(pix_payload) BETWEEN 40 AND 512),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'canceled')),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    paid_by uuid,
    paid_at timestamptz,
    bank_credit_id uuid,
    canceled_by uuid,
    canceled_at timestamptz,
    CONSTRAINT patient_package_sales_state_check CHECK (
        (status = 'open' AND paid_by IS NULL AND paid_at IS NULL AND bank_credit_id IS NULL
            AND canceled_by IS NULL AND canceled_at IS NULL)
        OR (status = 'paid' AND paid_by IS NOT NULL AND paid_at IS NOT NULL AND bank_credit_id IS NOT NULL
            AND canceled_by IS NULL AND canceled_at IS NULL)
        OR (status = 'canceled' AND canceled_by IS NOT NULL AND canceled_at IS NOT NULL
            AND paid_by IS NULL AND paid_at IS NULL AND bank_credit_id IS NULL)
    ),
    CONSTRAINT patient_package_sales_id_org_unique UNIQUE (id, organization_id),
    CONSTRAINT patient_package_sales_txid_unique UNIQUE (organization_id, pix_txid),
    -- One bank credit pays at most one package.
    CONSTRAINT patient_package_sales_credit_unique UNIQUE (bank_credit_id),
    FOREIGN KEY (patient_id, organization_id) REFERENCES public.leads(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (created_by, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (paid_by, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (canceled_by, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (bank_credit_id) REFERENCES public.pix_bank_statement_credits(id) ON DELETE RESTRICT
);
CREATE INDEX patient_package_sales_patient ON public.patient_package_sales (organization_id, patient_id, created_at DESC, id);
CREATE INDEX patient_package_sales_status ON public.patient_package_sales (organization_id, status, created_at DESC);
ALTER TABLE public.patient_package_sales ENABLE ROW LEVEL SECURITY;
-- The server reads. Every change goes through the functions below, which check who acts.
REVOKE ALL ON public.patient_package_sales FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.patient_package_sales TO service_role;

-- A credit lot now comes from a cancelled appointment paid in advance OR from a package sale: exactly one.
ALTER TABLE public.patient_credit_lots ALTER COLUMN source_appointment_id DROP NOT NULL;
ALTER TABLE public.patient_credit_lots ADD COLUMN source_package_sale_id uuid;
ALTER TABLE public.patient_credit_lots ADD CONSTRAINT patient_credit_lots_package_sale_fkey
    FOREIGN KEY (source_package_sale_id, organization_id) REFERENCES public.patient_package_sales(id, organization_id)
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE public.patient_credit_lots ADD CONSTRAINT patient_credit_lots_source_check
    CHECK ((source_appointment_id IS NULL) <> (source_package_sale_id IS NULL));
CREATE UNIQUE INDEX patient_credit_lots_package_sale
    ON public.patient_credit_lots (organization_id, source_package_sale_id) WHERE source_package_sale_id IS NOT NULL;

-- Whether a statement credit already paid a package (used by every check that asks if a credit is free).
CREATE FUNCTION public.pix_ofx_credit_in_package_sale(p_credit_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT EXISTS (SELECT 1 FROM public.patient_package_sales s WHERE s.bank_credit_id = p_credit_id)
$$;
REVOKE ALL ON FUNCTION public.pix_ofx_credit_in_package_sale(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pix_ofx_credit_in_package_sale(uuid) TO service_role;

-- A credit already used for a package is not available again, for a charge or for another package.
CREATE OR REPLACE FUNCTION public.pix_ofx_credit_block_reason(p_organization_id uuid, p_credit_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT CASE
        WHEN c.matched_charge_id IS NOT NULL
            OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials p WHERE p.credit_id = c.id)
            OR public.pix_ofx_credit_in_package_sale(c.id) THEN 'matched'
        WHEN NOT EXISTS (
            SELECT 1 FROM public.pix_bank_accounts a
            WHERE a.id = c.bank_account_id AND a.organization_id = c.organization_id AND a.is_active
        ) THEN 'account_inactive'
        WHEN c.fitid IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND (o.matched_charge_id IS NOT NULL
                    OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials op WHERE op.credit_id = o.id)
                    OR public.pix_ofx_credit_in_package_sale(o.id))
                AND o.fitid = c.fitid AND o.amount_cents = c.amount_cents
                AND o.posted_on BETWEEN c.posted_on - 7 AND c.posted_on + 7
        ) THEN 'same_fitid'
        WHEN EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id <> c.bank_account_id
                AND (o.matched_charge_id IS NOT NULL
                    OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials op WHERE op.credit_id = o.id)
                    OR public.pix_ofx_credit_in_package_sale(o.id))
                AND o.posted_on = c.posted_on AND o.amount_cents = c.amount_cents
                AND (o.fitid = c.fitid
                    OR ((o.fitid IS NULL OR c.fitid IS NULL) AND c.bank_reference <> '' AND o.bank_reference = c.bank_reference))
        ) THEN 'other_account'
        WHEN (
            SELECT count(*) FILTER (WHERE o.matched_charge_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials op WHERE op.credit_id = o.id)
                OR public.pix_ofx_credit_in_package_sale(o.id)) >= max(o.same_day_amount_count)
            FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND o.posted_on = c.posted_on AND o.amount_cents = c.amount_cents
        ) THEN 'day_amount_limit'
    END
    FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id
$$;

-- A credit paid to a package is listed as such, so the statement screen neither offers to undo a charge link
-- (there is none) nor calls it a partial payment.
CREATE OR REPLACE FUNCTION public.list_pix_ofx_credits(p_organization_id uuid, p_from date, p_to date, p_limit integer)
RETURNS TABLE (
    credit_id uuid, account_id uuid, amount_cents numeric, posted_on date, transaction_type text,
    bank_reference text, has_fitid boolean, matched_charge_id uuid, match_kind text, confirmed_at timestamptz,
    block_reason text, review_reasons text[]
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT c.id, c.bank_account_id, c.amount_cents, c.posted_on, c.transaction_type, c.bank_reference,
        c.fitid IS NOT NULL, c.matched_charge_id,
        CASE WHEN s.id IS NOT NULL THEN 'package_sale' ELSE c.match_kind END,
        COALESCE(c.confirmed_at, s.paid_at),
        public.pix_ofx_credit_block_reason(c.organization_id, c.id),
        COALESCE(public.pix_ofx_credit_review_reasons(c.organization_id, c.id), '{}')
    FROM public.pix_bank_statement_credits c
    LEFT JOIN public.patient_package_sales s ON s.bank_credit_id = c.id AND s.organization_id = c.organization_id
    WHERE c.organization_id = p_organization_id AND c.posted_on BETWEEN p_from AND p_to
    ORDER BY c.posted_on DESC, c.id DESC
    LIMIT LEAST(GREATEST(p_limit, 0), 1000)
$$;

-- Money that came in from patients now includes what paid a package, by the patient who bought it.
CREATE OR REPLACE FUNCTION public.finance_private_receipts(p_org uuid, p_from date, p_before date)
RETURNS TABLE (posted_on date, amount_cents bigint, patient_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT c.posted_on, c.amount_cents::bigint, m.patient_id
    FROM public.pix_bank_statement_credits c
    LEFT JOIN public.monthly_billing_charge_partials p ON p.credit_id = c.id AND p.organization_id = c.organization_id
    JOIN public.monthly_billing_charges m
        ON m.organization_id = c.organization_id AND m.id = COALESCE(c.matched_charge_id, p.charge_id)
    WHERE c.organization_id = p_org AND c.posted_on >= p_from AND c.posted_on < p_before
    UNION ALL
    SELECT c.posted_on, c.amount_cents::bigint, s.patient_id
    FROM public.pix_bank_statement_credits c
    JOIN public.patient_package_sales s ON s.organization_id = c.organization_id AND s.bank_credit_id = c.id
    WHERE c.organization_id = p_org AND c.posted_on >= p_from AND c.posted_on < p_before
$$;

-- Same as before, except that a credit used for a package is not "unmatched" money.
CREATE OR REPLACE FUNCTION public.finance_cash_year(p_org uuid, p_year integer)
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
            AND NOT public.pix_ofx_credit_in_package_sale(c.id)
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

-- Sells a package: the Pix is built by the application; the database checks who sells and to whom.
CREATE FUNCTION public.create_patient_package_sale(p_org uuid, p_patient uuid, p_label text, p_amount integer,
    p_txid text, p_payload text, p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE clean text := btrim(COALESCE(p_label, '')); new_id uuid;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    IF p_patient IS NULL OR char_length(clean) NOT BETWEEN 1 AND 80 OR p_amount IS NULL OR p_amount NOT BETWEEN 100 AND 10000000
        OR p_txid IS NULL OR p_txid !~ '^[A-Za-z0-9]{1,25}$' OR p_payload IS NULL OR char_length(p_payload) NOT BETWEEN 40 AND 512 THEN
        RAISE EXCEPTION 'INVALID_PACKAGE_SALE';
    END IF;
    PERFORM 1 FROM public.leads WHERE id = p_patient AND organization_id = p_org AND erased_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALE_PATIENT_NOT_FOUND'; END IF;
    -- A forgotten stack of unpaid codes is not a sale: finish or cancel some first.
    IF (SELECT count(*) FROM public.patient_package_sales WHERE organization_id = p_org AND patient_id = p_patient AND status = 'open') >= 5 THEN
        RAISE EXCEPTION 'PACKAGE_SALE_TOO_MANY_OPEN';
    END IF;
    INSERT INTO public.patient_package_sales (organization_id, patient_id, label, amount_cents, pix_txid, pix_payload, created_by)
    VALUES (p_org, p_patient, clean, p_amount, p_txid, p_payload, p_actor) RETURNING id INTO new_id;
    RETURN new_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_patient_package_sale(uuid, uuid, text, integer, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_patient_package_sale(uuid, uuid, text, integer, text, text, uuid) TO service_role;

-- The package is paid only by a bank credit of the same value that arrived on or after the day it was sold and
-- that no charge or package has used. The credit of the patient is created in the same transaction.
CREATE FUNCTION public.confirm_patient_package_sale_from_ofx(p_organization_id uuid, p_sale_id uuid, p_credit_id uuid, p_confirmed_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}')
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    sale public.patient_package_sales%ROWTYPE;
    credit public.pix_bank_statement_credits%ROWTYPE;
    block_reason text;
    review_reasons text[];
BEGIN
    IF p_organization_id IS NULL OR p_sale_id IS NULL OR p_credit_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_PACKAGE_SALE_CONFIRMATION';
    END IF;
    PERFORM public.billing_actor_authorize(p_organization_id, p_confirmed_by);
    -- The same two locks, in the same order, as the Pix confirmations and every use of the credit of a patient.
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 98123));

    SELECT * INTO credit FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_NOT_FOUND'; END IF;
    block_reason := public.pix_ofx_credit_block_reason(p_organization_id, p_credit_id);
    IF block_reason IS NOT NULL THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:%', block_reason; END IF;
    review_reasons := COALESCE(public.pix_ofx_credit_review_reasons(p_organization_id, p_credit_id), '{}');
    IF NOT review_reasons <@ COALESCE(p_acknowledged_reasons, '{}') THEN RAISE EXCEPTION 'PIX_OFX_REVIEW_REQUIRED'; END IF;

    SELECT * INTO sale FROM public.patient_package_sales s
    WHERE s.id = p_sale_id AND s.organization_id = p_organization_id AND s.status = 'open' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALE_NOT_OPEN'; END IF;
    IF credit.amount_cents <> sale.amount_cents THEN RAISE EXCEPTION 'PIX_OFX_AMOUNT_MISMATCH'; END IF;
    IF credit.posted_on < (sale.created_at AT TIME ZONE public.pix_ofx_time_zone(p_organization_id))::date THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
    END IF;
    PERFORM 1 FROM public.leads WHERE id = sale.patient_id AND organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PACKAGE_SALE_PATIENT_NOT_FOUND'; END IF;

    UPDATE public.patient_package_sales SET status = 'paid', paid_by = p_confirmed_by, paid_at = clock_timestamp(), bank_credit_id = p_credit_id
    WHERE id = p_sale_id AND organization_id = p_organization_id;
    INSERT INTO public.patient_credit_lots (organization_id, patient_id, source_package_sale_id, original_cents, available_cents, status)
    VALUES (p_organization_id, sale.patient_id, p_sale_id, sale.amount_cents, sale.amount_cents, 'available');
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_patient_package_sale_from_ofx(uuid, uuid, uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_patient_package_sale_from_ofx(uuid, uuid, uuid, uuid, text[]) TO service_role;

-- Only a sale still waiting for payment can be cancelled. If the money comes later, it stays an unmatched
-- credit of the statement for Finance to handle (return it or register it again).
CREATE FUNCTION public.cancel_patient_package_sale(p_org uuid, p_sale uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    UPDATE public.patient_package_sales SET status = 'canceled', canceled_by = p_actor, canceled_at = clock_timestamp()
    WHERE id = p_sale AND organization_id = p_org AND status = 'open';
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_patient_package_sale(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_patient_package_sale(uuid, uuid, uuid) TO service_role;

SELECT public.guard_same_organization_references();
COMMIT;
