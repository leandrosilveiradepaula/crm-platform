-- A link is a pending attempt, not proof that a message was delivered.
CREATE TABLE public.monthly_billing_manual_deliveries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    started_by uuid NOT NULL REFERENCES public.profiles(id),
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'confirmed_sent', 'confirmed_not_sent')),
    resolved_by uuid REFERENCES public.profiles(id),
    resolved_at timestamptz,
    FOREIGN KEY (charge_id, organization_id) REFERENCES public.monthly_billing_charges(id, organization_id),
    CHECK ((outcome = 'pending' AND resolved_by IS NULL AND resolved_at IS NULL)
        OR (outcome <> 'pending' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX monthly_billing_manual_delivery_pending ON public.monthly_billing_manual_deliveries (organization_id, charge_id) WHERE outcome = 'pending';
ALTER TABLE public.monthly_billing_manual_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.monthly_billing_manual_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.monthly_billing_manual_deliveries TO service_role;

CREATE FUNCTION public.begin_charge_manual_delivery(p_org uuid, p_charge uuid, p_actor uuid, p_phone text, p_checked boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.monthly_billing_charges%ROWTYPE;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    SELECT * INTO c FROM public.monthly_billing_charges WHERE organization_id = p_org AND id = p_charge FOR UPDATE;
    IF NOT FOUND OR c.status <> 'open' OR c.source_request_id IS NOT NULL
        OR c.whatsapp_notification_status NOT IN ('not_queued', 'pending', 'suppressed', 'needs_review')
        OR (c.whatsapp_notification_status = 'needs_review' AND (c.whatsapp_notification_detail = 'manual_link_pending' OR p_checked IS DISTINCT FROM true))
        OR NOT EXISTS (SELECT 1 FROM public.patient_monthly_due_preferences d WHERE d.organization_id = p_org
            AND d.lead_id = c.patient_id AND d.whatsapp_billing_opt_in AND d.whatsapp_billing_opt_in_phone = p_phone)
        OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.organization_id = p_org
            AND a.id = ANY(c.appointment_ids) AND a.payment_status = 'paid') THEN RETURN false; END IF;
    INSERT INTO public.monthly_billing_manual_deliveries (organization_id, charge_id, started_by) VALUES (p_org, p_charge, p_actor);
    UPDATE public.monthly_billing_charges SET whatsapp_notification_status = 'needs_review',
        whatsapp_notification_detail = 'manual_link_pending', whatsapp_notification_attempted_at = clock_timestamp()
        WHERE organization_id = p_org AND id = p_charge;
    RETURN true;
END;
$$;

CREATE FUNCTION public.resolve_charge_manual_delivery(p_org uuid, p_charge uuid, p_actor uuid, p_sent boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.monthly_billing_charges%ROWTYPE; attempt_id uuid; now_at timestamptz := clock_timestamp();
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    IF p_sent IS NULL THEN RETURN false; END IF;
    SELECT * INTO c FROM public.monthly_billing_charges WHERE organization_id = p_org AND id = p_charge FOR UPDATE;
    IF NOT FOUND OR c.status <> 'open' OR c.source_request_id IS NOT NULL
        OR c.whatsapp_notification_status <> 'needs_review' OR c.whatsapp_notification_detail <> 'manual_link_pending' THEN RETURN false; END IF;
    UPDATE public.monthly_billing_manual_deliveries SET outcome = CASE WHEN p_sent THEN 'confirmed_sent' ELSE 'confirmed_not_sent' END,
        resolved_by = p_actor, resolved_at = now_at
        WHERE organization_id = p_org AND charge_id = p_charge AND outcome = 'pending' RETURNING id INTO attempt_id;
    IF attempt_id IS NULL THEN RETURN false; END IF;
    UPDATE public.monthly_billing_charges SET
        whatsapp_notification_status = CASE WHEN p_sent THEN 'sent_manual' ELSE 'suppressed' END,
        whatsapp_notification_detail = CASE WHEN p_sent THEN 'operator_confirmed_manual_send' ELSE 'operator_confirmed_not_sent' END,
        whatsapp_notification_sent_at = CASE WHEN p_sent THEN now_at ELSE NULL END,
        whatsapp_notification_message_id = CASE WHEN p_sent THEN 'manual:' || attempt_id::text ELSE NULL END
        WHERE organization_id = p_org AND id = p_charge;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_charge_manual_delivery(uuid, uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_charge_manual_delivery(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_charge_manual_delivery(uuid, uuid, uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_charge_manual_delivery(uuid, uuid, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.begin_monthly_billing_pix_manual_delivery(
    p_organization_id uuid, p_request_id uuid, p_charge_id uuid,
    p_actor_id uuid, p_checked_conversation boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    request public.monthly_billing_pix_requests%ROWTYPE;
    now_at timestamptz := clock_timestamp();
BEGIN
    PERFORM public.billing_actor_authorize(p_organization_id, p_actor_id);
    IF p_organization_id IS NULL OR p_request_id IS NULL OR p_charge_id IS NULL
        OR p_actor_id IS NULL OR p_checked_conversation IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_MANUAL_DELIVERY';
    END IF;
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND OR charge.source_request_id IS DISTINCT FROM p_request_id
        OR charge.whatsapp_notification_status NOT IN ('not_queued', 'pending', 'suppressed', 'needs_review')
        OR (charge.whatsapp_notification_status = 'needs_review' AND
            (charge.whatsapp_notification_detail = 'manual_link_pending' OR NOT p_checked_conversation)) THEN RETURN false; END IF;
    SELECT * INTO request FROM public.monthly_billing_pix_requests r
    WHERE r.id = p_request_id AND r.organization_id = p_organization_id
        AND r.status IN ('ready', 'needs_review')
    FOR UPDATE;
    IF NOT FOUND OR (request.status = 'needs_review' AND NOT p_checked_conversation) THEN RETURN false; END IF;

    UPDATE public.monthly_billing_charges SET whatsapp_notification_status = 'needs_review',
        whatsapp_notification_detail = 'manual_link_pending', whatsapp_notification_attempted_at = now_at
        WHERE organization_id = p_organization_id AND id = p_charge_id;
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

CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_manual_delivery(
    p_organization_id uuid, p_charge_id uuid, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    request public.monthly_billing_pix_requests%ROWTYPE;
    now_at timestamptz := clock_timestamp();
    delivery_id uuid;
BEGIN
    PERFORM public.billing_actor_authorize(p_organization_id, p_confirmed_by);
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND OR charge.source_request_id IS NULL OR charge.whatsapp_notification_status IN ('sending', 'sent_automatic', 'sent_manual') THEN RETURN false; END IF;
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
    ) RETURNING id INTO delivery_id;
    UPDATE public.monthly_billing_charges SET whatsapp_notification_status = 'sent_manual',
        whatsapp_notification_detail = 'operator_confirmed_manual_send', whatsapp_notification_sent_at = now_at,
        whatsapp_notification_message_id = 'manual:' || delivery_id::text
        WHERE organization_id = p_organization_id AND id = p_charge_id;
    RETURN true;
END;
$$;

-- Bank-code requests already have an attempt ledger. Record a negative
-- confirmation there and require the existing conversation review on retry.
CREATE FUNCTION public.cancel_bank_manual_delivery(p_org uuid, p_charge uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.monthly_billing_charges%ROWTYPE; request_id uuid;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    SELECT * INTO c FROM public.monthly_billing_charges WHERE organization_id = p_org AND id = p_charge FOR UPDATE;
    IF NOT FOUND OR c.status <> 'open' OR c.source_request_id IS NULL
        OR c.whatsapp_notification_status IN ('sending', 'sent_automatic', 'sent_manual') THEN RETURN false; END IF;
    UPDATE public.monthly_billing_pix_requests SET status = 'needs_review', updated_at = clock_timestamp()
        WHERE organization_id = p_org AND id = c.source_request_id AND charge_id = p_charge AND status = 'manual_pending'
        RETURNING id INTO request_id;
    IF request_id IS NULL THEN RETURN false; END IF;
    IF c.whatsapp_notification_detail = 'manual_link_pending' THEN
        UPDATE public.monthly_billing_charges SET whatsapp_notification_status = 'suppressed',
            whatsapp_notification_detail = 'operator_confirmed_not_sent' WHERE organization_id = p_org AND id = p_charge;
    END IF;
    INSERT INTO public.monthly_billing_pix_request_deliveries
        (organization_id, request_id, charge_id, actor_id, status, channel, completed_at, detail)
        VALUES (p_org, request_id, p_charge, p_actor, 'needs_review', 'manual_whatsapp', clock_timestamp(), 'operator_confirmed_not_sent');
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_bank_manual_delivery(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_bank_manual_delivery(uuid, uuid, uuid) TO service_role;
