-- SaaS step 3: plan catalog, subscription state, monthly usage counters,
-- operator event trail and the per-table export of one company.
--
-- Additive. Every new table is server-only: RLS on, nothing for anon or
-- authenticated, and the service role gets only what the application needs.
-- No prices live here: billing is recorded by the operator.

-- 1. Plans -----------------------------------------------------------------
-- A null limit means unlimited.
CREATE TABLE IF NOT EXISTS public.plans (
  code text PRIMARY KEY CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  max_users integer CHECK (max_users IS NULL OR max_users >= 1),
  max_whatsapp_messages integer CHECK (max_whatsapp_messages IS NULL OR max_whatsapp_messages >= 0),
  max_ai_calls integer CHECK (max_ai_calls IS NULL OR max_ai_calls >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plans FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.plans TO service_role;

-- 2. Subscription of each company ------------------------------------------
-- A company without a row has no limits (companies from before this table).
CREATE TABLE IF NOT EXISTS public.organization_subscriptions (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations (id),
  plan_code text NOT NULL REFERENCES public.plans (code),
  status text NOT NULL CHECK (status IN ('trial', 'active', 'canceled')),
  trial_ends_at timestamptz,
  current_period_ends_at timestamptz,
  canceled_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_subscriptions_trial_has_end CHECK (status <> 'trial' OR trial_ends_at IS NOT NULL),
  CONSTRAINT organization_subscriptions_cancel_consistent CHECK ((status = 'canceled') = (canceled_at IS NOT NULL))
);
ALTER TABLE public.organization_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_subscriptions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.organization_subscriptions TO service_role;

-- 3. Monthly usage ------------------------------------------------------------
-- No foreign key: the table is written on the hot path and must never fail for a company without a row.
CREATE TABLE IF NOT EXISTS public.organization_usage (
  organization_id uuid NOT NULL,
  period date NOT NULL,
  metric text NOT NULL CHECK (metric IN ('whatsapp_messages', 'ai_calls')),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, period, metric)
);
ALTER TABLE public.organization_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_usage FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.organization_usage TO service_role;

-- 4. What the operator did to each company ----------------------------------
CREATE TABLE IF NOT EXISTS public.organization_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{2,40}$'),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS organization_events_org_idx ON public.organization_events (organization_id, created_at DESC);
ALTER TABLE public.organization_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.organization_events TO service_role;

-- 5. Counting with a limit ----------------------------------------------------
-- Adds p_amount to this month's counter (month of America/Sao_Paulo) unless that
-- would pass p_limit (null = unlimited). A negative amount gives units back.
-- Returns whether the amount was counted. Atomic.
CREATE OR REPLACE FUNCTION public.consume_usage(p_organization_id uuid, p_metric text, p_amount integer, p_limit integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $consume$
DECLARE
  v_period date := (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'))::date;
  v_used integer;
BEGIN
  IF p_amount = 0 THEN RETURN true; END IF;
  IF p_amount < 0 THEN
    UPDATE public.organization_usage
       SET used = GREATEST(0, used + p_amount), updated_at = now()
     WHERE organization_id = p_organization_id AND period = v_period AND metric = p_metric;
    RETURN true;
  END IF;
  IF p_limit IS NOT NULL AND p_amount > p_limit THEN RETURN false; END IF;
  INSERT INTO public.organization_usage AS u (organization_id, period, metric, used)
  VALUES (p_organization_id, v_period, p_metric, p_amount)
  ON CONFLICT (organization_id, period, metric) DO UPDATE
    SET used = u.used + p_amount, updated_at = now()
    WHERE p_limit IS NULL OR u.used + p_amount <= p_limit
  RETURNING u.used INTO v_used;
  RETURN v_used IS NOT NULL;
END
$consume$;

-- 6. Export of one company ------------------------------------------------------
-- Every public table with an organization_id column is exported, minus the platform tables
-- named below and minus every column whose name can hold a secret. Reading is by service role only.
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
     AND c.table_name NOT IN ('password_reset_tokens', 'organization_subscriptions', 'organization_usage', 'organization_events')
   GROUP BY c.table_name
   ORDER BY c.table_name;
$catalog$;

-- One page of the rows of one table that belong to the company, as JSON, in primary key order.
CREATE OR REPLACE FUNCTION public.export_table_page(p_organization_id uuid, p_table text, p_offset integer, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $page$
DECLARE
  v_columns text[];
  v_order text;
  v_result jsonb;
BEGIN
  SELECT e.columns INTO v_columns FROM public.export_catalog() e WHERE e.table_name = p_table;
  IF v_columns IS NULL OR cardinality(v_columns) = 0 THEN
    RAISE EXCEPTION 'EXPORT_TABLE_NOT_ALLOWED';
  END IF;
  SELECT string_agg(format('t.%I', a.attname), ', ' ORDER BY k.ord) INTO v_order
    FROM pg_index i
    JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indrelid = format('public.%I', p_table)::regclass AND i.indisprimary;
  EXECUTE format(
    'SELECT COALESCE(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM (SELECT %s FROM public.%I t WHERE t.organization_id = $1 ORDER BY %s OFFSET $2 LIMIT $3) x',
    (SELECT string_agg(format('t.%I', c), ', ') FROM unnest(v_columns) AS c), p_table, COALESCE(v_order, 't.ctid'))
    INTO v_result USING p_organization_id, GREATEST(p_offset, 0), LEAST(GREATEST(p_limit, 1), 1000);
  RETURN v_result;
END
$page$;

REVOKE ALL ON FUNCTION public.consume_usage(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.export_catalog() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.export_table_page(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_usage(uuid, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.export_catalog() TO service_role;
GRANT EXECUTE ON FUNCTION public.export_table_page(uuid, text, integer, integer) TO service_role;
