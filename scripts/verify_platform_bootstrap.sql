-- CRM Platform: fail-closed assertions on a database bootstrapped ONLY from
-- supabase/migrations (no fixtures). Run with psql -v ON_ERROR_STOP=1 against
-- a disposable local Supabase/Postgres. Prints only object names, never data.
DO $verify$
DECLARE
  missing text;
  offenders text;
  row_count bigint;
  required text[] := ARRAY[
    'profiles','accounts','account_contacts','account_branches','activities','leads','deals',
    'deal_products','deal_activities','deal_rooms','products','pipeline_stages','app_settings',
    'proposals','proposal_versions','proposal_signatures','documents','sales_orders',
    'sales_order_items','sales_order_installments','contracts','service_contracts',
    'customer_assets','automations','automation_logs','email_templates','campaigns','scenarios',
    'integrations','api_keys','webhooks','audit_logs','invitations','price_lists',
    'price_list_templates','product_price_history','project_handovers','purchase_orders',
    'user_scores','user_badges','gamification_badges','deal_quotes','contact_suggestions',
    'contact_blacklists','ai_activity_suggestions'];
BEGIN
  SELECT string_agg(t, ', ') INTO missing FROM unnest(required) t
   WHERE to_regclass('public.' || t) IS NULL;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_MISSING_TABLES: %', missing; END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                 AND table_name='profiles' AND column_name='organization_id' AND udt_name='uuid') THEN
    RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_PROFILES_TENANT_MISSING';
  END IF;

  SELECT string_agg(tablename, ', ') INTO offenders FROM pg_tables
   WHERE schemaname='public' AND NOT rowsecurity;
  IF offenders IS NOT NULL THEN RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_RLS_DISABLED: %', offenders; END IF;

  SELECT string_agg(DISTINCT table_name, ', ') INTO offenders FROM information_schema.role_table_grants
   WHERE grantee='anon' AND table_schema='public';
  IF offenders IS NOT NULL THEN RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_ANON_TABLE_GRANTS: %', offenders; END IF;

  SELECT string_agg(n.nspname || '.' || p.proname, ', ') INTO offenders
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.prosecdef AND n.nspname IN ('public','crm_internal')
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%');
  IF offenders IS NOT NULL THEN RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_DEFINER_WITHOUT_SEARCH_PATH: %', offenders; END IF;

  SELECT string_agg(p.proname, ', ') INTO offenders
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prosecdef AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF offenders IS NOT NULL THEN RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_ANON_DEFINER_EXECUTE: %', offenders; END IF;

  -- A fresh platform database must hold no rows (it runs before fixtures).
  FOR offenders IN SELECT format('%I.%I', schemaname, relname) FROM pg_stat_user_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('SELECT count(*) FROM %s', offenders) INTO row_count;
    IF row_count > 0 THEN RAISE EXCEPTION 'PLATFORM_BOOTSTRAP_NOT_EMPTY: % has % rows', offenders, row_count; END IF;
  END LOOP;

  RAISE NOTICE 'PLATFORM_BOOTSTRAP_VERIFY=PASS tables=% policies=%',
    (SELECT count(*) FROM pg_tables WHERE schemaname='public'),
    (SELECT count(*) FROM pg_policies WHERE schemaname='public');
END;
$verify$;
