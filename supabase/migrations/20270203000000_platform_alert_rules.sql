-- Alert rules: the administrator chooses WHEN the center raises an alert and WHO receives it, from a closed list of
-- triggers (several missed sessions in a row, a patient away for a while, a receipt waiting too long). The text of
-- the alert is fixed per trigger in the application: a rule never carries free text or patient data.
-- Server-only: read by the service role, written by SECURITY DEFINER functions.
BEGIN;

CREATE TABLE public.alert_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('missed_streak', 'absent_days', 'receipt_waiting')),
    -- missed_streak: sessions missed in a row; absent_days: days without a session; receipt_waiting: hours waiting.
    threshold integer NOT NULL,
    audience text[] NOT NULL,
    severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'urgent')),
    escalate_minutes integer NOT NULL DEFAULT 240 CHECK (escalate_minutes BETWEEN 5 AND 1440),
    enabled boolean NOT NULL DEFAULT true,
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT alert_rules_threshold_check CHECK (
        (kind = 'missed_streak' AND threshold BETWEEN 2 AND 10)
        OR (kind = 'absent_days' AND threshold BETWEEN 7 AND 365)
        OR (kind = 'receipt_waiting' AND threshold BETWEEN 1 AND 168)),
    CONSTRAINT alert_rules_audience_check CHECK (
        cardinality(audience) BETWEEN 1 AND 4 AND audience <@ ARRAY['vendedor', 'manager', 'finance', 'admin']::text[]),
    -- The same trigger with the same number twice would raise the same situation twice.
    CONSTRAINT alert_rules_unique UNIQUE (organization_id, kind, threshold)
);
CREATE INDEX alert_rules_by_org ON public.alert_rules (organization_id, enabled);
ALTER TABLE public.alert_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.alert_rules FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.alert_rules TO service_role;

-- Creates (p_id NULL) or changes a rule. At most 20 rules per organization. A rule turned off closes its open alerts.
CREATE FUNCTION public.save_alert_rule(
    p_org uuid, p_id uuid, p_kind text, p_threshold integer, p_audience text[], p_severity text,
    p_escalate_minutes integer, p_enabled boolean, p_user uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    rule_id uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('alert_rules:' || p_org::text, 0));
    IF p_id IS NULL THEN
        IF (SELECT count(*) FROM public.alert_rules WHERE organization_id = p_org) >= 20 THEN
            RAISE EXCEPTION 'ALERT_RULE_LIMIT';
        END IF;
        INSERT INTO public.alert_rules (organization_id, kind, threshold, audience, severity, escalate_minutes, enabled, created_by)
        VALUES (p_org, p_kind, p_threshold, p_audience, COALESCE(p_severity, 'warning'), COALESCE(p_escalate_minutes, 240), COALESCE(p_enabled, true), p_user)
        RETURNING id INTO rule_id;
    ELSE
        UPDATE public.alert_rules SET kind = p_kind, threshold = p_threshold, audience = p_audience,
            severity = COALESCE(p_severity, 'warning'), escalate_minutes = COALESCE(p_escalate_minutes, 240),
            enabled = COALESCE(p_enabled, true), updated_at = clock_timestamp()
        WHERE organization_id = p_org AND id = p_id
        RETURNING id INTO rule_id;
        IF rule_id IS NULL THEN RAISE EXCEPTION 'ALERT_RULE_NOT_FOUND'; END IF;
        -- What is open follows the rule: the new audience and severity now; closed when the rule was turned off
        -- (a number that no longer fits closes its alerts at the next check).
        UPDATE public.alerts SET audience = p_audience, severity = COALESCE(p_severity, 'warning'), updated_at = clock_timestamp(),
            handled_at = CASE WHEN COALESCE(p_enabled, true) THEN NULL ELSE clock_timestamp() END,
            handled_reason = CASE WHEN COALESCE(p_enabled, true) THEN NULL ELSE 'auto' END
        WHERE organization_id = p_org AND kind = 'rule_alert' AND handled_at IS NULL AND ref LIKE rule_id::text || ':%';
    END IF;
    RETURN rule_id;
END $$;

-- Deletes a rule and closes its open alerts. False when the rule does not exist in the organization.
CREATE FUNCTION public.delete_alert_rule(p_org uuid, p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    removed integer;
BEGIN
    DELETE FROM public.alert_rules WHERE organization_id = p_org AND id = p_id;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed = 0 THEN RETURN false; END IF;
    UPDATE public.alerts SET handled_at = clock_timestamp(), handled_reason = 'auto', updated_at = clock_timestamp()
    WHERE organization_id = p_org AND kind = 'rule_alert' AND handled_at IS NULL AND ref LIKE p_id::text || ':%';
    RETURN true;
END $$;

-- Raises the alert of a rule ONCE per situation: a situation (its ref) that already has an alert, open or handled,
-- never raises again, so a handled alert does not come back at the next check. Returns the id, or NULL when skipped.
CREATE FUNCTION public.raise_rule_alert(
    p_org uuid, p_rule uuid, p_ref text, p_lead uuid, p_title text, p_body text, p_href text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    rule public.alert_rules%ROWTYPE;
    alert_id uuid;
BEGIN
    SELECT * INTO rule FROM public.alert_rules WHERE organization_id = p_org AND id = p_rule AND enabled;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF p_ref NOT LIKE p_rule::text || ':%' THEN RAISE EXCEPTION 'INVALID_ALERT_RULE_REF'; END IF;
    IF EXISTS (SELECT 1 FROM public.alerts WHERE organization_id = p_org AND kind = 'rule_alert' AND ref = p_ref) THEN RETURN NULL; END IF;
    INSERT INTO public.alerts (organization_id, kind, ref, audience, severity, title, body, lead_id, href, escalate_at)
    VALUES (p_org, 'rule_alert', p_ref, rule.audience, rule.severity, p_title, p_body, p_lead, p_href,
        clock_timestamp() + make_interval(mins => rule.escalate_minutes))
    ON CONFLICT (organization_id, kind, ref) WHERE handled_at IS NULL DO NOTHING
    RETURNING id INTO alert_id;
    RETURN alert_id;
END $$;

REVOKE ALL ON FUNCTION public.save_alert_rule(uuid, uuid, text, integer, text[], text, integer, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_alert_rule(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.raise_rule_alert(uuid, uuid, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_alert_rule(uuid, uuid, text, integer, text[], text, integer, boolean, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_alert_rule(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.raise_rule_alert(uuid, uuid, text, uuid, text, text, text) TO service_role;

COMMIT;
