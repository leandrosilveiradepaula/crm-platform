-- Revisão geral de 08/12/2026.
-- 1) Políticas antigas que recalculavam auth.jwt()/auth.uid() a cada linha
--    passam a calcular uma vez por consulta: (select auth.jwt()) e
--    (select auth.uid()). As regras continuam as mesmas.
--    Em ai_activity_suggestions, a política só de leitura repetia a de
--    "gerenciar" (que já cobre a leitura) e sai.
-- 2) is_admin_or_manager() e is_manager() (SECURITY DEFINER) deixam de ser
--    chamáveis por usuário logado pela API: nenhuma política nem função as usa.
--    O servidor (service_role) continua podendo chamá-las.

DO $initplan$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_activity_suggestions','api_keys','integrations','webhooks'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', CASE t
      WHEN 'ai_activity_suggestions' THEN 'Users can manage their org suggestions'
      WHEN 'api_keys' THEN 'Users can manage their api keys'
      WHEN 'integrations' THEN 'Users can manage their integrations'
      ELSE 'Users can manage their webhooks' END, t);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR ALL TO public
      USING (organization_id = (((select auth.jwt()) ->> 'organization_id'))::uuid)$p$, CASE t
      WHEN 'ai_activity_suggestions' THEN 'Users can manage their org suggestions'
      WHEN 'api_keys' THEN 'Users can manage their api keys'
      WHEN 'integrations' THEN 'Users can manage their integrations'
      ELSE 'Users can manage their webhooks' END, t);
  END LOOP;

  IF to_regclass('public.ai_activity_suggestions') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view their org suggestions" ON public.ai_activity_suggestions;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view logs of their organization" ON public.audit_logs;
    CREATE POLICY "Users can view logs of their organization" ON public.audit_logs FOR SELECT TO public
      USING (organization_id = (((select auth.jwt()) ->> 'organization_id'))::uuid);
  END IF;

  IF to_regclass('public.scenarios') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view their own scenarios" ON public.scenarios;
    DROP POLICY IF EXISTS "Users can insert their own scenarios" ON public.scenarios;
    DROP POLICY IF EXISTS "Users can update their own scenarios" ON public.scenarios;
    DROP POLICY IF EXISTS "Users can delete their own scenarios" ON public.scenarios;
    CREATE POLICY "Users can view their own scenarios" ON public.scenarios FOR SELECT TO authenticated
      USING ((select auth.uid()) = user_id);
    CREATE POLICY "Users can insert their own scenarios" ON public.scenarios FOR INSERT TO authenticated
      WITH CHECK ((select auth.uid()) = user_id);
    CREATE POLICY "Users can update their own scenarios" ON public.scenarios FOR UPDATE TO authenticated
      USING ((select auth.uid()) = user_id);
    CREATE POLICY "Users can delete their own scenarios" ON public.scenarios FOR DELETE TO authenticated
      USING ((select auth.uid()) = user_id);
  END IF;

  IF to_regprocedure('public.is_admin_or_manager()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.is_admin_or_manager() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.is_admin_or_manager() TO service_role;
  END IF;
  IF to_regprocedure('public.is_manager()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.is_manager() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.is_manager() TO service_role;
  END IF;
END
$initplan$;
