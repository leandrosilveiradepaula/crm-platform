-- Every payment plan generates charges. Eligibility, the charge day and the due
-- date come from the patient's plan; staff may charge part of what is listed; a
-- new charge replaces the open one it overlaps and the old Pix code is kept.

-- Charges are never deleted: open, paid or replaced.
ALTER TABLE public.monthly_billing_charges
    ADD COLUMN cycle_key text,
    ADD COLUMN replaced_at timestamptz,
    ADD COLUMN replaced_by uuid,
    ADD COLUMN replaced_reason text CONSTRAINT monthly_billing_charges_replaced_reason_check
        CHECK (replaced_reason IN ('new_charge', 'appointment_no_longer_chargeable', 'old_code_paid')),
    DROP CONSTRAINT monthly_billing_charges_status_check,
    ADD CONSTRAINT monthly_billing_charges_status_check CHECK (status IN ('open', 'paid', 'replaced')),
    DROP CONSTRAINT monthly_billing_charges_paid_check,
    ADD CONSTRAINT monthly_billing_charges_paid_check CHECK (
        (status = 'paid' AND paid_by IS NOT NULL AND paid_at IS NOT NULL)
        OR (status IN ('open', 'replaced') AND paid_by IS NULL AND paid_at IS NULL)
    );
-- Booked and not yet attended when charged ("at booking").
ALTER TABLE public.monthly_billing_charge_items ADD COLUMN advance boolean NOT NULL DEFAULT false;

UPDATE public.monthly_billing_charges SET cycle_key = 'date:' || due_on::text WHERE created_via = 'automatic';

DROP INDEX public.monthly_billing_charges_one_open_per_patient;
DROP INDEX public.monthly_billing_charges_one_automatic_per_cycle;
CREATE UNIQUE INDEX monthly_billing_charges_one_automatic_per_cycle
    ON public.monthly_billing_charges (organization_id, patient_id, cycle_key) WHERE created_via = 'automatic';
CREATE INDEX monthly_billing_charges_open_patient
    ON public.monthly_billing_charges (organization_id, patient_id) WHERE status = 'open';

-- A bank code still to be typed in is one per patient; codes already issued are
-- represented by their charges.
DROP INDEX public.monthly_billing_pix_requests_one_active_per_patient;
CREATE UNIQUE INDEX monthly_billing_pix_requests_one_active_per_patient
    ON public.monthly_billing_pix_requests (organization_id, patient_id) WHERE status = 'awaiting_code';

-- No appointment in two active charges, whoever writes the charge.
CREATE TABLE public.monthly_billing_active_appointments (
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    PRIMARY KEY (organization_id, appointment_id),
    CONSTRAINT monthly_billing_active_appointments_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX monthly_billing_active_appointments_charge ON public.monthly_billing_active_appointments (charge_id);
ALTER TABLE public.monthly_billing_active_appointments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_active_appointments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.monthly_billing_active_appointments TO service_role;
INSERT INTO public.monthly_billing_active_appointments (organization_id, appointment_id, charge_id)
SELECT c.organization_id, item.id, c.id
FROM public.monthly_billing_charges c CROSS JOIN LATERAL unnest(c.appointment_ids) AS item(id)
WHERE c.status = 'open';

CREATE FUNCTION public.track_active_charge_appointments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.status = OLD.status AND NEW.appointment_ids = OLD.appointment_ids THEN RETURN NEW; END IF;
        DELETE FROM public.monthly_billing_active_appointments WHERE charge_id = OLD.id;
    END IF;
    IF NEW.status = 'open' THEN
        INSERT INTO public.monthly_billing_active_appointments (organization_id, appointment_id, charge_id)
        SELECT NEW.organization_id, item.id, NEW.id FROM unnest(NEW.appointment_ids) AS item(id);
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.track_active_charge_appointments() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER track_active_charge_appointments AFTER INSERT OR UPDATE ON public.monthly_billing_charges
    FOR EACH ROW EXECUTE FUNCTION public.track_active_charge_appointments();

-- What was open and what was charged each time a charge is issued.
CREATE TABLE public.monthly_billing_cycle_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    cycle_key text NOT NULL,
    chargeable_open_count integer NOT NULL,
    charged_count integer NOT NULL,
    excluded_appointment_ids uuid[] NOT NULL,
    double_active_appointment_ids uuid[] NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT monthly_billing_cycle_records_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX monthly_billing_cycle_records_org ON public.monthly_billing_cycle_records (organization_id, recorded_at DESC);
ALTER TABLE public.monthly_billing_cycle_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_cycle_records FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.monthly_billing_cycle_records TO service_role;

-- Money already received that no longer matches what is owed. Finance decides.
CREATE TABLE public.monthly_billing_charge_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('paid_attendance_undone', 'old_code_excess')),
    amount_cents numeric NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    resolved_at timestamptz,
    resolved_by uuid,
    CONSTRAINT monthly_billing_charge_reviews_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX monthly_billing_charge_reviews_pending
    ON public.monthly_billing_charge_reviews (organization_id, charge_id, appointment_id, kind) WHERE resolved_at IS NULL;
ALTER TABLE public.monthly_billing_charge_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_charge_reviews FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.monthly_billing_charge_reviews TO service_role;

-- billing:confirm, repeated in the database.
CREATE FUNCTION public.billing_actor_authorize(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
        AND status = 'active' AND role IN ('admin', 'finance')) THEN
        RAISE EXCEPTION 'BILLING_ACTOR_NOT_ALLOWED';
    END IF;
END;
$$;

-- The last charge day of a date-based plan, today included; NULL before the
-- first one. Mirrors nextPlanCharge in src/config/payment-plan.ts.
CREATE FUNCTION public.plan_cycle_date(p_unit text, p_every integer, p_weekday integer, p_monthly_day integer,
    p_started date, p_today date)
RETURNS date LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    first_day date;
    anchor integer;
    steps integer;
    candidate date;
    month_start date;
BEGIN
    IF p_unit = 'days' THEN
        steps := (p_today - p_started) / p_every;
        IF p_today < p_started OR steps < 1 THEN RETURN NULL; END IF;
        RETURN p_started + steps * p_every;
    ELSIF p_unit = 'weeks' THEN
        first_day := p_started + ((p_weekday - extract(isodow FROM p_started)::integer + 7) % 7);
        IF p_today < first_day THEN RETURN NULL; END IF;
        RETURN first_day + ((p_today - first_day) / (7 * p_every)) * 7 * p_every;
    ELSIF p_unit = 'months' THEN
        anchor := extract(year FROM p_started)::integer * 12 + extract(month FROM p_started)::integer - 1;
        month_start := make_date(anchor / 12, anchor % 12 + 1, 1);
        IF month_start + (least(p_monthly_day, extract(day FROM month_start + interval '1 month - 1 day')::integer) - 1) < p_started THEN
            anchor := anchor + 1;
        END IF;
        steps := (extract(year FROM p_today)::integer * 12 + extract(month FROM p_today)::integer - 1 - anchor) / p_every;
        WHILE steps >= 0 LOOP
            month_start := make_date((anchor + steps * p_every) / 12, (anchor + steps * p_every) % 12 + 1, 1);
            candidate := month_start + (least(p_monthly_day, extract(day FROM month_start + interval '1 month - 1 day')::integer) - 1);
            IF candidate <= p_today THEN
                IF candidate < p_started THEN RETURN NULL; END IF;
                RETURN candidate;
            END IF;
            steps := steps - 1;
        END LOOP;
    END IF;
    RETURN NULL;
END;
$$;

-- The day of the month in the month of p_month; shorter months use their last day.
CREATE FUNCTION public.plan_month_day(p_month date, p_day integer)
RETURNS date LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT date_trunc('month', p_month)::date
        + least(p_day, extract(day FROM date_trunc('month', p_month) + interval '1 month - 1 day')::integer) - 1
$$;

-- The single definition of what each patient can be charged now. Rows with
-- selectable = false are past sessions without attendance that hold the charge
-- back until the team marks them.
CREATE FUNCTION public.plan_charge_items(p_org uuid, p_lead uuid, p_now timestamptz)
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
            'appt:' || (CASE WHEN e.scope = 'all_open' THEN COALESCE(l.id, e.id) ELSE e.id END)::text AS automatic_key,
            e.name, e.scope
        FROM events e
        LEFT JOIN latest l ON l.lead_id = e.lead_id
        -- "Only that consultation": one already in an open charge is not offered again.
        WHERE e.scope = 'all_open' OR NOT EXISTS (SELECT 1 FROM public.monthly_billing_active_appointments x
            WHERE x.organization_id = p_org AND x.appointment_id = e.id)
    )
    SELECT * FROM periodic_items
    UNION ALL
    SELECT * FROM event_items
$$;

-- Preview rows of every patient that can be charged now.
CREATE FUNCTION public.list_plan_charge_items(p_org uuid, p_lead uuid, p_limit integer)
RETURNS TABLE (
    appointment_id uuid, starts_at timestamptz, lead_id uuid, patient_name text,
    service_id text, service_name text, professional_name text, provider text,
    appointment_status text, attendance text, payment_status text, price_revision bigint, price_lead_id uuid,
    price_service_id text, amount_cents numeric, coverage_kind text, plan_id text, plan_name text,
    cancel_charged boolean, change_kind text, selectable boolean, advance boolean,
    charge_on date, due_on date, cycle_key text, automatic_key text, payment_plan_name text, payment_plan_scope text
) LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF p_org IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 5001 THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_PREVIEW';
    END IF;
    RETURN QUERY
    SELECT a.id, a.starts_at, a.lead_id,
        COALESCE(NULLIF(btrim(l.contact_name), ''), NULLIF(btrim(l.company), ''), 'Paciente não identificado'),
        a.service_id, a.service_name, a.professional_name, a.provider, a.status, a.attendance, a.payment_status,
        price.revision, price.lead_id, price.service_id, price.amount_cents, price.coverage_kind, price.plan_id,
        price.plan_name, a.cancel_charged, a.change_kind, i.selectable, i.advance, i.charge_on, i.due_on,
        i.cycle_key, i.automatic_key, i.plan_name, i.plan_scope
    FROM public.plan_charge_items(p_org, p_lead, clock_timestamp()) i
    JOIN public.appointments a ON a.organization_id = p_org AND a.id = i.appointment_id
    JOIN public.leads l ON l.organization_id = p_org AND l.id = a.lead_id
    LEFT JOIN LATERAL (
        SELECT snap.revision, snap.lead_id, snap.service_id, snap.amount_cents,
            snap.coverage_kind, snap.plan_id, snap.plan_name
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) price ON true
    ORDER BY a.lead_id, a.starts_at, a.id
    LIMIT p_limit;
END;
$$;

-- Locks the patient and verifies what staff selected against what is owed now.
-- p_listed is everything they were shown; NULL skips that comparison.
CREATE FUNCTION public.lock_plan_balance(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[], p_total numeric)
RETURNS TABLE (ids uuid[], eligible_ids uuid[], charge_on date, due_on date, cycle_key text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    now_at timestamptz := clock_timestamp();
    chosen uuid[];
    eligible uuid[];
    shown uuid[];
    held boolean;
    priced integer;
    priced_total numeric;
BEGIN
    PERFORM l.id FROM public.leads l WHERE l.id = p_patient AND l.organization_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;
    PERFORM a.id FROM public.appointments a
    WHERE a.organization_id = p_org AND a.lead_id = p_patient AND a.provider = 'crm'
        AND a.status IN ('confirmed', 'cancelled')
    ORDER BY a.starts_at, a.id FOR UPDATE;

    SELECT array_agg(i.appointment_id ORDER BY i.appointment_id) FILTER (WHERE i.selectable),
        COALESCE(bool_or(NOT i.selectable), false)
    INTO eligible, held
    FROM public.plan_charge_items(p_org, p_patient, now_at) i;
    IF held THEN RAISE EXCEPTION 'MONTHLY_BILLING_ATTENDANCE_REQUIRES_REVIEW'; END IF;
    IF eligible IS NULL THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;

    SELECT array_agg(x.id ORDER BY x.id) INTO chosen FROM (SELECT DISTINCT unnest(p_ids) AS id) x;
    IF chosen IS NULL OR cardinality(chosen) <> cardinality(p_ids) OR NOT chosen <@ eligible THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED';
    END IF;
    IF p_listed IS NOT NULL THEN
        SELECT array_agg(x.id ORDER BY x.id) INTO shown FROM (SELECT DISTINCT unnest(p_listed) AS id) x;
        IF shown IS DISTINCT FROM eligible THEN RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED'; END IF;
    END IF;

    SELECT count(*), COALESCE(sum(price.amount_cents), 0) INTO priced, priced_total
    FROM public.appointments a
    JOIN LATERAL (
        SELECT snap.lead_id, snap.service_id, snap.amount_cents
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) price ON price.lead_id = p_patient AND price.service_id = a.service_id AND price.amount_cents > 0
    WHERE a.organization_id = p_org AND a.id = ANY(chosen);
    IF priced <> cardinality(chosen) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PRICE_REQUIRES_REVIEW'; END IF;
    IF priced_total IS DISTINCT FROM p_total THEN RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED'; END IF;

    RETURN QUERY
    SELECT chosen, eligible, i.charge_on, i.due_on, i.cycle_key
    FROM public.plan_charge_items(p_org, p_patient, now_at) i
    WHERE i.appointment_id = ANY(chosen)
    ORDER BY i.charge_on DESC, i.appointment_id DESC LIMIT 1;
END;
$$;

-- A replaced charge keeps its code. Its bank request and queued notice end.
CREATE FUNCTION public.replace_billing_charge(p_org uuid, p_charge uuid, p_reason text, p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    UPDATE public.monthly_billing_charges
    SET status = 'replaced', replaced_at = clock_timestamp(), replaced_reason = p_reason,
        whatsapp_notification_status = CASE WHEN whatsapp_notification_status = 'pending' THEN 'suppressed' ELSE whatsapp_notification_status END
    WHERE organization_id = p_org AND id = p_charge AND status = 'open';
    IF NOT FOUND THEN RETURN; END IF;
    UPDATE public.monthly_billing_pix_requests
    SET status = 'cancelled', cancelled_by = COALESCE(p_actor, code_registered_by, created_by),
        cancelled_at = clock_timestamp(), cancel_reason = 'balance_changed', updated_at = clock_timestamp()
    WHERE organization_id = p_org AND charge_id = p_charge AND status IN ('ready', 'sent', 'manual_pending', 'needs_review');
END;
$$;

-- Every charge is written here.
CREATE FUNCTION public.issue_plan_charge(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[], p_total numeric,
    p_replaces uuid[], p_pix_txid text, p_pix_payload text, p_user uuid, p_request uuid, p_due_on date)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    starts date;
    zone text;
    balance record;
    existing uuid;
    new_id uuid;
    overlapping uuid[];
    agreed uuid[];
    old_id uuid;
BEGIN
    IF p_org IS NULL OR p_patient IS NULL OR p_ids IS NULL OR cardinality(p_ids) < 1 OR cardinality(p_ids) > 5000
        OR p_total IS NULL OR p_total < 1 OR p_total <> trunc(p_total)
        OR p_pix_txid IS NULL OR p_pix_txid !~ '^[A-Za-z0-9]{1,25}$'
        OR p_pix_payload IS NULL OR char_length(p_pix_payload) NOT BETWEEN 40 AND 512 THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CHARGE';
    END IF;
    -- Same order as the confirmations, then the plan and balance lock.
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));

    -- Issuing the same sessions again returns the same code.
    SELECT c.id INTO existing FROM public.monthly_billing_charges c
    WHERE c.organization_id = p_org AND c.patient_id = p_patient AND c.status = 'open' AND c.amount_cents = p_total
        AND c.appointment_ids = (SELECT array_agg(x.id ORDER BY x.id) FROM (SELECT DISTINCT unnest(p_ids) AS id) x);
    IF FOUND THEN RETURN existing; END IF;

    IF EXISTS (SELECT 1 FROM public.monthly_billing_pix_requests r WHERE r.organization_id = p_org
        AND r.patient_id = p_patient AND r.status = 'awaiting_code' AND r.appointment_ids && p_ids
        AND r.id IS DISTINCT FROM p_request) THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_OPEN'; END IF;

    SELECT (s.value -> 'monthlyBilling' ->> 'startsOn')::date INTO starts FROM public.app_settings s
    WHERE s.organization_id = p_org AND s.key = 'payment_policy' FOR SHARE;
    IF starts IS NULL THEN RAISE EXCEPTION 'MONTHLY_BILLING_START_CHANGED'; END IF;
    zone := public.organization_time_zone(p_org);

    SELECT * INTO balance FROM public.lock_plan_balance(p_org, p_patient, p_listed, p_ids, p_total);

    SELECT COALESCE(array_agg(c.id ORDER BY c.id), '{}') INTO overlapping FROM public.monthly_billing_charges c
    WHERE c.organization_id = p_org AND c.status = 'open' AND c.appointment_ids && balance.ids;
    -- Staff replaces only the charges they saw; a bank code registration replaces what overlaps.
    IF p_request IS NULL THEN
        SELECT COALESCE(array_agg(x.id ORDER BY x.id), '{}') INTO agreed FROM (SELECT DISTINCT unnest(p_replaces) AS id) x;
        IF agreed IS DISTINCT FROM overlapping THEN RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN'; END IF;
    END IF;
    FOREACH old_id IN ARRAY overlapping LOOP
        PERFORM public.replace_billing_charge(p_org, old_id, 'new_charge', p_user);
    END LOOP;

    INSERT INTO public.monthly_billing_charges (
        organization_id, patient_id, starts_on, from_at, before_at, due_on, amount_cents, appointment_ids,
        pix_txid, pix_payload, created_by, cycle_key
    ) VALUES (
        p_org, p_patient, starts, starts::timestamp AT TIME ZONE zone, clock_timestamp(),
        COALESCE(p_due_on, balance.due_on), p_total, balance.ids, p_pix_txid, p_pix_payload, p_user, balance.cycle_key
    ) RETURNING id INTO new_id;
    UPDATE public.monthly_billing_charges SET replaced_by = new_id WHERE organization_id = p_org AND id = ANY(overlapping);

    INSERT INTO public.monthly_billing_charge_items (
        organization_id, charge_id, appointment_id, starts_at, service_id, service_name,
        professional_name, coverage_kind, plan_id, plan_name, amount_cents, outcome, advance
    )
    SELECT a.organization_id, new_id, a.id, a.starts_at, a.service_id, a.service_name,
        a.professional_name, price.coverage_kind, price.plan_id, price.plan_name, price.amount_cents,
        CASE WHEN a.status = 'cancelled' THEN a.change_kind ELSE a.attendance END,
        a.status = 'confirmed' AND a.attendance IS NULL
    FROM public.appointments a
    JOIN LATERAL (
        SELECT snap.amount_cents, snap.coverage_kind, snap.plan_id, snap.plan_name
        FROM public.appointment_price_snapshots snap
        WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
        ORDER BY snap.revision DESC LIMIT 1
    ) price ON true
    WHERE a.organization_id = p_org AND a.id = ANY(balance.ids);

    INSERT INTO public.monthly_billing_cycle_records (organization_id, patient_id, charge_id, cycle_key,
        chargeable_open_count, charged_count, excluded_appointment_ids, double_active_appointment_ids)
    SELECT p_org, p_patient, new_id, balance.cycle_key, cardinality(balance.eligible_ids), cardinality(balance.ids),
        ARRAY(SELECT unnest(balance.eligible_ids) EXCEPT SELECT unnest(balance.ids) ORDER BY 1),
        ARRAY(SELECT item.id FROM public.monthly_billing_charges c CROSS JOIN LATERAL unnest(c.appointment_ids) AS item(id)
            WHERE c.organization_id = p_org AND c.status = 'open' GROUP BY item.id HAVING count(*) > 1 ORDER BY 1);
    RETURN new_id;
END;
$$;

DROP FUNCTION public.create_monthly_billing_pix_charge(uuid, uuid, date, timestamptz, timestamptz, date, uuid[], numeric, text, text, uuid);
CREATE FUNCTION public.create_monthly_billing_pix_charge(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[],
    p_total numeric, p_replaces uuid[], p_pix_txid text, p_pix_payload text, p_created_by uuid)
RETURNS TABLE (charge_id uuid, charge_status text, amount_cents numeric, due_on date,
    pix_txid text, pix_payload text, created_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE result uuid;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_created_by);
    IF p_listed IS NULL THEN RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CHARGE'; END IF;
    result := public.issue_plan_charge(p_org, p_patient, p_listed, p_ids, p_total, p_replaces,
        p_pix_txid, p_pix_payload, p_created_by, NULL, NULL);
    RETURN QUERY SELECT c.id, c.status, c.amount_cents, c.due_on, c.pix_txid, c.pix_payload, c.created_at
    FROM public.monthly_billing_charges c WHERE c.organization_id = p_org AND c.id = result;
END;
$$;

-- Automatic issuance: the same rule for every plan. It charges a cycle once and
-- never replaces an open charge.
DROP FUNCTION public.create_automatic_monthly_billing_pix_charge(uuid, uuid, date, timestamptz, timestamptz, date, uuid[], numeric, text, text, text, text, text);
CREATE FUNCTION public.create_automatic_monthly_billing_pix_charge(p_org uuid, p_patient uuid, p_cycle_key text,
    p_ids uuid[], p_total numeric, p_pix_txid text, p_pix_payload text,
    p_expected_pix_key text, p_expected_pix_name text, p_expected_pix_city text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    config jsonb;
    due_group uuid[];
    listed uuid[];
    due date;
    result uuid;
BEGIN
    IF p_org IS NULL OR p_patient IS NULL OR p_cycle_key IS NULL OR p_ids IS NULL OR p_expected_pix_key IS NULL
        OR p_expected_pix_name IS NULL OR p_expected_pix_city IS NULL THEN
        RAISE EXCEPTION 'INVALID_AUTOMATIC_MONTHLY_PIX_CHARGE';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    SELECT s.value INTO config FROM public.app_settings s
    WHERE s.organization_id = p_org AND s.key = 'payment_policy' FOR SHARE;
    IF (config -> 'monthlyBilling' ->> 'automaticPixIssuanceEnabled') IS DISTINCT FROM 'true'
        OR config -> 'monthlyBilling' ->> 'startsOn' IS NULL THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_AUTOMATION_DISABLED_OR_START_CHANGED';
    END IF;
    IF (config -> 'monthlyBilling' -> 'pixRecipient' ->> 'key') IS DISTINCT FROM p_expected_pix_key
        OR (config -> 'monthlyBilling' -> 'pixRecipient' ->> 'name') IS DISTINCT FROM p_expected_pix_name
        OR (config -> 'monthlyBilling' -> 'pixRecipient' ->> 'city') IS DISTINCT FROM p_expected_pix_city THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PIX_SETTINGS_CHANGED';
    END IF;

    IF EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.organization_id = p_org
        AND c.patient_id = p_patient AND c.cycle_key = p_cycle_key) THEN RETURN false; END IF;

    SELECT array_agg(i.appointment_id ORDER BY i.appointment_id) FILTER (WHERE i.automatic_key = p_cycle_key),
        array_agg(i.appointment_id), max(i.due_on) FILTER (WHERE i.automatic_key = p_cycle_key)
    INTO due_group, listed, due
    FROM public.plan_charge_items(p_org, p_patient, clock_timestamp()) i WHERE i.selectable;
    IF due_group IS NULL OR due_group IS DISTINCT FROM
        (SELECT array_agg(x.id ORDER BY x.id) FROM (SELECT DISTINCT unnest(p_ids) AS id) x) THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_AUTOMATIC_NOT_DUE';
    END IF;
    IF EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.organization_id = p_org
            AND c.status = 'open' AND c.appointment_ids && p_ids)
        OR EXISTS (SELECT 1 FROM public.monthly_billing_pix_requests r WHERE r.organization_id = p_org
            AND r.patient_id = p_patient AND r.status = 'awaiting_code') THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN';
    END IF;

    result := public.issue_plan_charge(p_org, p_patient, listed, p_ids, p_total, '{}',
        p_pix_txid, p_pix_payload, gen_random_uuid(), NULL, due);
    UPDATE public.monthly_billing_charges SET created_by = NULL, created_via = 'automatic', cycle_key = p_cycle_key
    WHERE organization_id = p_org AND id = result;
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_monthly_billing_bank_pix(
    p_organization_id uuid, p_request_id uuid, p_pix_txid text, p_pix_payload text, p_registered_by uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    request_row public.monthly_billing_pix_requests%ROWTYPE;
    charge_row public.monthly_billing_charges%ROWTYPE;
    created_charge_id uuid;
BEGIN
    IF p_organization_id IS NULL OR p_request_id IS NULL OR p_registered_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_BANK_PIX';
    END IF;
    PERFORM public.billing_actor_authorize(p_organization_id, p_registered_by);
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 98123));
    SELECT * INTO request_row FROM public.monthly_billing_pix_requests r
    WHERE r.id = p_request_id AND r.organization_id = p_organization_id AND r.status = 'awaiting_code'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_NOT_OPEN'; END IF;

    created_charge_id := public.issue_plan_charge(p_organization_id, request_row.patient_id, NULL,
        request_row.appointment_ids, request_row.amount_cents, NULL, p_pix_txid, p_pix_payload,
        p_registered_by, request_row.id, request_row.due_on);
    SELECT * INTO charge_row FROM public.monthly_billing_charges c
    WHERE c.id = created_charge_id AND c.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND OR charge_row.pix_payload <> p_pix_payload OR charge_row.created_via <> 'manual'
        OR charge_row.source_request_id IS NOT NULL THEN
        RAISE EXCEPTION 'MONTHLY_BANK_PIX_EXISTING_CHARGE';
    END IF;
    IF (
        SELECT count(*)
        FROM jsonb_to_recordset(request_row.appointment_snapshot) AS saved(
            "appointmentId" uuid, "startsAt" timestamptz, "serviceName" text,
            "professionalName" text, "amountCents" numeric, "coverageLabel" text
        )
        JOIN public.monthly_billing_charge_items current_item
            ON current_item.organization_id = p_organization_id
            AND current_item.charge_id = charge_row.id
            AND current_item.appointment_id = saved."appointmentId"
        WHERE current_item.starts_at IS NOT DISTINCT FROM saved."startsAt"
            AND current_item.service_name IS NOT DISTINCT FROM saved."serviceName"
            AND current_item.professional_name IS NOT DISTINCT FROM saved."professionalName"
            AND current_item.amount_cents = saved."amountCents"
            AND (CASE WHEN current_item.coverage_kind = 'particular' THEN 'Particular'
                ELSE COALESCE(current_item.plan_name, 'Plano não identificado') END) IS NOT DISTINCT FROM saved."coverageLabel"
    ) <> cardinality(request_row.appointment_ids) THEN
        RAISE EXCEPTION 'MONTHLY_BANK_PIX_APPOINTMENT_SNAPSHOT_CHANGED';
    END IF;
    UPDATE public.monthly_billing_charges SET created_via = 'bank', source_request_id = request_row.id
    WHERE id = charge_row.id AND organization_id = p_organization_id;
    UPDATE public.monthly_billing_pix_requests SET status = 'ready', pix_txid = p_pix_txid,
        pix_payload = p_pix_payload, charge_id = charge_row.id, code_registered_by = p_registered_by,
        code_registered_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = request_row.id AND organization_id = p_organization_id;
    RETURN charge_row.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_request_appointments() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE balance record;
BEGIN
    SELECT * INTO balance FROM public.lock_plan_balance(NEW.organization_id, NEW.patient_id, NULL,
        NEW.appointment_ids, NEW.amount_cents);
    -- The due date comes from the plan, not from the caller.
    NEW.due_on := balance.due_on;
    RETURN NEW;
END;
$$;

-- A code already issued can end only because its charge was replaced.
CREATE OR REPLACE FUNCTION public.guard_monthly_billing_pix_request_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF (NEW.organization_id, NEW.patient_id, NEW.patient_name, NEW.starts_on, NEW.from_at, NEW.before_at,
        NEW.due_on, NEW.amount_cents, NEW.appointment_ids, NEW.appointment_snapshot, NEW.recipient_profile_id,
        NEW.recipient_snapshot, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        (OLD.organization_id, OLD.patient_id, OLD.patient_name, OLD.starts_on, OLD.from_at, OLD.before_at,
        OLD.due_on, OLD.amount_cents, OLD.appointment_ids, OLD.appointment_snapshot, OLD.recipient_profile_id,
        OLD.recipient_snapshot, OLD.created_by, OLD.created_at) THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_SNAPSHOT_IMMUTABLE';
    END IF;
    IF OLD.pix_payload IS NOT NULL AND (NEW.pix_payload, NEW.pix_txid, NEW.charge_id, NEW.code_registered_by, NEW.code_registered_at)
        IS DISTINCT FROM (OLD.pix_payload, OLD.pix_txid, OLD.charge_id, OLD.code_registered_by, OLD.code_registered_at) THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_CODE_IMMUTABLE';
    END IF;
    IF OLD.status IN ('paid', 'cancelled') AND NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_TERMINAL';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
        (OLD.status = 'awaiting_code' AND NEW.status IN ('ready', 'cancelled', 'needs_review'))
        OR (OLD.status IN ('ready', 'sent', 'manual_pending', 'needs_review') AND NEW.status IN ('sent', 'manual_pending', 'needs_review', 'paid'))
        OR (OLD.status IN ('ready', 'sent', 'manual_pending', 'needs_review') AND NEW.status = 'cancelled'
            AND EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.id = NEW.charge_id
                AND c.organization_id = NEW.organization_id AND c.status = 'replaced'))
    ) THEN RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_INVALID_TRANSITION'; END IF;
    IF NEW.status = 'cancelled' AND (NEW.cancelled_by IS NULL OR NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL) THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_CANCELLATION_AUDIT_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;

-- Payment confirmed on a charge's code. A replaced code settles only its own
-- sessions; whatever it paid beyond what is still owed goes to finance review.
CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge(
    p_organization_id uuid, p_charge_id uuid, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    confirmed_at timestamptz := clock_timestamp();
    item_count integer;
    item_total numeric;
    item_ids uuid[];
    payable uuid[];
    updated_count integer;
    old_id uuid;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CONFIRMATION';
    END IF;
    PERFORM public.billing_actor_authorize(p_organization_id, p_confirmed_by);
    -- Same lock as the OFX import, confirmation and link of this organization, so a
    -- hand confirmation is always seen by the warnings of a concurrent OFX one.
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 98123));
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status IN ('open', 'replaced')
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

    SELECT COALESCE(array_agg(i.appointment_id), '{}') INTO payable
    FROM public.monthly_billing_charge_items i
    JOIN public.appointments a ON a.id = i.appointment_id AND a.organization_id = i.organization_id
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
        AND a.lead_id = charge.patient_id AND a.provider = 'crm' AND a.starts_at = i.starts_at
        AND a.payment_status IS DISTINCT FROM 'paid'
        AND (public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind)
            OR (i.advance AND a.status = 'confirmed' AND a.attendance IS NULL));
    IF charge.status = 'open' AND cardinality(payable) <> item_count THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED';
    END IF;

    UPDATE public.appointments a
    SET payment_status = 'paid', paid_at = confirmed_at, paid_by = p_confirmed_by, paid_amount_cents = i.amount_cents,
        payment_due_at = NULL, updated_at = confirmed_at
    FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
        AND a.id = i.appointment_id AND a.organization_id = i.organization_id AND a.id = ANY(payable);
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> cardinality(payable) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;

    UPDATE public.monthly_billing_charges SET status = 'paid', paid_by = p_confirmed_by, paid_at = confirmed_at
    WHERE id = charge.id AND organization_id = p_organization_id AND status IN ('open', 'replaced');
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;

    IF charge.status = 'replaced' THEN
        INSERT INTO public.monthly_billing_charge_reviews (organization_id, patient_id, charge_id, appointment_id, kind, amount_cents)
        SELECT p_organization_id, charge.patient_id, charge.id, i.appointment_id, 'old_code_excess', i.amount_cents
        FROM public.monthly_billing_charge_items i
        WHERE i.organization_id = p_organization_id AND i.charge_id = charge.id AND NOT i.appointment_id = ANY(payable);
        -- Open charges that ask again for what was just paid are replaced.
        FOR old_id IN SELECT c.id FROM public.monthly_billing_charges c
            WHERE c.organization_id = p_organization_id AND c.status = 'open' AND c.appointment_ids && payable
            ORDER BY c.id
        LOOP
            PERFORM public.replace_billing_charge(p_organization_id, old_id, 'old_code_paid', p_confirmed_by);
        END LOOP;
    ELSIF charge.source_request_id IS NOT NULL THEN
        UPDATE public.monthly_billing_pix_requests SET status = 'paid', updated_at = confirmed_at
        WHERE id = charge.source_request_id AND organization_id = p_organization_id AND status IN ('ready', 'sent', 'manual_pending', 'needs_review');
        IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_LINK_CHANGED'; END IF;
    END IF;
    RETURN true;
END;
$$;

-- Settlement without a Pix charge, for the selected sessions.
DROP FUNCTION public.confirm_monthly_billing_paid(uuid, uuid, date, timestamptz, timestamptz, uuid[], numeric, uuid);
CREATE FUNCTION public.confirm_monthly_billing_paid(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[],
    p_total numeric, p_confirmed_by uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    balance record;
    updated_count integer;
    confirmed_at timestamptz := clock_timestamp();
BEGIN
    IF p_org IS NULL OR p_patient IS NULL OR p_listed IS NULL OR p_ids IS NULL OR cardinality(p_ids) < 1
        OR cardinality(p_ids) > 5000 OR p_total IS NULL OR p_total < 1 THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_BILLING_CONFIRMATION';
    END IF;
    PERFORM public.billing_actor_authorize(p_org, p_confirmed_by);
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    SELECT * INTO balance FROM public.lock_plan_balance(p_org, p_patient, p_listed, p_ids, p_total);
    IF EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.organization_id = p_org
            AND c.status = 'open' AND c.appointment_ids && balance.ids)
        OR EXISTS (SELECT 1 FROM public.monthly_billing_pix_requests r WHERE r.organization_id = p_org
            AND r.patient_id = p_patient AND r.status = 'awaiting_code') THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN';
    END IF;
    UPDATE public.appointments a
    SET payment_status = 'paid', paid_at = confirmed_at, paid_by = p_confirmed_by,
        paid_amount_cents = (SELECT snap.amount_cents FROM public.appointment_price_snapshots snap
            WHERE snap.organization_id = a.organization_id AND snap.appointment_id = a.id
            ORDER BY snap.revision DESC LIMIT 1),
        payment_due_at = NULL, updated_at = confirmed_at
    WHERE a.organization_id = p_org AND a.lead_id = p_patient AND a.id = ANY(balance.ids)
        AND a.payment_status IS DISTINCT FROM 'paid';
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> cardinality(balance.ids) THEN RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED'; END IF;
    RETURN true;
END;
$$;

-- Issues again what is left of a charge that stopped being valid (REQ-17, REQ-25).
-- It is the consequence of an action already authorized (attendance, cancellation
-- or confirmation), so it takes no billing actor and keeps the charge's origin.
CREATE FUNCTION public.rebuild_billing_charge(p_org uuid, p_charge uuid, p_listed uuid[], p_ids uuid[], p_total numeric,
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
        AND c.replaced_reason IN ('appointment_no_longer_chargeable', 'old_code_paid') AND c.created_via <> 'bank'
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

CREATE FUNCTION public.resolve_billing_charge_review(p_org uuid, p_review uuid, p_user uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_user);
    UPDATE public.monthly_billing_charge_reviews SET resolved_at = clock_timestamp(), resolved_by = p_user
    WHERE organization_id = p_org AND id = p_review AND resolved_at IS NULL;
    RETURN FOUND;
END;
$$;

-- The statement matcher may also settle a replaced code.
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
    IF credit.amount_cents <> charge.amount_cents THEN RAISE EXCEPTION 'PIX_OFX_AMOUNT_MISMATCH'; END IF;
    time_zone := public.pix_ofx_time_zone(p_organization_id);
    IF credit.posted_on < (charge.created_at AT TIME ZONE time_zone)::date THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
    END IF;

    -- Same item-level settlement checks as the manual confirmation.
    PERFORM public.confirm_monthly_billing_pix_charge(p_organization_id, p_charge_id, p_confirmed_by);

    UPDATE public.pix_bank_statement_credits c
    SET matched_charge_id = p_charge_id, match_kind = 'ofx_confirmation', confirmed_by = p_confirmed_by,
        confirmed_at = clock_timestamp(), acknowledged_reasons = review_reasons
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id AND c.matched_charge_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:matched'; END IF;
    RETURN true;
END;
$$;

-- Attendance undone or a free cancellation: an unpaid charge is replaced (the
-- app rebuilds it without the session); a paid one goes to finance review.
CREATE FUNCTION public.reconcile_charges_after_appointment_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    is_chargeable boolean;
    was_chargeable boolean;
    active record;
BEGIN
    is_chargeable := public.appointment_chargeable(NEW.status,
        CASE WHEN NEW.attendance = 'no_show' AND NEW.no_show_chargeable IS NOT TRUE THEN NULL ELSE NEW.attendance END,
        NEW.cancel_charged, NEW.change_kind);
    was_chargeable := public.appointment_chargeable(OLD.status,
        CASE WHEN OLD.attendance = 'no_show' AND OLD.no_show_chargeable IS NOT TRUE THEN NULL ELSE OLD.attendance END,
        OLD.cancel_charged, OLD.change_kind);
    IF is_chargeable THEN RETURN NEW; END IF;

    SELECT i.charge_id, i.advance INTO active
    FROM public.monthly_billing_active_appointments x
    JOIN public.monthly_billing_charge_items i ON i.charge_id = x.charge_id AND i.appointment_id = x.appointment_id
    WHERE x.organization_id = NEW.organization_id AND x.appointment_id = NEW.id;
    -- Charged at booking and still to happen: the charge stands.
    IF FOUND AND NOT (active.advance AND NEW.status = 'confirmed' AND NEW.attendance IS NULL) THEN
        PERFORM public.replace_billing_charge(NEW.organization_id, active.charge_id, 'appointment_no_longer_chargeable',
            CASE WHEN NEW.status = 'cancelled' THEN NEW.cancelled_by ELSE COALESCE(NEW.attendance_by, OLD.attendance_by) END);
    END IF;

    IF was_chargeable THEN
        INSERT INTO public.monthly_billing_charge_reviews (organization_id, patient_id, charge_id, appointment_id, kind, amount_cents)
        SELECT c.organization_id, c.patient_id, c.id, i.appointment_id, 'paid_attendance_undone', i.amount_cents
        FROM public.monthly_billing_charge_items i
        JOIN public.monthly_billing_charges c ON c.id = i.charge_id AND c.organization_id = i.organization_id
        WHERE i.organization_id = NEW.organization_id AND i.appointment_id = NEW.id AND c.status = 'paid' AND NOT i.advance
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_charges_after_appointment_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER reconcile_charges_after_appointment_change
    AFTER UPDATE OF status, attendance, cancel_charged, change_kind ON public.appointments
    FOR EACH ROW EXECUTE FUNCTION public.reconcile_charges_after_appointment_change();

-- A charge only exists for a patient with a plan (or the legacy text before activation).
CREATE OR REPLACE FUNCTION public.guard_payment_policy_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.organization_id::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = NEW.organization_id)
       AND NOT EXISTS (SELECT 1 FROM public.patient_payment_policies a
           JOIN public.payment_policies p ON p.id = a.policy_id AND p.organization_id = a.organization_id AND p.active
           WHERE a.organization_id = NEW.organization_id AND a.lead_id = NEW.patient_id) THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;

DROP FUNCTION public.list_monthly_billing_preview(uuid, timestamptz, timestamptz, integer);
DROP FUNCTION public.lock_monthly_balance(uuid, uuid, timestamptz, timestamptz, uuid[], numeric);
DROP FUNCTION public.patient_monthly_policy_day(uuid, uuid);

REVOKE ALL ON FUNCTION public.billing_actor_authorize(uuid, uuid),
    public.plan_cycle_date(text, integer, integer, integer, date, date), public.plan_month_day(date, integer),
    public.plan_charge_items(uuid, uuid, timestamptz), public.list_plan_charge_items(uuid, uuid, integer),
    public.lock_plan_balance(uuid, uuid, uuid[], uuid[], numeric), public.replace_billing_charge(uuid, uuid, text, uuid),
    public.issue_plan_charge(uuid, uuid, uuid[], uuid[], numeric, uuid[], text, text, uuid, uuid, date),
    public.create_monthly_billing_pix_charge(uuid, uuid, uuid[], uuid[], numeric, uuid[], text, text, uuid),
    public.create_automatic_monthly_billing_pix_charge(uuid, uuid, text, uuid[], numeric, text, text, text, text, text),
    public.confirm_monthly_billing_paid(uuid, uuid, uuid[], uuid[], numeric, uuid),
    public.resolve_billing_charge_review(uuid, uuid, uuid),
    public.rebuild_billing_charge(uuid, uuid, uuid[], uuid[], numeric, text, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_actor_authorize(uuid, uuid),
    public.plan_cycle_date(text, integer, integer, integer, date, date), public.plan_month_day(date, integer),
    public.plan_charge_items(uuid, uuid, timestamptz), public.list_plan_charge_items(uuid, uuid, integer),
    public.lock_plan_balance(uuid, uuid, uuid[], uuid[], numeric), public.replace_billing_charge(uuid, uuid, text, uuid),
    public.issue_plan_charge(uuid, uuid, uuid[], uuid[], numeric, uuid[], text, text, uuid, uuid, date),
    public.create_monthly_billing_pix_charge(uuid, uuid, uuid[], uuid[], numeric, uuid[], text, text, uuid),
    public.create_automatic_monthly_billing_pix_charge(uuid, uuid, text, uuid[], numeric, text, text, text, text, text),
    public.confirm_monthly_billing_paid(uuid, uuid, uuid[], uuid[], numeric, uuid),
    public.resolve_billing_charge_review(uuid, uuid, uuid),
    public.rebuild_billing_charge(uuid, uuid, uuid[], uuid[], numeric, text, text)
    TO service_role;

-- An issued charge no longer blocks a cancellation or a move.
CREATE OR REPLACE FUNCTION public.decide_appointment_change(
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

    -- A bank code still to be typed in freezes its sessions. An issued charge does
    -- not: it stands when the change is charged and is replaced when it is free.
    IF EXISTS (SELECT 1 FROM public.monthly_billing_pix_requests r WHERE r.organization_id = p_org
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
    IF NOT FOUND OR a.provider <> 'crm' OR NOT (public.appointment_chargeable(a.status, CASE WHEN a.attendance = 'no_show' AND a.no_show_chargeable IS NOT TRUE THEN NULL ELSE a.attendance END, a.cancel_charged, a.change_kind)
            -- Charged at booking: the price is needed before the session happens.
            OR (a.status = 'confirmed' AND a.attendance IS NULL AND EXISTS (
                SELECT 1 FROM public.patient_payment_policies pp
                JOIN public.payment_policies p ON p.id = pp.policy_id AND p.organization_id = pp.organization_id
                WHERE pp.organization_id = a.organization_id AND pp.lead_id = a.lead_id AND p.active AND p.trigger_kind = 'booking')))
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
