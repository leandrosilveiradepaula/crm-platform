-- Confirmed per-session values are append-only. They do not create debts or Pix.
CREATE UNIQUE INDEX appointments_id_organization_id_unique ON public.appointments (id, organization_id);

CREATE TABLE public.appointment_price_snapshots (
    revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    service_id text NOT NULL,
    service_name text NOT NULL,
    coverage_kind text NOT NULL CHECK (coverage_kind IN ('particular', 'plan')),
    plan_id text,
    plan_name text,
    amount_cents numeric NOT NULL CHECK (amount_cents BETWEEN 0 AND 10000000 AND amount_cents = trunc(amount_cents)),
    clinic_session_price_cents numeric,
    recorded_by uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT appointment_price_coverage_check CHECK (
        (coverage_kind = 'particular' AND plan_id IS NULL AND plan_name IS NULL)
        OR (coverage_kind = 'plan' AND plan_id IS NOT NULL AND plan_name IS NOT NULL
            AND char_length(plan_id) BETWEEN 1 AND 40 AND char_length(plan_name) BETWEEN 1 AND 80)
    ),
    CONSTRAINT appointment_price_clinic_session_price_check CHECK (
        clinic_session_price_cents IS NULL OR (coverage_kind = 'plan'
            AND clinic_session_price_cents BETWEEN 0 AND 10000000 AND clinic_session_price_cents = trunc(clinic_session_price_cents))
    ),
    CONSTRAINT appointment_price_appointment_fkey FOREIGN KEY (appointment_id, organization_id)
        REFERENCES public.appointments (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT appointment_price_lead_fkey FOREIGN KEY (lead_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX appointment_price_snapshots_latest ON public.appointment_price_snapshots (organization_id, appointment_id, revision DESC);
CREATE INDEX appointment_price_snapshots_lead ON public.appointment_price_snapshots (organization_id, lead_id, revision DESC);
ALTER TABLE public.appointment_price_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointment_price_snapshots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.appointment_price_snapshots TO service_role;
REVOKE ALL ON SEQUENCE public.appointment_price_snapshots_revision_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.appointment_price_snapshots_revision_seq TO service_role;

-- Serialize updates per appointment and reject a stale screen instead of
-- silently replacing a value another user confirmed in the meantime.
CREATE FUNCTION public.record_appointment_price_snapshot(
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
    IF NOT FOUND OR a.provider <> 'crm' OR a.status <> 'confirmed' OR a.attendance IS DISTINCT FROM 'attended'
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
REVOKE ALL ON FUNCTION public.record_appointment_price_snapshot(uuid, uuid, uuid, bigint, text, text, text, text, numeric, numeric, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_appointment_price_snapshot(uuid, uuid, uuid, bigint, text, text, text, text, numeric, numeric, uuid, jsonb) TO service_role;

-- Keep the original RPC shape for a staged rollout. Existing service-role
-- callers record no insurer amount until they send the separate field.
CREATE FUNCTION public.record_appointment_price_snapshot(
    p_organization_id uuid, p_appointment_id uuid, p_lead_id uuid, p_expected_revision bigint,
    p_service_id text, p_coverage_kind text, p_plan_id text, p_plan_name text,
    p_amount_cents numeric, p_recorded_by uuid, p_expected_settings jsonb
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    RETURN public.record_appointment_price_snapshot(
        p_organization_id, p_appointment_id, p_lead_id, p_expected_revision,
        p_service_id, p_coverage_kind, p_plan_id, p_plan_name,
        p_amount_cents, NULL, p_recorded_by, p_expected_settings
    );
END;
$$;
REVOKE ALL ON FUNCTION public.record_appointment_price_snapshot(uuid, uuid, uuid, bigint, text, text, text, text, numeric, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_appointment_price_snapshot(uuid, uuid, uuid, bigint, text, text, text, text, numeric, uuid, jsonb) TO service_role;
