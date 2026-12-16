-- Execução manual da migration 20270101000000 pelo Supabase SQL Editor.
-- Cole e execute o arquivo inteiro uma única vez. A transação reverte tudo se falhar.
BEGIN;

DO $migration_preflight$
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'SUPABASE_MIGRATION_LEDGER_NOT_FOUND';
  END IF;
  IF EXISTS (
    SELECT 1 FROM supabase_migrations.schema_migrations
    WHERE version::text = '20270101000000'
  ) THEN
    RAISE EXCEPTION 'MIGRATION_ALREADY_APPLIED_20270101000000';
  END IF;
  IF to_regclass('public.monthly_billing_pix_requests') IS NOT NULL
     OR to_regclass('public.monthly_billing_pix_request_deliveries') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_OBJECTS_ALREADY_EXIST_OR_PARTIAL';
  END IF;
END
$migration_preflight$;

-- Durable finance requests and bank generated static Pix codes. The existing
-- monthly charge remains the single source of settlement state.
CREATE UNIQUE INDEX profiles_id_organization_unique ON public.profiles (id, organization_id);

CREATE TABLE public.monthly_billing_pix_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    patient_name text NOT NULL CHECK (char_length(patient_name) BETWEEN 1 AND 200),
    starts_on date NOT NULL,
    from_at timestamptz NOT NULL,
    before_at timestamptz NOT NULL,
    due_on date NOT NULL,
    amount_cents numeric NOT NULL CHECK (amount_cents BETWEEN 1 AND 50000000000 AND amount_cents = trunc(amount_cents)),
    appointment_ids uuid[] NOT NULL CHECK (cardinality(appointment_ids) BETWEEN 1 AND 5000),
    appointment_snapshot jsonb NOT NULL CHECK (jsonb_typeof(appointment_snapshot) = 'array' AND jsonb_array_length(appointment_snapshot) BETWEEN 1 AND 5000),
    recipient_profile_id text NOT NULL CHECK (recipient_profile_id ~ '^[A-Za-z0-9_-]{8,64}$'),
    recipient_snapshot jsonb NOT NULL CHECK (
        jsonb_typeof(recipient_snapshot) = 'object'
        AND char_length(COALESCE(recipient_snapshot ->> 'institution', '')) <= 80
        AND char_length(COALESCE(recipient_snapshot ->> 'nickname', '')) <= 60
        AND char_length(COALESCE(recipient_snapshot ->> 'key', '')) BETWEEN 1 AND 77
        AND char_length(COALESCE(recipient_snapshot ->> 'name', '')) BETWEEN 1 AND 25
        AND char_length(COALESCE(recipient_snapshot ->> 'city', '')) BETWEEN 1 AND 15
    ),
    status text NOT NULL DEFAULT 'awaiting_code' CHECK (status IN ('awaiting_code', 'ready', 'sent', 'manual_pending', 'needs_review', 'paid', 'cancelled')),
    pix_txid text CHECK (pix_txid IS NULL OR pix_txid ~ '^[A-Za-z0-9]{1,25}$'),
    pix_payload text CHECK (pix_payload IS NULL OR char_length(pix_payload) BETWEEN 40 AND 512),
    charge_id uuid,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    code_registered_by uuid,
    code_registered_at timestamptz,
    cancelled_by uuid,
    cancelled_at timestamptz,
    cancel_reason text CHECK (cancel_reason IS NULL OR cancel_reason IN ('balance_changed', 'operator_cancelled')),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT monthly_billing_pix_requests_dates_check CHECK (from_at < before_at),
    CONSTRAINT monthly_billing_pix_requests_snapshot_count CHECK (cardinality(appointment_ids) = jsonb_array_length(appointment_snapshot)),
    CONSTRAINT monthly_billing_pix_requests_code_state CHECK (
        (status = 'awaiting_code' AND pix_payload IS NULL AND pix_txid IS NULL AND charge_id IS NULL AND code_registered_by IS NULL AND code_registered_at IS NULL)
        OR (status <> 'awaiting_code' AND status <> 'cancelled' AND pix_payload IS NOT NULL AND pix_txid IS NOT NULL AND charge_id IS NOT NULL AND code_registered_by IS NOT NULL AND code_registered_at IS NOT NULL)
        OR status = 'cancelled'
    ),
    CONSTRAINT monthly_billing_pix_requests_org_patient_fkey FOREIGN KEY (patient_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_pix_requests_creator_fkey FOREIGN KEY (created_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_pix_requests_code_user_fkey FOREIGN KEY (code_registered_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_pix_requests_cancel_user_fkey FOREIGN KEY (cancelled_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_pix_requests_id_org_unique UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX monthly_billing_pix_requests_one_active_per_patient
    ON public.monthly_billing_pix_requests (organization_id, patient_id)
    WHERE status IN ('awaiting_code', 'ready', 'sent', 'manual_pending', 'needs_review');
CREATE UNIQUE INDEX monthly_billing_pix_requests_payload_unique
    ON public.monthly_billing_pix_requests (organization_id, pix_payload) WHERE pix_payload IS NOT NULL;
CREATE INDEX monthly_billing_pix_requests_queue
    ON public.monthly_billing_pix_requests (organization_id, created_at DESC, id DESC);

ALTER TABLE public.monthly_billing_pix_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_pix_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.monthly_billing_pix_requests TO service_role;

ALTER TABLE public.monthly_billing_charges
    DROP CONSTRAINT monthly_billing_charges_created_via_check,
    ADD CONSTRAINT monthly_billing_charges_created_via_check CHECK (created_via IN ('manual', 'automatic', 'bank')),
    DROP CONSTRAINT monthly_billing_charges_creator_source_check,
    ADD CONSTRAINT monthly_billing_charges_creator_source_check CHECK (
        (created_via IN ('manual', 'bank') AND created_by IS NOT NULL)
        OR (created_via = 'automatic' AND created_by IS NULL)
    ),
    ADD COLUMN source_request_id uuid;

ALTER TABLE public.monthly_billing_charges
    DROP CONSTRAINT monthly_billing_charges_whatsapp_notification_status_check,
    ADD CONSTRAINT monthly_billing_charges_whatsapp_notification_status_check CHECK (whatsapp_notification_status IN (
        'not_queued', 'pending', 'sending', 'sent_automatic', 'sent_manual', 'needs_review', 'suppressed'
    ));

ALTER TABLE public.monthly_billing_charges
    ADD CONSTRAINT monthly_billing_charges_request_fkey FOREIGN KEY (source_request_id, organization_id)
        REFERENCES public.monthly_billing_pix_requests (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX monthly_billing_charges_one_per_request
    ON public.monthly_billing_charges (organization_id, source_request_id) WHERE source_request_id IS NOT NULL;

ALTER TABLE public.monthly_billing_pix_requests
    ADD CONSTRAINT monthly_billing_pix_requests_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE public.monthly_billing_pix_request_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    request_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('attempting', 'sent', 'manual_pending', 'manual_confirmed', 'needs_review', 'failed')),
    channel text NOT NULL CHECK (channel IN ('whatsapp_cloud', 'whatsapp_evolution', 'manual_whatsapp')),
    attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    message_id text CHECK (message_id IS NULL OR char_length(message_id) BETWEEN 1 AND 200),
    detail text CHECK (detail IS NULL OR char_length(detail) BETWEEN 1 AND 80),
    CONSTRAINT monthly_billing_pix_request_deliveries_request_fkey FOREIGN KEY (request_id, organization_id)
        REFERENCES public.monthly_billing_pix_requests (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_pix_request_deliveries_charge_fkey FOREIGN KEY (charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT monthly_billing_pix_request_deliveries_actor_fkey FOREIGN KEY (actor_id, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX monthly_billing_pix_request_deliveries_history
    ON public.monthly_billing_pix_request_deliveries (organization_id, request_id, attempted_at DESC);
ALTER TABLE public.monthly_billing_pix_request_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.monthly_billing_pix_request_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.monthly_billing_pix_request_deliveries TO service_role;

CREATE FUNCTION public.guard_monthly_billing_pix_request_snapshot() RETURNS trigger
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
    ) THEN RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_INVALID_TRANSITION'; END IF;
    IF NEW.status = 'cancelled' AND (NEW.cancelled_by IS NULL OR NEW.cancelled_at IS NULL OR NEW.cancel_reason IS NULL) THEN
        RAISE EXCEPTION 'MONTHLY_PIX_REQUEST_CANCELLATION_AUDIT_REQUIRED';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER monthly_billing_pix_request_snapshot_guard
    BEFORE UPDATE ON public.monthly_billing_pix_requests
    FOR EACH ROW EXECUTE FUNCTION public.guard_monthly_billing_pix_request_snapshot();
REVOKE ALL ON FUNCTION public.guard_monthly_billing_pix_request_snapshot() FROM PUBLIC, anon, authenticated, service_role;

-- Registering a bank code delegates the immutable balance checks and charge
-- creation to the established transaction, then links both records atomically.
CREATE FUNCTION public.register_monthly_billing_bank_pix(
    p_organization_id uuid, p_request_id uuid, p_pix_txid text, p_pix_payload text, p_registered_by uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    request_row public.monthly_billing_pix_requests%ROWTYPE;
    created_charge_id uuid;
    charge_row public.monthly_billing_charges%ROWTYPE;
BEGIN
    IF p_organization_id IS NULL OR p_request_id IS NULL OR p_registered_by IS NULL
        OR p_pix_txid IS NULL OR p_pix_txid !~ '^[A-Za-z0-9]{1,25}$'
        OR p_pix_payload IS NULL OR char_length(p_pix_payload) NOT BETWEEN 40 AND 512 THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_BANK_PIX';
    END IF;
    SELECT * INTO request_row FROM public.monthly_billing_pix_requests r
    WHERE r.id = p_request_id AND r.organization_id = p_organization_id AND r.status = 'awaiting_code'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_NOT_OPEN'; END IF;
    IF EXISTS (
        SELECT 1 FROM public.monthly_billing_charges c
        WHERE c.organization_id = p_organization_id AND c.patient_id = request_row.patient_id AND c.status = 'open'
    ) THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_EXISTING_CHARGE'; END IF;

    SELECT c.charge_id INTO created_charge_id
    FROM public.create_monthly_billing_pix_charge(
        p_organization_id, request_row.patient_id, request_row.starts_on, request_row.from_at,
        clock_timestamp(), request_row.due_on, request_row.appointment_ids,
        request_row.amount_cents, p_pix_txid, p_pix_payload, p_registered_by
    ) c;
    SELECT * INTO charge_row FROM public.monthly_billing_charges c
    WHERE c.id = created_charge_id AND c.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND OR charge_row.status <> 'open' OR charge_row.patient_id <> request_row.patient_id
        OR charge_row.amount_cents <> request_row.amount_cents OR charge_row.due_on <> request_row.due_on
        OR charge_row.pix_payload <> p_pix_payload OR charge_row.created_by <> p_registered_by
        OR charge_row.created_via <> 'manual' THEN
        RAISE EXCEPTION 'MONTHLY_BANK_PIX_BALANCE_CHANGED';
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
REVOKE ALL ON FUNCTION public.register_monthly_billing_bank_pix(uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_monthly_billing_bank_pix(uuid, uuid, text, text, uuid) TO service_role;

CREATE FUNCTION public.confirm_monthly_billing_pix_manual_delivery(
    p_organization_id uuid, p_charge_id uuid, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    request public.monthly_billing_pix_requests%ROWTYPE;
    now_at timestamptz := clock_timestamp();
BEGIN
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND OR charge.source_request_id IS NULL THEN RETURN false; END IF;
    SELECT * INTO request FROM public.monthly_billing_pix_requests r
    WHERE r.id = charge.source_request_id AND r.organization_id = p_organization_id AND r.status = 'manual_pending'
    FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE public.monthly_billing_pix_requests SET status = 'sent', updated_at = now_at
    WHERE id = request.id AND organization_id = p_organization_id;
    INSERT INTO public.monthly_billing_pix_request_deliveries (
        organization_id, request_id, charge_id, actor_id, status, channel, completed_at, detail
    ) VALUES (
        p_organization_id, request.id, charge.id, p_confirmed_by, 'manual_confirmed', 'manual_whatsapp', now_at,
        'operator_confirmed_manual_send'
    );
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_manual_delivery(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_manual_delivery(uuid, uuid, uuid) TO service_role;

-- Confirmation of the bank credit remains the only operation that settles a
-- charge; keep the request status in step in the same database transaction.
CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge(
    p_organization_id uuid, p_charge_id uuid, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    confirmed_at timestamptz := clock_timestamp();
    item_count integer;
    item_total numeric;
    item_ids uuid[];
    updated_count integer;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CONFIRMATION';
    END IF;
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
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
    IF EXISTS (
        SELECT 1 FROM public.monthly_billing_charge_items i
        LEFT JOIN public.appointments a ON a.id = i.appointment_id AND a.organization_id = i.organization_id
        WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
            AND (a.id IS NULL OR a.lead_id IS DISTINCT FROM charge.patient_id OR a.provider <> 'crm'
                OR a.status <> 'confirmed' OR a.attendance IS DISTINCT FROM 'attended'
                OR a.starts_at IS DISTINCT FROM i.starts_at OR a.payment_status = 'paid')
    ) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;
    UPDATE public.appointments a
    SET payment_status = 'paid', paid_at = confirmed_at, paid_by = p_confirmed_by,
        payment_due_at = NULL, updated_at = confirmed_at
    FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
        AND a.id = i.appointment_id AND a.organization_id = i.organization_id
        AND a.payment_status IS DISTINCT FROM 'paid';
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> item_count THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;
    UPDATE public.monthly_billing_charges SET status = 'paid', paid_by = p_confirmed_by, paid_at = confirmed_at
    WHERE id = charge.id AND organization_id = p_organization_id AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    IF charge.source_request_id IS NOT NULL THEN
        UPDATE public.monthly_billing_pix_requests SET status = 'paid', updated_at = confirmed_at
        WHERE id = charge.source_request_id AND organization_id = p_organization_id AND status IN ('ready', 'sent', 'manual_pending', 'needs_review');
        IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_LINK_CHANGED'; END IF;
    END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) TO service_role;

-- Claim the manual-send fallback once and record it atomically so concurrent
-- clicks cannot create duplicate WhatsApp drafts for the same request.
CREATE FUNCTION public.begin_monthly_billing_pix_manual_delivery(
    p_organization_id uuid, p_request_id uuid, p_charge_id uuid,
    p_actor_id uuid, p_checked_conversation boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    request public.monthly_billing_pix_requests%ROWTYPE;
    now_at timestamptz := clock_timestamp();
BEGIN
    IF p_organization_id IS NULL OR p_request_id IS NULL OR p_charge_id IS NULL
        OR p_actor_id IS NULL OR p_checked_conversation IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_MANUAL_DELIVERY';
    END IF;
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND OR charge.source_request_id IS DISTINCT FROM p_request_id THEN RETURN false; END IF;
    SELECT * INTO request FROM public.monthly_billing_pix_requests r
    WHERE r.id = p_request_id AND r.organization_id = p_organization_id
        AND r.status IN ('ready', 'needs_review')
    FOR UPDATE;
    IF NOT FOUND OR (request.status = 'needs_review' AND NOT p_checked_conversation) THEN RETURN false; END IF;

    UPDATE public.monthly_billing_pix_requests SET status = 'manual_pending', updated_at = now_at
    WHERE id = request.id AND organization_id = p_organization_id;
    INSERT INTO public.monthly_billing_pix_request_deliveries (
        organization_id, request_id, charge_id, actor_id, status, channel,
        attempted_at, detail
    ) VALUES (
        p_organization_id, request.id, charge.id, p_actor_id, 'manual_pending', 'manual_whatsapp',
        now_at, 'operator_acknowledgement_required'
    );
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_monthly_billing_pix_manual_delivery(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_monthly_billing_pix_manual_delivery(uuid, uuid, uuid, uuid, boolean) TO service_role;

-- Registra a migration porque a execução manual pelo SQL Editor não atualiza o histórico do CLI.
INSERT INTO supabase_migrations.schema_migrations (version)
VALUES ('20270101000000')
ON CONFLICT (version) DO NOTHING;

COMMIT;

SELECT version
FROM supabase_migrations.schema_migrations
WHERE version::text = '20270101000000';
