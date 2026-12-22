-- Preserve manual selection while preventing repeated automatic billing after cancellation.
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
    )
    SELECT * FROM periodic_items
    UNION ALL
    SELECT * FROM event_items
$$;


CREATE OR REPLACE FUNCTION public.create_automatic_monthly_billing_pix_charge(p_org uuid, p_patient uuid, p_cycle_key text,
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

    -- Legacy monthly automation belongs to the cycle being issued, even when it runs late.
    IF NOT EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org)
        AND p_cycle_key ~ '^date:[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        due := substring(p_cycle_key FROM 6)::date;
    END IF;

    result := public.issue_plan_charge(p_org, p_patient, listed, p_ids, p_total, '{}',
        p_pix_txid, p_pix_payload, gen_random_uuid(), NULL, due);
    UPDATE public.monthly_billing_charges SET created_by = NULL, created_via = 'automatic', cycle_key = p_cycle_key
    WHERE organization_id = p_org AND id = result;
    RETURN true;
END;
$$;

