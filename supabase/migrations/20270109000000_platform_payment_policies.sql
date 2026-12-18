-- Payment policies are dormant until an administrator explicitly converts a tenant.
CREATE TABLE public.payment_policy_activation (
    organization_id uuid PRIMARY KEY,
    activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    activated_by uuid NOT NULL,
    FOREIGN KEY (activated_by, organization_id) REFERENCES public.profiles (id, organization_id)
);

CREATE TABLE public.payment_policies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
    trigger_kind text NOT NULL CHECK (trigger_kind IN ('after_session', 'booking', 'weekly', 'monthly')),
    scope text NOT NULL CHECK (scope IN ('all_open', 'triggering_appointment')),
    weekday integer CHECK (weekday BETWEEN 1 AND 7),
    monthly_day integer CHECK (monthly_day BETWEEN 1 AND 31),
    active boolean NOT NULL DEFAULT true,
    initial_key text CHECK (initial_key IN ('after_session', 'booking', 'monthly')),
    UNIQUE (id, organization_id),
    UNIQUE (organization_id, initial_key),
    CHECK ((trigger_kind = 'weekly' AND weekday IS NOT NULL AND monthly_day IS NULL AND scope = 'all_open')
        OR (trigger_kind = 'monthly' AND monthly_day IS NOT NULL AND weekday IS NULL AND scope = 'all_open')
        OR (trigger_kind IN ('after_session', 'booking') AND weekday IS NULL AND monthly_day IS NULL))
);
CREATE UNIQUE INDEX payment_policies_unique_name ON public.payment_policies (organization_id, lower(btrim(name)));

CREATE TABLE public.patient_payment_policies (
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    policy_id uuid NOT NULL,
    PRIMARY KEY (organization_id, lead_id),
    FOREIGN KEY (lead_id, organization_id) REFERENCES public.leads (id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (policy_id, organization_id) REFERENCES public.payment_policies (id, organization_id) ON DELETE RESTRICT
);

ALTER TABLE public.payment_policy_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_payment_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_policy_activation, public.payment_policies, public.patient_payment_policies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payment_policy_activation, public.payment_policies, public.patient_payment_policies TO service_role;

-- The application supplies the authenticated actor, but the database checks the
-- active profile and tenant too; authenticated callers cannot invoke the RPCs.
CREATE FUNCTION public.payment_policy_authorize(p_org uuid, p_user uuid, p_admin boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND organization_id = p_org
        AND status = 'active' AND (role = 'admin' OR (NOT p_admin AND role IN ('manager', 'vendedor')))) THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_FORBIDDEN';
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.payment_policy_authorize(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.activate_payment_policies(p_org uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RETURN; END IF;
    INSERT INTO public.payment_policies (organization_id, name, trigger_kind, scope, monthly_day, initial_key)
    VALUES (p_org, 'Após a sessão', 'after_session', 'all_open', NULL, 'after_session'),
           (p_org, 'Mensal', 'monthly', 'all_open', 5, 'monthly'),
           (p_org, 'No agendamento', 'booking', 'triggering_appointment', NULL, 'booking');
    INSERT INTO public.patient_payment_policies (organization_id, lead_id, policy_id)
    SELECT p_org, l.id, p.id FROM public.leads l JOIN public.payment_policies p ON p.organization_id = p_org
        AND p.initial_key = CASE lower(btrim(l.payment_method)) WHEN 'mensal' THEN 'monthly'
            WHEN 'ao final de cada consulta' THEN 'after_session' WHEN 'no agendamento' THEN 'booking' END
    WHERE l.organization_id = p_org;
    INSERT INTO public.payment_policy_activation (organization_id, activated_by) VALUES (p_org, p_user);
END;
$$;
REVOKE ALL ON FUNCTION public.activate_payment_policies(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_payment_policies(uuid, uuid) TO service_role;

CREATE FUNCTION public.save_payment_policy(p_org uuid, p_user uuid, p_id uuid, p_name text, p_trigger text,
    p_scope text, p_weekday integer, p_monthly_day integer, p_active boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result uuid;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, true);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF p_active IS NULL THEN RAISE EXCEPTION 'PAYMENT_POLICY_INVALID'; END IF;
    IF p_id IS NULL THEN
        INSERT INTO public.payment_policies (organization_id, name, trigger_kind, scope, weekday, monthly_day, active)
        VALUES (p_org, btrim(p_name), p_trigger, p_scope, p_weekday, p_monthly_day, p_active) RETURNING id INTO result;
    ELSE
        IF NOT p_active AND EXISTS (SELECT 1 FROM public.patient_payment_policies WHERE organization_id = p_org AND policy_id = p_id) THEN
            RAISE EXCEPTION 'PAYMENT_POLICY_IN_USE';
        END IF;
        UPDATE public.payment_policies SET name = btrim(p_name), trigger_kind = p_trigger, scope = p_scope,
            weekday = p_weekday, monthly_day = p_monthly_day, active = p_active
        WHERE organization_id = p_org AND id = p_id RETURNING id INTO result;
        IF result IS NULL THEN RAISE EXCEPTION 'PAYMENT_POLICY_NOT_FOUND'; END IF;
    END IF;
    RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_payment_policy(uuid, uuid, uuid, text, text, text, integer, integer, boolean) TO service_role;

CREATE FUNCTION public.assign_patient_payment_policy(p_org uuid, p_user uuid, p_lead uuid, p_policy uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_user, false);
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text, 98123));
    IF NOT EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = p_org) THEN RAISE EXCEPTION 'PAYMENT_POLICIES_NOT_ACTIVE'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.leads WHERE id = p_lead AND organization_id = p_org) THEN RAISE EXCEPTION 'PAYMENT_POLICY_PATIENT_NOT_FOUND'; END IF;
    IF p_policy IS NULL THEN
        DELETE FROM public.patient_payment_policies WHERE organization_id = p_org AND lead_id = p_lead;
    ELSE
        IF NOT EXISTS (SELECT 1 FROM public.payment_policies WHERE organization_id = p_org AND id = p_policy AND active) THEN RAISE EXCEPTION 'PAYMENT_POLICY_NOT_FOUND'; END IF;
        INSERT INTO public.patient_payment_policies (organization_id, lead_id, policy_id) VALUES (p_org, p_lead, p_policy)
        ON CONFLICT (organization_id, lead_id) DO UPDATE SET policy_id = excluded.policy_id;
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_patient_payment_policy(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_patient_payment_policy(uuid, uuid, uuid, uuid) TO service_role;

-- All existing Pix issuance paths insert one of these records. Serialize with
-- activation, assignment and deactivation to prevent a stale check racing them.
CREATE FUNCTION public.guard_payment_policy_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.organization_id::text, 98123));
    IF EXISTS (SELECT 1 FROM public.payment_policy_activation WHERE organization_id = NEW.organization_id)
       AND NOT EXISTS (SELECT 1 FROM public.patient_payment_policies a JOIN public.payment_policies p
           ON p.id = a.policy_id AND p.organization_id = a.organization_id AND p.active
           WHERE a.organization_id = NEW.organization_id AND a.lead_id = NEW.patient_id) THEN
        RAISE EXCEPTION 'PAYMENT_POLICY_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_payment_policy_charge() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_payment_policy_charge BEFORE INSERT ON public.monthly_billing_charges FOR EACH ROW EXECUTE FUNCTION public.guard_payment_policy_charge();
CREATE TRIGGER guard_payment_policy_request BEFORE INSERT ON public.monthly_billing_pix_requests FOR EACH ROW EXECUTE FUNCTION public.guard_payment_policy_charge();
