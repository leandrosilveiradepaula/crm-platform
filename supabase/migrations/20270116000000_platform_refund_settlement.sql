BEGIN;

-- Finance records that a refund decided on a paid appointment was actually
-- returned to the patient outside the CRM. The CRM moves no money.
CREATE TABLE public.appointment_refunds (
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 10000000),
    reference text CHECK (reference IS NULL OR (char_length(reference) BETWEEN 1 AND 120 AND reference = btrim(reference))),
    refunded_by uuid NOT NULL,
    refunded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, appointment_id),
    FOREIGN KEY (appointment_id, organization_id) REFERENCES public.appointments(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (refunded_by, organization_id) REFERENCES public.profiles(id, organization_id)
);
ALTER TABLE public.appointment_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.appointment_refunds FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.appointment_refunds TO service_role;

-- The caller states the amount it saw; any change since then fails closed.
CREATE FUNCTION public.record_appointment_refund(p_org uuid, p_appointment uuid, p_actor uuid, p_amount integer, p_reference text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE appt public.appointments%ROWTYPE;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    IF p_amount IS NULL OR p_amount <= 0 THEN RETURN false; END IF;
    SELECT * INTO appt FROM public.appointments WHERE organization_id = p_org AND id = p_appointment FOR UPDATE;
    IF NOT FOUND OR appt.paid_resolution IS DISTINCT FROM 'refund' OR appt.resolution_cents IS DISTINCT FROM p_amount::numeric THEN RETURN false; END IF;
    INSERT INTO public.appointment_refunds (organization_id, appointment_id, amount_cents, reference, refunded_by)
    VALUES (p_org, p_appointment, p_amount, NULLIF(btrim(p_reference), ''), p_actor)
    ON CONFLICT (organization_id, appointment_id) DO NOTHING;
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.record_appointment_refund(uuid, uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_appointment_refund(uuid, uuid, uuid, integer, text) TO service_role;
COMMIT;
