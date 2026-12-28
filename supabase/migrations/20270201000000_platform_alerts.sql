-- Alert center: one table the team reads, with a "seen" and a "handled" state shared by everyone of the target profile.
-- An alert never carries patient data beyond ids: titles and bodies are generic, the screens add the name by the
-- organization's privacy setting. Server-only: written by SECURITY DEFINER functions, read by the service role.
BEGIN;

CREATE TABLE public.alerts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
    -- Stored role names that receive the alert, plus single users (e.g. the professional of a patient).
    audience text[] NOT NULL DEFAULT '{}',
    audience_user_ids uuid[] NOT NULL DEFAULT '{}',
    severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'urgent')),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
    body text CHECK (body IS NULL OR char_length(body) <= 400),
    lead_id uuid,
    conversation_id uuid,
    -- One open alert per (kind, ref): the same event never piles up copies.
    ref text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 120),
    href text CHECK (href IS NULL OR (href LIKE '/%' AND href NOT LIKE '//%' AND char_length(href) <= 300)),
    seen_at timestamptz,
    seen_by uuid,
    handled_at timestamptz,
    handled_by uuid,
    handled_reason text CHECK (handled_reason IS NULL OR handled_reason IN ('manual', 'auto')),
    -- After this moment, without a "handled", the alert also reaches the manager and the administrator.
    escalate_at timestamptz,
    escalated_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT alerts_handled_check CHECK ((handled_at IS NULL) = (handled_reason IS NULL))
);
CREATE UNIQUE INDEX alerts_open_ref ON public.alerts (organization_id, kind, ref) WHERE handled_at IS NULL;
CREATE INDEX alerts_by_org ON public.alerts (organization_id, handled_at, created_at DESC);
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.alerts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.alerts TO service_role;

-- Opens an alert, or refreshes the open one of the same kind and ref. Returns its id.
CREATE FUNCTION public.raise_alert(
    p_org uuid, p_kind text, p_ref text, p_audience text[], p_audience_user_ids uuid[], p_severity text,
    p_title text, p_body text, p_lead uuid, p_conversation uuid, p_href text, p_escalate_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    alert_id uuid;
BEGIN
    INSERT INTO public.alerts (organization_id, kind, ref, audience, audience_user_ids, severity, title, body, lead_id, conversation_id, href, escalate_at)
    VALUES (p_org, p_kind, p_ref, COALESCE(p_audience, '{}'), COALESCE(p_audience_user_ids, '{}'), COALESCE(p_severity, 'warning'),
        p_title, p_body, p_lead, p_conversation, p_href, p_escalate_at)
    ON CONFLICT (organization_id, kind, ref) WHERE handled_at IS NULL
    DO UPDATE SET updated_at = clock_timestamp()
    RETURNING id INTO alert_id;
    RETURN alert_id;
END $$;

-- Marks alerts as seen by one user (the first look is kept).
CREATE FUNCTION public.see_alerts(p_org uuid, p_ids uuid[], p_user uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    changed integer;
BEGIN
    UPDATE public.alerts SET seen_at = clock_timestamp(), seen_by = p_user
    WHERE organization_id = p_org AND id = ANY (p_ids) AND seen_at IS NULL AND handled_at IS NULL;
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN changed;
END $$;

-- One person of the target profile handles the alert and it disappears for everyone.
CREATE FUNCTION public.handle_alert(p_org uuid, p_id uuid, p_user uuid, p_role text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    changed integer;
BEGIN
    UPDATE public.alerts SET handled_at = clock_timestamp(), handled_by = p_user, handled_reason = 'manual', updated_at = clock_timestamp()
    WHERE organization_id = p_org AND id = p_id AND handled_at IS NULL
        AND (p_role = ANY (audience) OR p_user = ANY (audience_user_ids)
            OR (escalated_at IS NOT NULL AND p_role IN ('admin', 'manager')));
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN changed = 1;
END $$;

-- The cause of the alert is gone (the team answered, the conversation closed): handled without a person.
CREATE FUNCTION public.resolve_alerts(p_org uuid, p_kind text, p_refs text[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    changed integer;
BEGIN
    UPDATE public.alerts SET handled_at = clock_timestamp(), handled_reason = 'auto', updated_at = clock_timestamp()
    WHERE organization_id = p_org AND kind = p_kind AND ref = ANY (p_refs) AND handled_at IS NULL;
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN changed;
END $$;

-- Alerts left open past their moment also reach the manager and the administrator.
CREATE FUNCTION public.escalate_due_alerts(p_org uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    changed integer;
BEGIN
    UPDATE public.alerts SET escalated_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE organization_id = p_org AND handled_at IS NULL AND escalated_at IS NULL
        AND escalate_at IS NOT NULL AND escalate_at <= clock_timestamp();
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN changed;
END $$;

REVOKE ALL ON FUNCTION public.raise_alert(uuid, text, text, text[], uuid[], text, text, text, uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.see_alerts(uuid, uuid[], uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_alert(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_alerts(uuid, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.raise_alert(uuid, text, text, text[], uuid[], text, text, text, uuid, uuid, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.see_alerts(uuid, uuid[], uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.handle_alert(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_alerts(uuid, text, text[]) TO service_role;
REVOKE ALL ON FUNCTION public.escalate_due_alerts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_due_alerts(uuid) TO service_role;

COMMIT;
