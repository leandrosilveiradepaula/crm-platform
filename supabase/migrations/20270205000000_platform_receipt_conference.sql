-- Receipt conference. Only a bank statement credit settles a private payment:
--  * settlement by hand is no longer executable by the server;
--  * a first visit paid in advance can receive a Pix even without a payment plan;
--  * a Pix that arrived up to 30 days before its charge can be matched after a person checks it;
--  * a credit matched by mistake can be unlinked, with the reason, while nothing depends on it;
--  * a WhatsApp proof can be kept for a patient who has no open charge.
BEGIN;

-- The inner step confirm_monthly_billing_pix_charge stays executable because the OFX
-- confirmation runs as its caller and uses it; the application no longer calls it.
REVOKE EXECUTE ON FUNCTION public.mark_appointment_paid(uuid, uuid, uuid, numeric) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.confirm_monthly_billing_paid(uuid, uuid, uuid[], uuid[], numeric, uuid) FROM service_role;

-- A charge still needs a payment plan, except when it only covers first visits waiting for advance payment.
CREATE OR REPLACE FUNCTION public.guard_payment_policy_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.organization_id::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = NEW.organization_id)
       AND NOT EXISTS (SELECT 1 FROM public.patient_payment_policies a
           JOIN public.payment_policies p ON p.id = a.policy_id AND p.organization_id = a.organization_id AND p.active
           WHERE a.organization_id = NEW.organization_id AND a.lead_id = NEW.patient_id)
       AND EXISTS (SELECT 1 FROM unnest(NEW.appointment_ids) AS item(id)
           LEFT JOIN public.appointments a ON a.id = item.id AND a.organization_id = NEW.organization_id
           WHERE a.id IS NULL OR a.lead_id IS DISTINCT FROM NEW.patient_id OR a.payment_status IS DISTINCT FROM 'pending') THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;

-- Same rule as 20270113000000, plus the "held" first visits.
CREATE OR REPLACE FUNCTION public.plan_charge_items(p_org uuid, p_lead uuid, p_now timestamptz)
RETURNS TABLE (patient_id uuid, appointment_id uuid, selectable boolean, advance boolean,
    charge_on date, due_on date, cycle_key text, automatic_key text, plan_name text, plan_scope text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    WITH cfg AS (
        SELECT z.zone, (p_now AT TIME ZONE z.zone)::date AS today,
            (s.value -> 'monthlyBilling' ->> 'startsOn')::date::timestamp AT TIME ZONE z.zone AS from_at,
            EXISTS (SELECT 1 FROM public.payment_policy_activation x WHERE x.organization_id = p_org) AS activated
        FROM public.app_settings s
        CROSS JOIN (SELECT public.organization_time_zone(p_org) AS zone) z
        WHERE s.organization_id = p_org AND s.key = 'payment_policy'
            AND s.value -> 'monthlyBilling' ->> 'startsOn' IS NOT NULL
    ), plans AS (
        SELECT a.lead_id, p.name, p.trigger_kind, p.scope, p.interval_count, p.interval_unit,
            COALESCE(d.weekly_due_weekday, p.weekday)::integer AS weekday, COALESCE(d.monthly_due_day, p.monthly_day)::integer AS monthly_day,
            p.due_offset_days, a.started_on, false AS legacy
        FROM cfg
        JOIN public.patient_payment_policies a ON a.organization_id = p_org
        JOIN public.payment_policies p ON p.organization_id = p_org AND p.id = a.policy_id AND p.active
        LEFT JOIN public.patient_monthly_due_preferences d ON d.organization_id = p_org AND d.lead_id = a.lead_id
        WHERE cfg.activated AND (p_lead IS NULL OR a.lead_id = p_lead)
        UNION ALL
        -- Before plans are activated, the legacy text keeps charging as before.
        SELECT l.id, 'Mensal', 'periodic', 'all_open', 1, 'months', NULL::integer, COALESCE(d.monthly_due_day, 5)::integer, 0, NULL::date, true
        FROM cfg
        JOIN public.leads l ON l.organization_id = p_org
        LEFT JOIN public.patient_monthly_due_preferences d ON d.organization_id = p_org AND d.lead_id = l.id
        WHERE NOT cfg.activated AND lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal'
            AND (p_lead IS NULL OR l.id = p_lead)
    ), history AS (
        SELECT pl.lead_id, a.id, a.starts_at, (a.starts_at AT TIME ZONE cfg.zone)::date AS day,
            (a.created_at AT TIME ZONE cfg.zone)::date AS booked_day,
            (COALESCE(CASE WHEN a.status = 'cancelled' THEN a.cancelled_at ELSE a.attendance_at END, a.starts_at)
                AT TIME ZONE cfg.zone)::date AS event_day,
            a.starts_at < p_now AS started,
            public.appointment_chargeable(a.status,
                CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END,
                a.cancel_charged, a.change_kind) AS chargeable,
            a.status = 'confirmed' AND a.attendance IS NULL AS unmarked,
            -- Already charged once and unmarked again: the attendance was undone. It is left out
            -- until it is marked, so it does not hold the rebuilt charge (REQ-25).
            a.status = 'confirmed' AND a.attendance IS NULL AND EXISTS (
                SELECT 1 FROM public.monthly_billing_charge_items done
                WHERE done.organization_id = a.organization_id AND done.appointment_id = a.id AND NOT done.advance) AS undone,
            a.payment_status IS NOT DISTINCT FROM 'paid' AS paid,
            -- Nothing is owed (a plan without copay): never charged, still a consultation.
            COALESCE((SELECT snap.lead_id = a.lead_id AND snap.service_id = a.service_id AND snap.amount_cents = 0
                FROM public.appointment_price_snapshots snap
                WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
                ORDER BY snap.revision DESC LIMIT 1), false) AS free
        FROM cfg
        CROSS JOIN plans pl
        JOIN public.appointments a ON a.organization_id = p_org AND a.lead_id = pl.lead_id
        WHERE a.provider = 'crm' AND a.status IN ('confirmed', 'cancelled') AND a.starts_at >= cfg.from_at
    ), counted AS (
        -- "Every N consultations": chargeable sessions since the plan started, paid or not.
        SELECT h.lead_id, h.id, h.day, row_number() OVER w AS position,
            count(*) OVER (PARTITION BY h.lead_id) AS total
        FROM history h JOIN plans pl ON pl.lead_id = h.lead_id
        WHERE pl.interval_unit = 'consultations' AND h.chargeable AND h.started AND h.day >= pl.started_on
        WINDOW w AS (PARTITION BY h.lead_id ORDER BY h.starts_at, h.id)
    ), periodic AS (
        SELECT pl.lead_id, pl.name, pl.scope,
            CASE WHEN pl.legacy THEN cfg.today
                WHEN pl.interval_unit = 'consultations' THEN c.day
                ELSE public.plan_cycle_date(pl.interval_unit, pl.interval_count, pl.weekday, pl.monthly_day, pl.started_on, cfg.today)
            END AS cycle_day,
            pl.legacy, pl.due_offset_days, pl.interval_unit, pl.monthly_day, c.id AS counted_id, cfg.today
        FROM cfg
        CROSS JOIN plans pl
        LEFT JOIN counted c ON c.lead_id = pl.lead_id AND c.position = (c.total / pl.interval_count) * pl.interval_count
        WHERE pl.trigger_kind = 'periodic'
    ), dated AS (
        SELECT p.*,
            CASE WHEN p.legacy THEN public.plan_month_day(
                    CASE WHEN p.today > public.plan_month_day(p.today, p.monthly_day)
                        THEN (date_trunc('month', p.today) + interval '1 month')::date ELSE p.today END, p.monthly_day)
                ELSE p.cycle_day + p.due_offset_days END AS due_day,
            CASE WHEN p.legacy THEN 'date:' || public.plan_month_day(p.today, p.monthly_day)::text
                WHEN p.interval_unit = 'consultations' THEN 'appt:' || p.counted_id::text
                ELSE 'date:' || p.cycle_day::text END AS cycle,
            NOT p.legacy OR p.today >= public.plan_month_day(p.today, p.monthly_day) AS automatic
        FROM periodic p
        WHERE p.cycle_day IS NOT NULL
    ), periodic_items AS (
        SELECT d.lead_id, h.id, h.chargeable AS selectable, false AS advance, d.cycle_day AS charge_on, d.due_day AS due_on,
            d.cycle AS cycle_key, CASE WHEN d.automatic THEN d.cycle END AS automatic_key, d.name, d.scope
        FROM dated d
        JOIN history h ON h.lead_id = d.lead_id
        WHERE h.started AND NOT h.paid AND NOT h.free AND NOT h.undone AND (h.chargeable OR h.unmarked) AND h.day <= d.cycle_day
    ), events AS (
        SELECT pl.lead_id, h.id, h.starts_at, pl.name, pl.scope, pl.due_offset_days,
            h.chargeable OR (pl.trigger_kind = 'booking' AND h.unmarked) AS selectable,
            pl.trigger_kind = 'booking' AND h.unmarked AS advance,
            CASE WHEN pl.trigger_kind = 'after_session' THEN h.event_day
                WHEN h.booked_day >= pl.started_on THEN h.booked_day ELSE h.day END AS event_on
        FROM plans pl
        JOIN history h ON h.lead_id = pl.lead_id
        WHERE pl.trigger_kind IN ('booking', 'after_session') AND NOT h.paid AND NOT h.free AND NOT h.undone AND (
            (h.chargeable AND h.started)
            -- At booking: what was booked under the plan is charged before it happens.
            OR (pl.trigger_kind = 'booking' AND h.unmarked AND h.booked_day >= pl.started_on)
            -- After each consultation with everything open: an unmarked past session holds the charge.
            OR (pl.trigger_kind = 'after_session' AND pl.scope = 'all_open' AND h.unmarked AND h.started))
    ), latest AS (
        SELECT DISTINCT ON (e.lead_id) e.lead_id, e.id, e.event_on
        FROM events e WHERE e.selectable
        ORDER BY e.lead_id, e.event_on DESC, e.starts_at DESC, e.id DESC
    ), event_items AS (
        SELECT e.lead_id, e.id, e.selectable, e.advance,
            CASE WHEN e.scope = 'all_open' THEN COALESCE(l.event_on, e.event_on) ELSE e.event_on END AS charge_on,
            (CASE WHEN e.scope = 'all_open' THEN COALESCE(l.event_on, e.event_on) ELSE e.event_on END) + e.due_offset_days AS due_on,
            'appt:' || (CASE WHEN e.scope = 'all_open' THEN COALESCE(l.id, e.id) ELSE e.id END)::text AS cycle_key,
            CASE WHEN e.scope = 'triggering_appointment' AND EXISTS (
                SELECT 1 FROM public.appointments cancelled
                JOIN public.monthly_billing_charge_items previous ON previous.organization_id = cancelled.organization_id
                    AND previous.appointment_id = cancelled.id
                WHERE cancelled.organization_id = p_org AND cancelled.id = e.id AND cancelled.status = 'cancelled'
            ) THEN NULL ELSE 'appt:' || (CASE WHEN e.scope = 'all_open' THEN COALESCE(l.id, e.id) ELSE e.id END)::text END AS automatic_key,
            e.name, e.scope
        FROM events e
        LEFT JOIN latest l ON l.lead_id = e.lead_id
        -- "Only that consultation": one already in an open charge is not offered again.
        WHERE e.scope = 'all_open' OR NOT EXISTS (SELECT 1 FROM public.monthly_billing_active_appointments x
            WHERE x.organization_id = p_org AND x.appointment_id = e.id)
    ), planned AS (
        SELECT * FROM periodic_items
        UNION ALL
        SELECT * FROM event_items
    ), held AS (
        -- A first visit paid in advance waits for its Pix even when the patient has no plan yet.
        SELECT a.lead_id, a.id, true AS selectable, true AS advance, cfg.today AS charge_on,
            COALESCE((a.payment_due_at AT TIME ZONE cfg.zone)::date, cfg.today) AS due_on,
            'appt:' || a.id::text AS cycle_key, NULL::text AS automatic_key,
            'Primeira consulta'::text AS name, 'triggering_appointment'::text AS scope
        FROM cfg
        JOIN public.appointments a ON a.organization_id = p_org AND (p_lead IS NULL OR a.lead_id = p_lead)
        WHERE a.provider = 'crm' AND a.status = 'confirmed' AND a.attendance IS NULL
            AND a.payment_status = 'pending' AND a.lead_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM planned p WHERE p.id = a.id)
            AND NOT EXISTS (SELECT 1 FROM public.monthly_billing_active_appointments x
                WHERE x.organization_id = p_org AND x.appointment_id = a.id)
    )
    SELECT * FROM planned
    UNION ALL
    SELECT * FROM held
$$;

-- A Pix made before the charge was registered settles it only after a person says so.
CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(
    p_organization_id uuid, p_charge_id uuid, p_credit_id uuid, p_confirmed_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    block_reason text;
    review_reasons text[];
    charge_day date;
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
    charge_day := (charge.created_at AT TIME ZONE public.pix_ofx_time_zone(p_organization_id))::date;
    IF credit.posted_on < charge_day THEN
        IF credit.posted_on < charge_day - 30 OR NOT 'before_charge' = ANY(COALESCE(p_acknowledged_reasons, '{}')) THEN
            RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
        END IF;
        review_reasons := review_reasons || 'before_charge'::text;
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

CREATE OR REPLACE FUNCTION public.record_partial_pix_from_ofx(
    p_organization_id uuid, p_charge_id uuid, p_credit_id uuid, p_confirmed_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    block_reason text;
    review_reasons text[];
    remaining bigint;
    charge_day date;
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
    charge_day := (charge.created_at AT TIME ZONE public.pix_ofx_time_zone(p_organization_id))::date;
    IF credit.posted_on < charge_day THEN
        IF credit.posted_on < charge_day - 30 OR NOT 'before_charge' = ANY(COALESCE(p_acknowledged_reasons, '{}')) THEN
            RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
        END IF;
        review_reasons := review_reasons || 'before_charge'::text;
    END IF;

    INSERT INTO public.monthly_billing_charge_partials
        (organization_id, charge_id, credit_id, amount_cents, confirmed_by, acknowledged_reasons)
    VALUES (p_organization_id, p_charge_id, p_credit_id, credit.amount_cents, p_confirmed_by, review_reasons);
    RETURN true;
END;
$$;

-- Every undone match stays on record.
CREATE TABLE public.pix_ofx_unlinks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    credit_id uuid NOT NULL REFERENCES public.pix_bank_statement_credits (id) ON DELETE RESTRICT,
    charge_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('settlement', 'partial')),
    amount_cents numeric NOT NULL,
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 200),
    unlinked_by uuid NOT NULL,
    unlinked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (charge_id, organization_id) REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT,
    FOREIGN KEY (unlinked_by, organization_id) REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT
);
CREATE INDEX pix_ofx_unlinks_org_charge ON public.pix_ofx_unlinks (organization_id, charge_id);
CREATE INDEX pix_ofx_unlinks_credit ON public.pix_ofx_unlinks (credit_id);
CREATE INDEX pix_ofx_unlinks_actor ON public.pix_ofx_unlinks (unlinked_by, organization_id);
ALTER TABLE public.pix_ofx_unlinks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_ofx_unlinks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.pix_ofx_unlinks TO service_role;

-- A match can be cleared only by unlink_pix_ofx_credit, for the credit it names.
CREATE OR REPLACE FUNCTION public.guard_pix_bank_statement_credit_match() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.matched_charge_id IS NOT NULL AND NEW.matched_charge_id IS NULL
            AND current_setting('crm.ofx_unlink', true) = OLD.id::text THEN
            RETURN NEW;
        END IF;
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

-- Undoes a match made by mistake. Only the simple cases are reversed: anything with a later
-- consequence (refund, credit, review, replaced code, bank request) is left for a person.
CREATE FUNCTION public.unlink_pix_ofx_credit(p_organization_id uuid, p_credit_id uuid, p_actor uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    part public.monthly_billing_charge_partials%ROWTYPE;
    clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
    PERFORM public.billing_actor_authorize(p_organization_id, p_actor);
    IF p_credit_id IS NULL OR char_length(clean_reason) NOT BETWEEN 3 AND 200 THEN
        RAISE EXCEPTION 'PIX_OFX_UNLINK_INVALID';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 98123));
    SELECT * INTO credit FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_NOT_FOUND'; END IF;

    SELECT * INTO part FROM public.monthly_billing_charge_partials p
    WHERE p.credit_id = p_credit_id AND p.organization_id = p_organization_id;
    IF FOUND THEN
        SELECT * INTO charge FROM public.monthly_billing_charges c
        WHERE c.id = part.charge_id AND c.organization_id = p_organization_id FOR UPDATE;
        IF charge.status = 'paid' THEN RAISE EXCEPTION 'PIX_OFX_UNLINK_FINAL_FIRST'; END IF;
        IF charge.status <> 'open' THEN RAISE EXCEPTION 'PIX_OFX_UNLINK_NOT_ALLOWED'; END IF;
        DELETE FROM public.monthly_billing_charge_partials p WHERE p.credit_id = p_credit_id;
        INSERT INTO public.pix_ofx_unlinks (organization_id, credit_id, charge_id, kind, amount_cents, reason, unlinked_by)
        VALUES (p_organization_id, p_credit_id, part.charge_id, 'partial', part.amount_cents, clean_reason, p_actor);
        RETURN true;
    END IF;

    IF credit.matched_charge_id IS NULL THEN RAISE EXCEPTION 'PIX_OFX_UNLINK_NOT_LINKED'; END IF;
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = credit.matched_charge_id AND c.organization_id = p_organization_id FOR UPDATE;
    IF credit.match_kind <> 'ofx_confirmation' OR charge.status <> 'paid' OR charge.replaced_at IS NOT NULL
        OR charge.source_request_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.patient_credit_allocations a
            WHERE a.organization_id = p_organization_id AND a.charge_id = charge.id)
        OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_reviews r
            WHERE r.organization_id = p_organization_id AND r.charge_id = charge.id)
        OR EXISTS (SELECT 1 FROM public.monthly_billing_charge_items i
            LEFT JOIN public.appointments a ON a.id = i.appointment_id AND a.organization_id = i.organization_id
            WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
                AND (a.id IS NULL OR a.payment_status IS DISTINCT FROM 'paid' OR a.paid_resolution IS NOT NULL
                    OR EXISTS (SELECT 1 FROM public.appointment_refund_installments f
                        WHERE f.organization_id = p_organization_id AND f.appointment_id = a.id)
                    OR EXISTS (SELECT 1 FROM public.patient_credit_lots l
                        WHERE l.organization_id = p_organization_id AND l.source_appointment_id = a.id))) THEN
        RAISE EXCEPTION 'PIX_OFX_UNLINK_NOT_ALLOWED';
    END IF;

    PERFORM set_config('crm.ofx_unlink', p_credit_id::text, true);
    UPDATE public.pix_bank_statement_credits c
    SET matched_charge_id = NULL, match_kind = NULL, confirmed_by = NULL, confirmed_at = NULL, acknowledged_reasons = '{}'
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id;
    PERFORM set_config('crm.ofx_unlink', '', true);
    -- An advance payment waits again; a performed consultation is simply unpaid. Finance gets a day
    -- to match the right credit before an expired hold is released.
    UPDATE public.appointments a
    SET payment_status = CASE WHEN i.advance AND a.attendance IS NULL THEN 'pending' END,
        payment_due_at = CASE WHEN i.advance AND a.attendance IS NULL
            THEN GREATEST(a.payment_due_at, clock_timestamp() + interval '24 hours') ELSE a.payment_due_at END,
        paid_at = NULL, paid_by = NULL, paid_amount_cents = NULL, updated_at = clock_timestamp()
    FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
        AND a.id = i.appointment_id AND a.organization_id = i.organization_id;
    UPDATE public.monthly_billing_charges SET status = 'open', paid_by = NULL, paid_at = NULL
    WHERE id = charge.id AND organization_id = p_organization_id;
    INSERT INTO public.pix_ofx_unlinks (organization_id, credit_id, charge_id, kind, amount_cents, reason, unlinked_by)
    VALUES (p_organization_id, p_credit_id, charge.id, 'settlement', credit.amount_cents, clean_reason, p_actor);
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.unlink_pix_ofx_credit(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unlink_pix_ofx_credit(uuid, uuid, uuid, text) TO service_role;

-- A proof belongs to a patient; it may arrive before there is a charge.
ALTER TABLE public.monthly_pix_receipts ALTER COLUMN charge_id DROP NOT NULL, ADD COLUMN patient_id uuid;
UPDATE public.monthly_pix_receipts r SET patient_id = c.patient_id
FROM public.monthly_billing_charges c WHERE c.id = r.charge_id AND c.organization_id = r.organization_id;
ALTER TABLE public.monthly_pix_receipts
    ADD CONSTRAINT monthly_pix_receipts_target_check CHECK (charge_id IS NOT NULL OR patient_id IS NOT NULL),
    ADD CONSTRAINT monthly_pix_receipts_patient_fkey FOREIGN KEY (patient_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX monthly_pix_receipts_patient ON public.monthly_pix_receipts (patient_id, organization_id);
-- A proof with no charge is erased with the patient's personal data.
GRANT DELETE ON TABLE public.monthly_pix_receipts TO service_role;

COMMIT;
