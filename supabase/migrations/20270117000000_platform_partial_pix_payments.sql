BEGIN;

-- A bank credit smaller than what is still owed on an open Pix charge is kept
-- as a partial payment of that charge. Nothing is settled until the sum of the
-- partials and the last credit equals the charge. Each partial is tied to one
-- bank credit, an actor and a date, and cannot be changed or removed.
CREATE TABLE public.monthly_billing_charge_partials (
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    credit_id uuid NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    confirmed_by uuid NOT NULL,
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    acknowledged_reasons text[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (credit_id),
    FOREIGN KEY (charge_id, organization_id) REFERENCES public.monthly_billing_charges(id, organization_id) ON DELETE RESTRICT,
    FOREIGN KEY (credit_id) REFERENCES public.pix_bank_statement_credits(id) ON DELETE RESTRICT,
    FOREIGN KEY (confirmed_by, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE RESTRICT
);
CREATE INDEX monthly_billing_charge_partials_charge ON public.monthly_billing_charge_partials(organization_id, charge_id);
ALTER TABLE public.monthly_billing_charge_partials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.monthly_billing_charge_partials FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.monthly_billing_charge_partials TO service_role;

CREATE FUNCTION public.charge_partial_total(p_org uuid, p_charge uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT COALESCE(sum(amount_cents), 0)::bigint FROM public.monthly_billing_charge_partials
    WHERE organization_id = p_org AND charge_id = p_charge
$$;
REVOKE ALL ON FUNCTION public.charge_partial_total(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charge_partial_total(uuid, uuid) TO service_role;

ALTER TABLE public.monthly_billing_charge_reviews DROP CONSTRAINT monthly_billing_charge_reviews_kind_check;
ALTER TABLE public.monthly_billing_charge_reviews ADD CONSTRAINT monthly_billing_charge_reviews_kind_check
    CHECK (kind IN ('paid_attendance_undone', 'old_code_excess', 'old_credit_reused', 'partial_payment_replaced', 'partial_payment_manual'));

-- A credit already used as a partial is not available again.
CREATE OR REPLACE FUNCTION public.pix_ofx_credit_block_reason(p_organization_id uuid, p_credit_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT CASE
        WHEN c.matched_charge_id IS NOT NULL
            OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials p WHERE p.credit_id = c.id) THEN 'matched'
        WHEN NOT EXISTS (
            SELECT 1 FROM public.pix_bank_accounts a
            WHERE a.id = c.bank_account_id AND a.organization_id = c.organization_id AND a.is_active
        ) THEN 'account_inactive'
        WHEN c.fitid IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND (o.matched_charge_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials op WHERE op.credit_id = o.id))
                AND o.fitid = c.fitid AND o.amount_cents = c.amount_cents
                AND o.posted_on BETWEEN c.posted_on - 7 AND c.posted_on + 7
        ) THEN 'same_fitid'
        WHEN EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id <> c.bank_account_id
                AND (o.matched_charge_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials op WHERE op.credit_id = o.id))
                AND o.posted_on = c.posted_on AND o.amount_cents = c.amount_cents
                AND (o.fitid = c.fitid
                    OR ((o.fitid IS NULL OR c.fitid IS NULL) AND c.bank_reference <> '' AND o.bank_reference = c.bank_reference))
        ) THEN 'other_account'
        WHEN (
            SELECT count(*) FILTER (WHERE o.matched_charge_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_partials op WHERE op.credit_id = o.id)) >= max(o.same_day_amount_count)
            FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND o.posted_on = c.posted_on AND o.amount_cents = c.amount_cents
        ) THEN 'day_amount_limit'
    END
    FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id
$$;

-- The last credit of a partially paid charge covers only what remained.
CREATE OR REPLACE FUNCTION public.guard_pix_bank_statement_credit_match() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.matched_charge_id IS NOT NULL
            AND (NEW.matched_charge_id IS DISTINCT FROM OLD.matched_charge_id
                OR NEW.match_kind IS DISTINCT FROM OLD.match_kind
                OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by
                OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
                OR NEW.acknowledged_reasons IS DISTINCT FROM OLD.acknowledged_reasons) THEN
            RAISE EXCEPTION 'PIX_OFX_MATCH_IMMUTABLE';
        END IF;
        IF NEW.same_day_amount_count < OLD.same_day_amount_count THEN
            RAISE EXCEPTION 'PIX_OFX_LIMIT_CANNOT_DECREASE';
        END IF;
        IF OLD.matched_charge_id IS NOT NULL THEN RETURN NEW; END IF;
    END IF;
    IF NEW.matched_charge_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.monthly_billing_charges m
        WHERE m.id = NEW.matched_charge_id AND m.organization_id = NEW.organization_id
            AND m.status = 'paid'
            AND m.amount_cents = NEW.amount_cents + public.charge_partial_total(m.organization_id, m.id)
    ) THEN RAISE EXCEPTION 'PIX_OFX_CHARGE_NOT_PAID'; END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(
    p_organization_id uuid, p_charge_id uuid, p_credit_id uuid, p_confirmed_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    block_reason text;
    review_reasons text[];
    time_zone text;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_credit_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_PIX_OFX_CONFIRMATION';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));

    PERFORM p.id FROM public.profiles p
    WHERE p.id = p_confirmed_by AND p.organization_id = p_organization_id AND p.status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_ACTOR_NOT_AVAILABLE'; END IF;

    SELECT * INTO credit FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_NOT_FOUND'; END IF;
    block_reason := public.pix_ofx_credit_block_reason(p_organization_id, p_credit_id);
    IF block_reason IS NOT NULL THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:%', block_reason;
    END IF;
    review_reasons := public.pix_ofx_credit_review_reasons(p_organization_id, p_credit_id);
    IF NOT review_reasons <@ COALESCE(p_acknowledged_reasons, '{}') THEN
        RAISE EXCEPTION 'PIX_OFX_REVIEW_REQUIRED';
    END IF;

    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status IN ('open', 'replaced')
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    IF credit.amount_cents <> charge.amount_cents - public.charge_partial_total(p_organization_id, p_charge_id) THEN
        RAISE EXCEPTION 'PIX_OFX_AMOUNT_MISMATCH';
    END IF;
    time_zone := public.pix_ofx_time_zone(p_organization_id);
    IF credit.posted_on < (charge.created_at AT TIME ZONE time_zone)::date THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
    END IF;

    -- The partials of this charge are accounted for by this settlement.
    PERFORM set_config('crm.partial_settlement', p_charge_id::text, true);
    PERFORM public.confirm_monthly_billing_pix_charge(p_organization_id, p_charge_id, p_confirmed_by);

    UPDATE public.pix_bank_statement_credits c
    SET matched_charge_id = p_charge_id, match_kind = 'ofx_confirmation', confirmed_by = p_confirmed_by,
        confirmed_at = clock_timestamp(), acknowledged_reasons = review_reasons
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id AND c.matched_charge_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:matched'; END IF;
    RETURN true;
END;
$$;

-- Records a bank credit smaller than the remaining balance as a partial payment.
CREATE FUNCTION public.record_partial_pix_from_ofx(
    p_organization_id uuid, p_charge_id uuid, p_credit_id uuid, p_confirmed_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    block_reason text;
    review_reasons text[];
    remaining bigint;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_credit_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_PIX_OFX_CONFIRMATION';
    END IF;
    PERFORM public.billing_actor_authorize(p_organization_id, p_confirmed_by);
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 98123));

    SELECT * INTO credit FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_NOT_FOUND'; END IF;
    block_reason := public.pix_ofx_credit_block_reason(p_organization_id, p_credit_id);
    IF block_reason IS NOT NULL THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:%', block_reason; END IF;
    review_reasons := public.pix_ofx_credit_review_reasons(p_organization_id, p_credit_id);
    IF NOT review_reasons <@ COALESCE(p_acknowledged_reasons, '{}') THEN RAISE EXCEPTION 'PIX_OFX_REVIEW_REQUIRED'; END IF;

    -- Only a charge that is still open takes partials: a replaced code is settled in full or not at all.
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    remaining := charge.amount_cents - public.charge_partial_total(p_organization_id, p_charge_id);
    IF credit.amount_cents >= remaining THEN RAISE EXCEPTION 'PIX_OFX_NOT_PARTIAL'; END IF;
    IF credit.posted_on < (charge.created_at AT TIME ZONE public.pix_ofx_time_zone(p_organization_id))::date THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
    END IF;

    INSERT INTO public.monthly_billing_charge_partials
        (organization_id, charge_id, credit_id, amount_cents, confirmed_by, acknowledged_reasons)
    VALUES (p_organization_id, p_charge_id, p_credit_id, credit.amount_cents, p_confirmed_by, review_reasons);
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_partial_pix_from_ofx(uuid, uuid, uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_partial_pix_from_ofx(uuid, uuid, uuid, uuid, text[]) TO service_role;

-- Money already received that no later settlement accounts for goes to Finance.
CREATE FUNCTION public.review_partial_payments_on_charge_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    total bigint := public.charge_partial_total(NEW.organization_id, NEW.id);
BEGIN
    IF total = 0 THEN RETURN NEW; END IF;
    IF NEW.status = 'replaced' AND OLD.status = 'open' THEN
        INSERT INTO public.monthly_billing_charge_reviews (organization_id, patient_id, charge_id, appointment_id, kind, amount_cents)
        VALUES (NEW.organization_id, NEW.patient_id, NEW.id, NEW.appointment_ids[1], 'partial_payment_replaced', total)
        ON CONFLICT DO NOTHING;
    ELSIF NEW.status = 'paid' AND OLD.status <> 'paid'
        AND current_setting('crm.partial_settlement', true) IS DISTINCT FROM NEW.id::text THEN
        INSERT INTO public.monthly_billing_charge_reviews (organization_id, patient_id, charge_id, appointment_id, kind, amount_cents)
        VALUES (NEW.organization_id, NEW.patient_id, NEW.id, NEW.appointment_ids[1], 'partial_payment_manual', total)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.review_partial_payments_on_charge_change() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER review_partial_payments AFTER UPDATE OF status ON public.monthly_billing_charges
    FOR EACH ROW EXECUTE FUNCTION public.review_partial_payments_on_charge_change();
COMMIT;
