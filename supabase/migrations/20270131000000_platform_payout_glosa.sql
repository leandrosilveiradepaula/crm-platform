-- Glosa decisions for professional payouts. A health plan can refuse a session (glosa); the payout of the professional
-- never waits for the plan, so the Financeiro decides case by case:
--  * the clinic absorbs the loss (nothing changes in the payouts), or
--  * the value the professional received for that session is deducted from the next payout that is created.
-- A deduction that does not fit in one payout carries over to the next. Server-only; admin and finance only.
BEGIN;

ALTER TABLE public.professional_payouts
    ADD COLUMN deduction_cents bigint NOT NULL DEFAULT 0 CHECK (deduction_cents >= 0),
    ADD COLUMN deductions_applied_at timestamptz;
-- Payouts that already exist have nothing to deduct.
UPDATE public.professional_payouts SET deductions_applied_at = clock_timestamp();

CREATE TABLE public.payout_glosa_decisions (
    organization_id uuid NOT NULL,
    appointment_id uuid NOT NULL REFERENCES public.appointments (id) ON DELETE CASCADE,
    professional_id text NOT NULL CHECK (char_length(professional_id) BETWEEN 1 AND 40),
    decision text NOT NULL CHECK (decision IN ('clinic_absorbs', 'deduct')),
    deduct_cents bigint NOT NULL DEFAULT 0 CHECK (deduct_cents >= 0),
    applied_cents bigint NOT NULL DEFAULT 0 CHECK (applied_cents >= 0 AND applied_cents <= deduct_cents),
    note text CHECK (note IS NULL OR char_length(note) <= 200),
    decided_by uuid NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (organization_id, appointment_id),
    CONSTRAINT payout_glosa_decisions_kind_check CHECK (
        (decision = 'deduct' AND deduct_cents > 0) OR (decision = 'clinic_absorbs' AND deduct_cents = 0))
);
CREATE INDEX payout_glosa_pending ON public.payout_glosa_decisions (organization_id, professional_id, decided_at)
    WHERE decision = 'deduct' AND applied_cents < deduct_cents;
ALTER TABLE public.payout_glosa_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payout_glosa_decisions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.payout_glosa_decisions TO service_role;

-- Records (or changes, while nothing was deducted yet) the decision about one refused plan session.
CREATE FUNCTION public.decide_payout_glosa(p_org uuid, p_appointment uuid, p_actor uuid, p_decision text, p_deduct_cents bigint, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    prof text;
    existing_applied bigint;
    clean_note text := NULLIF(btrim(p_note), '');
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    IF p_decision NOT IN ('clinic_absorbs', 'deduct')
        OR (p_decision = 'deduct' AND (p_deduct_cents IS NULL OR p_deduct_cents <= 0 OR p_deduct_cents > 10000000))
        OR (p_decision = 'clinic_absorbs' AND COALESCE(p_deduct_cents, 0) <> 0)
        OR (clean_note IS NOT NULL AND char_length(clean_note) > 200) THEN
        RAISE EXCEPTION 'INVALID_PAYOUT_GLOSA';
    END IF;
    SELECT professional_id INTO prof FROM public.appointments
        WHERE id = p_appointment AND organization_id = p_org AND provider = 'crm' AND status = 'confirmed' AND attendance = 'attended' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PAYOUT_GLOSA_APPOINTMENT_NOT_FOUND'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.appointment_plan_settlements
        WHERE organization_id = p_org AND appointment_id = p_appointment AND status = 'denied') THEN
        RAISE EXCEPTION 'PAYOUT_GLOSA_NOT_DENIED';
    END IF;
    SELECT applied_cents INTO existing_applied FROM public.payout_glosa_decisions
        WHERE organization_id = p_org AND appointment_id = p_appointment FOR UPDATE;
    IF FOUND AND existing_applied > 0 THEN RAISE EXCEPTION 'PAYOUT_GLOSA_ALREADY_APPLIED'; END IF;
    INSERT INTO public.payout_glosa_decisions (organization_id, appointment_id, professional_id, decision, deduct_cents, note, decided_by, decided_at)
    VALUES (p_org, p_appointment, prof, p_decision, CASE WHEN p_decision = 'deduct' THEN p_deduct_cents ELSE 0 END, clean_note, p_actor, clock_timestamp())
    ON CONFLICT (organization_id, appointment_id) DO UPDATE SET decision = excluded.decision, deduct_cents = excluded.deduct_cents,
        note = excluded.note, decided_by = excluded.decided_by, decided_at = excluded.decided_at;
END;
$$;
REVOKE ALL ON FUNCTION public.decide_payout_glosa(uuid, uuid, uuid, text, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_payout_glosa(uuid, uuid, uuid, text, bigint, text) TO service_role;

-- Takes the decision back, only while nothing was deducted from a payout.
CREATE FUNCTION public.clear_payout_glosa(p_org uuid, p_appointment uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE removed integer;
BEGIN
    PERFORM public.payment_policy_authorize(p_org, p_actor, false);
    DELETE FROM public.payout_glosa_decisions WHERE organization_id = p_org AND appointment_id = p_appointment AND applied_cents = 0;
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_payout_glosa(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_payout_glosa(uuid, uuid, uuid) TO service_role;

-- Before a payout is first announced, the pending deductions of its professional come off its value (never below zero;
-- what does not fit stays pending for the next payout). Runs once per payout and is safe to repeat.
CREATE FUNCTION public.apply_payout_deductions(p_org uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    payout record;
    glosa record;
    room bigint;
    taken bigint;
    take bigint;
    touched integer := 0;
BEGIN
    FOR payout IN SELECT id, professional_id, amount_cents FROM public.professional_payouts
        WHERE organization_id = p_org AND status = 'waiting_invoice' AND alert_status = 'pending' AND deductions_applied_at IS NULL
        ORDER BY period_start, professional_id, coverage FOR UPDATE LOOP
        room := payout.amount_cents;
        taken := 0;
        FOR glosa IN SELECT appointment_id, deduct_cents, applied_cents FROM public.payout_glosa_decisions
            WHERE organization_id = p_org AND professional_id = payout.professional_id AND decision = 'deduct' AND applied_cents < deduct_cents
            ORDER BY decided_at, appointment_id FOR UPDATE LOOP
            EXIT WHEN room <= 0;
            take := LEAST(room, glosa.deduct_cents - glosa.applied_cents);
            UPDATE public.payout_glosa_decisions SET applied_cents = applied_cents + take
                WHERE organization_id = p_org AND appointment_id = glosa.appointment_id;
            room := room - take;
            taken := taken + take;
        END LOOP;
        UPDATE public.professional_payouts SET amount_cents = amount_cents - taken, deduction_cents = taken, deductions_applied_at = clock_timestamp()
            WHERE id = payout.id;
        touched := touched + 1;
    END LOOP;
    RETURN touched;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_payout_deductions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_payout_deductions(uuid) TO service_role;

COMMIT;
