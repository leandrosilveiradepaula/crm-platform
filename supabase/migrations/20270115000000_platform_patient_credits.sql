BEGIN;

-- Credits recorded before this migration may already have been used outside the
-- CRM. They are never available until Finance confirms the remaining amount.
LOCK TABLE public.appointments IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE public.patient_credit_lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    source_appointment_id uuid NOT NULL,
    original_cents integer NOT NULL CHECK (original_cents > 0),
    available_cents integer NOT NULL CHECK (available_cents >= 0 AND available_cents <= original_cents),
    status text NOT NULL CHECK (status IN ('review', 'available', 'exhausted')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    reviewed_at timestamptz,
    reviewed_by uuid,
    UNIQUE (organization_id, source_appointment_id),
    UNIQUE (id, organization_id),
    FOREIGN KEY (patient_id, organization_id) REFERENCES public.leads(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (source_appointment_id, organization_id) REFERENCES public.appointments(id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (reviewed_by, organization_id) REFERENCES public.profiles(id, organization_id),
    CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL)),
    CHECK ((status = 'review' AND available_cents = 0 AND reviewed_at IS NULL)
        OR (status = 'available' AND available_cents > 0)
        OR (status = 'exhausted' AND available_cents = 0))
);
CREATE INDEX patient_credit_lots_patient ON public.patient_credit_lots(organization_id, patient_id, created_at, id);
ALTER TABLE public.patient_credit_lots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_credit_lots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.patient_credit_lots TO service_role;

INSERT INTO public.patient_credit_lots (organization_id, patient_id, source_appointment_id, original_cents, available_cents, status)
SELECT organization_id, lead_id, id, resolution_cents::integer, 0, 'review'
FROM public.appointments
WHERE paid_resolution = 'credit' AND lead_id IS NOT NULL AND provider = 'crm';

CREATE FUNCTION public.capture_patient_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NEW.paid_resolution = 'credit' AND OLD.paid_resolution IS DISTINCT FROM 'credit'
        AND NEW.provider = 'crm' AND NEW.lead_id IS NOT NULL THEN
        IF NOT pg_try_advisory_xact_lock(hashtextextended('pix_ofx:' || NEW.organization_id::text, 0))
            OR NOT pg_try_advisory_xact_lock(hashtextextended(NEW.organization_id::text, 98123)) THEN
            RAISE EXCEPTION 'PATIENT_CREDIT_RETRY';
        END IF;
        INSERT INTO public.patient_credit_lots
            (organization_id, patient_id, source_appointment_id, original_cents, available_cents, status)
        VALUES (NEW.organization_id, NEW.lead_id, NEW.id, NEW.resolution_cents::integer, NEW.resolution_cents::integer, 'available');
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_patient_credit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER capture_patient_credit AFTER UPDATE OF paid_resolution ON public.appointments
    FOR EACH ROW EXECUTE FUNCTION public.capture_patient_credit();

-- Finance confirms what remains after checking use outside the CRM. A zero
-- balance records that no credit is available; it does not record a refund.
CREATE FUNCTION public.review_patient_credit(p_org uuid, p_credit uuid, p_actor uuid, p_remaining integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE credit public.patient_credit_lots%ROWTYPE;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    SELECT * INTO credit FROM public.patient_credit_lots WHERE organization_id = p_org AND id = p_credit FOR UPDATE;
    IF NOT FOUND OR credit.status <> 'review' OR p_remaining IS NULL OR p_remaining < 0 OR p_remaining > credit.original_cents THEN RETURN false; END IF;
    UPDATE public.patient_credit_lots SET available_cents = p_remaining,
        status = CASE WHEN p_remaining = 0 THEN 'exhausted' ELSE 'available' END,
        reviewed_by = p_actor, reviewed_at = clock_timestamp()
    WHERE organization_id = p_org AND id = p_credit;
    RETURN true;
END;
$$;REVOKE ALL ON FUNCTION public.review_patient_credit(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_patient_credit(uuid, uuid, uuid, integer) TO service_role;

-- A reservation belongs to one immutable Pix charge and one source lot. It is
-- released only when that charge is replaced, or consumed on settlement.
CREATE TABLE public.patient_credit_allocations (
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    credit_id uuid NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    state text NOT NULL CHECK (state IN ('reserved', 'released', 'consumed')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (charge_id, credit_id),
    FOREIGN KEY (charge_id, organization_id) REFERENCES public.monthly_billing_charges(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (credit_id, organization_id) REFERENCES public.patient_credit_lots(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX patient_credit_allocations_credit ON public.patient_credit_allocations (organization_id, credit_id);
ALTER TABLE public.patient_credit_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_credit_allocations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.patient_credit_allocations TO service_role;

-- Internal helpers: the enclosing issuance must hold the same organization and
-- patient locks as Pix confirmation and must validate the amount in the Pix.
CREATE FUNCTION public.reserve_patient_credit(p_org uuid, p_patient uuid, p_charge uuid, p_amount bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE lot public.patient_credit_lots%ROWTYPE; remaining bigint := p_amount; used integer;
BEGIN
    IF p_amount IS NULL OR p_amount < 0 THEN
        RAISE EXCEPTION 'INVALID_PATIENT_CREDIT_RESERVATION';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    PERFORM id FROM public.leads WHERE organization_id = p_org AND id = p_patient FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;
    PERFORM c.id FROM public.monthly_billing_charges c WHERE c.organization_id = p_org
        AND c.patient_id = p_patient AND c.id = p_charge AND c.status = 'open' FOR UPDATE;
    IF NOT FOUND OR EXISTS (SELECT 1 FROM public.patient_credit_allocations WHERE charge_id = p_charge) THEN
        RAISE EXCEPTION 'INVALID_PATIENT_CREDIT_RESERVATION';
    END IF;
    FOR lot IN SELECT * FROM public.patient_credit_lots WHERE organization_id = p_org AND patient_id = p_patient
        AND status = 'available' ORDER BY created_at, id FOR UPDATE
    LOOP
        EXIT WHEN remaining = 0;
        used := least(remaining, lot.available_cents)::integer;
        UPDATE public.patient_credit_lots SET available_cents = available_cents - used,
            status = CASE WHEN available_cents = used THEN 'exhausted' ELSE 'available' END WHERE id = lot.id;
        INSERT INTO public.patient_credit_allocations (organization_id, charge_id, credit_id, amount_cents, state)
            VALUES (p_org, p_charge, lot.id, used, 'reserved');
        remaining := remaining - used;
    END LOOP;
    RETURN p_amount - remaining;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_patient_credit(uuid, uuid, uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.finish_patient_credit_reservation(p_org uuid, p_charge uuid, p_consume boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE allocation public.patient_credit_allocations%ROWTYPE; total bigint := 0;
BEGIN
    IF p_consume IS NULL THEN RAISE EXCEPTION 'INVALID_PATIENT_CREDIT_RESERVATION'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    FOR allocation IN SELECT * FROM public.patient_credit_allocations WHERE organization_id = p_org
        AND charge_id = p_charge AND state = 'reserved' ORDER BY credit_id FOR UPDATE
    LOOP
        IF NOT p_consume THEN
            UPDATE public.patient_credit_lots SET available_cents = available_cents + allocation.amount_cents, status = 'available'
            WHERE organization_id = p_org AND id = allocation.credit_id;
            IF NOT FOUND THEN RAISE EXCEPTION 'PATIENT_CREDIT_NOT_FOUND'; END IF;
        END IF;
        UPDATE public.patient_credit_allocations SET state = CASE WHEN p_consume THEN 'consumed' ELSE 'released' END,
            changed_at = clock_timestamp() WHERE charge_id = p_charge AND credit_id = allocation.credit_id;
        total := total + allocation.amount_cents;
    END LOOP;
    RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_patient_credit_reservation(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Appointment changes can hold a row lock before reaching this trigger. Never
-- wait for the organization locks in that order: abort the transaction and let
-- the caller retry if an issuance already owns them.
CREATE FUNCTION public.finish_credit_on_charge_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF OLD.status = 'open' AND NEW.status IN ('replaced', 'paid') AND EXISTS (
        SELECT 1 FROM public.patient_credit_allocations a WHERE a.organization_id = NEW.organization_id
            AND a.charge_id = NEW.id AND a.state = 'reserved'
    ) THEN
        IF NOT pg_try_advisory_xact_lock(hashtextextended('pix_ofx:' || NEW.organization_id::text, 0))
            OR NOT pg_try_advisory_xact_lock(hashtextextended(NEW.organization_id::text, 98123)) THEN
            RAISE EXCEPTION 'PATIENT_CREDIT_RETRY';
        END IF;
        PERFORM public.finish_patient_credit_reservation(NEW.organization_id, NEW.id, NEW.status = 'paid');
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_credit_on_charge_change() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER finish_credit_on_charge_change AFTER UPDATE OF status ON public.monthly_billing_charges
    FOR EACH ROW EXECUTE FUNCTION public.finish_credit_on_charge_change();

-- Legacy automatic, bank and rebuild paths must not issue a gross Pix while
-- the patient has credit; only the credit-aware issuer may reserve that credit.
CREATE FUNCTION public.guard_charge_with_patient_credit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.patient_credit_lots l WHERE l.organization_id = NEW.organization_id
        AND l.patient_id = NEW.patient_id AND l.status = 'available')
        AND current_setting('crm.credit_issuer', true) IS DISTINCT FROM NEW.organization_id::text || ':' || NEW.patient_id::text THEN
        RAISE EXCEPTION 'PATIENT_CREDIT_REQUIRES_CREDIT_AWARE_ISSUER';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_charge_with_patient_credit() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_charge_with_patient_credit BEFORE INSERT ON public.monthly_billing_charges
    FOR EACH ROW EXECUTE FUNCTION public.guard_charge_with_patient_credit();

-- A full credit settlement is not a Pix payment. Record its origin separately
-- and mark appointments only after all source lots have been locked and debited.
CREATE TABLE public.patient_credit_settlements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    appointment_ids uuid[] NOT NULL CHECK (cardinality(appointment_ids) BETWEEN 1 AND 5000),
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    settled_by uuid NOT NULL,
    settled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (id, organization_id),
    FOREIGN KEY (patient_id, organization_id) REFERENCES public.leads(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (settled_by, organization_id) REFERENCES public.profiles(id, organization_id)
);
CREATE TABLE public.patient_credit_settlement_lots (
    settlement_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    credit_id uuid NOT NULL,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    PRIMARY KEY (settlement_id, credit_id),
    FOREIGN KEY (settlement_id, organization_id) REFERENCES public.patient_credit_settlements(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (credit_id, organization_id) REFERENCES public.patient_credit_lots(id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
ALTER TABLE public.patient_credit_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_credit_settlement_lots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_credit_settlements, public.patient_credit_settlement_lots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.patient_credit_settlements, public.patient_credit_settlement_lots TO service_role;

CREATE FUNCTION public.settle_plan_with_patient_credit(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[], p_total numeric, p_replaces uuid[], p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE balance record; lot public.patient_credit_lots%ROWTYPE; remaining bigint; taken integer;
    settlement uuid; updated_count integer; now_at timestamptz := clock_timestamp(); overlapping uuid[]; agreed uuid[]; old_id uuid;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    IF p_listed IS NULL OR p_replaces IS NULL OR p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 5000
        OR p_total IS NULL OR p_total < 1 OR p_total > 50000000000 OR p_total <> trunc(p_total) THEN
        RAISE EXCEPTION 'INVALID_PATIENT_CREDIT_SETTLEMENT';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    SELECT * INTO balance FROM public.lock_plan_balance(p_org, p_patient, p_listed, p_ids, p_total);
    SELECT COALESCE(array_agg(c.id ORDER BY c.id), '{}') INTO overlapping FROM public.monthly_billing_charges c
        WHERE c.organization_id = p_org AND c.status = 'open' AND c.appointment_ids && balance.ids;
    SELECT COALESCE(array_agg(x.id ORDER BY x.id), '{}') INTO agreed FROM (SELECT DISTINCT unnest(p_replaces) AS id) x;
    IF agreed IS DISTINCT FROM overlapping OR EXISTS (SELECT 1 FROM public.monthly_billing_pix_requests r WHERE r.organization_id = p_org
        AND r.patient_id = p_patient AND r.status = 'awaiting_code') THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN';
    END IF;
    FOREACH old_id IN ARRAY overlapping LOOP
        PERFORM public.replace_billing_charge(p_org, old_id, 'new_charge', p_actor);
    END LOOP;
    INSERT INTO public.patient_credit_settlements (organization_id, patient_id, appointment_ids, amount_cents, settled_by)
    VALUES (p_org, p_patient, balance.ids, p_total::bigint, p_actor) RETURNING id INTO settlement;
    remaining := p_total::bigint;
    FOR lot IN SELECT * FROM public.patient_credit_lots WHERE organization_id = p_org AND patient_id = p_patient
        AND status = 'available' ORDER BY created_at, id FOR UPDATE
    LOOP
        EXIT WHEN remaining = 0;
        taken := least(remaining, lot.available_cents)::integer;
        UPDATE public.patient_credit_lots SET available_cents = available_cents - taken,
            status = CASE WHEN available_cents = taken THEN 'exhausted' ELSE 'available' END WHERE id = lot.id;
        INSERT INTO public.patient_credit_settlement_lots (settlement_id, organization_id, credit_id, amount_cents)
        VALUES (settlement, p_org, lot.id, taken);
        remaining := remaining - taken;
    END LOOP;
    IF remaining <> 0 THEN RAISE EXCEPTION 'PATIENT_CREDIT_BALANCE_CHANGED'; END IF;
    UPDATE public.appointments a SET payment_status = 'paid', paid_at = now_at, paid_by = p_actor,
        paid_amount_cents = (SELECT s.amount_cents FROM public.appointment_price_snapshots s
            WHERE s.organization_id = a.organization_id AND s.appointment_id = a.id ORDER BY s.revision DESC LIMIT 1),
        payment_due_at = NULL, updated_at = now_at
    WHERE a.organization_id = p_org AND a.lead_id = p_patient AND a.id = ANY(balance.ids)
        AND a.payment_status IS DISTINCT FROM 'paid';
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> cardinality(balance.ids) THEN RAISE EXCEPTION 'MONTHLY_BILLING_BALANCE_CHANGED'; END IF;
    RETURN true;
END;
$$;REVOKE ALL ON FUNCTION public.settle_plan_with_patient_credit(uuid, uuid, uuid[], uuid[], numeric, uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_plan_with_patient_credit(uuid, uuid, uuid[], uuid[], numeric, uuid[], uuid) TO service_role;

CREATE FUNCTION public.list_patient_credit_balances(p_org uuid, p_limit integer)
RETURNS TABLE (patient_id uuid, available_cents bigint) LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF p_org IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 5001 THEN RAISE EXCEPTION 'INVALID_CREDIT_BALANCE_REQUEST'; END IF;
    RETURN QUERY SELECT l.patient_id, sum(l.available_cents)::bigint FROM public.patient_credit_lots l
        WHERE l.organization_id = p_org AND l.status = 'available' GROUP BY l.patient_id ORDER BY l.patient_id LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.list_patient_credit_balances(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_patient_credit_balances(uuid, integer) TO service_role;

CREATE FUNCTION public.quote_plan_credit(p_org uuid, p_patient uuid, p_total numeric, p_replaces uuid[])
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE available bigint;
BEGIN
    IF p_org IS NULL OR p_patient IS NULL OR p_total IS NULL OR p_total < 1 OR p_total <> trunc(p_total)
        OR p_total > 50000000000 OR p_replaces IS NULL THEN RAISE EXCEPTION 'INVALID_PATIENT_CREDIT_QUOTE'; END IF;
    SELECT COALESCE((SELECT sum(l.available_cents) FROM public.patient_credit_lots l
        WHERE l.organization_id = p_org AND l.patient_id = p_patient AND l.status = 'available'), 0)
        + COALESCE((SELECT sum(a.amount_cents) FROM public.patient_credit_allocations a
            JOIN public.monthly_billing_charges c ON c.id = a.charge_id AND c.organization_id = a.organization_id
            WHERE c.organization_id = p_org AND c.patient_id = p_patient AND c.id = ANY(p_replaces)
                AND c.status = 'open' AND a.state = 'reserved'), 0) INTO available;
    RETURN least(p_total::bigint, available);
END;
$$;
REVOKE ALL ON FUNCTION public.quote_plan_credit(uuid, uuid, numeric, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_plan_credit(uuid, uuid, numeric, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.issue_plan_charge(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[], p_total numeric,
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
    expected_amount numeric := COALESCE(NULLIF(current_setting('crm.credit_net_cents', true), '')::numeric, p_total);
BEGIN
    IF p_org IS NULL OR p_patient IS NULL OR p_ids IS NULL OR cardinality(p_ids) < 1 OR cardinality(p_ids) > 5000
        OR p_total IS NULL OR p_total < 1 OR p_total <> trunc(p_total)
        OR p_pix_txid IS NULL OR p_pix_txid !~ '^[A-Za-z0-9]{1,25}$'
        OR p_pix_payload IS NULL OR char_length(p_pix_payload) NOT BETWEEN 40 AND 512 THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CHARGE';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));

    -- Issuing the same sessions at the same net amount returns the same code.
    SELECT c.id INTO existing FROM public.monthly_billing_charges c
    WHERE c.organization_id = p_org AND c.patient_id = p_patient AND c.status = 'open' AND c.amount_cents = expected_amount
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

CREATE FUNCTION public.create_plan_pix_with_credit(p_org uuid, p_patient uuid, p_listed uuid[], p_ids uuid[],
    p_total numeric, p_replaces uuid[], p_credit bigint, p_pix_txid text, p_pix_payload text, p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actual bigint; charge uuid; reserved bigint;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_org::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text, 98123));
    IF p_listed IS NULL OR p_credit IS NULL OR p_credit < 0 OR p_credit >= p_total THEN RAISE EXCEPTION 'INVALID_PATIENT_CREDIT_QUOTE'; END IF;
    actual := public.quote_plan_credit(p_org, p_patient, p_total, p_replaces);
    IF actual <> p_credit THEN RAISE EXCEPTION 'PATIENT_CREDIT_BALANCE_CHANGED'; END IF;
    IF EXISTS (SELECT 1 FROM public.monthly_billing_charges c WHERE c.organization_id = p_org
        AND c.patient_id = p_patient AND c.status = 'open' AND c.amount_cents = p_total - p_credit
        AND c.appointment_ids = (SELECT array_agg(x.id ORDER BY x.id) FROM (SELECT DISTINCT unnest(p_ids) AS id) x)) THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_EXISTING_PIX_OPEN';
    END IF;
    PERFORM set_config('crm.credit_issuer', p_org::text || ':' || p_patient::text, true);
    PERFORM set_config('crm.credit_net_cents', (p_total - p_credit)::text, true);
    charge := public.issue_plan_charge(p_org, p_patient, p_listed, p_ids, p_total, p_replaces,
        p_pix_txid, p_pix_payload, p_actor, NULL, NULL);
    PERFORM set_config('crm.credit_issuer', '', true);
    PERFORM set_config('crm.credit_net_cents', '', true);
    IF p_credit > 0 THEN
        reserved := public.reserve_patient_credit(p_org, p_patient, charge, p_credit);
        IF reserved <> p_credit THEN RAISE EXCEPTION 'PATIENT_CREDIT_BALANCE_CHANGED'; END IF;
        UPDATE public.monthly_billing_charges SET amount_cents = p_total - p_credit WHERE id = charge AND organization_id = p_org;
    END IF;
    RETURN charge;
END;
$$;
REVOKE ALL ON FUNCTION public.create_plan_pix_with_credit(uuid, uuid, uuid[], uuid[], numeric, uuid[], bigint, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_plan_pix_with_credit(uuid, uuid, uuid[], uuid[], numeric, uuid[], bigint, text, text, uuid) TO service_role;


ALTER TABLE public.monthly_billing_charge_reviews DROP CONSTRAINT monthly_billing_charge_reviews_kind_check;
ALTER TABLE public.monthly_billing_charge_reviews ADD CONSTRAINT monthly_billing_charge_reviews_kind_check CHECK (kind IN ('paid_attendance_undone', 'old_code_excess', 'old_credit_reused'));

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
    credit_total bigint;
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
    SELECT COALESCE(sum(amount_cents), 0) INTO credit_total FROM public.patient_credit_allocations
    WHERE organization_id = p_organization_id AND charge_id = charge.id;
    IF item_count <> cardinality(charge.appointment_ids) OR item_ids IS DISTINCT FROM charge.appointment_ids
        OR item_total <> charge.amount_cents + credit_total THEN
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

    IF charge.status = 'replaced' AND credit_total > 0 THEN
        -- A released lot may have been consumed by another charge. Do not
        -- settle any appointment if the original credit cannot be recovered.
        IF cardinality(payable) <> item_count OR EXISTS (
            SELECT 1 FROM public.patient_credit_allocations ca
            JOIN public.patient_credit_lots l ON l.id = ca.credit_id AND l.organization_id = ca.organization_id
            WHERE ca.organization_id = p_organization_id AND ca.charge_id = charge.id
                AND (ca.state <> 'released' OR l.available_cents < ca.amount_cents)
        ) THEN
            INSERT INTO public.monthly_billing_charge_reviews (organization_id, patient_id, charge_id, appointment_id, kind, amount_cents)
            VALUES (p_organization_id, charge.patient_id, charge.id, charge.appointment_ids[1], 'old_credit_reused', charge.amount_cents);
            UPDATE public.monthly_billing_charges SET status = 'paid', paid_by = p_confirmed_by, paid_at = confirmed_at
            WHERE id = charge.id AND organization_id = p_organization_id AND status = 'replaced';
            RETURN true;
        END IF;
        UPDATE public.patient_credit_lots l SET available_cents = l.available_cents - ca.amount_cents,
            status = CASE WHEN l.available_cents = ca.amount_cents THEN 'exhausted' ELSE 'available' END
        FROM public.patient_credit_allocations ca WHERE ca.organization_id = p_organization_id
            AND ca.charge_id = charge.id AND ca.credit_id = l.id AND l.organization_id = ca.organization_id;
        UPDATE public.patient_credit_allocations SET state = 'consumed', changed_at = clock_timestamp()
        WHERE organization_id = p_organization_id AND charge_id = charge.id AND state = 'released';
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
COMMIT;
