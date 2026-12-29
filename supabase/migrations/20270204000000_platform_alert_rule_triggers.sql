-- Alert rules, phase 3: two more triggers from the closed list (a conversation left without an answer from the team,
-- a patient who cancelled several times in a period) and the second number the period needs (`window_days`).
-- The save function gains that argument; the old signature is dropped so only one version can be called.
BEGIN;

ALTER TABLE public.alert_rules ADD COLUMN window_days integer;

ALTER TABLE public.alert_rules DROP CONSTRAINT alert_rules_kind_check;
ALTER TABLE public.alert_rules DROP CONSTRAINT alert_rules_threshold_check;
ALTER TABLE public.alert_rules DROP CONSTRAINT alert_rules_unique;

ALTER TABLE public.alert_rules ADD CONSTRAINT alert_rules_kind_check CHECK (
    kind IN ('missed_streak', 'absent_days', 'receipt_waiting', 'conversation_unanswered', 'cancellations'));
-- threshold: missed_streak = sessions, absent_days = days, receipt_waiting = hours, conversation_unanswered = minutes,
-- cancellations = cancellations inside window_days. Only cancellations has a window.
ALTER TABLE public.alert_rules ADD CONSTRAINT alert_rules_threshold_check CHECK (
    (kind = 'missed_streak' AND threshold BETWEEN 2 AND 10 AND window_days IS NULL)
    OR (kind = 'absent_days' AND threshold BETWEEN 7 AND 365 AND window_days IS NULL)
    OR (kind = 'receipt_waiting' AND threshold BETWEEN 1 AND 168 AND window_days IS NULL)
    OR (kind = 'conversation_unanswered' AND threshold BETWEEN 5 AND 1440 AND window_days IS NULL)
    OR (kind = 'cancellations' AND threshold BETWEEN 2 AND 10 AND window_days IS NOT NULL AND window_days BETWEEN 7 AND 90));
-- The same trigger with the same numbers twice would raise the same situation twice.
CREATE UNIQUE INDEX alert_rules_unique ON public.alert_rules (organization_id, kind, threshold, COALESCE(window_days, 0));

DROP FUNCTION public.save_alert_rule(uuid, uuid, text, integer, text[], text, integer, boolean, uuid);

CREATE FUNCTION public.save_alert_rule(
    p_org uuid, p_id uuid, p_kind text, p_threshold integer, p_window integer, p_audience text[], p_severity text,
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
        INSERT INTO public.alert_rules (organization_id, kind, threshold, window_days, audience, severity, escalate_minutes, enabled, created_by)
        VALUES (p_org, p_kind, p_threshold, p_window, p_audience, COALESCE(p_severity, 'warning'), COALESCE(p_escalate_minutes, 240), COALESCE(p_enabled, true), p_user)
        RETURNING id INTO rule_id;
    ELSE
        UPDATE public.alert_rules SET kind = p_kind, threshold = p_threshold, window_days = p_window, audience = p_audience,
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

REVOKE ALL ON FUNCTION public.save_alert_rule(uuid, uuid, text, integer, integer, text[], text, integer, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_alert_rule(uuid, uuid, text, integer, integer, text[], text, integer, boolean, uuid) TO service_role;

COMMIT;
