-- Alertas da agenda no celular: the CRM installs as an app from the browser
-- (Android and iPhone, no app store) and sends push notifications to the
-- professionals about their agenda (new booking, cancellation, change of
-- time, reminder before the session, summary of the day).
--
-- All tables are server-only: RLS on, no grants to anon/authenticated,
-- access through service_role with every statement keyed by organization.
--
--   web_push_keys            the CRM's own push identity (VAPID), one row;
--                            the private key is sealed by the application.
--   push_subscriptions       each phone/browser that accepted alerts.
--   agenda_alert_preferences what each person chose (missing = clinic default).
--   agenda_alert_state       per organization: last reading of the agenda,
--                            how far it went, a short lease (with an
--                            owner) so two checks never run at once, and the hash of the token of
--                            the frequent trigger (pg_cron), when created.
--   agenda_alert_watch       the appointments seen on the last reading, to
--                            tell what changed (works for the CRM agenda and
--                            for the Clínica Total, which has no webhook).
--   agenda_alert_log         alerts already sent (no reminder twice).

CREATE TABLE IF NOT EXISTS public.web_push_keys (
  id smallint PRIMARY KEY DEFAULT 1,
  public_key text NOT NULL,
  private_key_ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT web_push_keys_single_row CHECK (id = 1),
  CONSTRAINT web_push_keys_public_key_check CHECK (char_length(public_key) BETWEEN 40 AND 200)
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  device_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint),
  CONSTRAINT push_subscriptions_endpoint_check CHECK (char_length(endpoint) <= 1000 AND endpoint ~ '^https://'),
  CONSTRAINT push_subscriptions_keys_check CHECK (char_length(p256dh) <= 200 AND char_length(auth) <= 100),
  CONSTRAINT push_subscriptions_label_check CHECK (device_label IS NULL OR char_length(device_label) <= 60)
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (organization_id, user_id);

CREATE TABLE IF NOT EXISTS public.agenda_alert_preferences (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id),
  CONSTRAINT agenda_alert_preferences_size_check CHECK (pg_column_size(preferences) <= 2000)
);

CREATE TABLE IF NOT EXISTS public.agenda_alert_state (
  organization_id uuid PRIMARY KEY,
  source text,
  checked_at timestamptz,
  watched_until timestamptz,
  professional_ids text[] NOT NULL DEFAULT '{}'::text[],
  lock_until timestamptz,
  lock_token uuid,
  trigger_token_hash text,
  CONSTRAINT agenda_alert_state_source_check CHECK (source IS NULL OR source IN ('crm', 'clinica_total')),
  CONSTRAINT agenda_alert_state_professionals_check CHECK (cardinality(professional_ids) <= 200),
  CONSTRAINT agenda_alert_state_token_check CHECK (trigger_token_hash IS NULL OR char_length(trigger_token_hash) = 64)
);

CREATE TABLE IF NOT EXISTS public.agenda_alert_watch (
  organization_id uuid NOT NULL,
  appointment_key text NOT NULL,
  professional_id text NOT NULL,
  starts_at timestamptz NOT NULL,
  patient_name text,
  service_name text,
  unit text,
  PRIMARY KEY (organization_id, appointment_key),
  CONSTRAINT agenda_alert_watch_sizes_check CHECK (
    char_length(appointment_key) <= 80 AND char_length(professional_id) <= 40
    AND (patient_name IS NULL OR char_length(patient_name) <= 80)
    AND (service_name IS NULL OR char_length(service_name) <= 80)
    AND (unit IS NULL OR char_length(unit) <= 80))
);

CREATE TABLE IF NOT EXISTS public.agenda_alert_log (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL,
  ref text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, kind, ref),
  CONSTRAINT agenda_alert_log_kind_check CHECK (kind IN ('reminder', 'dailySummary')),
  CONSTRAINT agenda_alert_log_ref_check CHECK (char_length(ref) <= 120)
);
CREATE INDEX IF NOT EXISTS agenda_alert_log_sent_idx ON public.agenda_alert_log (sent_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['web_push_keys', 'push_subscriptions', 'agenda_alert_preferences', 'agenda_alert_state', 'agenda_alert_watch', 'agenda_alert_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- The check of one organization runs one at a time. The lease has an owner (a
-- token): only the owner may save the reading or free the lease, so a check that
-- outlived its lease can neither free the lease of the one that took over nor
-- overwrite its reading. The lease and the throttle are decided under a row lock,
-- so a booking and the scheduler asking together do not both read the same
-- "before" and send the same alert twice. The lease runs on the database clock.
-- Returns the token and the previous reading (one row) when the caller got the
-- lease, and no row when another check holds it or ran inside the throttle.
CREATE OR REPLACE FUNCTION public.claim_agenda_alert_check(
  p_organization_id uuid, p_now timestamptz, p_throttle_seconds integer, p_lock_seconds integer
) RETURNS TABLE (out_token uuid, out_source text, out_watched_until timestamptz, out_professional_ids text[])
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  state public.agenda_alert_state%ROWTYPE;
  lease uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.agenda_alert_state (organization_id) VALUES (p_organization_id) ON CONFLICT (organization_id) DO NOTHING;
  SELECT * INTO state FROM public.agenda_alert_state WHERE organization_id = p_organization_id FOR UPDATE;
  IF state.lock_until IS NOT NULL AND state.lock_until > clock_timestamp() THEN RETURN; END IF;
  IF p_throttle_seconds > 0 AND state.checked_at IS NOT NULL AND state.checked_at >= p_now - make_interval(secs => p_throttle_seconds) THEN RETURN; END IF;
  UPDATE public.agenda_alert_state
     SET checked_at = p_now, lock_token = lease, lock_until = clock_timestamp() + make_interval(secs => GREATEST(p_lock_seconds, 1))
   WHERE organization_id = p_organization_id;
  RETURN QUERY SELECT lease, state.source, state.watched_until, state.professional_ids;
END $$;
REVOKE ALL ON FUNCTION public.claim_agenda_alert_check(uuid, timestamptz, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_agenda_alert_check(uuid, timestamptz, integer, integer) TO service_role;

-- Frees the lease, only for its owner. Answers whether it was the owner's.
CREATE OR REPLACE FUNCTION public.release_agenda_alert_check(p_organization_id uuid, p_lock_token uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  freed integer;
BEGIN
  UPDATE public.agenda_alert_state SET lock_until = NULL, lock_token = NULL
   WHERE organization_id = p_organization_id AND lock_token = p_lock_token;
  GET DIAGNOSTICS freed = ROW_COUNT;
  RETURN freed > 0;
END $$;
REVOKE ALL ON FUNCTION public.release_agenda_alert_check(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_agenda_alert_check(uuid, uuid) TO service_role;

-- Replaces the last reading of the agenda and its bookkeeping in one
-- transaction: a failure leaves the previous reading whole, never half of
-- the new one (which would read as new bookings on the next check). Only the
-- owner of a live lease saves (false otherwise, and nothing changes). With no
-- token (nobody to tell: the reading is forgotten) it only runs while no check
-- holds the organization.
CREATE OR REPLACE FUNCTION public.replace_agenda_alert_watch(
  p_organization_id uuid, p_lock_token uuid, p_source text, p_watched_until timestamptz, p_professional_ids text[], p_rows jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  state public.agenda_alert_state%ROWTYPE;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'AGENDA_ALERT_WATCH_INVALID'; END IF;
  INSERT INTO public.agenda_alert_state (organization_id) VALUES (p_organization_id) ON CONFLICT (organization_id) DO NOTHING;
  SELECT * INTO state FROM public.agenda_alert_state WHERE organization_id = p_organization_id FOR UPDATE;
  IF p_lock_token IS NULL THEN
    IF state.lock_until IS NOT NULL AND state.lock_until > clock_timestamp() THEN RETURN false; END IF;
  ELSIF state.lock_token IS DISTINCT FROM p_lock_token OR state.lock_until IS NULL OR state.lock_until <= clock_timestamp() THEN
    RETURN false;
  END IF;
  DELETE FROM public.agenda_alert_watch WHERE organization_id = p_organization_id;
  INSERT INTO public.agenda_alert_watch (organization_id, appointment_key, professional_id, starts_at, patient_name, service_name, unit)
  SELECT p_organization_id, r.appointment_key, r.professional_id, r.starts_at, r.patient_name, r.service_name, r.unit
    FROM jsonb_to_recordset(p_rows) AS r(appointment_key text, professional_id text, starts_at timestamptz, patient_name text, service_name text, unit text)
  ON CONFLICT (organization_id, appointment_key) DO NOTHING;
  UPDATE public.agenda_alert_state
     SET source = p_source, watched_until = p_watched_until, professional_ids = COALESCE(p_professional_ids, '{}'::text[])
   WHERE organization_id = p_organization_id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.replace_agenda_alert_watch(uuid, uuid, text, timestamptz, text[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_agenda_alert_watch(uuid, uuid, text, timestamptz, text[], jsonb) TO service_role;

COMMENT ON TABLE public.push_subscriptions IS 'Celulares/navegadores que aceitaram os alertas da agenda (só o servidor lê).';
COMMENT ON TABLE public.agenda_alert_watch IS 'Última leitura da agenda dos profissionais com alertas, para saber o que mudou.';
