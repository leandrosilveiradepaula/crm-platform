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

-- Bank-code requests already have an attempt ledger. Record a negative
-- confirmation there and require the existing conversation review on retry.
CREATE FUNCTION public.cancel_bank_manual_delivery(p_org uuid, p_charge uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.monthly_billing_charges%ROWTYPE; request_id uuid;
BEGIN
    PERFORM public.billing_actor_authorize(p_org, p_actor);
    SELECT * INTO c FROM public.monthly_billing_charges WHERE organization_id = p_org AND id = p_charge FOR UPDATE;
    IF NOT FOUND OR c.status <> 'open' OR c.source_request_id IS NULL THEN RETURN false; END IF;
    UPDATE public.monthly_billing_pix_requests SET status = 'needs_review', updated_at = clock_timestamp()
        WHERE organization_id = p_org AND id = c.source_request_id AND charge_id = p_charge AND status = 'manual_pending'
        RETURNING id INTO request_id;
    IF request_id IS NULL THEN RETURN false; END IF;
    INSERT INTO public.monthly_billing_pix_request_deliveries
        (organization_id, request_id, charge_id, actor_id, status, channel, completed_at, detail)
        VALUES (p_org, request_id, p_charge, p_actor, 'needs_review', 'manual_whatsapp', clock_timestamp(), 'operator_confirmed_not_sent');
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_bank_manual_delivery(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_bank_manual_delivery(uuid, uuid, uuid) TO service_role;
