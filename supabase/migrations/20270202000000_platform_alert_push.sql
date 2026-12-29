-- Alert center, phase 3: phone alerts without repeats, and a retention limit. An alert is pushed once to its audience
-- (pushed_at) and once more to the manager and administrator when it escalates (escalation_pushed_at); the claim is
-- atomic so two checks at the same time never send twice. Server-only like the rest of the table.
BEGIN;

ALTER TABLE public.alerts
    ADD COLUMN pushed_at timestamptz,
    ADD COLUMN escalation_pushed_at timestamptz;
-- What exists before this change was already shown in the bell: it is not sent to phones now.
UPDATE public.alerts SET pushed_at = clock_timestamp(), escalation_pushed_at = clock_timestamp();

CREATE INDEX alerts_push_pending ON public.alerts (organization_id)
    WHERE handled_at IS NULL AND (pushed_at IS NULL OR escalation_pushed_at IS NULL);

-- Takes the alerts whose phone alert was not sent yet and answers the ones this call took.
CREATE FUNCTION public.claim_alert_push(p_org uuid, p_ids uuid[], p_escalation boolean)
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    claimed uuid[];
BEGIN
    IF p_escalation THEN
        WITH done AS (
            UPDATE public.alerts SET escalation_pushed_at = clock_timestamp()
            WHERE organization_id = p_org AND id = ANY (p_ids) AND handled_at IS NULL AND escalated_at IS NOT NULL AND escalation_pushed_at IS NULL
            RETURNING id)
        SELECT COALESCE(array_agg(id), '{}') INTO claimed FROM done;
    ELSE
        WITH done AS (
            UPDATE public.alerts SET pushed_at = clock_timestamp()
            WHERE organization_id = p_org AND id = ANY (p_ids) AND handled_at IS NULL AND pushed_at IS NULL
            RETURNING id)
        SELECT COALESCE(array_agg(id), '{}') INTO claimed FROM done;
    END IF;
    RETURN claimed;
END $$;

-- Handled alerts older than the limit go away (the clinic chooses 30 to 365 days).
CREATE FUNCTION public.purge_handled_alerts(p_org uuid, p_days integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    removed integer;
BEGIN
    IF p_days IS NULL OR p_days < 30 OR p_days > 365 THEN RAISE EXCEPTION 'INVALID_ALERT_RETENTION'; END IF;
    DELETE FROM public.alerts
    WHERE organization_id = p_org AND handled_at IS NOT NULL AND handled_at < clock_timestamp() - make_interval(days => p_days);
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed;
END $$;

REVOKE ALL ON FUNCTION public.claim_alert_push(uuid, uuid[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_handled_alerts(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_alert_push(uuid, uuid[], boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.purge_handled_alerts(uuid, integer) TO service_role;

COMMIT;
