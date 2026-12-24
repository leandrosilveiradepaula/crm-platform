-- What a health plan paid (or refused to pay: glosa) for one performed session. The expected amount comes
-- from the session price record (appointment_price_snapshots); this table only holds the outcome, written
-- by an admin or finance user through the functions below. Financial record: it stays when the patient is erased.
BEGIN;

CREATE TABLE public.appointment_plan_settlements (
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    status text NOT NULL,
    received_cents integer,
    reason text,
    settled_on date NOT NULL,
    recorded_by uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, appointment_id),
    CONSTRAINT appointment_plan_settlements_appointment_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments (id) ON DELETE CASCADE,
    CONSTRAINT appointment_plan_settlements_status_check CHECK (status IN ('paid', 'denied')),
    CONSTRAINT appointment_plan_settlements_outcome_check CHECK (
        (status = 'paid' AND received_cents IS NOT NULL AND received_cents BETWEEN 0 AND 10000000)
        OR (status = 'denied' AND received_cents IS NULL AND char_length(btrim(reason)) BETWEEN 1 AND 200)),
    CONSTRAINT appointment_plan_settlements_reason_check CHECK (reason IS NULL OR char_length(reason) <= 200)
);
CREATE INDEX appointment_plan_settlements_appointment_idx ON public.appointment_plan_settlements (appointment_id);
ALTER TABLE public.appointment_plan_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointment_plan_settlements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.appointment_plan_settlements TO service_role;

CREATE FUNCTION public.record_plan_settlement(
    p_org uuid, p_appointment uuid, p_actor uuid, p_status text, p_received_cents integer, p_reason text, p_settled_on date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    price_coverage text;
    clean_reason text := NULLIF(btrim(p_reason), '');
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    IF p_status NOT IN ('paid', 'denied') OR p_settled_on IS NULL
        OR (p_status = 'paid' AND (p_received_cents IS NULL OR p_received_cents < 0 OR p_received_cents > 10000000))
        OR (p_status = 'denied' AND (clean_reason IS NULL OR char_length(clean_reason) > 200)) THEN
        RAISE EXCEPTION 'INVALID_PLAN_SETTLEMENT';
    END IF;
    PERFORM 1 FROM public.appointments WHERE id = p_appointment AND organization_id = p_org AND provider = 'crm' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_SETTLEMENT_APPOINTMENT_NOT_FOUND'; END IF;
    -- Only a session whose latest recorded price is a health plan's can be settled.
    SELECT s.coverage_kind INTO price_coverage FROM public.appointment_price_snapshots s
        WHERE s.organization_id = p_org AND s.appointment_id = p_appointment ORDER BY s.revision DESC LIMIT 1;
    IF price_coverage IS DISTINCT FROM 'plan' THEN RAISE EXCEPTION 'PLAN_SETTLEMENT_NOT_PLAN_SESSION'; END IF;
    INSERT INTO public.appointment_plan_settlements (organization_id, appointment_id, status, received_cents, reason, settled_on, recorded_by, recorded_at)
    VALUES (p_org, p_appointment, p_status, CASE WHEN p_status = 'paid' THEN p_received_cents END, CASE WHEN p_status = 'denied' THEN clean_reason END,
        p_settled_on, p_actor, clock_timestamp())
    ON CONFLICT (organization_id, appointment_id) DO UPDATE SET status = excluded.status, received_cents = excluded.received_cents,
        reason = excluded.reason, settled_on = excluded.settled_on, recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at;
END;
$$;
REVOKE ALL ON FUNCTION public.record_plan_settlement(uuid, uuid, uuid, text, integer, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_plan_settlement(uuid, uuid, uuid, text, integer, text, date) TO service_role;

CREATE FUNCTION public.clear_plan_settlement(p_org uuid, p_appointment uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE removed integer;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    DELETE FROM public.appointment_plan_settlements WHERE organization_id = p_org AND appointment_id = p_appointment;
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_plan_settlement(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_plan_settlement(uuid, uuid, uuid) TO service_role;

COMMIT;
