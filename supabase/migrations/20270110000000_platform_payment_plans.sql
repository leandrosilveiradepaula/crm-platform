-- Configurable payment plans: every plan is described by when it charges, how
-- often, on which day, what it charges and when it is due. No plan is special.
-- Charge generation still exists only for the plan that matches the previous
-- monthly behavior (every 1 month, due the same day).

ALTER TABLE public.payment_policies
    DROP CONSTRAINT payment_policies_check,
    DROP CONSTRAINT payment_policies_trigger_kind_check,
    ADD COLUMN interval_count integer,
    ADD COLUMN interval_unit text,
    ADD COLUMN due_offset_days integer NOT NULL DEFAULT 0;

-- "monthly" and "weekly" become periodic plans of one month or one week.
UPDATE public.payment_policies
SET trigger_kind = 'periodic', interval_count = 1,
    interval_unit = CASE trigger_kind WHEN 'monthly' THEN 'months' ELSE 'weeks' END
WHERE trigger_kind IN ('monthly', 'weekly');

-- IS TRUE: a CHECK that evaluates to NULL would otherwise accept the row.
ALTER TABLE public.payment_policies
    ADD CONSTRAINT payment_policies_trigger_kind_check CHECK (trigger_kind IN ('booking', 'after_session', 'periodic')),
    ADD CONSTRAINT payment_policies_due_offset_check CHECK (due_offset_days BETWEEN 0 AND 365),
    ADD CONSTRAINT payment_policies_rule_check CHECK ((
        (trigger_kind IN ('booking', 'after_session')
            AND interval_count IS NULL AND interval_unit IS NULL AND weekday IS NULL AND monthly_day IS NULL)
        OR (trigger_kind = 'periodic' AND scope = 'all_open'
            AND interval_count IS NOT NULL AND interval_count BETWEEN 1 AND 365
            AND interval_unit IS NOT NULL AND interval_unit IN ('days', 'weeks', 'months', 'consultations')
            AND (weekday IS NOT NULL) = (interval_unit = 'weeks')
            AND (monthly_day IS NOT NULL) = (interval_unit = 'months'))
    ) IS TRUE);

CREATE FUNCTION public.organization_time_zone(p_org uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE zone text;
BEGIN
    SELECT value ->> 'timeZone' INTO zone FROM public.app_settings WHERE organization_id = p_org AND key = 'scheduling';
    IF zone IS NULL OR zone = '' THEN RETURN 'America/Sao_Paulo'; END IF;
    BEGIN
        PERFORM pg_catalog.timezone(zone, pg_catalog.now());
    EXCEPTION WHEN invalid_parameter_value THEN
        RETURN 'America/Sao_Paulo';
    END;
    RETURN zone;
END;
$$;
REVOKE ALL ON FUNCTION public.organization_time_zone(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.organization_time_zone(uuid) TO service_role;

-- Periodic counting starts on the clinic's local day the patient receives the plan.
ALTER TABLE public.patient_payment_policies ADD COLUMN started_on date;
UPDATE public.patient_payment_policies
SET started_on = (clock_timestamp() AT TIME ZONE public.organization_time_zone(organization_id))::date;
ALTER TABLE public.patient_payment_policies ALTER COLUMN started_on SET NOT NULL;

CREATE FUNCTION public.set_patient_plan_start() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.policy_id IS DISTINCT FROM OLD.policy_id THEN
        NEW.started_on := (pg_catalog.clock_timestamp() AT TIME ZONE public.organization_time_zone(NEW.organization_id))::date;
    ELSE
        NEW.started_on := OLD.started_on;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_patient_plan_start() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER set_patient_plan_start BEFORE INSERT OR UPDATE ON public.patient_payment_policies
    FOR EACH ROW EXECUTE FUNCTION public.set_patient_plan_start();

-- The patient's own weekday for weekly plans; the day of month keeps its column.
ALTER TABLE public.patient_monthly_due_preferences
    ADD COLUMN weekly_due_weekday integer CONSTRAINT patient_weekly_due_weekday_check CHECK (weekly_due_weekday BETWEEN 1 AND 7);

CREATE FUNCTION public.set_patient_plan_weekday(p_org uuid, p_user uuid, p_lead uuid, p_weekday integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF p_weekday IS NOT NULL AND p_weekday NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'INVALID_PLAN_WEEKDAY'; END IF;
    INSERT INTO public.patient_monthly_due_preferences (organization_id, lead_id, weekly_due_weekday)
    VALUES (p_org, p_lead, p_weekday) ON CONFLICT (organization_id, lead_id) DO UPDATE SET weekly_due_weekday = excluded.weekly_due_weekday;
END;
$$;
REVOKE ALL ON FUNCTION public.set_patient_plan_weekday(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_patient_plan_weekday(uuid, uuid, uuid, integer) TO service_role;

-- "Every N consultations" counts with the single chargeable rule, since the plan started.
CREATE FUNCTION public.patient_plan_chargeable_count(p_org uuid, p_lead uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT count(*)::integer
    FROM public.patient_payment_policies a
    JOIN public.appointments ap ON ap.organization_id = a.organization_id AND ap.lead_id = a.lead_id
    WHERE a.organization_id = p_org AND a.lead_id = p_lead AND ap.provider = 'crm'
        AND ap.starts_at >= (a.started_on::timestamp AT TIME ZONE public.organization_time_zone(p_org))
        AND ap.starts_at < pg_catalog.clock_timestamp()
        AND public.appointment_chargeable(ap.status,
            CASE WHEN ap.attendance = 'no_show' AND ap.no_show_chargeable IS NOT TRUE THEN NULL ELSE ap.attendance END,
            ap.cancel_charged, ap.change_kind);
$$;
REVOKE ALL ON FUNCTION public.patient_plan_chargeable_count(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.patient_plan_chargeable_count(uuid, uuid) TO service_role;

-- Charging eligibility, used by the balance, preview, automatic issuance and the
-- guard below. Only "every 1 month, due the same day" issues charges for now.
CREATE OR REPLACE FUNCTION public.patient_monthly_policy_day(p_org uuid, p_lead uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT CASE WHEN EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org)
        THEN (SELECT COALESCE(d.monthly_due_day, p.monthly_day)::integer
              FROM public.patient_payment_policies a
              JOIN public.payment_policies p ON p.id = a.policy_id AND p.organization_id = a.organization_id
              LEFT JOIN public.patient_monthly_due_preferences d ON d.organization_id = a.organization_id AND d.lead_id = a.lead_id
              WHERE a.organization_id = p_org AND a.lead_id = p_lead AND p.active AND p.trigger_kind = 'periodic'
                  AND p.interval_unit = 'months' AND p.interval_count = 1 AND p.due_offset_days = 0)
        ELSE (SELECT COALESCE(d.monthly_due_day, 5)::integer FROM public.leads l
              LEFT JOIN public.patient_monthly_due_preferences d ON d.organization_id = l.organization_id AND d.lead_id = l.id
              WHERE l.organization_id = p_org AND l.id = p_lead AND lower(btrim(COALESCE(l.payment_method, ''))) = 'mensal') END;
$$;

CREATE OR REPLACE FUNCTION public.guard_payment_policy_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.organization_id::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = NEW.organization_id)
       AND public.patient_monthly_policy_day(NEW.organization_id, NEW.patient_id) IS NULL THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_payment_policies(p_org uuid, p_user uuid, p_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actual jsonb; inserted_count bigint;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RETURN; END IF;
    LOCK TABLE public.leads IN SHARE ROW EXCLUSIVE MODE;
    SELECT jsonb_build_object('monthly', count(*) FILTER (WHERE lower(btrim(payment_method)) = 'mensal'),
        'after_session', count(*) FILTER (WHERE lower(btrim(payment_method)) = 'ao final de cada consulta'),
        'booking', count(*) FILTER (WHERE lower(btrim(payment_method)) = 'no agendamento'),
        'unmatched', count(*) FILTER (WHERE lower(btrim(COALESCE(payment_method, ''))) NOT IN ('mensal', 'ao final de cada consulta', 'no agendamento')))
    INTO actual FROM public.leads WHERE organization_id = p_org;
    IF actual IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'PAYMENT_POLICY_PREVIEW_CHANGED'; END IF;
    INSERT INTO public.payment_policies (organization_id, name, trigger_kind, scope, interval_count, interval_unit, monthly_day, initial_key)
    VALUES (p_org, 'Após a sessão', 'after_session', 'all_open', NULL, NULL, NULL, 'after_session'),
           (p_org, 'Mensal', 'periodic', 'all_open', 1, 'months', 5, 'monthly'),
           (p_org, 'No agendamento', 'booking', 'triggering_appointment', NULL, NULL, NULL, 'booking');
    INSERT INTO public.patient_payment_policies (organization_id, lead_id, policy_id)
    SELECT p_org, l.id, p.id FROM public.leads l JOIN public.payment_policies p ON p.organization_id = p_org
        AND p.initial_key = CASE lower(btrim(l.payment_method)) WHEN 'mensal' THEN 'monthly'
            WHEN 'ao final de cada consulta' THEN 'after_session' WHEN 'no agendamento' THEN 'booking' END
    WHERE l.organization_id = p_org;
    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    IF inserted_count <> (actual->>'monthly')::bigint + (actual->>'after_session')::bigint + (actual->>'booking')::bigint THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_CONVERSION_CHANGED';
    END IF;
    INSERT INTO public.payment_policy_activation (organization_id, activated_by) VALUES (p_org, p_user);
END;
$$;

DROP FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, integer, boolean, integer);

CREATE FUNCTION public.save_payment_policy(p_org uuid, p_user uuid, p_id uuid, p_name text, p_trigger text,
    p_scope text, p_interval_count integer, p_interval_unit text, p_weekday integer, p_monthly_day integer,
    p_due_offset_days integer, p_active boolean, p_confirmed_count integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    result uuid;
    current_policy public.payment_policies%ROWTYPE;
    patients integer;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF NOT EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RAISE EXCEPTION 'PAYMENT_POLICIES_NOT_ACTIVE'; END IF;
    IF p_active IS NULL OR p_due_offset_days IS NULL THEN RAISE EXCEPTION 'PAYMENT_POLICY_INVALID'; END IF;
    IF p_id IS NULL THEN
        INSERT INTO public.payment_policies (organization_id, name, trigger_kind, scope, interval_count, interval_unit, weekday, monthly_day, due_offset_days, active)
        VALUES (p_org, btrim(p_name), p_trigger, p_scope, p_interval_count, p_interval_unit, p_weekday, p_monthly_day, p_due_offset_days, p_active)
        RETURNING id INTO result;
        RETURN result;
    END IF;
    SELECT * INTO current_policy FROM public.payment_policies WHERE organization_id = p_org AND id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_POLICY_NOT_FOUND'; END IF;
    SELECT count(*)::integer INTO patients FROM public.patient_payment_policies WHERE organization_id = p_org AND policy_id = p_id;
    IF patients > 0 THEN
        IF NOT p_active OR current_policy.trigger_kind IS DISTINCT FROM p_trigger OR current_policy.scope IS DISTINCT FROM p_scope
            OR current_policy.interval_count IS DISTINCT FROM p_interval_count OR current_policy.interval_unit IS DISTINCT FROM p_interval_unit THEN
            RAISE EXCEPTION 'PAYMENT_POLICY_IN_USE';
        END IF;
        IF (current_policy.weekday IS DISTINCT FROM p_weekday OR current_policy.monthly_day IS DISTINCT FROM p_monthly_day
            OR current_policy.due_offset_days IS DISTINCT FROM p_due_offset_days) AND p_confirmed_count IS DISTINCT FROM patients THEN
            RAISE EXCEPTION 'PAYMENT_POLICY_DAY_CONFIRMATION_REQUIRED';
        END IF;
    END IF;
    UPDATE public.payment_policies SET name = btrim(p_name), trigger_kind = p_trigger, scope = p_scope,
        interval_count = p_interval_count, interval_unit = p_interval_unit, weekday = p_weekday,
        monthly_day = p_monthly_day, due_offset_days = p_due_offset_days, active = p_active
    WHERE organization_id = p_org AND id = p_id RETURNING id INTO result;
    RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, text, integer, integer, integer, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, text, integer, integer, integer, boolean, integer) TO service_role;
