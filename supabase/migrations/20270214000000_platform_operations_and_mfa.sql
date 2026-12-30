-- SaaS step 4: record of the scheduled jobs' runs and application-level
-- two-step sign-in (TOTP).
--
-- Additive. Every new table is server-only: RLS on, nothing for anon or
-- authenticated, and the service role gets only what the application needs.

-- 1. Runs of the scheduled jobs ---------------------------------------------
-- One row per run. The summary holds counts only, never personal data.
CREATE TABLE IF NOT EXISTS public.cron_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job text NOT NULL CHECK (job ~ '^[a-z][a-z0-9-]{1,59}$'),
  status text NOT NULL CHECK (status IN ('ok', 'partial', 'failed')),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text CHECK (error IS NULL OR char_length(error) <= 300),
  CONSTRAINT cron_runs_finished_after_start CHECK (finished_at >= started_at)
);
CREATE INDEX IF NOT EXISTS cron_runs_job_started_idx ON public.cron_runs (job, started_at DESC);
CREATE INDEX IF NOT EXISTS cron_runs_started_idx ON public.cron_runs (started_at);

ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.cron_runs TO service_role;

-- 2. Two-step sign-in -------------------------------------------------------
-- Only confirmed enrollments are stored. The secret is sealed by the application
-- (AES-256-GCM); last_step is the last accepted 30 s step, so a code works once.
CREATE TABLE IF NOT EXISTS public.user_mfa (
  user_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  secret_sealed text NOT NULL CHECK (char_length(secret_sealed) BETWEEN 20 AND 400),
  last_step bigint NOT NULL DEFAULT 0 CHECK (last_step >= 0),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_mfa_organization_idx ON public.user_mfa (organization_id);

ALTER TABLE public.user_mfa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_mfa FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_mfa TO service_role;

-- One-time recovery codes: only a keyed hash is stored.
CREATE TABLE IF NOT EXISTS public.mfa_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mfa_recovery_codes_user_idx ON public.mfa_recovery_codes (user_id);

ALTER TABLE public.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfa_recovery_codes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mfa_recovery_codes TO service_role;

-- A clinic can require the second step of every person.
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS require_mfa boolean NOT NULL DEFAULT false;

-- 3. The whole-company export leaves the sign-in security tables out ----------
-- Same function as before with two more platform tables in its exclusion list.
CREATE OR REPLACE FUNCTION public.export_catalog()
RETURNS TABLE (table_name text, columns text[], omitted text[])
LANGUAGE sql STABLE
SET search_path = ''
AS $catalog$
  SELECT c.table_name::text,
         array_agg(c.column_name::text ORDER BY c.ordinal_position) FILTER (WHERE c.column_name !~* '(ciphertext|secret|token|password|api_key|private|credential|hash|salt)'),
         COALESCE(array_agg(c.column_name::text ORDER BY c.ordinal_position) FILTER (WHERE c.column_name ~* '(ciphertext|secret|token|password|api_key|private|credential|hash|salt)'), ARRAY[]::text[])
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
   WHERE c.table_schema = 'public'
     AND c.table_name IN (SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organization_id')
     AND c.table_name NOT IN ('password_reset_tokens', 'organization_subscriptions', 'organization_usage', 'organization_events', 'user_mfa', 'mfa_recovery_codes')
   GROUP BY c.table_name
   ORDER BY c.table_name;
$catalog$;

REVOKE ALL ON FUNCTION public.export_catalog() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_catalog() TO service_role;
